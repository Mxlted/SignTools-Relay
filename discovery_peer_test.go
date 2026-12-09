package main

import (
	"context"
	"net"
	"net/netip"
	"slices"
	"sync/atomic"
	"testing"

	"github.com/miekg/dns"
)

func TestConsoleBonjourPeer(t *testing.T) {
	for remote, want := range map[string]string{
		"192.168.1.42:45000":          "192.168.1.42:5353",
		"[::ffff:192.168.1.42]:45000": "192.168.1.42:5353",
		"[fd00::42]:45000":            "[fd00::42]:5353",
		"203.0.113.42:45000":          "",
		"127.0.0.1:45000":             "",
		"[::1]:45000":                 "",
		"example.org:45000":           "",
		"192.168.1.42, 192.168.1.1":   "",
	} {
		addr, ok := consoleBonjourPeer(remote)
		if ok != (want != "") || (ok && addr.String() != want) {
			t.Errorf("consoleBonjourPeer(%q) = %v, %v; want %q", remote, addr, ok, want)
		}
	}
}

func TestDirectBonjour(t *testing.T) {
	const service = "_signtools._tcp.local."
	const instance = `Lab\.Mac._signtools._tcp.local.`
	rr := func(record string) dns.RR {
		t.Helper()
		r, err := dns.NewRR(record)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	ptr := rr(service + " 10 IN PTR " + instance)
	srv := rr(instance + " 10 IN SRV 0 0 9123 Studio.local.")
	addresses := []dns.RR{rr("studio.local. 10 IN A 127.0.0.2"), rr("studio.local. 10 IN A 127.0.0.1")}
	ptrs := []dns.RR{ptr, rr(service + " 0 IN PTR Gone." + service),
		rr(service + " 10 IN PTR Unrelated._http._tcp.local."), rr(service + " 10 IN PTR Other." + service)}
	other := []dns.RR{rr("Other." + service + " 10 IN SRV 0 0 8090 other.local."), rr("other.local. 10 IN A 192.0.2.7")}
	for _, tc := range []struct {
		name    string
		bundled bool
		queries int
	}{{"additional records", true, 1}, {"separate replies", false, 3}} {
		t.Run(tc.name, func(t *testing.T) {
			pc, err := net.ListenPacket("udp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			var queries atomic.Int32
			started := make(chan struct{})
			server := &dns.Server{PacketConn: pc, NotifyStartedFunc: func() { close(started) }}
			server.Handler = dns.HandlerFunc(func(w dns.ResponseWriter, req *dns.Msg) {
				q := req.Question[0]
				queries.Add(1)
				reply := new(dns.Msg).SetReply(req)
				reply.Compress = true
				switch q.Name {
				case service:
					reply.Answer = ptrs
					reply.Extra = other
					if tc.bundled {
						reply.Extra = append(reply.Extra, srv)
						reply.Extra = append(reply.Extra, addresses...)
					}
				case instance:
					reply.Answer = []dns.RR{srv}
				case "Studio.local.":
					reply.Answer = addresses
				default:
					t.Errorf("unexpected lookup %v", q)
				}
				if req.RecursionDesired {
					t.Error("direct Bonjour requested recursion")
				}
				if err := w.WriteMsg(reply); err != nil {
					t.Error(err)
				}
			})
			go func() {
				if err := server.ActivateAndServe(); err != nil {
					t.Error(err)
				}
			}()
			<-started
			t.Cleanup(func() {
				if err := server.Shutdown(); err != nil {
					t.Error(err)
				}
			})

			found := directBonjour(context.Background(), netip.MustParseAddrPort(pc.LocalAddr().String()))
			want := []string{"http://127.0.0.1:9123", "http://studio.local:9123"}
			if len(found) != 1 || found[0].Name != "Lab.Mac" || found[0].URL != want[0] ||
				found[0].Source != "Direct Bonjour" || !slices.Equal(found[0].URLs, want) {
				t.Fatalf("unexpected builders: %+v", found)
			}
			if got := int(queries.Load()); got != tc.queries {
				t.Errorf("got %d queries, want %d", got, tc.queries)
			}
		})
	}
}
