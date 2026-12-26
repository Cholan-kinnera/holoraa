package httpapi

import (
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/turn"
)

func (d Deps) registerCallRoutes(v1 chi.Router) {
	v1.With(d.requireSession).Get("/calls/config", d.getCallConfig)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/calls/{callId}/ice", d.createCallICE)
}

func (d Deps) getCallConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, r, http.StatusOK, map[string]bool{"enabled": d.Hub.CallsEnabled()})
}

func (d Deps) createCallICE(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	callID := chi.URLParam(r, "callId")
	if !messaging.IsValidUUID(callID) {
		d.writeProblem(w, r, http.StatusNotFound, "There is no such call.")
		return
	}
	servers, relayOnly, err := d.Hub.CallICE(r.Context(), strings.ToLower(callID), sess.UserID)
	switch {
	case errors.Is(err, realtime.ErrNoCall):
		d.writeProblem(w, r, http.StatusNotFound, "There is no such call.")
	case errors.Is(err, realtime.ErrICELimit):
		d.writeProblem(w, r, http.StatusTooManyRequests, "Too many requests for this call.")
	case err != nil:
		d.writeProblem(w, r, http.StatusServiceUnavailable, "Calls are not available right now.")
	default:
		writeJSON(w, r, http.StatusOK, struct {
			ICEServers []turn.ICEServer `json:"iceServers"`
			RelayOnly  bool             `json:"relayOnly"`
		}{servers, relayOnly})
	}
}
