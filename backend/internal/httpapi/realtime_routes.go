package httpapi

import (
	"errors"
	"log/slog"
	"math"
	"net/http"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
)

// registerRealtimeRoutes adds WebSocket ticket issuance and upgrade endpoints under /v1.
func (d Deps) registerRealtimeRoutes(v1 chi.Router) {
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/realtime/ticket", d.issueRealtimeTicket)
	v1.With(d.originCheck).Get("/realtime/ws", d.upgradeWebSocket)
}

type realtimeTicketResponse struct {
	Ticket    string `json:"ticket"`
	ExpiresIn int    `json:"expiresIn"`
}

func (d Deps) issueRealtimeTicket(w http.ResponseWriter, r *http.Request) {
	obs, rid := d.Hub.Observer(), requestIDFrom(r)
	sess, ok := sessionFrom(r.Context())
	if !ok {
		obs.Event(r.Context(), slog.LevelWarn, "ticket.issue", "rejected", "no_session", "request_id", rid)
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	if d.TicketLimiter != nil {
		allowed, retryAfter := d.TicketLimiter.Allow(sess.ID)
		if !allowed {
			secs := int64(math.Ceil(retryAfter.Seconds()))
			obs.Event(r.Context(), slog.LevelWarn, "ticket.issue", "rate_limited", "", "request_id", rid, "status", http.StatusTooManyRequests, "retry_after_seconds", secs)
			setRetryAfter(w, secs)
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many ticket requests. Try again later.")
			return
		}
	}

	ticket, expiresIn, err := d.Tickets.Issue(r.Context(), sess.UserID, sess.ID)
	if errors.Is(err, realtime.ErrInvalidTicket) {
		obs.Event(r.Context(), slog.LevelWarn, "ticket.issue", "rejected", "session_invalid", "request_id", rid, "status", http.StatusUnauthorized)
		d.clearSessionCookie(w)
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err != nil {
		obs.Event(r.Context(), slog.LevelError, "ticket.issue", "error", "internal", "request_id", rid, "status", http.StatusInternalServerError, "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}

	obs.Event(r.Context(), slog.LevelInfo, "ticket.issue", "issued", "", "request_id", rid, "expires_in", expiresIn)
	writeJSON(w, r, http.StatusCreated, realtimeTicketResponse{
		Ticket:    ticket,
		ExpiresIn: expiresIn,
	})
}

func (d Deps) upgradeWebSocket(w http.ResponseWriter, r *http.Request) {
	obs, rid := d.Hub.Observer(), requestIDFrom(r)
	if d.WSUpgradeLimiter != nil {
		allowed, retryAfter := d.WSUpgradeLimiter.Allow(d.Security.ClientIP(r))
		if !allowed {
			secs := int64(math.Ceil(retryAfter.Seconds()))
			obs.Event(r.Context(), slog.LevelWarn, "ws.upgrade", "rate_limited", "", "request_id", rid, "status", http.StatusTooManyRequests, "retry_after_seconds", secs)
			setRetryAfter(w, secs)
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many WebSocket connection attempts. Try again later.")
			return
		}
	}

	// Authenticate strictly via single-use ticket. Never accept session cookies or
	// session query parameters as WebSocket authentication credentials.
	rawTicket, hasSessionQuery := realtime.ExtractTicket(r)
	if hasSessionQuery || rawTicket == "" {
		reason := "ticket_missing"
		if hasSessionQuery {
			reason = "credential_in_query"
		}
		obs.Event(r.Context(), slog.LevelWarn, "ws.upgrade", "rejected", reason, "request_id", rid, "status", http.StatusUnauthorized)
		d.writeProblem(w, r, http.StatusUnauthorized, "A valid single-use realtime ticket is required.")
		return
	}

	grant, err := d.Tickets.Consume(r.Context(), rawTicket)
	if errors.Is(err, realtime.ErrInvalidTicket) {
		// Unknown, expired and already-used tickets are deliberately indistinguishable.
		obs.Event(r.Context(), slog.LevelWarn, "ticket.consume", "rejected", "invalid_expired_or_used", "request_id", rid, "status", http.StatusUnauthorized)
		d.writeProblem(w, r, http.StatusUnauthorized, "Invalid or expired realtime ticket.")
		return
	}
	if err != nil {
		obs.Event(r.Context(), slog.LevelError, "ticket.consume", "error", "internal", "request_id", rid, "status", http.StatusInternalServerError, "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols:   []string{realtime.SubprotocolBase},
		OriginPatterns: d.Security.AllowedOrigins,
	})
	if err != nil {
		// websocket.Accept writes the error HTTP status if the handshake failed.
		return
	}

	d.Hub.ServeConn(r.Context(), grant.UserID, grant.SessionID, conn)
}
