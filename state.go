package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

type builder struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	URL        string    `json:"url"`
	Key        string    `json:"key"`
	LastRouted time.Time `json:"lastRouted"`
}

type event struct {
	Time    time.Time `json:"time"`
	Kind    string    `json:"kind"`
	Message string    `json:"message"`
}

type state struct {
	AdminKey string    `json:"adminKey"`
	RelayKey string    `json:"relayKey"`
	Builders []builder `json:"builders"`
	// A nil pointer means SignTools has never supplied settings. An empty
	// string is a valid request to clear a builder's previous settings.
	Secrets     *string `json:"secrets"`
	LastBuilder string  `json:"lastBuilder"`
	Routed      uint64  `json:"routed"`
	Events      []event `json:"events"`
}

func (s *state) record(kind, message string) {
	s.Events = append([]event{{time.Now().UTC(), kind, message}}, s.Events...)
	if len(s.Events) > 80 {
		s.Events = s.Events[:80]
	}
}

type store struct {
	mu      sync.Mutex
	path    string
	data    state
	changed chan struct{}
}

func readState(dir string) (state, error) {
	var data state
	raw, err := os.ReadFile(filepath.Join(dir, "state.json"))
	if err != nil {
		return data, err
	}
	if err := json.Unmarshal(raw, &data); err != nil {
		return data, err
	}
	if data.AdminKey == "" || data.RelayKey == "" {
		return data, errors.New("missing credentials in state.json")
	}
	return data, nil
}

func openStore(dir string) (*store, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	s := &store{path: filepath.Join(dir, "state.json"), changed: make(chan struct{})}
	data, err := readState(dir)
	switch {
	case err == nil:
		s.data = data
	case errors.Is(err, os.ErrNotExist):
		s.data = state{AdminKey: rand.Text(), RelayKey: rand.Text()}
	default:
		return nil, fmt.Errorf("read relay state: %w", err)
	}
	err = s.change(func(st *state) error {
		st.record("system", "Relay started")
		return nil
	})
	return s, err
}

// Snapshots are immutable. Writers replace slices and the secrets pointer.
func (s *store) snapshot() state {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.data
}

// A slow console can skip intermediate notifications and read the latest snapshot.
func (s *store) watch() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.changed
}

func (s *store) notifyLocked() {
	close(s.changed)
	s.changed = make(chan struct{})
}

func (s *store) notify() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.notifyLocked()
}

func (s *store) change(edit func(*state) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.data
	next.Builders = slices.Clone(next.Builders)
	next.Events = slices.Clone(next.Events)
	if err := edit(&next); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".relay-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	err = json.NewEncoder(tmp).Encode(next)
	if err == nil {
		err = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err := os.Rename(tmp.Name(), s.path); err != nil {
		return err
	}
	s.data = next
	s.notifyLocked()
	return nil
}

func baseURL(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" ||
		u.User != nil || (u.EscapedPath() != "" && u.EscapedPath() != "/") ||
		u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return "", errors.New("enter an HTTP or HTTPS builder URL with no path, credentials or query")
	}
	u.Path = ""
	if port := u.Port(); port != "" || strings.HasSuffix(u.Host, ":") {
		value, err := strconv.ParseUint(port, 10, 16)
		if err != nil || value == 0 {
			return "", errors.New("enter a port between 1 and 65535")
		}
	}
	u.Host = strings.ToLower(u.Host)
	return u.String(), nil
}

func (b *builder) validate() error {
	b.Name = strings.TrimSpace(b.Name)
	if b.Name == "" || len(b.Name) > 100 || strings.IndexFunc(b.Name, unicode.IsControl) >= 0 {
		return errors.New("enter a builder name of 1 to 100 characters")
	}
	if len(b.Key) < 8 || len(b.Key) > 4096 || strings.TrimSpace(b.Key) != b.Key ||
		strings.IndexFunc(b.Key, unicode.IsControl) >= 0 {
		return errors.New("enter the builder's key, at least 8 characters without surrounding whitespace")
	}
	u, err := baseURL(b.URL)
	if err != nil {
		return err
	}
	b.URL = u
	return nil
}
