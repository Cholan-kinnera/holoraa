package httpapi

import (
	"context"
	"errors"
	"math"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
)

// registerMessagingRoutes adds the messaging endpoints under /v1.
func (d Deps) registerMessagingRoutes(v1 chi.Router) {
	origin := d.originCheck
	session := d.requireSession
	csrf := d.requireCSRF

	// Conversations.
	v1.With(session).Get("/conversations", d.listConversations)
	v1.With(origin, session, csrf).Post("/conversations/direct", d.getOrCreateDirectConversation)
	v1.With(session).Get("/conversations/{id}", d.getConversation)
	v1.With(origin, session, csrf).Post("/conversations/{id}/accept", d.acceptConversation)
	v1.With(origin, session, csrf).Post("/conversations/{id}/decline", d.declineConversation)

	// Messages.
	v1.With(session).Get("/conversations/{id}/messages", d.listMessages)
	v1.With(origin, session, csrf).Post("/conversations/{id}/messages", d.sendMessage)
	v1.With(origin, session, csrf).Post("/conversations/{id}/read", d.markConversationRead)
	v1.With(origin, session, csrf).Post("/conversations/{id}/delivered", d.markConversationDelivered)
	v1.With(origin, session, csrf).Post("/conversations/{id}/messages/{messageId}/delivered", d.markMessageDelivered)
	v1.With(origin, session, csrf).Delete("/conversations/{id}/messages/{messageId}", d.deleteMessage)
	v1.With(origin, session, csrf).Put("/conversations/{id}/temp", d.setTempChat)
	v1.With(origin, session, csrf).Put("/conversations/{id}/look", d.setChatLook)
	v1.With(origin, session, csrf).Put("/conversations/{id}/nickname", d.setNickname)
	v1.With(origin, session, csrf).Put("/conversations/{id}/preferences", d.setPreferences)
	v1.With(session).Get("/conversations/{id}/reactions", d.listReactions)
	v1.With(session).Get("/conversations/{id}/kept", d.listKept)
	v1.With(session).Get("/conversations/{id}/notices", d.listNotices)
	v1.With(origin, session, csrf).Put("/conversations/{id}/messages/{messageId}/keep", d.keepMessage)
	v1.With(origin, session, csrf).Delete("/conversations/{id}/messages/{messageId}/keep", d.unkeepMessage)
	v1.With(origin, session, csrf).Put("/conversations/{id}/messages/{messageId}/reaction", d.putReaction)
	v1.With(origin, session, csrf).Delete("/conversations/{id}/messages/{messageId}/reaction", d.deleteReaction)
	v1.With(session).Get("/conversations/{id}/devices", d.listConversationDevices)
	v1.With(origin, session, csrf).Put("/devices", d.publishDevice)
	v1.With(origin, session, csrf).Delete("/devices/{deviceId}", d.deleteDevice)

	// Blocking.
	v1.With(origin, session, csrf).Post("/users/{username}/block", d.blockUser)
	v1.With(origin, session, csrf).Delete("/users/{username}/block", d.unblockUser)

	v1.With(session).Get("/me/blocks", d.listBlocked)

	// Settings.
	v1.With(session).Get("/me/settings", d.getMySettings)
	v1.With(origin, session, csrf).Patch("/me/settings", d.updateMySettings)
}

// ---------- Conversations ----------

type createDirectReq struct {
	TargetUsername string `json:"targetUsername"`
}

func (d Deps) getOrCreateDirectConversation(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	var body createDirectReq
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}

	conv, created, err := d.Messaging.GetOrCreateDirectConversation(r.Context(), sess.UserID, body.TargetUsername)
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}

	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	if conv.Status == "accepted" && created && d.Hub != nil {
		d.Hub.SyncPresence(sess.UserID)
	}
	writeJSON(w, r, status, conv)
}

func (d Deps) listConversations(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	convs, err := d.Messaging.ListConversations(r.Context(), sess.UserID)
	if err != nil {
		d.Log.ErrorContext(r.Context(), "list conversations", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}

	type resp struct {
		Conversations []messaging.Conversation `json:"conversations"`
	}
	writeJSON(w, r, http.StatusOK, resp{Conversations: convs})
}

func (d Deps) getConversation(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	conv, err := d.Messaging.GetConversation(r.Context(), sess.UserID, chi.URLParam(r, "id"))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, conv)
}

func (d Deps) acceptConversation(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	conv, err := d.Messaging.AcceptConversation(r.Context(), sess.UserID, chi.URLParam(r, "id"))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	if d.Hub != nil {
		d.Hub.SyncPresence(sess.UserID)
	}
	writeJSON(w, r, http.StatusOK, conv)
}

func (d Deps) declineConversation(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	conv, err := d.Messaging.DeclineConversation(r.Context(), sess.UserID, chi.URLParam(r, "id"))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, conv)
}

// ---------- Messages ----------

type sendMessageReq struct {
	ClientMessageID string `json:"clientMessageId"`
	Content         string `json:"content"`
	Temporary       bool   `json:"temporary"`
	FileID          string `json:"fileId"`
	ViewOnce        bool   `json:"viewOnce"`
}

func (d Deps) sendMessage(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	if d.MessageLimiter != nil {
		allowed, retryAfter := d.MessageLimiter.Allow(sess.UserID)
		if !allowed {
			setRetryAfter(w, int64(math.Ceil(retryAfter.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many messages. Slow down.")
			return
		}
	}

	var body sendMessageReq
	if err := decodeJSONLimit(w, r, &body, maxSendBodyBytes); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if !messaging.IsEnvelope(body.Content) {
		d.writeProblem(w, r, http.StatusBadRequest, "Messages must be end-to-end encrypted.")
		return
	}

	msg, err := d.Messaging.SendFileMessage(r.Context(), sess.UserID, chi.URLParam(r, "id"), body.ClientMessageID, body.Content, body.FileID, body.Temporary, body.ViewOnce)
	if errors.Is(err, messaging.ErrFilesOff) {
		d.fileProblem(w, r, err)
		return
	}
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusCreated, msg)
}

func (d Deps) listMessages(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	before := r.URL.Query().Get("before")
	after := r.URL.Query().Get("after")
	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > 100 {
			d.writeProblem(w, r, http.StatusBadRequest, "limit must be an integer between 1 and 100.")
			return
		}
		limit = parsed
	}

	page, err := d.Messaging.ListMessages(r.Context(), sess.UserID, chi.URLParam(r, "id"), before, after, limit)
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, page)
}

// ---------- Read / Delivered ----------

type markReadReq struct {
	MessageID string `json:"messageId"`
}

func (d Deps) markConversationRead(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	var body markReadReq
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}

	if err := d.Messaging.MarkRead(r.Context(), sess.UserID, chi.URLParam(r, "id"), body.MessageID); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type markDeliveredReq struct {
	SequenceNum *int64 `json:"sequenceNum"`
}

func (d Deps) markConversationDelivered(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	var body markDeliveredReq
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if body.SequenceNum == nil {
		d.writeProblem(w, r, http.StatusBadRequest, "sequenceNum is required.")
		return
	}

	if err := d.Messaging.MarkDeliveredUpTo(r.Context(), sess.UserID, chi.URLParam(r, "id"), *body.SequenceNum); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) markMessageDelivered(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	if err := d.Messaging.MarkDelivered(r.Context(), sess.UserID, chi.URLParam(r, "id"), chi.URLParam(r, "messageId")); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) deleteMessage(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err := d.Messaging.DeleteMessage(r.Context(), sess.UserID, chi.URLParam(r, "id"), chi.URLParam(r, "messageId")); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- End-to-end encryption keys ----------

type publishDeviceReq struct {
	IdentityKey string `json:"identityKey"`
	EncKey      string `json:"encKey"`
	EncKeyID    int32  `json:"encKeyId"`
	EncKeySig   string `json:"encKeySig"`
}

type deviceResponse struct {
	Device messaging.Device `json:"device"`
}

type devicesResponse struct {
	Devices []messaging.Device `json:"devices"`
}

func (d Deps) publishDevice(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body publishDeviceReq
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	dev, err := d.Messaging.PublishDevice(r.Context(), sess.UserID, messaging.DeviceKeys(body))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, deviceResponse{Device: dev})
}

func (d Deps) deleteDevice(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err := d.Messaging.DeleteDevice(r.Context(), sess.UserID, chi.URLParam(r, "deviceId")); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) listConversationDevices(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	devs, err := d.Messaging.ConversationDevices(r.Context(), sess.UserID, chi.URLParam(r, "id"))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, devicesResponse{Devices: devs})
}

// ---------- Blocking ----------

func (d Deps) blockUser(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	if err := d.Messaging.BlockUser(r.Context(), sess.UserID, chi.URLParam(r, "username")); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	d.syncPresenceWith(r.Context(), sess.UserID, chi.URLParam(r, "username"))
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) unblockUser(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	if err := d.Messaging.UnblockUser(r.Context(), sess.UserID, chi.URLParam(r, "username")); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	d.syncPresenceWith(r.Context(), sess.UserID, chi.URLParam(r, "username"))
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) listBlocked(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	rows, err := d.Messaging.ListBlocked(r.Context(), sess.UserID)
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	users := make([]profile.UserSummary, 0, len(rows))
	for _, row := range rows {
		if row.Username == nil {
			continue
		}
		users = append(users, profile.UserSummary{
			ID: row.ID, Username: *row.Username, DisplayName: row.DisplayName, Bio: row.Bio, AvatarURL: row.AvatarUrl,
		})
	}
	writeJSON(w, r, http.StatusOK, searchUsersResponse{Users: users})
}

// syncPresenceWith refreshes what two people can see of each other after a
// block or unblock.
func (d Deps) syncPresenceWith(ctx context.Context, callerID, username string) {
	if d.Hub == nil {
		return
	}
	d.Hub.SyncPresence(callerID)
	other, err := d.Profiles.PublicWithRelationship(ctx, callerID, username)
	if err != nil {
		d.Log.ErrorContext(ctx, "sync presence", "error", err.Error())
		return
	}
	d.Hub.SyncPresence(other.ID)
}

// ---------- Kept messages ----------

func (d Deps) listKept(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	list, err := d.Messaging.Kept(r.Context(), sess.UserID, chi.URLParam(r, "id"))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string][]messaging.Message{"messages": list})
}

func (d Deps) listNotices(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	list, err := d.Messaging.Notices(r.Context(), sess.UserID, chi.URLParam(r, "id"))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string][]messaging.Notice{"notices": list})
}

func (d Deps) keepMessage(w http.ResponseWriter, r *http.Request) {
	d.setKept(w, r, d.Messaging.Keep)
}

func (d Deps) unkeepMessage(w http.ResponseWriter, r *http.Request) {
	d.setKept(w, r, d.Messaging.Unkeep)
}

func (d Deps) setKept(w http.ResponseWriter, r *http.Request, set func(ctx context.Context, callerID, convID, messageID string) error) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if err := set(r.Context(), sess.UserID, chi.URLParam(r, "id"), chi.URLParam(r, "messageId")); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- Reactions ----------

func (d Deps) listReactions(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	list, err := d.Messaging.Reactions(r.Context(), sess.UserID, chi.URLParam(r, "id"))
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string][]messaging.Reaction{"reactions": list})
}

func (d Deps) putReaction(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ClientReactionID string `json:"clientReactionId"`
		Content          string `json:"content"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	// Reactions are only ever stored encrypted.
	if !messaging.IsEnvelope(body.Content) {
		d.writeProblem(w, r, http.StatusBadRequest, "content must be an encrypted envelope.")
		return
	}
	d.setReaction(w, r, body.ClientReactionID, &body.Content)
}

func (d Deps) deleteReaction(w http.ResponseWriter, r *http.Request) {
	d.setReaction(w, r, "", nil)
}

func (d Deps) setReaction(w http.ResponseWriter, r *http.Request, clientReactionID string, content *string) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	if d.MessageLimiter != nil {
		if allowed, retry := d.MessageLimiter.Allow(sess.UserID); !allowed {
			setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many messages. Wait a moment.")
			return
		}
	}
	err := d.Messaging.SetReaction(r.Context(), sess.UserID, chi.URLParam(r, "id"), chi.URLParam(r, "messageId"), clientReactionID, content)
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) setTempChat(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if body.Enabled == nil {
		d.writeProblem(w, r, http.StatusBadRequest, "enabled must be true or false.")
		return
	}
	if d.MessageLimiter != nil {
		if allowed, retry := d.MessageLimiter.Allow(sess.UserID); !allowed {
			setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many changes. Wait a moment.")
			return
		}
	}
	if err := d.Messaging.SetTemporary(r.Context(), sess.UserID, chi.URLParam(r, "id"), *body.Enabled); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) setNickname(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		Nickname string `json:"nickname"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if d.MessageLimiter != nil {
		if allowed, retry := d.MessageLimiter.Allow(sess.UserID); !allowed {
			setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many changes. Wait a moment.")
			return
		}
	}
	if err := d.Messaging.SetNickname(r.Context(), sess.UserID, chi.URLParam(r, "id"), body.Nickname); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) setChatLook(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		Theme     string `json:"theme"`
		Wallpaper string `json:"wallpaper"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if d.MessageLimiter != nil {
		if allowed, retry := d.MessageLimiter.Allow(sess.UserID); !allowed {
			setRetryAfter(w, int64(math.Ceil(retry.Seconds())))
			d.writeProblem(w, r, http.StatusTooManyRequests, "Too many changes. Wait a moment.")
			return
		}
	}
	if err := d.Messaging.SetLook(r.Context(), sess.UserID, chi.URLParam(r, "id"), body.Theme, body.Wallpaper); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) setPreferences(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}
	var body struct {
		Pinned *bool `json:"pinned"`
		Muted  *bool `json:"muted"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if body.Pinned == nil && body.Muted == nil {
		d.writeProblem(w, r, http.StatusBadRequest, "Send pinned or muted.")
		return
	}
	if err := d.Messaging.SetPreferences(r.Context(), sess.UserID, chi.URLParam(r, "id"), body.Pinned, body.Muted); err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- Settings ----------

type updateSettingsReq struct {
	ReadReceiptsEnabled *bool `json:"readReceiptsEnabled"`
	ShowLastSeen        *bool `json:"showLastSeen"`
}

func (d Deps) getMySettings(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	settings, err := d.Messaging.GetSettings(r.Context(), sess.UserID)
	if err != nil {
		d.Log.ErrorContext(r.Context(), "get settings", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
		return
	}
	writeJSON(w, r, http.StatusOK, settings)
}

func (d Deps) updateMySettings(w http.ResponseWriter, r *http.Request) {
	sess, ok := sessionFrom(r.Context())
	if !ok {
		d.writeProblem(w, r, http.StatusUnauthorized, "Sign in to continue.")
		return
	}

	var body updateSettingsReq
	if err := decodeJSON(w, r, &body); err != nil {
		d.writeDecodeProblem(w, r, err)
		return
	}
	if body.ReadReceiptsEnabled == nil && body.ShowLastSeen == nil {
		d.writeProblem(w, r, http.StatusBadRequest, "Send readReceiptsEnabled or showLastSeen.")
		return
	}

	if body.ShowLastSeen != nil {
		if err := d.Messaging.SetShowLastSeen(r.Context(), sess.UserID, *body.ShowLastSeen); err != nil {
			d.messagingProblem(w, r, err)
			return
		}
		if d.Hub != nil {
			d.Hub.SyncPresence(sess.UserID)
		}
	}
	var settings messaging.UserSettings
	var err error
	if body.ReadReceiptsEnabled != nil {
		settings, err = d.Messaging.UpdateSettings(r.Context(), sess.UserID, *body.ReadReceiptsEnabled)
	} else {
		settings, err = d.Messaging.GetSettings(r.Context(), sess.UserID)
	}
	if err != nil {
		d.messagingProblem(w, r, err)
		return
	}
	writeJSON(w, r, http.StatusOK, settings)
}

// ---------- Error mapping ----------

// messagingProblem maps messaging service errors to RFC 9457 Problem Details.
func (d Deps) messagingProblem(w http.ResponseWriter, r *http.Request, err error) {
	var ve *messaging.ValidationError
	switch {
	case errors.As(err, &ve):
		d.writeProblem(w, r, http.StatusBadRequest, ve.Field+": "+ve.Reason+".")
	case errors.Is(err, messaging.ErrNotFound):
		d.writeProblem(w, r, http.StatusNotFound, "Conversation not found.")
	case errors.Is(err, messaging.ErrMessageNotFound):
		d.writeProblem(w, r, http.StatusNotFound, "Message not found.")
	case errors.Is(err, messaging.ErrUserNotFound):
		d.writeProblem(w, r, http.StatusNotFound, "User not found.")
	case errors.Is(err, messaging.ErrSelfConversation):
		d.writeProblem(w, r, http.StatusBadRequest, "You cannot start a conversation with yourself.")
	case errors.Is(err, messaging.ErrSelfBlock):
		d.writeProblem(w, r, http.StatusBadRequest, "You cannot block yourself.")
	case errors.Is(err, messaging.ErrStaleRoster):
		d.writeProblem(w, r, http.StatusConflict, "The group changed meanwhile. Load it again.")
	case errors.Is(err, messaging.ErrLastAdmin):
		d.writeProblem(w, r, http.StatusConflict, "Make someone else an admin first.")
	case errors.Is(err, messaging.ErrTooManyGroups):
		d.writeProblem(w, r, http.StatusConflict, "You are in as many groups as possible.")
	case errors.Is(err, messaging.ErrCannotAdd):
		d.writeProblem(w, r, http.StatusUnprocessableEntity, "Someone on the list can't be added.")
	// Every refusal shares one status and detail, so a client cannot tell a
	// block apart from a declined or pending request.
	case errors.Is(err, messaging.ErrBlocked),
		errors.Is(err, messaging.ErrForbidden),
		errors.Is(err, messaging.ErrPendingLimit),
		errors.Is(err, messaging.ErrPendingRecipient),
		errors.Is(err, messaging.ErrDeclined):
		d.writeProblem(w, r, http.StatusForbidden, "This action is not available.")
	case errors.Is(err, messaging.ErrInvalidCursor):
		d.writeProblem(w, r, http.StatusBadRequest, "The cursor message is invalid or does not belong to this conversation.")
	case errors.Is(err, messaging.ErrInvalidCursorCombo):
		d.writeProblem(w, r, http.StatusBadRequest, "Cannot specify both 'before' and 'after' cursors.")
	default:
		d.Log.ErrorContext(r.Context(), "messaging request failed", "error", err.Error())
		d.writeProblem(w, r, http.StatusInternalServerError, "An internal error occurred.")
	}
}
