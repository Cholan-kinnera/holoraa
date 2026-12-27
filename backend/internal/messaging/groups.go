package messaging

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// Groups (ADR 0016). An admin's device signs every member list. The server
// checks the same rules the phones do, but the phones don't rely on it.

const (
	// MaxGroupPeople counts everyone on the signed list.
	MaxGroupPeople = 12
	// maxGroupsPerPerson and maxInvitations bound the list each sign-in loads.
	// They are apart, so invitations can't use up someone's own groups.
	maxGroupsPerPerson = 100
	maxInvitations     = 50
	maxRosterChars     = 4096
	rosterSigContext   = "holoraa/group/v1/roster/"
	groupType          = "group"
	roleAdmin          = "admin"
	roleMember         = "member"
	stateActive        = "active"
	stateInvited       = "invited"
)

var (
	// ErrStaleRoster means the list doesn't follow the newest one.
	ErrStaleRoster = errors.New("the member list has changed")
	// ErrLastAdmin means others would be left without an admin.
	ErrLastAdmin = errors.New("name another admin first")
	// ErrCannotAdd covers a missing account and a block alike.
	ErrCannotAdd = errors.New("this person cannot be added")
	// ErrTooManyGroups means the caller is in as many groups as allowed.
	ErrTooManyGroups = errors.New("too many groups")
)

// Str is a pair column's value; a group has none.
func Str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// SignedRoster is a member list exactly as an admin's device signed it.
type SignedRoster struct {
	Body        string `json:"body"`
	Signature   string `json:"signature"`
	IdentityKey string `json:"identityKey"`
}

// GroupCard is the encrypted name and picture.
type GroupCard struct {
	SenderID string `json:"senderId"`
	ClientID string `json:"clientId"`
	Content  string `json:"content"`
}

// GroupPerson is a member, or someone invited, as others in the group see them.
type GroupPerson struct {
	ID          string  `json:"id"`
	Username    string  `json:"username"`
	DisplayName *string `json:"displayName"`
	AvatarURL   *string `json:"avatarUrl"`
	Role        string  `json:"role"`
	State       string  `json:"state"`
	// Read up to ReadSequence, which says nothing about messages up to ReadBaseline.
	ReadSequence int64 `json:"readSequence"`
	ReadBaseline int64 `json:"readBaseline"`
}

// Group is a group as the caller sees it.
type Group struct {
	ID                  string          `json:"id"`
	State               string          `json:"state"`
	Role                string          `json:"role"`
	RosterN             int32           `json:"rosterN"`
	Card                *GroupCard      `json:"card"`
	People              []GroupPerson   `json:"people"`
	LastMessageSequence int64           `json:"lastMessageSequence"`
	LastMessage         *MessageSnippet `json:"lastMessage"`
	UnreadCount         int64           `json:"unreadCount"`
	Pinned              bool            `json:"pinned"`
	Muted               bool            `json:"muted"`
	CreatedAt           time.Time       `json:"createdAt"`
	UpdatedAt           time.Time       `json:"updatedAt"`
}

type roster struct {
	V       int         `json:"v"`
	Group   string      `json:"group"`
	N       int32       `json:"n"`
	Prev    string      `json:"prev"`
	By      string      `json:"by"`
	Members [][2]string `json:"members"`
}

func (r roster) role(userID string) string {
	for _, m := range r.Members {
		if m[0] == userID {
			return m[1]
		}
	}
	return ""
}

func rosterHash(body string) string {
	h := sha256.Sum256([]byte(body))
	return b64.EncodeToString(h[:])
}

// parseRoster checks everything a list says about itself, and its signature.
func parseRoster(callerID, groupID string, s SignedRoster) (r roster, sig, key []byte, err error) {
	bad := func(reason string) (roster, []byte, []byte, error) {
		return roster{}, nil, nil, &ValidationError{Field: "roster", Reason: reason}
	}
	if len(s.Body) > maxRosterChars {
		return bad("is too long")
	}
	dec := json.NewDecoder(strings.NewReader(s.Body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&r); err != nil || dec.More() {
		return bad("is malformed")
	}
	// Only the exact text a phone writes. Go also reads "Members" as members and
	// JavaScript does not, so a looser list could mean two things.
	if exact, err := json.Marshal(r); err != nil || string(exact) != s.Body {
		return bad("is malformed")
	}
	if r.V != 1 || r.Group != groupID || r.By != callerID || r.N < 1 {
		return bad("is for something else")
	}
	if len(r.Members) < 1 || len(r.Members) > MaxGroupPeople {
		return bad("must have 1 to 12 people")
	}
	seen := map[string]bool{}
	admins := 0
	for _, m := range r.Members {
		if !IsValidUUID(m[0]) || m[0] != strings.ToLower(m[0]) || seen[m[0]] || (m[1] != roleAdmin && m[1] != roleMember) {
			return bad("has a malformed member")
		}
		seen[m[0]] = true
		if m[1] == roleAdmin {
			admins++
		}
	}
	if admins == 0 || !seen[callerID] {
		return bad("must keep an admin and you")
	}
	if key, err = b64.DecodeString(s.IdentityKey); err != nil || len(key) != ed25519.PublicKeySize {
		return bad("needs an identity key")
	}
	if sig, err = b64.DecodeString(s.Signature); err != nil || !ed25519.Verify(key, []byte(rosterSigContext+s.Body), sig) {
		return bad("is not signed by that key")
	}
	return r, sig, key, nil
}

type groupUpdatedPayload struct {
	ConversationID string `json:"conversationId"`
}

// groupChanged tells everyone in the group, and `also`, to load it again.
func groupChanged(ctx context.Context, qtx *dbstore.Queries, groupID string, also ...string) error {
	rows, err := qtx.ListGroupMemberRows(ctx, groupID)
	if err != nil {
		return fmt.Errorf("list members: %w", err)
	}
	for _, r := range rows {
		also = append(also, r.UserID)
	}
	return insertGroupEvent(ctx, qtx, groupID, "group.updated", groupUpdatedPayload{ConversationID: groupID}, also)
}

func insertGroupEvent(ctx context.Context, qtx *dbstore.Queries, groupID, eventType string, payload any, to []string) error { // any: a JSON event payload
	if len(to) == 0 {
		return nil
	}
	env, err := json.Marshal(eventEnvelope{
		V: 1, ID: NewUUID(), Type: eventType, Timestamp: time.Now().UTC().Format(time.RFC3339Nano), Payload: payload,
	})
	if err != nil {
		return fmt.Errorf("marshal %s event: %w", eventType, err)
	}
	if _, err := qtx.InsertOutboxEvent(ctx, dbstore.InsertOutboxEventParams{
		EventType: eventType, ConversationID: groupID, Payload: env, TargetUserIds: to,
	}); err != nil {
		return fmt.Errorf("insert %s event: %w", eventType, err)
	}
	return nil
}

// lockGroup takes the group's row, which orders everything that happens in it,
// and only then looks up the caller: a removal can't slip in between.
// Anyone who is not an active member gets ErrNotFound.
func lockGroup(ctx context.Context, qtx *dbstore.Queries, callerID, groupID string) (dbstore.Conversation, dbstore.GetConversationMemberRow, error) {
	var noConv dbstore.Conversation
	var noMember dbstore.GetConversationMemberRow
	if !IsValidUUID(groupID) {
		return noConv, noMember, &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	conv, err := qtx.GetConversationForUpdate(ctx, groupID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && conv.Type != groupType) {
		return noConv, noMember, ErrNotFound
	}
	if err != nil {
		return noConv, noMember, fmt.Errorf("lock group: %w", err)
	}
	member, err := qtx.GetConversationMember(ctx, dbstore.GetConversationMemberParams{ConversationID: groupID, UserID: callerID})
	if errors.Is(err, pgx.ErrNoRows) {
		return noConv, noMember, ErrNotFound
	}
	if err != nil {
		return noConv, noMember, fmt.Errorf("lookup member: %w", err)
	}
	return conv, member, nil
}

// PublishRoster creates a group with its first signed list, or changes who is
// in it and who is an admin with the next one. Sending the same list again is fine.
func (s *Service) PublishRoster(ctx context.Context, callerID, groupID string, signed SignedRoster) error {
	if !IsValidUUID(groupID) || groupID != strings.ToLower(groupID) {
		return &ValidationError{Field: "id", Reason: "must be a lower-case UUID"}
	}
	next, sig, key, err := parseRoster(callerID, groupID, signed)
	if err != nil {
		return err
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	own, err := qtx.IsOwnDeviceKey(ctx, dbstore.IsOwnDeviceKeyParams{UserID: callerID, IdentityKey: key})
	if err != nil {
		return fmt.Errorf("check device: %w", err)
	}
	if !own {
		return &ValidationError{Field: "roster", Reason: "is not signed by one of your devices"}
	}

	prev := roster{}
	if next.N == 1 {
		if next.Prev != "" || next.role(callerID) != roleAdmin {
			return &ValidationError{Field: "roster", Reason: "must start with you as an admin"}
		}
		n, err := qtx.CreateGroup(ctx, groupID)
		if err != nil {
			return fmt.Errorf("create group: %w", err)
		}
		if n == 0 {
			return s.sameRoster(ctx, qtx, callerID, groupID, signed)
		}
		if err := roomForGroup(ctx, qtx, callerID); err != nil {
			return err
		}
		if err := qtx.PutGroupMember(ctx, dbstore.PutGroupMemberParams{
			ConversationID: groupID, UserID: callerID, Role: roleAdmin, State: stateActive,
		}); err != nil {
			return fmt.Errorf("add creator: %w", err)
		}
		prev.Members = [][2]string{{callerID, roleAdmin}}
	} else {
		_, member, err := lockGroup(ctx, qtx, callerID, groupID)
		if err != nil {
			return err
		}
		if member.Role != roleAdmin {
			return ErrForbidden
		}
		latest, err := qtx.LatestRoster(ctx, groupID)
		if err != nil {
			return fmt.Errorf("latest roster: %w", err)
		}
		if latest.Body == signed.Body {
			return nil
		}
		if next.N != latest.N+1 || next.Prev != rosterHash(latest.Body) {
			return ErrStaleRoster
		}
		if err := json.Unmarshal([]byte(latest.Body), &prev); err != nil {
			return fmt.Errorf("stored roster: %w", err)
		}
	}

	var removed []string
	for _, m := range prev.Members {
		switch role := next.role(m[0]); role {
		case "":
			if _, err := qtx.LeaveGroup(ctx, dbstore.LeaveGroupParams{ConversationID: groupID, UserID: m[0]}); err != nil {
				return fmt.Errorf("remove member: %w", err)
			}
			removed = append(removed, m[0])
		case m[1]:
		default:
			if err := qtx.SetGroupRole(ctx, dbstore.SetGroupRoleParams{ConversationID: groupID, UserID: m[0], Role: role}); err != nil {
				return fmt.Errorf("set role: %w", err)
			}
		}
	}
	for _, m := range next.Members {
		if prev.role(m[0]) != "" {
			continue
		}
		if m[1] != roleMember {
			return &ValidationError{Field: "roster", Reason: "new people start as members"}
		}
		may, err := qtx.CheckAddable(ctx, dbstore.CheckAddableParams{CallerID: callerID, UserID: m[0], ConversationID: groupID})
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && may.Blocked) {
			return ErrCannotAdd
		}
		if err != nil {
			return fmt.Errorf("check person: %w", err)
		}
		state, full := stateInvited, may.Invitations >= maxInvitations
		if may.AtOnce {
			state, full = stateActive, may.ActiveGroups >= maxGroupsPerPerson
		}
		// Each limit only for its own kind: strangers' invitations must not stop
		// a contact from adding them.
		if full {
			return ErrCannotAdd
		}
		if err := qtx.PutGroupMember(ctx, dbstore.PutGroupMemberParams{
			ConversationID: groupID, UserID: m[0], Role: roleMember, State: state,
		}); err != nil {
			return fmt.Errorf("add member: %w", err)
		}
	}
	// The list may name an admin who left or never answered.
	if ok, err := hasActiveAdmin(ctx, qtx, groupID, ""); err != nil {
		return err
	} else if !ok {
		return ErrLastAdmin
	}
	if err := qtx.InsertRoster(ctx, dbstore.InsertRosterParams{
		ConversationID: groupID, N: next.N, Body: signed.Body, Signature: sig, IdentityKey: key,
	}); err != nil {
		return fmt.Errorf("insert roster: %w", err)
	}
	if err := groupChanged(ctx, qtx, groupID, removed...); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	s.wakeRelay()
	return nil
}

// sameRoster is nil when creating is a retry of what already happened.
func (s *Service) sameRoster(ctx context.Context, qtx *dbstore.Queries, callerID, groupID string, signed SignedRoster) error {
	if _, _, err := lockGroup(ctx, qtx, callerID, groupID); err != nil {
		if errors.Is(err, ErrNotFound) {
			return ErrStaleRoster // someone else's ID; say nothing about it
		}
		return err
	}
	latest, err := qtx.LatestRoster(ctx, groupID)
	if err != nil {
		return fmt.Errorf("latest roster: %w", err)
	}
	if latest.Body != signed.Body {
		return ErrStaleRoster
	}
	return nil
}

func roomForGroup(ctx context.Context, qtx *dbstore.Queries, userID string) error {
	n, err := qtx.CountActiveGroups(ctx, userID)
	if err != nil {
		return fmt.Errorf("count groups: %w", err)
	}
	if n >= maxGroupsPerPerson {
		return ErrTooManyGroups
	}
	return nil
}

func hasActiveAdmin(ctx context.Context, qtx *dbstore.Queries, groupID, except string) (bool, error) {
	rows, err := qtx.ListGroupMemberRows(ctx, groupID)
	if err != nil {
		return false, fmt.Errorf("list members: %w", err)
	}
	for _, r := range rows {
		if r.UserID != except && r.State == stateActive && r.Role == roleAdmin {
			return true, nil
		}
	}
	return false, nil
}

// Rosters returns the signed lists after number `after`, oldest first. People
// who are invited may look too, to decide.
func (s *Service) Rosters(ctx context.Context, callerID, groupID string, after int32) ([]SignedRoster, error) {
	if _, err := s.Group(ctx, callerID, groupID); err != nil {
		return nil, err
	}
	rows, err := s.queries.ListRosters(ctx, dbstore.ListRostersParams{ConversationID: groupID, After: after})
	if err != nil {
		return nil, fmt.Errorf("list rosters: %w", err)
	}
	out := make([]SignedRoster, 0, len(rows))
	for _, r := range rows {
		out = append(out, SignedRoster{Body: r.Body, Signature: b64.EncodeToString(r.Signature), IdentityKey: b64.EncodeToString(r.IdentityKey)})
	}
	return out, nil
}

// Groups lists the caller's groups and invitations, newest first.
func (s *Service) Groups(ctx context.Context, callerID string) ([]Group, error) {
	return s.groups(ctx, callerID, nil)
}

// Group returns one of them.
func (s *Service) Group(ctx context.Context, callerID, groupID string) (Group, error) {
	if !IsValidUUID(groupID) {
		return Group{}, &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	found, err := s.groups(ctx, callerID, &groupID)
	if err != nil {
		return Group{}, err
	}
	if len(found) == 0 {
		return Group{}, ErrNotFound
	}
	return found[0], nil
}

func (s *Service) groups(ctx context.Context, callerID string, id *string) ([]Group, error) {
	rows, err := s.queries.ListGroupsForUser(ctx, dbstore.ListGroupsForUserParams{UserID: callerID, ID: id})
	if err != nil {
		return nil, fmt.Errorf("list groups: %w", err)
	}
	out := make([]Group, 0, len(rows))
	ids := make([]string, 0, len(rows))
	for _, r := range rows {
		g := Group{
			ID: r.ID, State: r.State, Role: r.Role, RosterN: r.RosterN, People: []GroupPerson{},
			LastMessageSequence: r.LastMessageSequence, UnreadCount: r.UnreadCount, Pinned: r.Pinned, Muted: r.Muted,
			CreatedAt: tsToTime(r.CreatedAt), UpdatedAt: tsToTime(r.UpdatedAt),
		}
		if r.State != stateActive {
			// An invitation says who is there, not how much they talk.
			g.LastMessageSequence, g.UnreadCount, g.UpdatedAt = 0, 0, g.CreatedAt
		}
		if r.CardContent != "" {
			g.Card = &GroupCard{SenderID: r.CardSenderID, ClientID: r.CardClientID, Content: r.CardContent}
		}
		if r.LastMessageID != "" {
			g.LastMessage = &MessageSnippet{
				ID: r.LastMessageID, SenderID: r.LastMessageSenderID, ClientMessageID: r.LastMessageClientID,
				Content: r.LastMessageContent, CreatedAt: tsToTime(r.LastMessageCreatedAt), SequenceNum: r.LastMessageSequenceNum,
			}
		}
		out = append(out, g)
		ids = append(ids, r.ID)
	}
	if len(ids) == 0 {
		return out, nil
	}
	people, err := s.queries.ListGroupPeople(ctx, dbstore.ListGroupPeopleParams{ViewerID: callerID, ConversationIds: ids})
	if err != nil {
		return nil, fmt.Errorf("list group people: %w", err)
	}
	byGroup := map[string][]GroupPerson{}
	for _, p := range people {
		byGroup[p.ConversationID] = append(byGroup[p.ConversationID], GroupPerson{
			ID: p.UserID, Username: Str(p.Username), DisplayName: p.DisplayName, AvatarURL: p.AvatarUrl,
			Role: p.Role, State: p.State, ReadSequence: p.ReadSequence, ReadBaseline: p.ReadBaseline,
		})
	}
	for i := range out {
		if p := byGroup[out[i].ID]; p != nil {
			out[i].People = p
		}
		if out[i].State != stateActive {
			for j := range out[i].People {
				out[i].People[j].ReadSequence, out[i].People[j].ReadBaseline = 0, 0
			}
		}
	}
	return out, nil
}

// JoinGroup accepts an invitation. A group everyone has left can't be joined:
// it would have no admin, and is about to be deleted.
func (s *Service) JoinGroup(ctx context.Context, callerID, groupID string) error {
	return s.changeOwnMembership(ctx, groupID, func(qtx *dbstore.Queries) error {
		if err := roomForGroup(ctx, qtx, callerID); err != nil {
			return err
		}
		rows, err := qtx.ListGroupMemberRows(ctx, groupID)
		if err != nil {
			return fmt.Errorf("list members: %w", err)
		}
		if !slices.ContainsFunc(rows, func(r dbstore.ListGroupMemberRowsRow) bool { return r.State == stateActive }) {
			return ErrNotFound
		}
		n, err := qtx.AcceptGroupInvite(ctx, dbstore.AcceptGroupInviteParams{ConversationID: groupID, UserID: callerID})
		if err != nil {
			return fmt.Errorf("accept invitation: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		return groupChanged(ctx, qtx, groupID)
	})
}

// LeaveGroup leaves, or refuses an invitation. The only admin has to name
// another first, unless nobody else is there.
func (s *Service) LeaveGroup(ctx context.Context, callerID, groupID string) error {
	return s.changeOwnMembership(ctx, groupID, func(qtx *dbstore.Queries) error {
		rows, err := qtx.ListGroupMemberRows(ctx, groupID)
		if err != nil {
			return fmt.Errorf("list members: %w", err)
		}
		admin, others, otherAdmin := false, false, false
		for _, r := range rows {
			switch {
			case r.State != stateActive:
			case r.UserID == callerID:
				admin = r.Role == roleAdmin
			default:
				others = true
				otherAdmin = otherAdmin || r.Role == roleAdmin
			}
		}
		if admin && others && !otherAdmin {
			return ErrLastAdmin
		}
		n, err := qtx.LeaveGroup(ctx, dbstore.LeaveGroupParams{ConversationID: groupID, UserID: callerID})
		if err != nil {
			return fmt.Errorf("leave group: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		return groupChanged(ctx, qtx, groupID, callerID)
	})
}

func (s *Service) changeOwnMembership(ctx context.Context, groupID string, change func(*dbstore.Queries) error) error {
	if !IsValidUUID(groupID) {
		return &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)
	conv, err := qtx.GetConversationForUpdate(ctx, groupID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && conv.Type != groupType) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("lock group: %w", err)
	}
	if err := change(qtx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	s.wakeRelay()
	return nil
}

// SetGroupCard stores the encrypted name and picture. Any member may: they
// can only seal again what an admin signed, and phones check that. `replaces` is
// the clientID of the card they had, or nil; ErrStaleRoster if it is not the newest.
func (s *Service) SetGroupCard(ctx context.Context, callerID, groupID, clientID string, replaces *string, content string) error {
	if replaces != nil && !IsValidUUID(*replaces) {
		return &ValidationError{Field: "replaces", Reason: "must be a valid UUID"}
	}
	if !IsValidUUID(clientID) {
		return &ValidationError{Field: "clientId", Reason: "must be a valid UUID"}
	}
	if !IsEnvelope(content) {
		return &ValidationError{Field: "content", Reason: "must be an encrypted envelope"}
	}
	return s.changeOwnMembership(ctx, groupID, func(qtx *dbstore.Queries) error {
		if _, _, err := lockGroup(ctx, qtx, callerID, groupID); err != nil {
			return err
		}
		n, err := qtx.PutGroupCard(ctx, dbstore.PutGroupCardParams{
			ConversationID: groupID, SenderID: callerID, ClientID: clientID, Content: content, Replaces: replaces,
		})
		if err != nil {
			return fmt.Errorf("store card: %w", err)
		}
		if n == 0 {
			return ErrStaleRoster
		}
		return groupChanged(ctx, qtx, groupID)
	})
}

// PurgeEmptyGroups deletes the groups everyone has left.
func (s *Service) PurgeEmptyGroups(ctx context.Context) error {
	if err := s.queries.DeleteEmptyGroups(ctx); err != nil {
		return fmt.Errorf("delete empty groups: %w", err)
	}
	return nil
}

// audience is who hears about something actorID did, and which of them, other
// than the actor, want a notification.
func audience(ctx context.Context, qtx *dbstore.Queries, groupID, actorID string) (all, notify []string, err error) {
	rows, err := qtx.ListGroupAudience(ctx, dbstore.ListGroupAudienceParams{ConversationID: groupID, ActorID: actorID})
	if err != nil {
		return nil, nil, fmt.Errorf("list audience: %w", err)
	}
	for _, r := range rows {
		all = append(all, r.UserID)
		if r.UserID != actorID && !r.Muted {
			notify = append(notify, r.UserID)
		}
	}
	return all, notify, nil
}

func without(ids []string, id string) []string {
	out := make([]string, 0, len(ids))
	for _, x := range ids {
		if x != id {
			out = append(out, x)
		}
	}
	return out
}

// sendToGroup is the group half of SendFileMessage, inside its transaction.
func (s *Service) sendToGroup(ctx context.Context, tx pgx.Tx, qtx *dbstore.Queries, callerID, groupID, clientMessageID, content, fileID string) (Message, error) {
	if _, _, err := lockGroup(ctx, qtx, callerID, groupID); err != nil {
		return Message{}, err
	}
	existing, err := qtx.GetMessageByClientID(ctx, dbstore.GetMessageByClientIDParams{
		ConversationID: groupID, SenderID: callerID, ClientMessageID: clientMessageID,
	})
	if err == nil {
		return msgFromRow(existing), nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return Message{}, fmt.Errorf("idempotency check: %w", err)
	}
	seq, err := qtx.IncrementConversationSequence(ctx, groupID)
	if err != nil {
		return Message{}, fmt.Errorf("increment seq: %w", err)
	}
	created, err := qtx.CreateMessage(ctx, dbstore.CreateMessageParams{
		ID: NewUUID(), ConversationID: groupID, SenderID: callerID, ClientMessageID: clientMessageID, Content: content, SequenceNum: seq,
	})
	if err != nil {
		return Message{}, fmt.Errorf("insert message: %w", err)
	}
	if fileID != "" {
		n, err := qtx.AttachFile(ctx, dbstore.AttachFileParams{ID: fileID, UserID: callerID, ConversationID: groupID, MessageID: created.ID})
		if err != nil {
			return Message{}, fmt.Errorf("attach file: %w", err)
		}
		if n != 1 {
			return Message{}, &ValidationError{Field: "fileId", Reason: "was already sent"}
		}
	}
	// Sending means having seen everything before it.
	if _, err := qtx.UpdatePrivateReadWatermark(ctx, dbstore.UpdatePrivateReadWatermarkParams{
		MessageID: created.ID, SequenceNum: seq, ConversationID: groupID, UserID: callerID,
	}); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Message{}, fmt.Errorf("advance sender watermark: %w", err)
	}
	if err := insertReadSyncEvent(ctx, qtx, callerID, groupID, created.ID, seq); err != nil {
		return Message{}, err
	}
	all, notify, err := audience(ctx, qtx, groupID, callerID)
	if err != nil {
		return Message{}, err
	}
	if err := insertGroupEvent(ctx, qtx, groupID, "message.created", messageCreatedPayload{
		MessageID: created.ID, ConversationID: groupID, SenderID: callerID, ClientMessageID: created.ClientMessageID,
		Content: created.Content, SequenceNum: seq, CreatedAt: tsToTime(created.CreatedAt).Format(time.RFC3339Nano),
	}, without(all, callerID)); err != nil {
		return Message{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Message{}, fmt.Errorf("commit: %w", err)
	}
	s.wakeRelay()
	for _, id := range notify {
		s.notifyMessage(id, groupID)
	}
	return msgFromRow(created), nil
}

// readInGroup is the group half of MarkRead: `seq` is new to the reader.
func readInGroup(ctx context.Context, qtx *dbstore.Queries, readerID, groupID, messageID string, seq int64) error {
	if err := qtx.AdvanceGroupReceipt(ctx, dbstore.AdvanceGroupReceiptParams{
		MessageID: messageID, SequenceNum: seq, ConversationID: groupID, UserID: readerID,
	}); err != nil {
		return fmt.Errorf("advance receipt: %w", err)
	}
	all, _, err := audience(ctx, qtx, groupID, readerID)
	if err != nil {
		return err
	}
	return insertGroupEvent(ctx, qtx, groupID, "message.read", messageReadPayload{
		ConversationID: groupID, UserID: readerID, MessageID: messageID,
		SequenceNum: seq, FromSequenceNum: seq, ReadAt: time.Now().UTC().Format(time.RFC3339Nano),
	}, without(all, readerID))
}

// listGroupMessages is the group half of ListMessages. At most one cursor is set.
func (s *Service) listGroupMessages(ctx context.Context, callerID, groupID string, before, after *int64, limit int) (MessagesPage, error) {
	fetch := int32(limit + 1)
	if after != nil {
		rows, err := s.queries.ListGroupMessagesAfter(ctx, dbstore.ListGroupMessagesAfterParams{
			ViewerID: callerID, ConversationID: groupID, AfterSequence: *after, PageLimit: fetch,
		})
		if err != nil {
			return MessagesPage{}, fmt.Errorf("list group after: %w", err)
		}
		return buildPage(rows, limit), nil
	}
	upTo := int64(1<<63 - 1)
	if before != nil {
		upTo = *before
	}
	rows, err := s.queries.ListGroupMessagesBefore(ctx, dbstore.ListGroupMessagesBeforeParams{
		ViewerID: callerID, ConversationID: groupID, BeforeSequence: upTo, PageLimit: fetch,
	})
	if err != nil {
		return MessagesPage{}, fmt.Errorf("list group before: %w", err)
	}
	return buildPage(rows, limit), nil
}

func (s *Service) groupReactions(ctx context.Context, callerID, groupID string) ([]Reaction, error) {
	in, err := s.inGroup(ctx, callerID, groupID)
	if err != nil {
		return nil, err
	}
	if !in {
		return nil, ErrNotFound
	}
	rows, err := s.queries.ListGroupReactions(ctx, dbstore.ListGroupReactionsParams{ViewerID: callerID, ConversationID: groupID})
	if err != nil {
		return nil, fmt.Errorf("list group reactions: %w", err)
	}
	out := make([]Reaction, 0, len(rows))
	for _, r := range rows {
		out = append(out, Reaction{MessageID: r.MessageID, UserID: r.UserID, ClientReactionID: r.ClientReactionID, Content: r.Content})
	}
	return out, nil
}

// inGroup reports whether id is a group the caller is an active member of.
func (s *Service) inGroup(ctx context.Context, callerID, id string) (bool, error) {
	if !IsValidUUID(id) {
		return false, &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	conv, err := s.queries.GetConversationByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && conv.Type != groupType) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("lookup conv: %w", err)
	}
	_, err = s.queries.GetConversationMember(ctx, dbstore.GetConversationMemberParams{ConversationID: id, UserID: callerID})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("lookup member: %w", err)
	}
	return true, nil
}
