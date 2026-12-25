package realtime

import (
	"encoding/json"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
)

// A blocked sender gets the same error frame as any other refusal.
func TestRefusalFramesAreIndistinguishable(t *testing.T) {
	h := &Hub{}
	refusals := []error{
		messaging.ErrBlocked, messaging.ErrForbidden, messaging.ErrDeclined,
		messaging.ErrPendingLimit, messaging.ErrPendingRecipient, messaging.ErrNotFound,
	}
	for _, err := range refusals {
		c := &Client{send: make(chan []byte, 1), done: make(chan struct{})}
		h.mapServiceErrorFrame(c, err, "cm-1")
		var frame struct {
			Payload struct{ Code, Message string } `json:"payload"`
		}
		if e := json.Unmarshal(<-c.send, &frame); e != nil {
			t.Fatalf("%v: %v", err, e)
		}
		if frame.Payload.Code != "FORBIDDEN" || frame.Payload.Message != RefusedMessage {
			t.Fatalf("%v: got %+v, want FORBIDDEN %q", err, frame.Payload, RefusedMessage)
		}
	}
}
