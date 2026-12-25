package httpapi

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
)

// Every refused messaging action must look the same to the client, so a
// block cannot be told apart from a declined or pending request.
func TestMessagingRefusalsAreIndistinguishable(t *testing.T) {
	d := Deps{Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	refusals := []error{
		messaging.ErrBlocked, messaging.ErrForbidden, messaging.ErrDeclined,
		messaging.ErrPendingLimit, messaging.ErrPendingRecipient,
	}
	var want string
	for _, err := range refusals {
		rec := httptest.NewRecorder()
		d.messagingProblem(rec, httptest.NewRequest(http.MethodPost, "/v1/conversations/direct", nil), err)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%v: status %d, want 403", err, rec.Code)
		}
		body := rec.Body.String()
		if want == "" {
			want = body
			continue
		}
		// The body carries no per-request id, so identical refusals give identical bytes.
		if body != want {
			t.Fatalf("%v gives a different body:\n%s\nwant:\n%s", err, body, want)
		}
	}
}
