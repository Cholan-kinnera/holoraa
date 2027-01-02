package httpapi

import (
	"errors"
	"math"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
)

func (d Deps) registerFileRoutes(v1 chi.Router) {
	v1.With(d.requireSession).Get("/files/config", d.getFileConfig)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/conversations/{id}/files", d.createFile)
	v1.With(d.requireSession).Get("/files/{fileId}", d.getFileLink)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/conversations/{id}/messages/{messageId}/open", d.openHoloshot)
}

func (d Deps) getFileConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, r, http.StatusOK, map[string]bool{"enabled": d.Messaging.FilesEnabled()})
}

// allowFile spends one of the caller's, and one of everyone's, daily goes.
func (d Deps) allowFile(w http.ResponseWriter, r *http.Request, each, all *SlidingLimiter, userID string) bool {
	ok, retry := each.Allow(userID)
	if ok {
		ok, retry = all.Allow("all")
	}
	if !ok {
		setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
		d.writeProblem(w, r, http.StatusTooManyRequests, "Too many photos and voice notes today. Try again later.")
	}
	return ok
}

func (d Deps) createFile(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		ID   string `json:"id"`
		Size int64  `json:"size"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if !d.allowFile(w, r, d.FileUploads, d.AllFileUploads, sess.UserID) {
		return
	}
	link, err := d.Messaging.CreateFile(r.Context(), sess.UserID, chi.URLParam(r, "id"), body.ID, body.Size)
	if err != nil {
		d.fileProblem(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, r, http.StatusCreated, map[string]string{"url": link})
}

func (d Deps) getFileLink(w http.ResponseWriter, r *http.Request) {
	d.writeReadLink(w, r, func(userID string) (string, error) {
		return d.Messaging.FileLink(r.Context(), userID, chi.URLParam(r, "fileId"))
	})
}

func (d Deps) openHoloshot(w http.ResponseWriter, r *http.Request) {
	d.writeReadLink(w, r, func(userID string) (string, error) {
		return d.Messaging.OpenHoloshot(r.Context(), userID, chi.URLParam(r, "id"), chi.URLParam(r, "messageId"))
	})
}

func (d Deps) writeReadLink(w http.ResponseWriter, r *http.Request, read func(userID string) (string, error)) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if !d.allowFile(w, r, d.FileReads, d.AllFileReads, sess.UserID) {
		return
	}
	link, err := read(sess.UserID)
	if err != nil {
		d.fileProblem(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, r, http.StatusOK, map[string]string{"url": link})
}

func (d Deps) fileProblem(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, messaging.ErrFilesOff):
		d.writeProblem(w, r, http.StatusServiceUnavailable, "Photos and voice notes are not available right now.")
	case errors.Is(err, messaging.ErrFileSpace):
		d.writeProblem(w, r, http.StatusInsufficientStorage, "There is no space left for photos and voice notes. Older ones clear after 30 days.")
	case errors.Is(err, messaging.ErrNotFound):
		d.writeProblem(w, r, http.StatusNotFound, "Not found.")
	default:
		d.messagingProblem(w, r, err)
	}
}
