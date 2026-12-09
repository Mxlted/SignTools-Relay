package main

import (
	"context"
	"net"
	"net/netip"
	"slices"
	"strings"
	"time"

	"github.com/libp2p/zeroconf/v2"
	"github.com/miekg/dns"
)

// Use the LAN peer of the authenticated console connection. Forwarding headers
// do not identify a peer that the relay can reach directly.
func consoleBonjourPeer(remoteAddr string) (netip.AddrPort, bool) {
	peer, err := netip.ParseAddrPort(remoteAddr)
	ip := peer.Addr().Unmap()
	if err != nil || !ip.IsPrivate() {
		return netip.AddrPort{}, false
	}
	return netip.AddrPortFrom(ip, 5353), true
}

func liveRecords(records []dns.RR, name string, kind uint16) []dns.RR {
	var matches []dns.RR
	for _, rr := range records {
		h := rr.Header()
		if h.Rrtype == kind && h.Ttl > 0 && h.Class == dns.ClassINET && strings.EqualFold(h.Name, name) {
			matches = append(matches, rr)
		}
	}
	return matches
}

// A direct unicast mDNS query (RFC 6762 §5.5) can cross a Docker bridge
// when the builder Mac opened the console through the published LAN port.
func directBonjour(ctx context.Context, peer netip.AddrPort) []foundBuilder {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	client := dns.Client{UDPSize: 4096}
	var records []dns.RR
	lookup := func(name string, kind uint16) []dns.RR {
		if matches := liveRecords(records, name, kind); len(matches) > 0 {
			return matches
		}
		q := new(dns.Msg).SetQuestion(name, kind)
		q.RecursionDesired = false
		reply, _, err := client.ExchangeContext(ctx, q, peer.String())
		if err != nil || !reply.Response || reply.Rcode != dns.RcodeSuccess {
			return nil
		}
		// Bonjour usually includes the SRV and address records in the PTR reply.
		records = append(records, reply.Answer...)
		records = append(records, reply.Extra...)
		return liveRecords(records, name, kind)
	}

	const service = builderService + ".local."
	peerIP := net.IP(peer.Addr().AsSlice())
	peerType, otherType := dns.TypeA, dns.TypeAAAA
	if peer.Addr().Is6() {
		peerType, otherType = dns.TypeAAAA, dns.TypeA
	}
	var builders []foundBuilder
	for _, record := range lookup(service, dns.TypePTR) {
		instance := record.(*dns.PTR).Ptr
		end, last := dns.NextLabel(instance, 0)
		if last || !strings.EqualFold(instance[end:], service) {
			continue
		}
		for _, record := range lookup(instance, dns.TypeSRV) {
			srv := record.(*dns.SRV)
			if srv.Port == 0 || srv.Target == "." {
				continue
			}
			entry := zeroconf.ServiceEntry{HostName: srv.Target, Port: int(srv.Port)}
			entry.Instance = instance[:end-1]
			addresses := lookup(srv.Target, peerType)
			for _, address := range append(addresses, liveRecords(records, srv.Target, otherType)...) {
				switch rr := address.(type) {
				case *dns.A:
					entry.AddrIPv4 = append(entry.AddrIPv4, rr.A)
				case *dns.AAAA:
					entry.AddrIPv6 = append(entry.AddrIPv6, rr.AAAA)
				}
			}
			// A responder can advertise a service hosted on another machine.
			// Offer this lookup only when the SRV target owns the console IP.
			if !slices.ContainsFunc(entry.AddrIPv4, peerIP.Equal) && !slices.ContainsFunc(entry.AddrIPv6, peerIP.Equal) {
				continue
			}
			if peer.Addr().Is4() {
				entry.AddrIPv4 = []net.IP{peerIP}
			}
			b := bonjourBuilder(&entry)
			b.Source = "Direct Bonjour"
			builders = append(builders, b)
		}
	}
	return builders
}
