package httpapi

import (
	"errors"
	"math"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/report"
)

// maxReportBodyBytes fits five messages of 4000 characters and the JSON around them.
const maxReportBodyBytes = 128 << 10

func (d Deps) registerReportRoutes(v1 chi.Router) {
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/users/{username}/report", d.createReport)
	v1.With(d.requireSession).Get("/reports", d.listReports)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/reports/{id}/resolve", d.resolveReport)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/reports/{id}/suspend", d.suspendReported(true))
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/reports/{id}/unsuspend", d.suspendReported(false))
}

func (d Deps) createReport(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		Reason   string          `json:"reason"`
		Note     string          `json:"note"`
		Messages []report.Picked `json:"messages"`
	}
	if err := decodeJSONLimit(w, r, &body, maxReportBodyBytes); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if allowed, retry := d.ReportLimiter.Allow(sess.UserID); !allowed {
		setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
		d.writeProblem(w, r, http.StatusTooManyRequests, "You have sent many reports today. Try again tomorrow.")
		return
	}
	if err := d.Reports.Create(r.Context(), sess.UserID, chi.URLParam(r, "username"), body.Reason, body.Note, body.Messages); err != nil {
		d.reportProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) listReports(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	reports, err := d.Reports.List(r.Context(), sess.UserID)
	if err != nil {
		d.reportProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string][]report.Report{"reports": reports})
}

func (d Deps) resolveReport(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err := d.Reports.Resolve(r.Context(), sess.UserID, chi.URLParam(r, "id")); err != nil {
		d.reportProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) suspendReported(suspend bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess, ok := sessionFrom(r.Context())
		if !ok {
			d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
			return
		}
		ended, err := d.Reports.Suspend(r.Context(), sess.UserID, chi.URLParam(r, "id"), suspend)
		if errors.Is(err, report.ErrSelf) {
			d.writeProblem(w, r, http.StatusBadRequest, "You cannot suspend yourself.")
			return
		}
		if err != nil {
			d.reportProblem(w, r, err)
			return
		}
		if d.Hub != nil {
			for _, id := range ended {
				d.Hub.CloseSession(id, realtime.StatusSessionEnded, "session ended")
			}
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func (d Deps) reportProblem(w http.ResponseWriter, r *http.Request, err error) {
	var invalid *report.InvalidError
	switch {
	case errors.As(err, &invalid):
		d.writeProblem(w, r, http.StatusBadRequest, invalid.Reason)
	case errors.Is(err, report.ErrSelf):
		d.writeProblem(w, r, http.StatusBadRequest, "You cannot report yourself.")
	case errors.Is(err, report.ErrNotFound):
		// The same answer as for a route that does not exist.
		d.writeProblem(w, r, http.StatusNotFound, "No route matches this request.")
	default:
		d.Log.ErrorContext(r.Context(), "report request failed", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
	}
}
