package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

func eventHeaders(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
}

func sendEvent(w http.ResponseWriter, name string, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	controller := http.NewResponseController(w)
	_ = controller.SetWriteDeadline(time.Now().Add(5 * time.Second))
	defer controller.SetWriteDeadline(time.Time{})
	if _, err = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", name, data); err != nil {
		return err
	}
	return controller.Flush()
}

func (a *relay) live(w http.ResponseWriter, r *http.Request) {
	eventHeaders(w)
	ctx := r.Context()
	for ctx.Err() == nil {
		// Subscribe first so a change during serialization causes another snapshot.
		changed := a.store.watch()
		if sendEvent(w, "state", a.dashboardState()) != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-changed:
		case <-time.After(20 * time.Second):
		}
	}
}
