package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/libp2p/zeroconf/v2"
)

func TestBonjourInstanceName(t *testing.T) {
	for escaped, want := range map[string]string{
		`SignTools\ Builder`: "SignTools Builder",
		`Studio\0322`:        "Studio 2",
		`Lab\.Mac`:           "Lab.Mac",
		`Caf\195\169`:        "Café",
	} {
		if got := instanceName(escaped); got != want {
			t.Errorf("instanceName(%q) = %q, want %q", escaped, got, want)
		}
	}
}

func TestDiscoveryAddressChoices(t *testing.T) {
	e := &zeroconf.ServiceEntry{HostName: "studio.local.", Port: 8090,
		AddrIPv4: []net.IP{net.ParseIP("192.0.2.4"), net.ParseIP("192.0.2.4")},
		AddrIPv6: []net.IP{net.ParseIP("fe80::1"), net.ParseIP("2001:db8::4")}}
	e.Instance = `My\ Studio`
	b := bonjourBuilder(e)
	want := []string{"http://192.0.2.4:8090", "http://[2001:db8::4]:8090", "http://studio.local:8090"}
	if b.Name != "My Studio" || b.URL != want[0] || !slices.Equal(b.URLs, want) {
		t.Fatalf("unexpected Bonjour choices: %+v", b)
	}
	result := dnsBuilders([]*net.SRV{{Target: ".", Port: 8090}, {Target: "studio.example.", Port: 8099}})
	if len(result) != 1 || result[0].URL != "http://studio.example:8099" || result[0].Source != "DNS SRV" {
		t.Fatalf("unexpected unicast discovery: %+v", result)
	}
}

type console struct {
	*relay
	t      *testing.T
	http   http.Handler
	cookie *http.Cookie
}

func testConsole(t *testing.T, dir string) *console {
	t.Helper()
	s, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	a := newRelay(s, "")
	t.Cleanup(a.client.CloseIdleConnections)
	c := &console{relay: a, t: t, http: a.handler()}
	body, _ := json.Marshal(map[string]string{"key": s.snapshot().AdminKey})
	res := c.call("POST", "/api/login", string(body), "", 204)
	c.cookie = res.Result().Cookies()[0]
	return c
}

func (c *console) call(method, path, body, key string, want int) *httptest.ResponseRecorder {
	c.t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	if c.cookie != nil {
		req.AddCookie(c.cookie)
	}
	w := httptest.NewRecorder()
	c.http.ServeHTTP(w, req)
	if w.Code != want {
		c.t.Errorf("%s %s: got %d, want %d (%s)", method, path, w.Code, want, w.Body.String())
	}
	return w
}

func (c *console) serviceCall(method, path, body string, want int) *httptest.ResponseRecorder {
	c.t.Helper()
	return c.call(method, path, body, c.store.snapshot().RelayKey, want)
}

type workerFixture struct {
	server       *httptest.Server
	key          string
	online       atomic.Bool
	active       atomic.Int32
	pending      atomic.Int32
	secretCode   atomic.Int32
	triggerCode  atomic.Int32
	triggerCount atomic.Int32
	settings     atomic.Value
	live         atomic.Bool
	dropResponse atomic.Bool
}

func worker(t *testing.T, name string) *workerFixture {
	t.Helper()
	x := &workerFixture{key: "builder-key-" + name}
	x.online.Store(true)
	x.settings.Store("never sent")
	x.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !x.online.Load() {
			http.Error(w, "offline", 503)
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+x.key {
			http.Error(w, "bad key", 401)
			return
		}
		switch r.URL.Path {
		case "/status":
			fmt.Fprintf(w, "Pending jobs: %d\nActive jobs: %d\n\n%s log\n", x.pending.Load(), x.active.Load(), name)
			if x.live.Load() {
				w.(http.Flusher).Flush()
				<-r.Context().Done()
			}
		case "/secrets":
			if code := x.secretCode.Load(); code != 0 {
				w.WriteHeader(int(code))
				return
			}
			if r.Header.Get("Content-Type") != "application/x-www-form-urlencoded" {
				t.Error("wrong secrets content type")
			}
			b, _ := io.ReadAll(r.Body)
			x.settings.Store(string(b))
		case "/trigger":
			x.triggerCount.Add(1)
			if x.dropResponse.Load() {
				conn, _, _ := w.(http.Hijacker).Hijack()
				conn.Close()
				return
			}
			if code := x.triggerCode.Load(); code != 0 {
				w.WriteHeader(int(code))
			}
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(x.server.Close)
	return x
}

func (c *console) pair(name string, b *workerFixture) builderView {
	c.t.Helper()
	body, _ := json.Marshal(map[string]string{"name": name, "url": b.server.URL, "key": b.key})
	w := c.call("POST", "/api/builders", string(body), "", 200)
	var out builderView
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		c.t.Fatal(err)
	}
	return out
}

func TestPairDispatchFailoverAndRestart(t *testing.T) {
	dir := t.TempDir()
	c := testConsole(t, dir)
	first, second := worker(t, "studio"), worker(t, "mini")
	first.active.Store(1)
	first.pending.Store(2)
	const secrets = "SECRET_KEY=test%2Bvalue&SECRET_URL=http%3A%2F%2Fsigner.test"
	c.serviceCall("POST", "/secrets", secrets, 200)
	c.serviceCall("POST", "/trigger", "", 503)
	c.pair("Studio", first)
	c.pair("Mini", second)
	c.serviceCall("POST", "/trigger", "", 200)
	if first.triggerCount.Load() != 0 || second.triggerCount.Load() != 1 || second.settings.Load() != secrets {
		t.Fatal("job or settings were not routed exclusively to the idle builder")
	}
	if w := c.serviceCall("GET", "/status", "", 200); !strings.Contains(w.Body.String(), "mini log") {
		t.Fatal("wrong builder log")
	}
	second.online.Store(false)
	c.serviceCall("GET", "/status", "", 503)
	c.serviceCall("POST", "/trigger", "", 200)
	if first.triggerCount.Load() != 1 || first.settings.Load() != secrets {
		t.Fatal("did not fail over with the current settings")
	}
	restarted := testConsole(t, dir)
	if restarted.store.snapshot().Routed != 2 || restarted.store.snapshot().RelayKey != c.store.snapshot().RelayKey {
		t.Fatal("state did not survive restart")
	}
	if w := restarted.serviceCall("GET", "/status", "", 200); !strings.Contains(w.Body.String(), "studio log") {
		t.Fatal("lost stream affinity after restart")
	}
	first.online.Store(false)
	second.online.Store(true)
	restarted.serviceCall("POST", "/trigger", "", 200)
	if second.triggerCount.Load() != 2 {
		t.Fatal("returning builder did not receive next trigger")
	}
	restarted.serviceCall("POST", "/secrets", "", 200)
	restarted.serviceCall("POST", "/trigger", "", 200)
	if second.settings.Load() != "" {
		t.Fatal("empty settings did not clear worker secrets")
	}
	info, err := os.Stat(filepath.Join(dir, "state.json"))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("state file permissions")
	}
}

func TestRejectedSettingsAndAmbiguousTrigger(t *testing.T) {
	c := testConsole(t, t.TempDir())
	a, b := worker(t, "first"), worker(t, "second")
	c.pair("First", a)
	c.pair("Second", b)
	c.serviceCall("POST", "/secrets", "token=one", 200)
	a.secretCode.Store(503)
	c.serviceCall("POST", "/trigger", "", 200)
	if a.triggerCount.Load() != 0 || b.triggerCount.Load() != 1 {
		t.Fatal("settings failure must fail over before dispatch")
	}
	a.secretCode.Store(0)
	a.dropResponse.Store(true)
	c.serviceCall("POST", "/trigger", "", 502)
	if a.triggerCount.Load() != 1 || b.triggerCount.Load() != 1 {
		t.Fatal("ambiguous dispatch was repeated")
	}
	a.dropResponse.Store(false)
	a.triggerCode.Store(500)
	c.serviceCall("POST", "/trigger", "", 502)
	if b.triggerCount.Load() != 1 {
		t.Fatal("generic trigger failure was replayed")
	}
}

func TestConcurrentTriggersSpreadAcrossEqualWorkers(t *testing.T) {
	c := testConsole(t, t.TempDir())
	a, b := worker(t, "one"), worker(t, "two")
	c.pair("One", a)
	c.pair("Two", b)
	c.serviceCall("POST", "/secrets", "token=one", 200)
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() { defer wg.Done(); c.serviceCall("POST", "/trigger", "", 200) }()
	}
	wg.Wait()
	if a.triggerCount.Load() != 4 || b.triggerCount.Load() != 4 || c.store.snapshot().Routed != 8 {
		t.Fatal("concurrent triggers were lost or unevenly distributed")
	}
}

func TestLiveStatusDoesNotBlockProbe(t *testing.T) {
	c := testConsole(t, t.TempDir())
	x := worker(t, "live")
	x.live.Store(true)
	x.active.Store(1)
	if b := c.pair("Live", x); b.Status != "busy" {
		t.Fatal("probe waited for the log stream to finish")
	}
	c.serviceCall("POST", "/secrets", "token=test", 200)
	c.serviceCall("POST", "/trigger", "", 200)
	srv := httptest.NewServer(c.http)
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/status", nil)
	req.Header.Set("Authorization", "Bearer "+c.store.snapshot().RelayKey)
	res, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	r := bufio.NewReader(res.Body)
	for _, want := range []string{"Pending jobs: 0\n", "Active jobs: 1\n", "\n", "live log\n"} {
		line, err := r.ReadString('\n')
		if err != nil || line != want {
			t.Fatalf("live line: %q, %v", line, err)
		}
	}
}

func TestManagementAndServiceKeysAreIsolated(t *testing.T) {
	c := testConsole(t, t.TempDir())
	s := c.store.snapshot()
	x := worker(t, "unit")
	b := c.pair("Unit", x)
	w := c.call("GET", "/api/state", "", "", 200)
	for _, secret := range []string{s.AdminKey, s.RelayKey, x.key} {
		if strings.Contains(w.Body.String(), secret) {
			t.Fatal("key exposed in dashboard state")
		}
	}
	c.call("POST", "/secrets", "text=1", s.AdminKey, 401)
	c.serviceCall("POST", "/secrets", "text=%oops", 400)
	c.serviceCall("POST", "/trigger", "", 503)
	// Changing only a label preserves the saved key. Changing the destination requires re-entry.
	base := "/api/builders/" + b.ID
	body, _ := json.Marshal(map[string]string{"name": "Renamed", "url": x.server.URL, "key": ""})
	c.call("PUT", base, string(body), "", 200)
	body, _ = json.Marshal(map[string]string{"name": "Renamed", "url": "http://other.invalid:8090", "key": ""})
	c.call("PUT", base, string(body), "", 400)
	c.call("DELETE", base, "", "", 204)
	if len(c.store.snapshot().Builders) != 0 {
		t.Fatal("removed builder still in pool")
	}
	c.cookie = nil
	c.call("GET", "/api/state", "", s.RelayKey, 401)
	c.call("POST", "/api/discover", "", s.RelayKey, 401)
	c.call("GET", "/api/connection", "", s.RelayKey, 401)
	c.call("POST", "/api/login", `{"key":"bad"}`, "", 401)
}

func TestVerifyBeforeSaving(t *testing.T) {
	c := testConsole(t, t.TempDir())
	x := worker(t, "verified")
	save := func(path, method, key string, verify bool, code int) *httptest.ResponseRecorder {
		t.Helper()
		payload, _ := json.Marshal(map[string]any{"name": "Studio", "url": x.server.URL, "key": key, "verify": verify})
		return c.call(method, path, string(payload), "", code)
	}
	rejected := save("/api/builders", "POST", "wrong-key", true, 422)
	if !strings.Contains(rejected.Body.String(), `"auth"`) || len(c.store.snapshot().Builders) != 0 {
		t.Fatal("a rejected key was enrolled or was reported as offline")
	}
	save("/api/builders", "POST", x.key, true, 200)
	saved := c.store.snapshot().Builders[0]
	save("/api/builders/"+saved.ID, "PUT", "mistyped-key", true, 422)
	if c.store.snapshot().Builders[0].Key != x.key {
		t.Fatal("failed verification replaced working credentials")
	}
	x.online.Store(false)
	offline := save("/api/builders/"+saved.ID, "PUT", "", true, 422)
	if !strings.Contains(offline.Body.String(), `"offline"`) {
		t.Fatal("missing offline result")
	}
	save("/api/builders/"+saved.ID, "PUT", "", false, 200)
}

func TestLiveConsoleGetsUpdatesAndExpires(t *testing.T) {
	c := testConsole(t, t.TempDir())
	srv := httptest.NewServer(c.http)
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/live", nil)
	keys := c.store.snapshot()
	expiry := fmt.Sprint(time.Now().Add(2 * time.Second).Unix())
	req.AddCookie(&http.Cookie{Name: cookieName, Value: signSession(expiry, keys.AdminKey)})
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("unexpected live response: %d", resp.StatusCode)
	}
	reader := bufio.NewReader(resp.Body)
	read := func() string {
		t.Helper()
		line, err := reader.ReadString('\n')
		if err != nil || line != "event: state\n" {
			t.Fatalf("expected state event, got %q, %v", line, err)
		}
		line, err = reader.ReadString('\n')
		if err != nil || !strings.HasPrefix(line, "data: ") || !json.Valid([]byte(line[6:])) {
			t.Fatalf("invalid event data: %v", err)
		}
		if strings.Contains(line, keys.AdminKey) || strings.Contains(line, keys.RelayKey) || strings.Contains(line, "private-settings") {
			t.Fatal("live view exposed credentials")
		}
		if separator, err := reader.ReadString('\n'); err != nil || separator != "\n" {
			t.Fatal("missing event separator")
		}
		return line
	}
	if !strings.Contains(read(), `"settingsReceived":false`) {
		t.Fatal("missing initial snapshot")
	}
	c.serviceCall("POST", "/secrets", "token=private-settings", 200)
	for !strings.Contains(read(), `"settingsReceived":true`) {
	}
	if _, err := io.Copy(io.Discard, reader); err != nil {
		t.Fatalf("stream did not end at session expiry: %v", err)
	}
	c.cookie = nil
	c.call("GET", "/api/live", "", keys.RelayKey, 401)
	c.call("GET", "/api/discovery", "", keys.RelayKey, 401)
}
