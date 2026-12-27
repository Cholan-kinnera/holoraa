package realtime_test

import (
	"context"
	"io"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

type callPeer struct {
	t      *testing.T
	id     string
	conn   *websocket.Conn
	frames <-chan envFrame
}

func (p callPeer) signal(conv, call, kind string, extra ...string) {
	p.t.Helper()
	payload := map[string]string{"conversationId": conv, "callId": call, "kind": kind}
	for i := 0; i+1 < len(extra); i += 2 {
		payload[extra[i]] = extra[i+1]
	}
	writeFrame(p.t, p.conn, "call.signal", payload)
}

// next returns the next call frame, skipping presence and the rest.
func (p callPeer) next(call, kind, reason, from string) map[string]interface{} {
	p.t.Helper()
	got := nextFrameOfType(p.t, p.frames, "call.signal", 3*time.Second).Payload
	r, _ := got["reason"].(string)
	if got["callId"] != call || got["kind"] != kind || r != reason || got["fromUserId"] != from {
		p.t.Fatalf("frame %v, want %s %s %q from %s", got, call, kind, reason, from)
	}
	return got
}

func (p callPeer) quiet() {
	p.t.Helper()
	deadline := time.After(250 * time.Millisecond)
	for {
		select {
		case f := <-p.frames:
			if f.Type == "call.signal" {
				p.t.Fatalf("unexpected call frame: %v", f.Payload)
			}
		case <-deadline:
			return
		}
	}
}

type callFixture struct {
	t       *testing.T
	pool    *pgxpool.Pool
	msgs    *messaging.Service
	tickets *realtime.TicketService
}

func newCallFixture(t *testing.T) callFixture {
	pool := testdb.Pool(t)
	return callFixture{t: t, pool: pool, msgs: messaging.NewService(pool), tickets: realtime.NewTicketService(pool)}
}

// hub returns a new hub and a way to connect one more socket for a user.
func (f callFixture) hub(cfg realtime.HubConfig) (*realtime.Hub, func(string) callPeer) {
	cfg.CallsEnabled = true
	hub := realtime.NewHub(f.pool, f.msgs, slog.New(slog.NewTextHandler(io.Discard, nil)), cfg)
	f.msgs.SetRealtimeHooks(nil, hub)
	f.t.Cleanup(hub.Close)
	srv := startTestWSServer(f.t, f.pool, hub, f.tickets)
	return hub, func(user string) callPeer {
		f.t.Helper()
		tok, _, err := f.tickets.Issue(context.Background(), user, createSession(f.t, f.pool, user))
		if err != nil {
			f.t.Fatal(err)
		}
		conn := dialWSWithTicket(f.t, srv, tok)
		ch, _ := startReader(f.t, conn)
		nextFrameOfType(f.t, ch, "connection.ready", 3*time.Second)
		return callPeer{t: f.t, id: user, conn: conn, frames: ch}
	}
}

// chat makes two users with an accepted conversation.
func (f callFixture) chat(a, b string) (string, string, string) {
	f.t.Helper()
	ua, ub := createUser(f.t, f.pool, a), createUser(f.t, f.pool, b)
	makeMutual(f.t, f.pool, ua, ub)
	conv, _, err := f.msgs.GetOrCreateDirectConversation(context.Background(), ua, b)
	if err != nil {
		f.t.Fatal(err)
	}
	return ua, ub, conv.ID
}

func (f callFixture) missed(user string) (n int) {
	f.t.Helper()
	list, err := profile.NewRepo(f.pool).Notifications(context.Background(), user)
	if err != nil {
		f.t.Fatal(err)
	}
	for _, item := range list {
		if item.Kind == "missed_call" && item.ConversationID != nil {
			n++
		}
	}
	return n
}

func TestCallFlowAndIgnoredFrames(t *testing.T) {
	f := newCallFixture(t)
	alice, bob, conv := f.chat("call_alice", "call_bob")
	mallory := createUser(t, f.pool, "call_mallory")
	hub, connect := f.hub(realtime.HubConfig{})
	a, b, b2, m := connect(alice), connect(bob), connect(bob), connect(mallory)
	id := messaging.NewUUID()

	a.signal(conv, id, "invite")
	b.next(id, "invite", "", alice)
	b2.next(id, "invite", "", alice)

	// Out of order, wrong side, third party, unknown call: nothing happens.
	a.signal(conv, id, "accept")
	a.signal(conv, id, "offer", "data", "early")
	b.signal(conv, id, "answer", "data", "early")
	m.signal(conv, id, "accept")
	m.signal(conv, id, "end")
	b.signal(conv, messaging.NewUUID(), "end")
	a.signal(conv, id, "invite") // a repeat
	a.quiet()
	b.quiet()
	m.quiet()

	b.signal(conv, id, "accept")
	a.next(id, "accept", "", bob)
	b.next(id, "accept", "", bob)
	b2.next(id, "end", "elsewhere", bob)
	b2.signal(conv, id, "accept") // only the first counts
	b2.next(id, "end", "elsewhere", bob)
	b.signal(conv, id, "offer", "data", "wrong side")
	a.signal(conv, id, "offer", "data", strings.Repeat("x", 24001))
	nextFrameOfType(t, a.frames, "error", 3*time.Second)
	a.quiet()

	a.signal(conv, id, "offer", "data", "sdp-offer")
	if got := b.next(id, "offer", "", alice); got["data"] != "sdp-offer" {
		t.Fatalf("offer data: %v", got)
	}
	b2.next(id, "offer", "", alice)
	a.signal(conv, id, "offer", "data", "again")
	b.signal(conv, id, "answer", "data", "sdp-answer")
	if got := a.next(id, "answer", "", bob); got["data"] != "sdp-answer" {
		t.Fatalf("answer data: %v", got)
	}
	b.signal(conv, id, "answer", "data", "again")
	a.quiet()

	b.signal(conv, id, "end", "reason", "nonsense")
	a.next(id, "end", "hangup", bob)
	b.next(id, "end", "hangup", bob)
	b2.next(id, "end", "hangup", bob)
	a.signal(conv, id, "end")
	b.quiet()

	a.signal(conv, id, "invite") // a used callId
	a.next(id, "end", "unavailable", alice)
	if f.missed(bob) != 0 {
		t.Fatal("an answered call is listed as missed")
	}

	// Each call leaves one line for both, even right after another.
	f.lines(bob, conv, "0")
	for _, end := range []callPeer{a, b} { // cancelled, then declined
		id := messaging.NewUUID()
		a.signal(conv, id, "invite")
		b.next(id, "invite", "", alice)
		end.signal(conv, id, "end")
		a.next(id, "end", map[string]string{alice: "cancelled", bob: "declined"}[end.id], end.id)
		b.next(id, "end", map[string]string{alice: "cancelled", bob: "declined"}[end.id], end.id)
		if end.id == alice {
			f.lines(bob, conv, "missed", "0")
		}
	}
	f.lines(alice, conv, "declined", "missed", "0")

	// Lines go with the calls after 60 days.
	ctx := context.Background()
	if _, err := f.pool.Exec(ctx, "UPDATE chat_notices SET created_at = now() - interval '61 days' WHERE value = 'missed'"); err != nil {
		t.Fatal(err)
	}
	if err := hub.PurgeOldCalls(ctx); err != nil {
		t.Fatal(err)
	}
	f.lines(alice, conv, "declined", "0")

	// No microphone on accepting, then an answer that never connects: neither
	// is a refusal nor a call that took place.
	id = messaging.NewUUID()
	a.signal(conv, id, "invite")
	b.next(id, "invite", "", alice)
	b.signal(conv, id, "end", "reason", "failed")
	a.next(id, "end", "declined", bob)
	b.next(id, "end", "declined", bob)
	f.lines(alice, conv, "failed", "declined", "0")
	id = messaging.NewUUID()
	a.signal(conv, id, "invite")
	b.next(id, "invite", "", alice)
	b.signal(conv, id, "accept")
	a.next(id, "accept", "", bob)
	b.next(id, "accept", "", bob)
	a.signal(conv, id, "offer", "data", "sdp")
	b.next(id, "offer", "", alice)
	b.signal(conv, id, "answer", "data", "sdp")
	a.next(id, "answer", "", bob)
	a.signal(conv, id, "end", "reason", "failed")
	a.next(id, "end", "failed", alice)
	f.lines(alice, conv, "failed", "failed", "declined", "0")
}

// lines waits for the chat's call lines, newest first. They are written just after the call ends.
func (f callFixture) lines(user, conv string, want ...string) {
	f.t.Helper()
	var got []string
	for range 60 {
		notices, err := f.msgs.Notices(context.Background(), user, conv)
		if err != nil {
			f.t.Fatal(err)
		}
		got = nil
		for _, n := range notices {
			if n.Kind == "call" {
				got = append(got, n.Value)
			}
		}
		if slices.Equal(got, want) {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	f.t.Fatalf("call lines %v, want %v", got, want)
}

func TestCallRefusalsBusyAndLimits(t *testing.T) {
	f := newCallFixture(t)
	alice, bob, conv := f.chat("ref_alice", "ref_bob")
	carol := createUser(t, f.pool, "ref_carol")
	makeMutual(t, f.pool, alice, carol)
	withCarol, _, err := f.msgs.GetOrCreateDirectConversation(context.Background(), carol, "ref_alice")
	if err != nil {
		t.Fatal(err)
	}
	_, connect := f.hub(realtime.HubConfig{})
	a, b, c := connect(alice), connect(bob), connect(carol)
	refused := func(p callPeer, conversation, reason string) {
		t.Helper()
		id := messaging.NewUUID()
		p.signal(conversation, id, "invite")
		p.next(id, "end", reason, p.id)
	}

	refused(c, conv, "unavailable") // stranger to that chat
	if _, err := f.pool.Exec(t.Context(), "UPDATE conversations SET status = 'pending' WHERE id = $1", conv); err != nil {
		t.Fatal(err)
	}
	refused(a, conv, "unavailable")
	if _, err := f.pool.Exec(t.Context(), "UPDATE conversations SET status = 'accepted' WHERE id = $1", conv); err != nil {
		t.Fatal(err)
	}
	b.quiet()

	id := messaging.NewUUID()
	a.signal(conv, id, "invite")
	b.next(id, "invite", "", alice)
	refused(c, withCarol.ID, "busy") // alice is ringing
	refused(a, conv, "busy")

	// A block ends the live call and refuses the next one, both ways.
	if err := f.msgs.BlockUser(t.Context(), bob, "ref_alice"); err != nil {
		t.Fatal(err)
	}
	a.next(id, "end", "failed", bob)
	b.next(id, "end", "failed", alice)
	refused(a, conv, "unavailable")
	refused(b, conv, "unavailable")
	if f.missed(bob) != 0 {
		t.Fatal("a blocked caller's call is listed")
	}

	// Ten invites a minute; alice has used four.
	for range 6 {
		refused(a, conv, "unavailable")
	}
	refused(a, conv, "limit")

	// Monthly cap: one answered minute uses up a one-minute allowance.
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO calls (id, conversation_id, caller_id, answered_at, ended_at)
		VALUES (gen_random_uuid(), $1, $2, now(), now() + interval '1 minute')`, withCarol.ID, carol); err != nil {
		t.Fatal(err)
	}
	_, capped := f.hub(realtime.HubConfig{CallMinutesPerMonth: 1})
	refused(capped(carol), withCarol.ID, "limit")

	// One caller's share runs out before everyone's; another caller still gets through.
	if _, err := f.pool.Exec(context.Background(), "UPDATE calls SET caller_id = $1 WHERE answered_at IS NOT NULL", carol); err != nil {
		t.Fatal(err)
	}
	_, shared := f.hub(realtime.HubConfig{CallMinutesPerUser: 1})
	refused(shared(carol), withCarol.ID, "limit")
	dan, erin, fresh := f.chat("ref_dan", "ref_erin")
	other := shared(dan)
	ringing := shared(erin)
	ringID := messaging.NewUUID()
	other.signal(fresh, ringID, "invite")
	ringing.next(ringID, "invite", "", dan)

	// Deleting the caller keeps the minutes.
	var total, orphaned int
	if _, err := f.pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", carol); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(context.Background(), "SELECT count(*), count(*) FILTER (WHERE caller_id IS NULL) FROM calls WHERE answered_at IS NOT NULL").Scan(&total, &orphaned); err != nil {
		t.Fatal(err)
	}
	if total == 0 || orphaned != total {
		t.Fatalf("used calls after deleting the caller: %d, without a name: %d", total, orphaned)
	}
}

func TestCallTimeoutsDisconnectAndMissed(t *testing.T) {
	f := newCallFixture(t)
	alice, bob, conv := f.chat("out_alice", "out_bob")
	const short = 500 * time.Millisecond

	hub, connect := f.hub(realtime.HubConfig{CallRingTimeout: short, CallReconnectGrace: short / 2, CallMaxDuration: 2 * short})
	pushed := make(chan string, 8)
	hub.SetOnAway(func(user, _ string) { pushed <- user })
	a := connect(alice)

	// Callee offline: pushed, rung on arrival, unanswered.
	id := messaging.NewUUID()
	a.signal(conv, id, "invite")
	select {
	case user := <-pushed:
		if user != bob {
			t.Fatalf("pushed %s", user)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no push")
	}
	b := connect(bob)
	b.next(id, "invite", "", alice)
	a.next(id, "end", "unanswered", bob)
	b.next(id, "end", "unanswered", alice)
	if f.missed(bob) != 1 || f.missed(alice) != 0 {
		t.Fatalf("missed: bob %d, alice %d", f.missed(bob), f.missed(alice))
	}

	// Declined is not missed; cancelled is.
	id = messaging.NewUUID()
	a.signal(conv, id, "invite")
	b.next(id, "invite", "", alice)
	b.signal(conv, id, "end", "reason", "failed")
	a.next(id, "end", "declined", bob)
	b.next(id, "end", "declined", bob)
	if f.missed(bob) != 1 {
		t.Fatalf("missed after decline: %d", f.missed(bob))
	}
	id = messaging.NewUUID()
	a.signal(conv, id, "invite")
	b.next(id, "invite", "", alice)
	a.signal(conv, id, "end")
	b.next(id, "end", "cancelled", alice)
	a.next(id, "end", "cancelled", alice)
	if f.missed(bob) != 2 {
		t.Fatalf("missed after cancel: %d", f.missed(bob))
	}

	accept := func() string {
		t.Helper()
		id := messaging.NewUUID()
		a.signal(conv, id, "invite")
		b.next(id, "invite", "", alice)
		b.signal(conv, id, "accept")
		a.next(id, "accept", "", bob)
		b.next(id, "accept", "", bob)
		return id
	}

	// Maximum duration counts from the answer, well past the ringing timeout.
	id = accept()
	a.signal(conv, id, "offer", "data", "o")
	b.next(id, "offer", "", alice)
	b.signal(conv, id, "answer", "data", "a")
	a.next(id, "answer", "", bob)
	a.next(id, "end", "hangup", bob)
	b.next(id, "end", "hangup", alice)

	// Back within the grace period keeps the call; staying away ends it.
	_, connect = f.hub(realtime.HubConfig{CallReconnectGrace: short})
	a, b = connect(alice), connect(bob)
	id = accept()
	_ = b.conn.Close(websocket.StatusNormalClosure, "")
	time.Sleep(short / 5)
	b = connect(bob)
	time.Sleep(2 * short)
	a.quiet()
	_ = b.conn.Close(websocket.StatusNormalClosure, "")
	a.next(id, "end", "failed", bob)

	// A ringing caller who drops ends it at once.
	b = connect(bob)
	id = messaging.NewUUID()
	a.signal(conv, id, "invite")
	b.next(id, "invite", "", alice)
	_ = a.conn.Close(websocket.StatusNormalClosure, "")
	b.next(id, "end", "failed", alice)
}

func TestCallAcceptedButNeverAnsweredEnds(t *testing.T) {
	f := newCallFixture(t)
	alice, bob, conv := f.chat("setup_alice", "setup_bob")
	_, connect := f.hub(realtime.HubConfig{CallSetupTimeout: 300 * time.Millisecond})
	a, b := connect(alice), connect(bob)
	id := messaging.NewUUID()
	a.signal(conv, id, "invite")
	b.next(id, "invite", "", alice)
	b.signal(conv, id, "accept")
	a.next(id, "accept", "", bob)
	b.next(id, "accept", "", bob)
	a.next(id, "end", "failed", bob)
	b.next(id, "end", "failed", alice)
}
