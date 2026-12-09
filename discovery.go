package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/libp2p/zeroconf/v2"
	"github.com/miekg/dns"
)

type foundBuilder struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

// Bonjour instance names are single DNS labels. Decode the presentation
// escapes (including spaces, dots and UTF-8 bytes) before showing the name.
func instanceName(name string) string {
	var label [256]byte
	n, err := dns.PackDomainName(name+".", label[:], 0, nil, false)
	if err == nil && n == int(label[0])+2 {
		return string(label[1 : n-1])
	}
	return name
}

func discover(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
	defer cancel()
	entries := make(chan *zeroconf.ServiceEntry)
	done := make(chan error, 1)
	go func() {
		done <- zeroconf.Browse(ctx, "_signtools._tcp", "local", entries, zeroconf.SelectIPTraffic(zeroconf.IPv4))
	}()
	seen := make(map[string]bool)
	found := []foundBuilder{}
	for {
		select {
		case e, ok := <-entries:
			if !ok {
				entries = nil
				continue
			}
			if e.Port <= 0 || e.Port > 65535 {
				continue
			}
			for _, ip := range e.AddrIPv4 {
				addr := "http://" + net.JoinHostPort(ip.String(), strconv.Itoa(e.Port))
				if seen[addr] {
					continue
				}
				seen[addr] = true
				found = append(found, foundBuilder{instanceName(e.Instance), addr})
			}
		case err := <-done:
			if err != nil && !errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, context.Canceled) {
				http.Error(w, "Bonjour is unavailable on this network interface. Add a builder by URL.", 503)
				return
			}
			sort.Slice(found, func(i, j int) bool { return found[i].URL < found[j].URL })
			jsonReply(w, 200, found)
			return
		}
	}
}
