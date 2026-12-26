package httpapi

import (
	"math"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/push"
)

func (d Deps) registerPushRoutes(v1 chi.Router) {
	v1.With(d.requireSession).Get("/push/key", d.getPushKey)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Put("/me/push", d.putPush)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Delete("/me/push", d.deletePush)
}

func (d Deps) getPushKey(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, r, http.StatusOK, map[string]string{"publicKey": d.Push.PublicKey()})
}

// pushEndpoint reads and validates a PushSubscriptionRequest. It has already
// answered the request when ok is false.
func (d Deps) pushEndpoint(w http.ResponseWriter, r *http.Request) (string, bool) {
	var body struct {
		Endpoint string `json:"endpoint"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return "", false
	}
	if !push.ValidEndpoint(body.Endpoint) {
		d.writeProblem(w, r, http.StatusBadRequest, "The endpoint is not a supported push service.")
		return "", false
	}
	return body.Endpoint, true
}

func (d Deps) putPush(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	endpoint, ok := d.pushEndpoint(w, r)
	if !ok {
		return
	}
	if allowed, retry := d.MessageLimiter.Allow(sess.UserID); !allowed {
		setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
		d.writeProblem(w, r, http.StatusTooManyRequests, "Too many changes. Wait a moment.")
		return
	}
	if err := d.Push.Subscribe(r.Context(), sess.UserID, sess.ID, endpoint); err != nil {
		d.Log.ErrorContext(r.Context(), "subscribe to push", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) deletePush(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	endpoint, ok := d.pushEndpoint(w, r)
	if !ok {
		return
	}
	if err := d.Push.Unsubscribe(r.Context(), sess.UserID, endpoint); err != nil {
		d.Log.ErrorContext(r.Context(), "unsubscribe from push", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
