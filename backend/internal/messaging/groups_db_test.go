package messaging_test

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

const groupEnvelope = "e2e1.aGVhZGVy.Ym9keQ"

type groupTest struct {
	t    *testing.T
	pool *pgxpool.Pool
	svc  *messaging.Service
	id   string
	keys map[string]ed25519.PrivateKey
	last string
	n    int
}

// contacts are people with an accepted chat with `me`.
func (g *groupTest) person(name string, contactOf ...string) string {
	g.t.Helper()
	id := createTestUser(g.t, g.pool, name)
	g.keys[id] = newIdentity(g.t)
	if _, err := g.svc.PublishDevice(context.Background(), id, signedKeys(g.t, g.keys[id], 1)); err != nil {
		g.t.Fatal(err)
	}
	for _, c := range contactOf {
		followUser(g.t, g.pool, id, c)
		followUser(g.t, g.pool, c, id)
		if _, _, err := g.svc.GetOrCreateDirectConversation(context.Background(), c, name); err != nil {
			g.t.Fatal(err)
		}
	}
	return id
}

func (g *groupTest) sign(by string, n int, prev string, members ...[2]string) messaging.SignedRoster {
	g.t.Helper()
	body, err := json.Marshal(struct {
		V       int         `json:"v"`
		Group   string      `json:"group"`
		N       int         `json:"n"`
		Prev    string      `json:"prev"`
		By      string      `json:"by"`
		Members [][2]string `json:"members"`
	}{1, g.id, n, prev, by, members})
	if err != nil {
		g.t.Fatal(err)
	}
	b64 := base64.RawURLEncoding
	return messaging.SignedRoster{
		Body:        string(body),
		Signature:   b64.EncodeToString(ed25519.Sign(g.keys[by], append([]byte("holoraa/group/v1/roster/"), body...))),
		IdentityKey: b64.EncodeToString(g.keys[by].Public().(ed25519.PublicKey)),
	}
}

// publish sends the next list and remembers it when it is taken.
func (g *groupTest) publish(by string, members ...[2]string) error {
	g.t.Helper()
	r := g.sign(by, g.n+1, g.last, members...)
	err := g.svc.PublishRoster(context.Background(), by, g.id, r)
	if err == nil {
		h := sha256.Sum256([]byte(r.Body))
		g.last, g.n = base64.RawURLEncoding.EncodeToString(h[:]), g.n+1
	}
	return err
}

func (g *groupTest) send(from string) (messaging.Message, error) {
	return g.svc.SendMessage(context.Background(), from, g.id, messaging.NewUUID(), groupEnvelope)
}

func (g *groupTest) seen(by string) int {
	g.t.Helper()
	page, err := g.svc.ListMessages(context.Background(), by, g.id, "", "", 100)
	if err != nil {
		g.t.Fatal(err)
	}
	return len(page.Messages)
}

func (g *groupTest) must(err error) {
	g.t.Helper()
	if err != nil {
		g.t.Fatal(err)
	}
}

func (g *groupTest) wants(want, err error) {
	g.t.Helper()
	if !errors.Is(err, want) {
		g.t.Fatalf("err = %v, want %v", err, want)
	}
}

func (g *groupTest) invalid(err error) {
	g.t.Helper()
	var ve *messaging.ValidationError
	if !errors.As(err, &ve) {
		g.t.Fatalf("err = %v, want a validation error", err)
	}
}

func admin(id string) [2]string  { return [2]string{id, "admin"} }
func member(id string) [2]string { return [2]string{id, "member"} }

func newGroupTest(t *testing.T) *groupTest {
	pool := testdb.Pool(t)
	return &groupTest{t: t, pool: pool, svc: messaging.NewService(pool), id: messaging.NewUUID(), keys: map[string]ed25519.PrivateKey{}}
}

func TestGroupMembership(t *testing.T) {
	g := newGroupTest(t)
	ctx := context.Background()
	ana := g.person("g_ana")
	bo := g.person("g_bo", ana)
	cy := g.person("g_cy", ana)
	dee := g.person("g_dee") // a stranger to Ana

	// Only an honest first list creates the group.
	g.invalid(g.publish(ana, member(ana), member(bo)))
	forged := g.sign(ana, 1, "", admin(ana), member(bo))
	forged.Body = strings.Replace(forged.Body, `"n":1`, `"n": 1`, 1)
	g.invalid(g.svc.PublishRoster(ctx, ana, g.id, forged))
	g.invalid(g.svc.PublishRoster(ctx, bo, g.id, g.sign(ana, 1, "", admin(ana)))) // someone else's list
	g.keys[ana], g.keys[bo] = g.keys[bo], g.keys[ana]
	g.invalid(g.publish(ana, admin(ana))) // signed by a key that isn't Ana's
	g.keys[ana], g.keys[bo] = g.keys[bo], g.keys[ana]

	twoFaced := g.sign(ana, 1, "", admin(ana))
	twoFaced.Body = strings.Replace(twoFaced.Body, `"members"`, `"members":[["`+bo+`","admin"]],"Members"`, 1)
	twoFaced.Signature = base64.RawURLEncoding.EncodeToString(ed25519.Sign(g.keys[ana], []byte("holoraa/group/v1/roster/"+twoFaced.Body)))
	g.invalid(g.svc.PublishRoster(ctx, ana, g.id, twoFaced))

	g.must(g.publish(ana, admin(ana), member(bo), member(dee)))
	g.must(g.svc.PublishRoster(ctx, ana, g.id, g.sign(ana, 1, "", admin(ana), member(bo), member(dee)))) // a retry

	// Bo is in at once. Dee is only invited: no messages, no devices, nothing to send.
	first, err := g.send(ana)
	g.must(err)
	if g.seen(bo) != 1 {
		t.Fatal("Bo does not see the first message")
	}
	_, err = g.svc.ListMessages(ctx, dee, g.id, "", "", 10)
	g.wants(messaging.ErrForbidden, err)
	_, err = g.send(dee)
	g.wants(messaging.ErrForbidden, err)
	inv, err := g.svc.Group(ctx, dee, g.id)
	g.must(err)
	if inv.State != "invited" || inv.LastMessage != nil || inv.UnreadCount != 0 || inv.LastMessageSequence != 0 || len(inv.People) != 3 {
		t.Fatalf("invitation shows too much or too little: %+v", inv)
	}
	devices, err := g.svc.ConversationDevices(ctx, ana, g.id)
	g.must(err)
	for _, d := range devices {
		if d.UserID == dee {
			t.Fatal("an invited person's device is listed for encryption")
		}
	}

	// Joining shows only what comes after, by list, cursor, reaction or report.
	g.must(g.svc.JoinGroup(ctx, dee, g.id))
	g.wants(messaging.ErrNotFound, g.svc.JoinGroup(ctx, dee, g.id))
	if g.seen(dee) != 0 {
		t.Fatal("Dee sees messages from before she joined")
	}
	text := groupEnvelope
	g.wants(messaging.ErrNotFound, g.svc.SetReaction(ctx, dee, g.id, first.ID, messaging.NewUUID(), &text))
	second, err := g.send(bo)
	g.must(err)
	if g.seen(dee) != 1 || g.seen(ana) != 2 {
		t.Fatal("a new message did not reach everyone")
	}
	page, err := g.svc.ListMessages(ctx, dee, g.id, second.ID, "", 10)
	g.must(err)
	if len(page.Messages) != 0 {
		t.Fatal("paging back shows older messages")
	}

	// Members can't change the list, and an old or skipped number is refused.
	g.wants(messaging.ErrForbidden, g.publish(bo, admin(bo), member(ana)))
	g.wants(messaging.ErrStaleRoster, g.svc.PublishRoster(ctx, ana, g.id, g.sign(ana, 3, g.last, admin(ana))))
	g.wants(messaging.ErrStaleRoster, g.svc.PublishRoster(ctx, ana, g.id, g.sign(ana, 2, "wrong", admin(ana))))
	g.invalid(g.publish(ana, admin(ana), member(bo), member(dee), admin(cy))) // nobody starts as an admin

	// Bo is removed: nothing more to read, send or look up.
	g.must(g.publish(ana, admin(ana), member(dee), member(cy)))
	_, err = g.send(bo)
	g.wants(messaging.ErrForbidden, err)
	_, err = g.svc.ListMessages(ctx, bo, g.id, "", "", 10)
	g.wants(messaging.ErrForbidden, err)
	_, err = g.svc.Group(ctx, bo, g.id)
	g.wants(messaging.ErrNotFound, err)
	_, err = g.svc.Rosters(ctx, bo, g.id, 0)
	g.wants(messaging.ErrNotFound, err)
	_, err = g.svc.ConversationDevices(ctx, bo, g.id)
	g.wants(messaging.ErrNotFound, err)
	_, err = g.svc.Reactions(ctx, bo, g.id)
	g.wants(messaging.ErrNotFound, err)
	g.wants(messaging.ErrForbidden, g.svc.MarkRead(ctx, bo, g.id, second.ID))

	// Dee leaves; repeating her name doesn't bring her back, a new invitation asks her.
	g.must(g.svc.LeaveGroup(ctx, dee, g.id))
	g.must(g.publish(ana, admin(ana), member(dee), member(cy), member(bo)))
	_, err = g.svc.Group(ctx, dee, g.id)
	g.wants(messaging.ErrNotFound, err)
	back, err := g.svc.Group(ctx, bo, g.id)
	g.must(err)
	if back.State != "invited" {
		t.Fatalf("someone who was out is %q, want invited", back.State)
	}

	// The only admin can't walk out on the others.
	g.wants(messaging.ErrLastAdmin, g.svc.LeaveGroup(ctx, ana, g.id))
	g.wants(messaging.ErrLastAdmin, g.publish(ana, member(ana), member(dee), member(cy), admin(bo))) // Bo has not joined
	g.must(g.publish(ana, admin(ana), member(dee), admin(cy), member(bo)))
	g.must(g.svc.LeaveGroup(ctx, ana, g.id))
	g.must(g.svc.LeaveGroup(ctx, cy, g.id))                        // nobody active is left behind
	g.wants(messaging.ErrNotFound, g.svc.JoinGroup(ctx, bo, g.id)) // it would have no admin
	g.must(g.svc.PurgeEmptyGroups(ctx))
	_, err = g.svc.Group(ctx, bo, g.id)
	g.wants(messaging.ErrNotFound, err)

	var direct int
	g.must(g.pool.QueryRow(ctx, `SELECT count(*) FROM conversations WHERE type = 'direct'`).Scan(&direct))
	if direct != 2 {
		t.Fatalf("%d direct chats left, want 2", direct)
	}
}

func TestGroupBlocksReadsAndLimits(t *testing.T) {
	g := newGroupTest(t)
	ctx := context.Background()
	ana := g.person("h_ana")
	bo := g.person("h_bo", ana)
	cy := g.person("h_cy", ana)
	g.must(g.publish(ana, admin(ana), member(bo), member(cy)))
	fromBo, err := g.send(bo)
	g.must(err)
	text := groupEnvelope
	g.must(g.svc.SetReaction(ctx, bo, g.id, fromBo.ID, messaging.NewUUID(), &text))

	// Reading tells the others how far, and turning receipts off tells nobody.
	readBy := func(viewer, who string) int64 {
		grp, err := g.svc.Group(ctx, viewer, g.id)
		g.must(err)
		for _, p := range grp.People {
			if p.ID == who {
				return p.ReadSequence
			}
		}
		t.Fatal("not in the group")
		return 0
	}
	g.must(g.svc.MarkRead(ctx, ana, g.id, fromBo.ID))
	if readBy(bo, ana) != 1 {
		t.Fatal("Bo is not told that Ana read it")
	}
	_, err = g.svc.UpdateSettings(ctx, cy, false)
	g.must(err)
	g.must(g.svc.MarkRead(ctx, cy, g.id, fromBo.ID))
	if readBy(bo, cy) != 0 {
		t.Fatal("a hidden read is shown")
	}

	// Turning receipts back on doesn't tell how far she had read in private.
	_, err = g.svc.UpdateSettings(ctx, cy, true)
	g.must(err)
	for _, p := range func() []messaging.GroupPerson { grp, err := g.svc.Group(ctx, bo, g.id); g.must(err); return grp.People }() {
		if p.ID == cy && p.ReadBaseline != 0 {
			t.Fatal("a private read shows as the baseline")
		}
	}

	// A block hides both ways, and nobody else notices.
	g.must(g.svc.BlockUser(ctx, cy, "h_bo"))
	fromCy, err := g.send(cy)
	g.must(err)
	again, err := g.send(bo)
	g.must(err)
	if g.seen(ana) != 3 || g.seen(bo) != 2 || g.seen(cy) != 1 {
		t.Fatalf("seen: ana %d, bo %d, cy %d", g.seen(ana), g.seen(bo), g.seen(cy))
	}
	g.wants(messaging.ErrNotFound, g.svc.SetReaction(ctx, bo, g.id, fromCy.ID, messaging.NewUUID(), &text))
	cyView, err := g.svc.Group(ctx, cy, g.id)
	g.must(err)
	if cyView.LastMessage.ID != fromCy.ID || cyView.UnreadCount != 0 {
		t.Fatalf("Cy's list shows the blocked person: %+v", cyView)
	}
	if r, err := g.svc.Reactions(ctx, cy, g.id); err != nil || len(r) != 0 {
		t.Fatalf("Cy sees the blocked person's reaction: %v %v", r, err)
	}
	var targets []string
	g.must(g.pool.QueryRow(ctx, `SELECT target_user_ids FROM outbox_events WHERE event_type = 'message.created' AND payload -> 'payload' ->> 'messageId' = $1`, again.ID).Scan(&targets))
	if len(targets) != 1 || targets[0] != ana {
		t.Fatalf("Bo's message is queued for %v, want only Ana", targets)
	}

	// Ana's reaction to Bo's message is not for Cy.
	visible, err := dbstore.New(g.pool).FilterGroupTargets(ctx, dbstore.FilterGroupTargetsParams{
		ConversationID: g.id, UserIds: []string{ana, bo, cy}, ActorID: ana, MessageID: &fromBo.ID,
	})
	g.must(err)
	if len(visible) != 2 || slices.Contains(visible, cy) {
		t.Fatalf("an event about Bo's message goes to %v", visible)
	}

	// A block, a missing account and a full group are all refused.
	dee := g.person("h_dee", bo)
	g.must(g.svc.BlockUser(ctx, dee, "h_ana"))
	g.wants(messaging.ErrCannotAdd, g.publish(ana, admin(ana), member(bo), member(cy), member(dee)))
	g.wants(messaging.ErrCannotAdd, g.publish(ana, admin(ana), member(bo), member(cy), member(messaging.NewUUID())))
	many := [][2]string{admin(ana)}
	for range messaging.MaxGroupPeople {
		many = append(many, member(messaging.NewUUID()))
	}
	g.invalid(g.publish(ana, many...))
	g.invalid(g.publish(ana, admin(ana), member(bo), member(bo)))

	// Things for two people only refuse a group.
	g.wants(messaging.ErrNotFound, g.svc.SetTemporary(ctx, ana, g.id, true))
	g.wants(messaging.ErrNotFound, g.svc.Keep(ctx, ana, g.id, fromBo.ID))
	_, err = g.svc.AcceptConversation(ctx, ana, g.id)
	g.wants(messaging.ErrForbidden, err)

	// The biggest message there can be: 120 sealed keys and 4000 wide characters.
	big := messaging.EnvelopePrefix + strings.Repeat("a", (120*160+400)*4/3) + "." + strings.Repeat("a", (4000*3+600)*4/3)
	if !messaging.IsEnvelope(big) {
		t.Fatalf("a full group's message of %d characters is refused", len(big))
	}
	_, err = g.svc.SendMessage(ctx, ana, g.id, messaging.NewUUID(), big)
	g.must(err)

	// Deleting reaches everyone. An account that goes takes its messages along.
	g.must(g.svc.DeleteMessage(ctx, bo, g.id, fromBo.ID))
	g.wants(messaging.ErrNotFound, g.svc.DeleteMessage(ctx, ana, g.id, fromCy.ID))
	if _, err := g.pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, bo); err != nil {
		t.Fatal(err)
	}
	if n := g.seen(ana); n != 2 {
		t.Fatalf("Ana sees %d messages after Bo's account went, want 2", n)
	}
	rosters, err := g.svc.Rosters(ctx, cy, g.id, 0)
	g.must(err)
	if len(rosters) != 1 || fmt.Sprint(rosters[0]) != fmt.Sprint(g.sign(ana, 1, "", admin(ana), member(bo), member(cy))) {
		t.Fatalf("the signed list was not kept as it was: %+v", rosters)
	}
}

func TestGroupCountLimits(t *testing.T) {
	g := newGroupTest(t)
	ctx := context.Background()
	ana := g.person("i_ana")
	bo := g.person("i_bo")
	cy := g.person("i_cy", ana)
	fill := func(user, state string, n int) {
		t.Helper()
		_, err := g.pool.Exec(ctx, `WITH g AS (INSERT INTO conversations (type, status) SELECT 'group', 'accepted' FROM generate_series(1, $3::int) RETURNING id)
			INSERT INTO conversation_members (conversation_id, user_id, state) SELECT id, $1::uuid, $2::text FROM g`, user, state, n)
		g.must(err)
	}
	// Invitations from strangers stop at 50 and never use up her own groups.
	fill(ana, "invited", 50)
	fill(ana, "active", 98)
	g.wants(messaging.ErrCannotAdd, g.publish(bo, admin(bo), member(ana)))
	g.must(g.publish(cy, admin(cy), member(ana))) // a contact still can
	g.must(g.publish(cy, admin(cy)))
	g.wants(messaging.ErrCannotAdd, g.publish(cy, admin(cy), member(ana))) // but adding her back is an invitation
	fill(ana, "active", 1)
	g.id, g.last, g.n = messaging.NewUUID(), "", 0
	g.must(g.publish(ana, admin(ana)))
	g.must(g.svc.PublishRoster(ctx, ana, g.id, g.sign(ana, 1, "", admin(ana)))) // a retry at the limit
	g.id, g.last, g.n = messaging.NewUUID(), "", 0
	g.wants(messaging.ErrTooManyGroups, g.publish(ana, admin(ana)))
}
