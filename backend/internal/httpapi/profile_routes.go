package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"math"
	"mime"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
)

// registerProfileRoutes adds the profile endpoints under /v1. Every route needs
// a session. Writes also need Origin and CSRF checks.
func (d Deps) registerProfileRoutes(v1 chi.Router) {
	v1.With(d.requireSession).Get("/me", d.getMe)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Patch("/me", d.patchMe)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Delete("/me", d.deleteMe)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Put("/me/avatar", d.putAvatar)
	v1.With(d.requireSession).Get("/avatars/{id}", d.getAvatar)
	v1.With(d.requireSession).Get("/notifications", d.listNotifications)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/notifications/seen", d.seenNotifications)
	v1.With(d.requireSession).Get("/notes", d.listNotes)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Put("/me/note", d.putNote)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Delete("/me/note", d.deleteNote)
	v1.With(d.requireSession).Get("/users", d.searchUsers)
	v1.With(d.requireSession).Get("/users/{username}", d.getPublicProfile)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Post("/users/{username}/follow", d.followUser)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Delete("/users/{username}/follow", d.unfollowUser)
	v1.With(d.requireSession).Get("/me/people", d.listFollowPeople)
	v1.With(d.originCheck, d.requireSession, d.requireCSRF).Delete("/me/followers/{username}", d.removeFollower)
}

type meResponse struct {
	User userBody `json:"user"`
}

func (d Deps) getMe(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	me, err := d.Profiles.Me(r.Context(), sess.UserID)
	if err != nil {
		d.Log.ErrorContext(r.Context(), "read own profile", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	writeJSON(w, r, http.StatusOK, meResponse{User: toUserBody(me)})
}

// patchBody lists the fields a caller may change. Unknown fields are rejected.
// A raw message distinguishes an absent field from an explicit null.
type patchBody struct {
	Username    json.RawMessage `json:"username"`
	DisplayName json.RawMessage `json:"displayName"`
	Bio         json.RawMessage `json:"bio"`
	AvatarURL   json.RawMessage `json:"avatarUrl"`
}

// toField converts one raw JSON value. Absent is not present, null clears, and
// anything else must be a string.
func toField(raw json.RawMessage) (profile.Field, bool) {
	if raw == nil {
		return profile.Field{}, true
	}
	if string(raw) == "null" {
		return profile.Field{Present: true, Null: true}, true
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return profile.Field{}, false
	}
	return profile.Field{Present: true, Value: s}, true
}

func (d Deps) patchMe(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body patchBody
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}

	var patch profile.Patch
	var valid bool
	if patch.Username, valid = toField(body.Username); !valid {
		d.writeProblem(w, r, http.StatusBadRequest, "username must be a string or null.")
		return
	}
	if patch.DisplayName, valid = toField(body.DisplayName); !valid {
		d.writeProblem(w, r, http.StatusBadRequest, "displayName must be a string or null.")
		return
	}
	if patch.Bio, valid = toField(body.Bio); !valid {
		d.writeProblem(w, r, http.StatusBadRequest, "bio must be a string or null.")
		return
	}
	if patch.AvatarURL, valid = toField(body.AvatarURL); !valid {
		d.writeProblem(w, r, http.StatusBadRequest, "avatarUrl must be a string or null.")
		return
	}

	// The user ID comes from the verified session, never from the request.
	me, err := d.Profiles.Update(r.Context(), sess.UserID, patch)
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, meResponse{User: toUserBody(me)})
}

func (d Deps) putAvatar(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if allowed, retryAfter := d.AvatarLimiter.Allow(sess.UserID); !allowed {
		setRetryAfter(w, int64(math.Ceil(retryAfter.Seconds())))
		d.writeProblem(w, r, http.StatusTooManyRequests, "Too many uploads. Try again later.")
		return
	}
	if mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mediaType != "image/jpeg" {
		d.writeProblem(w, r, http.StatusUnsupportedMediaType, "Content type must be image/jpeg.")
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, profile.MaxAvatarUpload))
	if err != nil {
		d.writeProblem(w, r, http.StatusRequestEntityTooLarge, "The image is too large.")
		return
	}
	me, err := d.Profiles.SetAvatar(r.Context(), sess.UserID, raw)
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, meResponse{User: toUserBody(me)})
}

var avatarID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// getAvatar serves an uploaded picture to signed-in users only.
func (d Deps) getAvatar(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var img []byte
	err := profile.ErrNotFound
	if avatarID.MatchString(id) {
		img, err = d.Profiles.Avatar(r.Context(), id)
	}
	if errors.Is(err, profile.ErrNotFound) {
		d.writeProblem(w, r, http.StatusNotFound, "No picture has this id.")
		return
	}
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	// A new upload gets a new id, so this one never changes.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	if _, err := w.Write(img); err != nil {
		d.Log.DebugContext(r.Context(), "write avatar", "error", err.Error())
	}
}

func (d Deps) listNotes(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	notes, err := d.Profiles.Notes(r.Context(), sess.UserID)
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string][]profile.Note{"notes": notes})
}

func (d Deps) putNote(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		Body string `json:"body"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	note, valid := profile.CleanNote(body.Body)
	if !valid {
		d.writeProblem(w, r, http.StatusBadRequest, "A note is 1 to 60 characters on one line.")
		return
	}
	if d.MessageLimiter != nil {
		if allowed, retry := d.MessageLimiter.Allow(sess.UserID); !allowed {
			setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many changes. Wait a moment.")
			return
		}
	}
	if err := d.Profiles.SetNote(r.Context(), sess.UserID, note); err != nil {
		d.profileProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) deleteNote(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err := d.Profiles.DeleteNote(r.Context(), sess.UserID); err != nil {
		d.profileProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type notificationsResponse struct {
	Notifications []profile.Notification `json:"notifications"`
}

func (d Deps) listNotifications(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	items, err := d.Profiles.Notifications(r.Context(), sess.UserID)
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, notificationsResponse{Notifications: items})
}

func (d Deps) seenNotifications(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		Through time.Time `json:"through"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if body.Through.IsZero() {
		d.writeProblem(w, r, http.StatusBadRequest, "through is required.")
		return
	}
	if err := d.Profiles.MarkNotificationsSeen(r.Context(), sess.UserID, body.Through); err != nil {
		d.profileProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type publicProfileBody struct {
	ID          string  `json:"id"`
	Username    string  `json:"username"`
	DisplayName *string `json:"displayName"`
	Bio         *string `json:"bio"`
	AvatarURL   *string `json:"avatarUrl"`
	IsFollowing bool    `json:"isFollowing"`
	Followers   int64   `json:"followersCount"`
	Following   int64   `json:"followingCount"`
}

func (d Deps) getPublicProfile(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	p, err := d.Profiles.PublicWithRelationship(r.Context(), sess.UserID, chi.URLParam(r, "username"))
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, publicProfileBody{
		ID:          p.ID,
		Username:    p.Username,
		DisplayName: p.DisplayName,
		Bio:         p.Bio,
		AvatarURL:   p.AvatarURL,
		IsFollowing: p.IsFollowing,
		Followers:   int64(p.FollowersCount),
		Following:   int64(p.FollowingCount),
	})
}

type searchUsersResponse struct {
	Users []profile.UserSummary `json:"users"`
}

func (d Deps) searchUsers(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	if d.SearchLimiter != nil {
		allowed, retryAfter := d.SearchLimiter.Allow(sess.ID)
		if !allowed {
			setRetryAfter(w, int64(math.Ceil(retryAfter.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many search requests. Try again later.")
			return
		}
	}

	rawQ := r.URL.Query().Get("q")
	q := strings.TrimSpace(rawQ)
	if utf8.RuneCountInString(q) > 100 {
		d.writeProblem(w, r, http.StatusBadRequest, "q must be at most 100 characters.")
		return
	}

	limit := 10
	if rawLimit := r.URL.Query().Get("limit"); rawLimit != "" {
		parsedLimit, err := strconv.Atoi(rawLimit)
		if err != nil || parsedLimit < 1 || parsedLimit > 20 {
			d.writeProblem(w, r, http.StatusBadRequest, "limit must be an integer between 1 and 20.")
			return
		}
		limit = parsedLimit
	}

	if q == "" {
		writeJSON(w, r, http.StatusOK, searchUsersResponse{Users: []profile.UserSummary{}})
		return
	}

	users, err := d.Profiles.Search(r.Context(), sess.UserID, q, limit)
	if err != nil {
		d.Log.ErrorContext(r.Context(), "search users failed", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}

	writeJSON(w, r, http.StatusOK, searchUsersResponse{Users: users})
}

func (d Deps) followUser(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	if d.FollowLimiter != nil {
		allowed, retryAfter := d.FollowLimiter.Allow(sess.ID)
		if !allowed {
			setRetryAfter(w, int64(math.Ceil(retryAfter.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many follow requests. Try again later.")
			return
		}
	}

	targetUsername := chi.URLParam(r, "username")
	err := d.Profiles.Follow(r.Context(), sess.UserID, targetUsername)
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) unfollowUser(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	if d.FollowLimiter != nil {
		allowed, retryAfter := d.FollowLimiter.Allow(sess.ID)
		if !allowed {
			setRetryAfter(w, int64(math.Ceil(retryAfter.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many follow requests. Try again later.")
			return
		}
	}

	targetUsername := chi.URLParam(r, "username")
	err := d.Profiles.Unfollow(r.Context(), sess.UserID, targetUsername)
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) listFollowPeople(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	people, err := d.Profiles.FollowPeople(r.Context(), sess.UserID)
	if err != nil {
		d.profileProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"people": people})
}

func (d Deps) removeFollower(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if d.FollowLimiter != nil {
		if allowed, retryAfter := d.FollowLimiter.Allow(sess.ID); !allowed {
			setRetryAfter(w, int64(math.Ceil(retryAfter.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many follow requests. Try again later.")
			return
		}
	}
	if err := d.Profiles.RemoveFollower(r.Context(), sess.UserID, chi.URLParam(r, "username")); err != nil {
		d.profileProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// profileProblem maps profile errors to Problem Details. Validation details
// name the field and rule, never the submitted value.
func (d Deps) profileProblem(w http.ResponseWriter, r *http.Request, err error) {
	var ve *profile.ValidationError
	switch {
	case errors.As(err, &ve):
		d.writeProblem(w, r, http.StatusBadRequest, ve.Field+": "+ve.Reason+".")
	case errors.Is(err, profile.ErrUsernameTaken):
		d.writeProblem(w, r, http.StatusConflict, "That username is already taken.")
	case errors.Is(err, profile.ErrCannotFollowSelf):
		d.writeProblem(w, r, http.StatusBadRequest, "You cannot follow yourself.")
	case errors.Is(err, profile.ErrNotFound):
		d.writeProblem(w, r, http.StatusNotFound, "No profile has this username.")
	default:
		d.Log.ErrorContext(r.Context(), "profile request failed", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
	}
}
