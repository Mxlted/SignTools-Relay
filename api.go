package main

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

//go:embed web
var assets embed.FS

func jsonReply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil || d.Decode(new(any)) != io.EOF {
		http.Error(w, "Invalid JSON request.", 400)
		return false
	}
	return true
}

func signSession(expiry, key string) string {
	mac := hmac.New(sha256.New, []byte(key))
	fmt.Fprint(mac, "console-session/", expiry)
	return expiry + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// Keep the established cookie and hop header for in-place upgrades.
const cookieName = "makerelay_session"

func (a *relay) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Key string `json:"key"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	key := a.store.snapshot().AdminKey
	if !hmac.Equal([]byte(in.Key), []byte(key)) {
		http.Error(w, "That console key was not recognized.", 401)
		return
	}
	expires := time.Now().Add(12 * time.Hour)
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: signSession(strconv.FormatInt(expires.Unix(), 10), key),
		Path: "/api/", Expires: expires, HttpOnly: true, Secure: r.TLS != nil, SameSite: http.SameSiteStrictMode})
	w.WriteHeader(204)
}

func (a *relay) admin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(cookieName)
		if err == nil {
			expiry, _, ok := strings.Cut(c.Value, ".")
			n, err := strconv.ParseInt(expiry, 10, 64)
			if ok && err == nil && n > time.Now().Unix() &&
				hmac.Equal([]byte(c.Value), []byte(signSession(expiry, a.store.snapshot().AdminKey))) {
				ctx, cancel := context.WithDeadline(r.Context(), time.Unix(n, 0))
				defer cancel()
				next(w, r.WithContext(ctx))
				return
			}
		}
		http.Error(w, "Unlock the relay console to continue.", 401)
	}
}

func (a *relay) service(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || !hmac.Equal([]byte(key), []byte(a.store.snapshot().RelayKey)) {
			w.Header().Set("WWW-Authenticate", "Bearer")
			http.Error(w, "Invalid relay key.", 401)
			return
		}
		if r.Header.Get("X-MakeRelay-Hop") != "" {
			http.Error(w, "Relay loop detected.", 508)
			return
		}
		a.mu.Lock()
		previous := a.lastContact
		a.lastContact = time.Now().UTC()
		a.mu.Unlock()
		if time.Since(previous) > time.Second {
			a.store.notify()
		}
		next(w, r)
	}
}

type builderView struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	URL  string `json:"url"`
	health
}

func (a *relay) dashboardState() map[string]any {
	s := a.store.snapshot()
	builders := make([]builderView, 0, len(s.Builders))
	a.mu.RLock()
	contact := a.lastContact
	for _, b := range s.Builders {
		h := a.health[b.ID]
		if h.target.URL != b.URL || h.target.Key != b.Key {
			h = health{Status: "checking"}
		}
		builders = append(builders, builderView{b.ID, b.Name, b.URL, h})
	}
	a.mu.RUnlock()
	view := map[string]any{"builders": builders, "routed": s.Routed, "events": s.Events,
		"publicURL": a.publicURL, "settingsReceived": s.Secrets != nil, "discoveryDomain": a.discoveryDomain}
	if !contact.IsZero() {
		view["lastContact"] = contact
	}
	return view
}

func (a *relay) dashboard(w http.ResponseWriter, r *http.Request) {
	jsonReply(w, 200, a.dashboardState())
}

func (a *relay) saveBuilder(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name   string `json:"name"`
		URL    string `json:"url"`
		Key    string `json:"key"`
		Verify bool   `json:"verify"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	id := r.PathValue("id")
	b := builder{ID: id, Name: in.Name, URL: in.URL, Key: in.Key}
	existing := a.store.snapshot().Builders
	if id == "" {
		b.ID = rand.Text()
	} else {
		idx := slices.IndexFunc(existing, func(old builder) bool { return old.ID == id })
		if idx < 0 {
			http.Error(w, errMissingBuilder.Error(), 404)
			return
		}
		// Reuse a saved key only for the exact address that owns it.
		origin, _ := baseURL(b.URL)
		if in.Key == "" && existing[idx].URL == origin {
			b.Key = existing[idx].Key
		}
	}
	if err := b.validate(); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	var h health
	if in.Verify {
		h = a.check(r.Context(), b)
		if r.Context().Err() != nil {
			return
		}
		if !h.online() {
			jsonReply(w, http.StatusUnprocessableEntity, map[string]string{"status": h.Status})
			return
		}
	}
	var inputErr error
	a.dispatch.Lock()
	err := a.store.change(func(s *state) error {
		idx := -1
		if id != "" {
			idx = slices.IndexFunc(s.Builders, func(old builder) bool { return old.ID == id })
			if idx < 0 {
				return errMissingBuilder
			}
			old := s.Builders[idx]
			b.LastRouted = old.LastRouted
			if in.Key == "" && (old.URL != b.URL || old.Key != b.Key) {
				inputErr = errors.New("builder details changed during verification; reopen the builder and try again")
				return inputErr
			}
		}
		for _, other := range s.Builders {
			if other.ID != b.ID && other.URL == b.URL {
				inputErr = errors.New("this builder URL is already paired")
				return inputErr
			}
		}
		if idx >= 0 {
			s.Builders[idx] = b
			s.record("builder", "Updated "+b.Name)
		} else {
			s.Builders = append(s.Builders, b)
			s.record("builder", "Paired "+b.Name)
		}
		return nil
	})
	a.dispatch.Unlock()
	switch {
	case errors.Is(err, errMissingBuilder):
		http.Error(w, err.Error(), 404)
	case inputErr != nil:
		http.Error(w, inputErr.Error(), 400)
	case err != nil:
		http.Error(w, "Could not save the builder.", 500)
	default:
		if in.Verify {
			a.remember(h)
		} else {
			h = a.probe(r.Context(), b)
		}
		a.store.notify()
		jsonReply(w, 200, builderView{b.ID, b.Name, b.URL, h})
	}
}

func (a *relay) removeBuilder(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	a.dispatch.Lock()
	defer a.dispatch.Unlock()
	err := a.store.change(func(s *state) error {
		i := slices.IndexFunc(s.Builders, func(b builder) bool { return b.ID == id })
		if i < 0 {
			return errMissingBuilder
		}
		s.record("builder", "Removed "+s.Builders[i].Name)
		s.Builders = slices.Delete(s.Builders, i, i+1)
		return nil
	})
	if errors.Is(err, errMissingBuilder) {
		http.Error(w, err.Error(), 404)
		return
	}
	if err != nil {
		http.Error(w, "Could not remove the builder.", 500)
		return
	}
	a.mu.Lock()
	delete(a.health, id)
	a.mu.Unlock()
	w.WriteHeader(204)
}

func (a *relay) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { fmt.Fprintln(w, "ok") })
	mux.HandleFunc("GET /status", a.service(a.status))
	mux.HandleFunc("POST /secrets", a.service(a.setSecrets))
	mux.HandleFunc("POST /trigger", a.service(a.trigger))
	mux.HandleFunc("POST /api/login", a.login)
	mux.HandleFunc("POST /api/logout", a.admin(func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: cookieName, Path: "/api/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteStrictMode})
		w.WriteHeader(204)
	}))
	mux.HandleFunc("GET /api/state", a.admin(a.dashboard))
	mux.HandleFunc("GET /api/live", a.admin(a.live))
	mux.HandleFunc("GET /api/connection", a.admin(func(w http.ResponseWriter, r *http.Request) {
		jsonReply(w, 200, map[string]string{"key": a.store.snapshot().RelayKey})
	}))
	mux.HandleFunc("POST /api/builders", a.admin(a.saveBuilder))
	mux.HandleFunc("PUT /api/builders/{id}", a.admin(a.saveBuilder))
	mux.HandleFunc("DELETE /api/builders/{id}", a.admin(a.removeBuilder))
	mux.HandleFunc("POST /api/discover", a.admin(a.discover))
	mux.HandleFunc("GET /api/discovery", a.admin(a.discoveryStream))
	web, _ := fs.Sub(assets, "web")
	files := http.FileServerFS(web)
	mux.Handle("GET /", files)
	protected := http.NewCrossOriginProtection().Handler(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		protected.ServeHTTP(w, r)
	})
}
