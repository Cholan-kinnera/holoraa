package realtime_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
)

// group puts the users in a new group, past the signed list, which the hub never reads.
func (f callFixture) group(users ...string) string {
	f.t.Helper()
	id := messaging.NewUUID()
	f.exec(`INSERT INTO conversations (id, type, status) VALUES ($1, 'group', 'accepted')`, id)
	for _, u := range users {
		f.exec(`INSERT INTO conversation_members (conversation_id, user_id, role, state) VALUES ($1, $2, 'member', 'active')`, id, u)
	}
	return id
}

func (f callFixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.pool.Exec(context.Background(), sql, args...); err != nil {
		f.t.Fatal(err)
	}
}

func (p callPeer) hangout(group, join, kind string, extra ...string) {
	p.t.Helper()
	payload := map[string]string{"conversationId": group, "joinId": join, "kind": kind}
	for i := 0; i+1 < len(extra); i += 2 {
		payload[extra[i]] = extra[i+1]
	}
	writeFrame(p.t, p.conn, "hangout.signal", payload)
}

// inside waits for the next room list and checks who is in it, in order.
func (p callPeer) inside(users ...string) {
	p.t.Helper()
	got := nextFrameOfType(p.t, p.frames, "hangout.updated", 3*time.Second).Payload
	list, _ := got["people"].([]interface{})
	if len(list) != len(users) {
		p.t.Fatalf("inside %v, want %v", list, users)
	}
	for i, u := range users {
		if list[i].(map[string]interface{})["userId"] != u {
			p.t.Fatalf("inside %v, want %v", list, users)
		}
	}
}

func (p callPeer) hangoutFrame(kind, reason string) map[string]interface{} {
	p.t.Helper()
	got := nextFrameOfType(p.t, p.frames, "hangout.signal", 3*time.Second).Payload
	r, _ := got["reason"].(string)
	if got["kind"] != kind || r != reason {
		p.t.Fatalf("frame %v, want %s %q", got, kind, reason)
	}
	return got
}

func (p callPeer) noHangoutFrame() {
	p.t.Helper()
	deadline := time.After(250 * time.Millisecond)
	for {
		select {
		case f := <-p.frames:
			if f.Type == "hangout.signal" || f.Type == "hangout.updated" {
				p.t.Fatalf("unexpected hangout frame: %v", f.Payload)
			}
		case <-deadline:
			return
		}
	}
}

// insideEventually skips lists until one holds exactly these people.
func (p callPeer) insideEventually(users ...string) {
	p.t.Helper()
	for {
		got := nextFrameOfType(p.t, p.frames, "hangout.updated", 3*time.Second).Payload
		list, _ := got["people"].([]interface{})
		same := len(list) == len(users)
		for i := 0; same && i < len(users); i++ {
			same = list[i].(map[string]interface{})["userId"] == users[i]
		}
		if same {
			return
		}
	}
}

// noSignal allows room lists but no offer or answer.
func (p callPeer) noSignal() {
	p.t.Helper()
	deadline := time.After(250 * time.Millisecond)
	for {
		select {
		case f := <-p.frames:
			if f.Type == "hangout.signal" {
				p.t.Fatalf("unexpected hangout signal: %v", f.Payload)
			}
		case <-deadline:
			return
		}
	}
}

func hangoutUsers(t *testing.T, f callFixture, names ...string) []string {
	var ids []string
	for _, n := range names {
		ids = append(ids, createUser(t, f.pool, n))
	}
	return ids
}

func TestHangoutJoinSignalAndLeave(t *testing.T) {
	f := newCallFixture(t)
	u := hangoutUsers(t, f, "hg_ana", "hg_bo", "hg_cy", "hg_dee", "hg_eve", "hg_mal")
	group := f.group(u[:5]...)
	hub, connect := f.hub(realtime.HubConfig{})
	a, b, c, d, e, m := connect(u[0]), connect(u[1]), connect(u[2]), connect(u[3]), connect(u[4]), connect(u[5])
	ja, jb := messaging.NewUUID(), messaging.NewUUID()

	// An outsider gets nowhere and hears nothing.
	jm := messaging.NewUUID()
	m.hangout(group, jm, "join")
	m.hangoutFrame("end", "unavailable")

	a.hangout(group, ja, "join")
	a.inside(u[0])
	e.inside(u[0]) // members hear without joining
	// Alone there is nothing to relay, and another's join ID is refused.
	if _, _, err := hub.CallICE(context.Background(), ja, u[0]); !errors.Is(err, realtime.ErrNoCall) {
		t.Fatalf("alone: %v", err)
	}
	b.inside(u[0])
	b.hangout(group, ja, "join")
	b.hangoutFrame("end", "unavailable")
	b.hangout(group, jb, "join")
	a.inside(u[0], u[1])
	b.inside(u[0], u[1])

	// Only the later joiner offers, only the earlier one answers, once each.
	a.hangout(group, ja, "offer", "toUserId", u[1], "data", "wrong-way")
	b.hangout(group, jb, "answer", "toUserId", u[0], "data", "wrong-way")
	m.hangout(group, jm, "offer", "toUserId", u[0], "data", "outsider")
	b.hangout(group, jb, "offer", "toUserId", u[0], "data", "offer")
	got := a.hangoutFrame("offer", "")
	if got["data"] != "offer" || got["fromUserId"] != u[1] || got["fromJoinId"] != jb || got["joinId"] != ja {
		t.Fatalf("offer %v", got)
	}
	a.hangout(group, ja, "answer", "toUserId", u[1], "data", "answer")
	if got := b.hangoutFrame("answer", ""); got["data"] != "answer" {
		t.Fatalf("answer %v", got)
	}
	b.hangout(group, jb, "offer", "toUserId", u[0], "data", "again")
	a.noHangoutFrame()

	// Relay credentials follow the join ID, and only for its owner.
	if _, _, err := hub.CallICE(context.Background(), ja, u[0]); err != nil {
		t.Fatal(err)
	}
	if _, _, err := hub.CallICE(context.Background(), ja, u[1]); !errors.Is(err, realtime.ErrNoCall) {
		t.Fatalf("someone else's join: %v", err)
	}

	// A fifth person finds it full.
	c.hangout(group, messaging.NewUUID(), "join")
	e.inside(u[0], u[1])
	e.inside(u[0], u[1], u[2]) // c is in before d asks: two connections have no order between them
	d.hangout(group, messaging.NewUUID(), "join")
	e.inside(u[0], u[1], u[2], u[3])
	e.hangout(group, messaging.NewUUID(), "join")
	e.hangoutFrame("end", "full")

	b.hangout(group, jb, "leave")
	e.inside(u[0], u[2], u[3])
	if _, _, err := hub.CallICE(context.Background(), jb, u[1]); !errors.Is(err, realtime.ErrNoCall) {
		t.Fatalf("after leaving: %v", err)
	}
}

func TestHangoutBlocksRemovalAndCaps(t *testing.T) {
	f := newCallFixture(t)
	alice, bob, conv := f.chat("hb_alice", "hb_bob")
	cy := createUser(t, f.pool, "hb_cy")
	group := f.group(alice, bob, cy)
	_, connect := f.hub(realtime.HubConfig{HangoutTick: 50 * time.Millisecond, HangoutGBPerMonth: 1})
	a, b, c := connect(alice), connect(bob), connect(cy)
	ja, jb := messaging.NewUUID(), messaging.NewUUID()

	f.exec(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)`, alice, bob)
	a.hangout(group, ja, "join")
	a.inside(alice)
	b.inside()
	c.inside(alice)
	b.hangout(group, jb, "join")
	b.inside(bob) // Alice is not there for Bob, nor Bob for Alice
	c.inside(alice, bob)
	a.inside(alice)
	b.hangout(group, jb, "offer", "toUserId", alice, "data", "blocked")
	a.noHangoutFrame()

	// In a hangout means busy for a call, both ways.
	call := messaging.NewUUID()
	a.signal(conv, call, "invite")
	a.next(call, "end", "unavailable", alice) // blocked: says nothing more

	// Leaving the group puts them out.
	f.exec(`UPDATE conversation_members SET state = 'left' WHERE conversation_id = $1 AND user_id = $2`, group, bob)
	b.hangoutFrame("end", "unavailable")
	c.inside(alice)

	// A used-up month ends the room and refuses the next join.
	f.exec(`INSERT INTO hangout_usage (user_id, month, kbits) VALUES ($1, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 8000000)`, cy)
	a.hangoutFrame("end", "limit")
	c.hangout(group, messaging.NewUUID(), "join")
	c.hangoutFrame("end", "limit")
}

func TestHangoutCountsTrafficAndKeepsAPlace(t *testing.T) {
	f := newCallFixture(t)
	u := hangoutUsers(t, f, "hc_ana", "hc_bo", "hc_cy")
	group := f.group(u...)
	_, connect := f.hub(realtime.HubConfig{HangoutTick: 50 * time.Millisecond, CallReconnectGrace: time.Second})
	a, b, c := connect(u[0]), connect(u[1]), connect(u[2])
	ja, jb := messaging.NewUUID(), messaging.NewUUID()
	a.hangout(group, ja, "join")
	c.inside(u[0])
	b.hangout(group, jb, "join")
	c.inside(u[0], u[1])
	time.Sleep(300 * time.Millisecond)

	var kbits int64
	if err := f.pool.QueryRow(context.Background(), `SELECT kbits FROM hangout_usage WHERE user_id = $1`, u[0]).Scan(&kbits); err != nil {
		t.Fatal(err)
	}
	if kbits < 2600*2/10 { // one stream of 2.6 Mbit/s for at least 0.2 s
		t.Fatalf("counted %d kbit", kbits)
	}

	// A dropped connection holds the place; the same join ID takes it back.
	_ = b.conn.CloseNow()
	b2 := connect(u[1])
	b2.inside(u[0], u[1])
	b2.hangout(group, jb, "join")
	b2.inside(u[0], u[1])
	c.noHangoutFrame()
	// Another join by the same person replaces the first.
	a2 := connect(u[0])
	a2.inside(u[0], u[1])
	ja2 := messaging.NewUUID()
	a2.hangout(group, ja2, "join")
	a.hangoutFrame("end", "elsewhere")
	c.inside(u[1], u[0])

	// An offer sent while someone is away reaches them when they are back.
	j := messaging.NewUUID()
	c.hangout(group, j, "join")
	c.inside(u[1], u[0], u[2])
	_ = a2.conn.CloseNow()
	time.Sleep(100 * time.Millisecond)
	c.hangout(group, j, "offer", "toUserId", u[0], "data", "while-away")
	time.Sleep(100 * time.Millisecond)
	a3 := connect(u[0])
	a3.hangout(group, ja2, "join")
	if got := a3.hangoutFrame("offer", ""); got["data"] != "while-away" {
		t.Fatalf("offer %v", got)
	}
	c.hangout(group, j, "leave")
	c.inside(u[1], u[0])

	// A held offer is dropped when a block lands before they are back.
	j = messaging.NewUUID()
	c.hangout(group, j, "join")
	c.inside(u[1], u[0], u[2])
	_ = a3.conn.CloseNow()
	time.Sleep(100 * time.Millisecond)
	c.hangout(group, j, "offer", "toUserId", u[0], "data", "then-blocked")
	time.Sleep(100 * time.Millisecond)
	f.exec(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)`, u[0], u[2])
	a3 = connect(u[0])
	a3.hangout(group, ja2, "join")
	a3.noSignal()
	f.exec(`DELETE FROM blocks`)
	c.hangout(group, j, "leave")
	a3.hangout(group, ja2, "leave")
	c.insideEventually(u[1])

	// A connection that stays gone gives up the place.
	_ = b2.conn.CloseNow()
	c.inside()
}
