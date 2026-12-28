package httpapi

import (
	"math"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
)

func (d Deps) registerGroupRoutes(v1 chi.Router) {
	read := v1.With(d.requireSession)
	write := v1.With(d.originCheck, d.requireSession, d.requireCSRF)
	read.Get("/groups", d.listGroups)
	read.Get("/groups/{id}", d.getGroup)
	read.Get("/groups/{id}/rosters", d.listRosters)
	write.Post("/groups/{id}/rosters", d.publishRoster)
	write.Put("/groups/{id}/card", d.setGroupCard)
	write.Post("/groups/{id}/join", d.joinGroup)
	write.Post("/groups/{id}/leave", d.leaveGroup)
}

func (d Deps) listGroups(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	groups, err := d.Messaging.Groups(r.Context(), sess.UserID)
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string][]messaging.Group{"groups": groups})
}

func (d Deps) getGroup(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	group, err := d.Messaging.Group(r.Context(), sess.UserID, chi.URLParam(r, "id"))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, group)
}

func (d Deps) listRosters(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	after := 0
	if q := r.URL.Query().Get("after"); q != "" {
		n, err := strconv.ParseInt(q, 10, 32)
		if err != nil || n < 0 {
			d.writeProblem(w, r, http.StatusBadRequest, "after: must be a list number.")
			return
		}
		after = int(n)
	}
	rosters, err := d.Messaging.Rosters(r.Context(), sess.UserID, chi.URLParam(r, "id"), int32(after))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string][]messaging.SignedRoster{"rosters": rosters})
}

// allowGroupChange limits changes per person: each can invite up to 11 people.
func (d Deps) allowGroupChange(w http.ResponseWriter, r *http.Request, userID string) bool {
	allowed, retry := d.GroupLimiter.Allow(userID)
	if !allowed {
		setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
		d.writeProblem(w, r, http.StatusTooManyRequests, "Too many group changes. Try again later.")
	}
	return allowed
}

func (d Deps) publishRoster(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body messaging.SignedRoster
	if err := decodeJSONLimit(w, r, &body, 8<<10); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if !d.allowGroupChange(w, r, sess.UserID) {
		return
	}
	if err := d.Messaging.PublishRoster(r.Context(), sess.UserID, chi.URLParam(r, "id"), body); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) setGroupCard(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		ClientID string  `json:"clientId"`
		Replaces *string `json:"replaces"`
		Content  string  `json:"content"`
	}
	if err := decodeJSONLimit(w, r, &body, maxSendBodyBytes); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if !d.allowGroupChange(w, r, sess.UserID) {
		return
	}
	if err := d.Messaging.SetGroupCard(r.Context(), sess.UserID, chi.URLParam(r, "id"), body.ClientID, body.Replaces, body.Content); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) joinGroup(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err := d.Messaging.JoinGroup(r.Context(), sess.UserID, chi.URLParam(r, "id")); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) leaveGroup(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err := d.Messaging.LeaveGroup(r.Context(), sess.UserID, chi.URLParam(r, "id")); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
