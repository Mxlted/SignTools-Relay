package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func run() error {
	dir := env("RELAY_DATA_DIR", "data")
	addr := env("RELAY_ADDR", ":8091")
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "admin-key":
			s, err := readState(dir)
			if err != nil {
				return fmt.Errorf("read console key (start the relay first): %w", err)
			}
			fmt.Println(s.AdminKey)
			return nil
		case "healthcheck":
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return err
			}
			if host == "" || host == "0.0.0.0" || host == "::" {
				host = "127.0.0.1"
			}
			client := http.Client{Timeout: 2 * time.Second}
			resp, err := client.Get("http://" + net.JoinHostPort(host, port) + "/healthz")
			if err != nil {
				return err
			}
			defer resp.Body.Close()
			if resp.StatusCode != 200 {
				return fmt.Errorf("health check returned %d", resp.StatusCode)
			}
			return nil
		default:
			return errors.New("usage: signtools-relay [admin-key|healthcheck]")
		}
	}
	publicURL := os.Getenv("RELAY_PUBLIC_URL")
	if publicURL != "" {
		var err error
		publicURL, err = baseURL(publicURL)
		if err != nil {
			return fmt.Errorf("invalid RELAY_PUBLIC_URL: %w", err)
		}
	}
	s, err := openStore(dir)
	if err != nil {
		return err
	}
	a := newRelay(s, publicURL)
	a.discoveryDomain = os.Getenv("RELAY_DISCOVERY_DOMAIN")
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go a.monitor(ctx)
	server := &http.Server{Addr: addr, Handler: a.handler(), ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32 << 10,
		BaseContext: func(net.Listener) context.Context { return ctx }}
	done := make(chan error, 1)
	log.Printf("SignTools-Relay listening on %s. Retrieve the console key with the admin-key command.", addr)
	go func() { done <- server.ListenAndServe() }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		grace, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return server.Shutdown(grace)
	}
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
