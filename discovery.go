package main

import (
	"cmp"
	"context"
	"errors"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/libp2p/zeroconf/v2"
	"github.com/miekg/dns"
)

const builderService = "_signtools._tcp"

type foundBuilder struct {
	Name   string   `json:"name"`
	URL    string   `json:"url"`
	Host   string   `json:"host"`
	URLs   []string `json:"urls"`
	Source string   `json:"source"`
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

func bonjourBuilder(e *zeroconf.ServiceEntry) foundBuilder {
	if e == nil || e.Port <= 0 || e.Port > 65535 {
		return foundBuilder{}
	}
	port := strconv.Itoa(e.Port)
	b := foundBuilder{Name: instanceName(e.Instance), Host: strings.TrimSuffix(e.HostName, "."), Source: "Bonjour"}
	for _, addresses := range [][]net.IP{e.AddrIPv4, e.AddrIPv6} {
		for _, ip := range addresses {
			// Link-local IPv6 literals require a scope; ServiceEntry carries no interface.
			if ip.To16() == nil || ip.IsUnspecified() || ip.IsMulticast() || (ip.To4() == nil && ip.IsLinkLocalUnicast()) {
				continue
			}
			addr := "http://" + net.JoinHostPort(ip.String(), port)
			if !slices.Contains(b.URLs, addr) {
				b.URLs = append(b.URLs, addr)
			}
		}
	}
	if b.Host != "" {
		if addr, err := baseURL("http://" + net.JoinHostPort(b.Host, port)); err == nil && !slices.Contains(b.URLs, addr) {
			b.URLs = append(b.URLs, addr)
		}
	}
	if len(b.URLs) > 0 {
		b.URL = b.URLs[0]
	}
	return b
}

func dnsBuilders(records []*net.SRV) []foundBuilder {
	var builders []foundBuilder
	for _, rec := range records {
		host := strings.TrimSuffix(rec.Target, ".")
		if host == "" || rec.Port == 0 {
			continue
		}
		u, err := baseURL("http://" + net.JoinHostPort(host, strconv.Itoa(int(rec.Port))))
		if err == nil {
			builders = append(builders, foundBuilder{Name: host, URL: u, Host: host, URLs: []string{u}, Source: "DNS SRV"})
		}
	}
	return builders
}

func (a *relay) browse(r *http.Request, emit func(foundBuilder) error) ([]foundBuilder, string) {
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	// Separate sockets allow IPv4-only and IPv6-only hosts to use discovery.
	v4, v6 := make(chan *zeroconf.ServiceEntry), make(chan *zeroconf.ServiceEntry)
	finished := make(chan error, 2)
	for family, ch := range map[zeroconf.IPType]chan *zeroconf.ServiceEntry{zeroconf.IPv4: v4, zeroconf.IPv6: v6} {
		go func() {
			finished <- zeroconf.Browse(ctx, builderService, "local", ch, zeroconf.SelectIPTraffic(family))
		}()
	}
	var direct <-chan []foundBuilder
	if peer, ok := consoleBonjourPeer(r.RemoteAddr); ok {
		result := make(chan []foundBuilder, 1)
		direct = result
		go func() { result <- directBonjour(ctx, peer) }()
	}
	type dnsResult struct {
		records []*net.SRV
		err     error
	}
	var unicast chan dnsResult
	if a.discoveryDomain != "" {
		unicast = make(chan dnsResult, 1)
		result := unicast
		go func() {
			_, records, err := net.DefaultResolver.LookupSRV(ctx, "signtools", "tcp", a.discoveryDomain)
			result <- dnsResult{records, err}
		}()
	}

	found := map[string]foundBuilder{}
	add := func(b foundBuilder) {
		if b.URL == "" {
			return
		}
		key := b.URL
		if b.Host != "" {
			_, port, _ := net.SplitHostPort(strings.TrimPrefix(b.URL, "http://"))
			key = net.JoinHostPort(strings.ToLower(b.Host), port)
		}
		if old, ok := found[key]; ok {
			for _, u := range b.URLs {
				if !slices.Contains(old.URLs, u) {
					old.URLs = append(old.URLs, u)
				}
			}
			if len(old.URLs) == len(found[key].URLs) {
				return
			}
			b = old
		}
		found[key] = b
		if emit != nil && emit(b) != nil {
			// Drain both library channels during shutdown, even if the viewer left.
			emit = nil
			cancel()
		}
	}
	var warnings []string
	failed := 0
	for remaining := 2; remaining > 0 || unicast != nil || direct != nil; {
		select {
		case e, ok := <-v4:
			if !ok {
				v4 = nil
			} else {
				add(bonjourBuilder(e))
			}
		case e, ok := <-v6:
			if !ok {
				v6 = nil
			} else {
				add(bonjourBuilder(e))
			}
		case err := <-finished:
			remaining--
			if err != nil && !errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, context.Canceled) {
				failed++
			}
		case builders := <-direct:
			direct = nil
			for _, b := range builders {
				add(b)
			}
		case dns := <-unicast:
			unicast = nil
			var e *net.DNSError
			if dns.err != nil && !(errors.As(dns.err, &e) && e.IsNotFound) {
				warnings = append(warnings, "The configured DNS domain could not be reached.")
			}
			for _, b := range dnsBuilders(dns.records) {
				add(b)
			}
		}
	}
	if failed == 2 {
		warnings = append(warnings, "Multicast Bonjour is unavailable on the relay’s network interfaces.")
	}
	list := make([]foundBuilder, 0, len(found))
	for _, b := range found {
		list = append(list, b)
	}
	slices.SortFunc(list, func(a, b foundBuilder) int { return cmp.Compare(a.URL, b.URL) })
	return list, strings.Join(warnings, " ")
}

func (a *relay) discoveryStream(w http.ResponseWriter, r *http.Request) {
	eventHeaders(w)
	if sendEvent(w, "scanning", true) != nil {
		return
	}
	_, warning := a.browse(r, func(b foundBuilder) error { return sendEvent(w, "builder", b) })
	_ = sendEvent(w, "complete", warning)
}

func (a *relay) discover(w http.ResponseWriter, r *http.Request) {
	list, warning := a.browse(r, nil)
	if len(list) == 0 && warning != "" {
		http.Error(w, warning, 503)
		return
	}
	jsonReply(w, 200, list)
}
