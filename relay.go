package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const checkInterval = 10 * time.Second
const probeTimeout = 2500 * time.Millisecond

type health struct {
	Status  string    `json:"status"`
	Active  int       `json:"active"`
	Pending int       `json:"pending"`
	Latency int64     `json:"latency"`
	Checked time.Time `json:"checked"`
	target  builder
}

func (h health) online() bool { return h.Status == "idle" || h.Status == "busy" }

type relay struct {
	store     *store
	client    *http.Client
	publicURL string
	// Serialize settings, enrollment changes and dispatch decisions. Monitoring
	// and live status streams never hold the dispatch lock.
	dispatch        sync.Mutex
	mu              sync.RWMutex
	health          map[string]health
	latest          string
	lastContact     time.Time
	discoveryDomain string
	recheck         chan struct{}
}

func newRelay(s *store, publicURL string) *relay {
	return &relay{
		store: s, publicURL: publicURL, latest: s.snapshot().LastBuilder, health: make(map[string]health), recheck: make(chan struct{}, 1),
		client: &http.Client{
			Transport: &http.Transport{
				DialContext:           (&net.Dialer{Timeout: 2 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
				ResponseHeaderTimeout: 4 * time.Second, TLSHandshakeTimeout: 3 * time.Second,
				IdleConnTimeout: 30 * time.Second, MaxIdleConns: 32,
			},
			// A redirect must never carry a builder's key or signing settings to another endpoint.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

func (a *relay) request(ctx context.Context, b builder, method, path string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, b.URL+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+b.Key)
	req.Header.Set("X-MakeRelay-Hop", "1")
	if path == "/secrets" {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	return a.client.Do(req)
}

func jobCount(r *bufio.Reader, prefix string) (int, bool) {
	line, err := r.ReadString('\n')
	if err != nil {
		return 0, false
	}
	rest, ok := strings.CutPrefix(line, prefix)
	if !ok {
		return 0, false
	}
	n, err := strconv.ParseInt(strings.TrimSpace(rest), 10, 32)
	return int(n), err == nil && n >= 0
}

func (a *relay) check(ctx context.Context, b builder) health {
	h := health{Status: "offline", Checked: time.Now().UTC(), target: b}
	ctx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	resp, err := a.request(ctx, b, http.MethodGet, "/status", nil)
	if err == nil {
		defer resp.Body.Close()
		switch resp.StatusCode {
		case http.StatusOK:
			// A busy worker keeps this body open until its job finishes.
			lines := bufio.NewReader(io.LimitReader(resp.Body, 1024))
			pending, pOK := jobCount(lines, "Pending jobs:")
			active, aOK := jobCount(lines, "Active jobs:")
			if pOK && aOK {
				h.Pending, h.Active, h.Status = pending, active, "idle"
				if active+pending > 0 {
					h.Status = "busy"
				}
			} else {
				h.Status = "invalid"
			}
		case http.StatusUnauthorized, http.StatusForbidden:
			h.Status = "auth"
		case http.StatusNotFound, http.StatusMethodNotAllowed, http.StatusLoopDetected:
			h.Status = "invalid"
		}
	}
	h.Latency = time.Since(h.Checked).Milliseconds()
	return h
}

func (a *relay) remember(h health) {
	a.mu.Lock()
	if !a.health[h.target.ID].Checked.After(h.Checked) {
		a.health[h.target.ID] = h
	}
	a.mu.Unlock()
}

func (a *relay) probe(ctx context.Context, b builder) health {
	h := a.check(ctx, b)
	if ctx.Err() == nil {
		a.remember(h)
	}
	return h
}

func (a *relay) inspect(ctx context.Context, builders []builder) []health {
	results := make([]health, len(builders))
	var wg sync.WaitGroup
	limit := make(chan struct{}, 8)
	for i, b := range builders {
		if ctx.Err() != nil {
			break
		}
		limit <- struct{}{}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-limit }()
			results[i] = a.probe(ctx, b)
		}()
	}
	wg.Wait()
	return results
}

func (a *relay) monitor(ctx context.Context) {
	for ctx.Err() == nil {
		checks := a.inspect(ctx, a.store.snapshot().Builders)
		a.store.notify()
		delay := checkInterval
		for _, h := range checks {
			if h.Status == "busy" {
				delay = 2 * time.Second
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-a.recheck:
		case <-time.After(delay):
		}
	}
}

func (a *relay) setSecrets(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		http.Error(w, "Signing settings could not be read (1 MiB limit).", 400)
		return
	}
	body := string(raw)
	if _, err := url.ParseQuery(body); err != nil {
		http.Error(w, "Invalid form-encoded signing settings.", 400)
		return
	}
	a.dispatch.Lock()
	defer a.dispatch.Unlock()
	cur := a.store.snapshot()
	if cur.Secrets != nil && *cur.Secrets == body {
		w.WriteHeader(200)
		return
	}
	err = a.store.change(func(s *state) error { s.Secrets = &body; return nil })
	if err != nil {
		http.Error(w, "Could not save signing settings.", 500)
		return
	}
	w.WriteHeader(200)
}

// A trigger has no idempotency key. Only try another worker if the first
// could not have enqueued it (failed connection or explicit auth rejection).
func (a *relay) sendTrigger(ctx context.Context, b builder) (accepted, retrySafe bool) {
	var connected atomic.Bool
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	ctx = httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{
		GotConn: func(httptrace.GotConnInfo) { connected.Store(true) },
	})
	resp, err := a.request(ctx, b, http.MethodPost, "/trigger", nil)
	if err != nil {
		return false, !connected.Load()
	}
	defer resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 300, resp.StatusCode == 401 || resp.StatusCode == 403
}

func (a *relay) syncSecrets(ctx context.Context, b builder, settings string) bool {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	resp, err := a.request(ctx, b, http.MethodPost, "/secrets", strings.NewReader(settings))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 300
}

func (a *relay) event(kind, message string) {
	if err := a.store.change(func(s *state) error { s.record(kind, message); return nil }); err != nil {
		log.Printf("save activity: %v", err)
	}
}

func (a *relay) trigger(w http.ResponseWriter, r *http.Request) {
	a.dispatch.Lock()
	defer a.dispatch.Unlock()
	s := a.store.snapshot()
	if s.Secrets == nil {
		http.Error(w, "Waiting for SignTools to send signing settings.", 503)
		return
	}
	checks := a.inspect(r.Context(), s.Builders)
	sort.SliceStable(checks, func(i, j int) bool {
		x, y := checks[i], checks[j]
		if x.Active+x.Pending != y.Active+y.Pending {
			return x.Active+x.Pending < y.Active+y.Pending
		}
		return x.target.LastRouted.Before(y.target.LastRouted)
	})
	for _, h := range checks {
		if r.Context().Err() != nil {
			return
		}
		b := h.target
		if !h.online() || !a.syncSecrets(r.Context(), b, *s.Secrets) {
			continue
		}
		ok, retry := a.sendTrigger(r.Context(), b)
		if retry {
			continue
		}
		if !ok {
			a.event("warning", "Unconfirmed trigger on "+b.Name)
			http.Error(w, "Trigger outcome is unknown. Check the builder before resubmitting.", 502)
			return
		}
		a.mu.Lock()
		a.latest = b.ID
		a.mu.Unlock()
		if err := a.store.change(func(s *state) error {
			s.LastBuilder = b.ID
			s.Routed++
			for i := range s.Builders {
				if s.Builders[i].ID == b.ID {
					s.Builders[i].LastRouted = time.Now().UTC()
					break
				}
			}
			s.record("route", "Job routed to "+b.Name)
			return nil
		}); err != nil {
			// The worker accepted the trigger. Returning failure could duplicate the job.
			log.Printf("accepted trigger; could not persist receipt: %v", err)
		}
		// Sample the worker after acceptance so a short job can appear in the console.
		select {
		case a.recheck <- struct{}{}:
		default:
		}
		w.WriteHeader(200)
		return
	}
	if r.Context().Err() != nil {
		return
	}
	a.event("warning", "No available builder could accept a job")
	http.Error(w, "No paired builder is available to accept this job.", 503)
}

type streamingWriter struct{ http.ResponseWriter }

func (w streamingWriter) Write(p []byte) (int, error) {
	n, err := w.ResponseWriter.Write(p)
	if err == nil {
		err = http.NewResponseController(w.ResponseWriter).Flush()
	}
	return n, err
}

func (a *relay) status(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	a.mu.RLock()
	id := a.latest
	a.mu.RUnlock()
	s := a.store.snapshot()
	if id == "" {
		checks := a.inspect(r.Context(), s.Builders)
		var online, pending, active int
		for _, h := range checks {
			if h.online() {
				online++
				pending += h.Pending
				active += h.Active
			}
		}
		if online == 0 {
			http.Error(w, "No paired builder is online.", 503)
			return
		}
		fmt.Fprintf(w, "Pending jobs: %d\nActive jobs: %d\n\nNo jobs have been routed yet.\n", pending, active)
		return
	}
	for _, b := range s.Builders {
		if b.ID != id {
			continue
		}
		resp, err := a.request(r.Context(), b, http.MethodGet, "/status", nil)
		if err != nil {
			break
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			break
		}
		w.WriteHeader(200)
		_ = http.NewResponseController(w).Flush()
		_, _ = io.Copy(streamingWriter{w}, resp.Body)
		return
	}
	http.Error(w, "The builder for the last routed job is unavailable.", 503)
}

var errMissingBuilder = errors.New("builder was not found")
