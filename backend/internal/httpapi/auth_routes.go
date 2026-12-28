package httpapi

import (
	"context"
	"crypto/subtle"
	"errors"
	"math"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/auth"
	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
)

// Security holds the cookie, origin, and trusted-proxy settings the auth routes need.
type Security struct {
	CookieName     string
	CookieSecure   bool
	AllowedOrigins []string
	TrustedProxies []netip.Prefix
	// ClientIPSecret, when set, lets the web server pass on the browser's address
	// in ClientIPHeader, proven by the same secret in ClientIPSecretHeader (D11).
	ClientIPSecret []byte
}

// Headers the web server sets so per-IP limits see each browser, not the web server.
const (
	ClientIPHeader       = "X-Holoraa-Client-Ip"
	ClientIPSecretHeader = "X-Holoraa-Client-Ip-Secret"
)

// ClientIP returns the key per-IP limits count against: the client's IPv4
// address, or its IPv6 /64, because one subscriber usually holds a whole /64
// and could otherwise rotate addresses to dodge the limits.
func (s Security) ClientIP(r *http.Request) string {
	return limitKey(s.clientAddr(r))
}

func limitKey(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	addr = addr.Unmap()
	if !addr.Is6() {
		return addr.String()
	}
	prefix, err := addr.Prefix(64)
	if err != nil {
		return ip
	}
	return prefix.String()
}

// clientAddr returns the client IP address for the request.
//
// When Security.TrustedProxies is empty (the default), forwarded headers are never
// read and the connection's direct RemoteAddr host is returned (fail-closed, D11).
//
// When Security.TrustedProxies is configured, and the direct peer address (RemoteAddr)
// is in a trusted proxy CIDR subnet, the X-Forwarded-For header is evaluated using a
// right-to-left walk to identify the first untrusted upstream IP. This prevents spoofed
// client IPs while supporting multi-hop proxy chains (e.g. Next.js, reverse proxy, or CDN).
func (s Security) clientAddr(r *http.Request) string {
	if ip, ok := s.forwardedClientIP(r); ok {
		return ip
	}

	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	directAddr, err := netip.ParseAddr(host)
	if err != nil {
		return "unknown"
	}

	if len(s.TrustedProxies) == 0 || !s.isTrusted(directAddr) {
		return directAddr.String()
	}

	// Direct connection is from a trusted proxy: inspect X-Forwarded-For right-to-left.
	rawHeaders := r.Header.Values("X-Forwarded-For")
	if len(rawHeaders) == 0 {
		return directAddr.String()
	}

	var ips []string
	for _, raw := range rawHeaders {
		for _, part := range strings.Split(raw, ",") {
			trimmed := strings.TrimSpace(part)
			if trimmed != "" {
				ips = append(ips, trimmed)
			}
		}
	}

	if len(ips) == 0 {
		return directAddr.String()
	}

	// Bounded walk: inspect at most 20 entries to protect against oversized headers.
	const maxHops = 20
	if len(ips) > maxHops {
		ips = ips[len(ips)-maxHops:]
	}

	current := directAddr
	for i := len(ips) - 1; i >= 0; i-- {
		token := ips[i]
		if h, _, err := net.SplitHostPort(token); err == nil {
			token = h
		}
		addr, err := netip.ParseAddr(token)
		if err != nil {
			// Malformed IP encountered in header: stop trusting further left.
			break
		}
		current = addr
		if !s.isTrusted(addr) {
			// Found the first untrusted upstream hop.
			return addr.String()
		}
	}
	return current.String()
}

// forwardedClientIP returns the address the web server passed on. It applies only
// when a secret is configured and the request proves it; otherwise ClientIP falls
// back to the connection's own address.
func (s Security) forwardedClientIP(r *http.Request) (string, bool) {
	if len(s.ClientIPSecret) == 0 {
		return "", false
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get(ClientIPSecretHeader)), s.ClientIPSecret) != 1 {
		return "", false
	}
	addr, err := netip.ParseAddr(strings.TrimSpace(r.Header.Get(ClientIPHeader)))
	if err != nil {
		return "", false
	}
	return addr.WithZone("").Unmap().String(), true
}

func (s Security) isTrusted(addr netip.Addr) bool {
	addr = addr.Unmap()
	for _, prefix := range s.TrustedProxies {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

// CSRFHeader carries the CSRF token on state-changing, session-authenticated requests.
const CSRFHeader = "X-CSRF-Token"

type sessionCtxKey struct{}

// sessionFrom returns the session attached by requireSession.
func sessionFrom(ctx context.Context) (auth.Session, bool) {
	s, ok := ctx.Value(sessionCtxKey{}).(auth.Session)
	return s, ok
}

// originCheck rejects state-changing requests whose Origin is missing or not
// on the allowlist. This is the first CSRF control (ADR 0009).
func (d Deps) originCheck(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "" || !slices.Contains(d.Security.AllowedOrigins, origin) {
			d.writeProblem(w, r, http.StatusForbidden, "The request origin is not allowed.")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// requireSession resolves the session cookie. Any failure is 401, with no
// detail about why.
func (d Deps) requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(d.Security.CookieName)
		if err != nil {
			d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
			return
		}
		sess, err := d.Auth.ValidateSession(r.Context(), cookie.Value)
		if errors.Is(err, auth.ErrUnauthenticated) {
			d.clearSessionCookie(w)
			d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
			return
		}
		if err != nil {
			// A database fault is not an invalid session. The cookie is kept, so a
			// transient outage does not sign the user out.
			d.Log.ErrorContext(r.Context(), "validate session", "error", err.Error())
			d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), sessionCtxKey{}, sess)))
	})
}

// requireCSRF checks the X-CSRF-Token header against the session. It runs after requireSession.
func (d Deps) requireCSRF(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sess, ok := sessionFrom(r.Context())
		if !ok || !d.Auth.ValidCSRF(sess.ID, r.Header.Get(CSRFHeader)) {
			d.writeProblem(w, r, http.StatusForbidden, "The CSRF token is missing or invalid.")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// registerAuthRoutes adds the sign-in and session endpoints under /v1.
func (d Deps) registerAuthRoutes(v1 chi.Router) {
	origin := d.originCheck
	session := d.requireSession
	csrf := d.requireCSRF

	v1.With(origin).Post("/auth/otp", d.sendCode)
	v1.With(origin).Post("/auth/otp/verify", d.verifyCode)
	v1.With(origin).Post("/auth/password/sign-in", d.signInWithPassword)
	v1.With(origin, session, csrf).Put("/me/password", d.setPassword)
	v1.With(session).Get("/auth/session", d.currentSession)
	v1.With(origin, session, csrf).Post("/auth/logout", d.logout)
}

type sendCodeRequest struct {
	Email string `json:"email"`
}

type sendCodeResponse struct {
	ChallengeID string `json:"challengeId"`
}

func (d Deps) clientIP(r *http.Request) string {
	return d.Security.ClientIP(r)
}

func (d Deps) sendCode(w http.ResponseWriter, r *http.Request) {
	var body sendCodeRequest
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	id, err := d.Auth.SendCode(r.Context(), body.Email, d.clientIP(r))
	if err != nil {
		d.authProblem(w, r, err, "send code")
		return
	}
	writeJSON(w, r, http.StatusAccepted, sendCodeResponse{ChallengeID: id})
}

type verifyRequest struct {
	ChallengeID string `json:"challengeId"`
	Code        string `json:"code"`
}

type verifyResponse struct {
	User userBody `json:"user"`
}

func (d Deps) verifyCode(w http.ResponseWriter, r *http.Request) {
	var body verifyRequest
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	res, err := d.Auth.VerifyCode(r.Context(), body.ChallengeID, body.Code, d.clientIP(r), d.presentedToken(r))
	if err != nil {
		d.authProblem(w, r, err, "verify code")
		return
	}
	d.signedIn(w, r, res)
}

type passwordSignInRequest struct {
	Identifier string `json:"identifier"`
	Password   string `json:"password"`
}

func (d Deps) signInWithPassword(w http.ResponseWriter, r *http.Request) {
	var body passwordSignInRequest
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	res, err := d.Auth.SignInWithPassword(r.Context(), body.Identifier, body.Password, d.clientIP(r), d.presentedToken(r))
	if err != nil {
		d.authProblem(w, r, err, "password sign-in")
		return
	}
	d.signedIn(w, r, res)
}

type setPasswordRequest struct {
	Password        string `json:"password"`
	CurrentPassword string `json:"currentPassword"`
}

func (d Deps) setPassword(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body setPasswordRequest
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	revoked, err := d.Auth.SetPassword(r.Context(), sess, body.Password, body.CurrentPassword, d.clientIP(r))
	if err != nil {
		d.authProblem(w, r, err, "set password")
		return
	}
	if d.Hub != nil {
		for _, id := range revoked {
			d.Hub.CloseSession(id, realtime.StatusSessionEnded, "session ended")
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// presentedToken is the session the request carried; sign-in rotates it.
func (d Deps) presentedToken(r *http.Request) string {
	if c, err := r.Cookie(d.Security.CookieName); err == nil {
		return c.Value
	}
	return ""
}

// signedIn answers a successful sign-in of either kind.
func (d Deps) signedIn(w http.ResponseWriter, r *http.Request, res auth.VerifyResult) {
	if res.RevokedSessionID != "" && d.Hub != nil {
		d.Hub.CloseSession(res.RevokedSessionID, realtime.StatusSessionEnded, "session ended")
	}
	d.setSessionCookie(w, res.Token)

	me, err := d.Profiles.Me(r.Context(), res.UserID)
	if err != nil {
		d.Log.ErrorContext(r.Context(), "read profile after sign-in", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	writeJSON(w, r, http.StatusOK, verifyResponse{User: toUserBody(me)})
}

type currentSessionResponse struct {
	User           userBody `json:"user"`
	CSRFToken      string   `json:"csrfToken"`
	HasPassword    bool     `json:"hasPassword"`
	CanSetPassword bool     `json:"canSetPassword"`
}

func (d Deps) currentSession(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	me, err := d.Profiles.Me(r.Context(), sess.UserID)
	if err != nil {
		d.Log.ErrorContext(r.Context(), "read profile for session", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	hasPassword, canSet, err := d.Auth.PasswordState(r.Context(), sess)
	if err != nil {
		d.Log.ErrorContext(r.Context(), "read password state", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	writeJSON(w, r, http.StatusOK, currentSessionResponse{
		User:           toUserBody(me),
		CSRFToken:      d.Auth.CSRFToken(sess.ID),
		HasPassword:    hasPassword,
		CanSetPassword: canSet,
	})
}

func (d Deps) logout(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err := d.Auth.RevokeSession(r.Context(), sess.ID); err != nil {
		d.Log.ErrorContext(r.Context(), "revoke session", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	if d.Hub != nil {
		d.Hub.CloseSession(sess.ID, realtime.StatusSessionEnded, "session ended")
	}
	d.clearSessionCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

type deleteMeBody struct {
	ConfirmUsername string `json:"confirmUsername"`
}

// deleteMe permanently deletes the caller's account, then ends every session
// and live socket the account had.
func (d Deps) deleteMe(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body deleteMeBody
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if len(body.ConfirmUsername) > 64 {
		d.writeProblem(w, r, http.StatusBadRequest, "Type your username to confirm.")
		return
	}
	sessionIDs, err := d.Auth.DeleteAccount(r.Context(), sess.UserID, body.ConfirmUsername)
	switch {
	case errors.Is(err, auth.ErrConfirmMismatch):
		d.writeProblem(w, r, http.StatusBadRequest, "Type your username to confirm.")
		return
	case errors.Is(err, auth.ErrUnauthenticated):
		d.clearSessionCookie(w)
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	case err != nil:
		d.Log.ErrorContext(r.Context(), "delete account", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	if d.Hub != nil {
		for _, id := range sessionIDs {
			d.Hub.CloseSession(id, realtime.StatusSessionEnded, "account deleted")
		}
	}
	d.clearSessionCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

// authProblem maps a service error to one generic response. Unknown errors are
// logged without their text reaching the client.
func (d Deps) authProblem(w http.ResponseWriter, r *http.Request, err error, op string) {
	var rl *auth.RateLimitError
	switch {
	case errors.Is(err, auth.ErrMalformed):
		d.writeProblem(w, r, http.StatusBadRequest, "The request is not valid.")
	case errors.Is(err, auth.ErrInvalidCode):
		d.writeProblem(w, r, http.StatusUnauthorized, "The code is invalid or has expired.")
	case errors.Is(err, auth.ErrSuspended):
		d.writeProblem(w, r, http.StatusLocked, "This account is suspended.")
	case errors.Is(err, auth.ErrBadCredentials):
		d.writeProblem(w, r, http.StatusUnauthorized, "The username, email or password is wrong.")
	case errors.Is(err, auth.ErrPasswordRejected):
		d.writeProblem(w, r, http.StatusBadRequest, "Use 10 to 128 characters that are not your username or email.")
	case errors.Is(err, auth.ErrCodeRequired):
		d.writeProblem(w, r, http.StatusForbidden, "Sign in with an email code again to set a password.")
	case errors.Is(err, auth.ErrWrongPassword):
		d.writeProblem(w, r, http.StatusForbidden, "The current password is wrong.")
	case errors.Is(err, auth.ErrUnauthenticated):
		d.clearSessionCookie(w)
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
	case errors.Is(err, auth.ErrSendFailed):
		d.writeProblem(w, r, http.StatusServiceUnavailable, "The code could not be sent. Try again shortly.")
	case errors.As(err, &rl):
		setRetryAfter(w, int64(math.Ceil(rl.RetryAfter.Seconds())))
		d.writeProblem(w, r, http.StatusTooManyRequests, "Too many requests. Try again later.")
	default:
		d.Log.ErrorContext(r.Context(), op+" failed", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
	}
}

// writeDecodeProblem answers a body that could not be read.
func (d Deps) writeDecodeProblem(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, errUnsupportedMedia) {
		d.writeProblem(w, r, http.StatusUnsupportedMediaType, "The request must be JSON (application/json).")
		return
	}
	d.writeProblem(w, r, http.StatusBadRequest, "The request body is not valid for this endpoint.")
}

// writeProblem and the cookie helpers keep routing code short.
func (d Deps) writeProblem(w http.ResponseWriter, r *http.Request, status int, detail string) {
	writeProblem(w, r, d.Log, status, detail)
}

func (d Deps) setSessionCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     d.Security.CookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   d.Security.CookieSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(auth.SessionAbsoluteTTL.Seconds()),
	})
}

func (d Deps) clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     d.Security.CookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   d.Security.CookieSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

// userBody is the caller's own profile as sent to clients.
type userBody struct {
	ID              string  `json:"id"`
	Email           string  `json:"email"`
	Username        *string `json:"username"`
	DisplayName     *string `json:"displayName"`
	Bio             *string `json:"bio"`
	AvatarURL       *string `json:"avatarUrl"`
	ProfileComplete bool    `json:"profileComplete"`
}

func toUserBody(m profile.Me) userBody {
	return userBody{
		ID:              m.ID,
		Email:           m.Email,
		Username:        m.Username,
		DisplayName:     m.DisplayName,
		Bio:             m.Bio,
		AvatarURL:       m.AvatarURL,
		ProfileComplete: m.Complete(),
	}
}
