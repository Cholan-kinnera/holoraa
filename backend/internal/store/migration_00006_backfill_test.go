package store_test

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

// msgSpec describes one message seeded before migration 00006 runs.
// state: "d" delivered, "u" undelivered, "x" undelivered and soft-deleted.
type msgSpec struct {
	fromAlice bool
	state     string
}

// seedConversation creates an accepted direct conversation between alice and bob with
// messages at sequences 1..len(msgs), and returns the conversation id.
func seedConversation(t *testing.T, pool *pgxpool.Pool, alice, bob string, msgs []msgSpec, deliveredAt time.Time) string {
	t.Helper()
	ctx := context.Background()
	a, b := alice, bob
	if a > b {
		a, b = b, a
	}
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // no-op after commit

	var convID string
	if err := tx.QueryRow(ctx,
		`INSERT INTO conversations (status, user_a_id, user_b_id, initiated_by, last_message_sequence)
		 VALUES ('accepted', $1, $2, $3, $4) RETURNING id`,
		a, b, alice, len(msgs)).Scan(&convID); err != nil {
		t.Fatalf("insert conversation: %v", err)
	}
	for _, u := range []string{alice, bob} {
		if _, err := tx.Exec(ctx,
			`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2)`, convID, u); err != nil {
			t.Fatalf("insert member: %v", err)
		}
	}
	for i, m := range msgs {
		sender := bob
		if m.fromAlice {
			sender = alice
		}
		var delivered, deleted *time.Time
		switch m.state {
		case "d":
			// Later sequences get later timestamps so MAX(delivered_at) is predictable.
			ts := deliveredAt.Add(time.Duration(i) * time.Minute)
			delivered = &ts
		case "x":
			ts := deliveredAt
			deleted = &ts
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO messages (conversation_id, sender_id, client_message_id, content, sequence_num, delivered_at, deleted_at)
			 VALUES ($1, $2, gen_random_uuid(), $3, $4, $5, $6)`,
			convID, sender, fmt.Sprintf("m%d", i+1), i+1, delivered, deleted); err != nil {
			t.Fatalf("insert message %d: %v", i+1, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatalf("commit seed: %v", err)
	}
	return convID
}

func newUser(t *testing.T, pool *pgxpool.Pool, name string) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO users (username, display_name) VALUES ($1, $1) RETURNING id`, name).Scan(&id); err != nil {
		t.Fatalf("insert user %s: %v", name, err)
	}
	return id
}

// Migration 00006 must backfill delivered_sequence gap-safely: the highest delivered incoming
// sequence with no earlier undelivered incoming message, matching the runtime watermark rule.
func TestMigration00006BackfillIsGapSafe(t *testing.T) {
	pool := testdb.Pool(t) // migrated to the latest version
	ctx := context.Background()
	db := stdlib.OpenDBFromPool(pool)

	// Roll back only 00006 so the data is seeded at the previous schema version.
	downThrough00006(t, db)
	var cols int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM information_schema.columns
		 WHERE table_name = 'conversation_members' AND column_name IN ('delivered_sequence', 'delivered_at')`).Scan(&cols); err != nil {
		t.Fatal(err)
	}
	if cols != 0 {
		t.Fatalf("Down left %d delivered_* columns behind", cols)
	}

	alice := newUser(t, pool, "alice_backfill")
	base := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	newBob := func(n string) string { return newUser(t, pool, "bob_backfill_"+n) }

	type tc struct {
		name         string
		bob          string
		msgs         []msgSpec
		wantBobSeq   int64
		wantBobAtSeq int // index (0-based) of the message whose delivered_at is expected; -1 for NULL
		wantAliceSeq int64
	}
	cases := []*tc{
		{name: "gapped 1 delivered, 2 undelivered, 3 delivered",
			msgs:       []msgSpec{{true, "d"}, {true, "u"}, {true, "d"}},
			wantBobSeq: 1, wantBobAtSeq: 0},
		{name: "fully contiguous 1..3 delivered",
			msgs:       []msgSpec{{true, "d"}, {true, "d"}, {true, "d"}},
			wantBobSeq: 3, wantBobAtSeq: 2},
		{name: "no delivered messages",
			msgs:       []msgSpec{{true, "u"}, {true, "u"}},
			wantBobSeq: 0, wantBobAtSeq: -1},
		{name: "empty conversation",
			msgs:       nil,
			wantBobSeq: 0, wantBobAtSeq: -1},
		{name: "first message undelivered, later ones delivered",
			msgs:       []msgSpec{{true, "u"}, {true, "d"}, {true, "d"}},
			wantBobSeq: 0, wantBobAtSeq: -1},
		{name: "soft-deleted undelivered message is not a gap (runtime ignores deleted)",
			msgs:       []msgSpec{{true, "d"}, {true, "x"}, {true, "d"}},
			wantBobSeq: 3, wantBobAtSeq: 2},
		{name: "own messages never count: bob's undelivered own message does not block bob, alice has none delivered",
			msgs:       []msgSpec{{true, "d"}, {false, "u"}, {true, "d"}},
			wantBobSeq: 3, wantBobAtSeq: 2, wantAliceSeq: 0},
	}
	convIDs := make([]string, len(cases))
	for i, c := range cases {
		c.bob = newBob(fmt.Sprintf("%d", i))
		convIDs[i] = seedConversation(t, pool, alice, c.bob, c.msgs, base)
	}

	check := func(phase string) {
		t.Helper()
		for i, c := range cases {
			var gotSeq int64
			var gotAt *time.Time
			if err := pool.QueryRow(ctx,
				`SELECT delivered_sequence, delivered_at FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`,
				convIDs[i], c.bob).Scan(&gotSeq, &gotAt); err != nil {
				t.Fatalf("%s/%s: query bob: %v", phase, c.name, err)
			}
			if gotSeq != c.wantBobSeq {
				t.Errorf("%s/%s: bob delivered_sequence = %d, want %d", phase, c.name, gotSeq, c.wantBobSeq)
			}
			switch {
			case c.wantBobAtSeq < 0 && gotAt != nil:
				t.Errorf("%s/%s: bob delivered_at = %v, want NULL", phase, c.name, gotAt)
			case c.wantBobAtSeq >= 0 && (gotAt == nil || !gotAt.Equal(base.Add(time.Duration(c.wantBobAtSeq)*time.Minute))):
				t.Errorf("%s/%s: bob delivered_at = %v, want %v", phase, c.name, gotAt, base.Add(time.Duration(c.wantBobAtSeq)*time.Minute))
			}
			var aliceSeq int64
			if err := pool.QueryRow(ctx,
				`SELECT delivered_sequence FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`,
				convIDs[i], alice).Scan(&aliceSeq); err != nil {
				t.Fatalf("%s/%s: query alice: %v", phase, c.name, err)
			}
			if aliceSeq != c.wantAliceSeq {
				t.Errorf("%s/%s: alice delivered_sequence = %d, want %d", phase, c.name, aliceSeq, c.wantAliceSeq)
			}
		}
	}

	if _, err := store.RunMigrations(ctx, db, store.OpUp); err != nil {
		t.Fatalf("up 00006 over populated data: %v", err)
	}
	check("first up")

	// A group must not stop the way down.
	if _, err := pool.Exec(ctx, `WITH g AS (INSERT INTO conversations (type, status) VALUES ('group', 'accepted') RETURNING id)
		INSERT INTO conversation_members (conversation_id, user_id, role) SELECT id, $1, 'admin' FROM g`, alice); err != nil {
		t.Fatalf("seed group: %v", err)
	}

	// Down and up again with the populated data: the same watermarks must come back.
	downThrough00006(t, db)
	if _, err := store.RunMigrations(ctx, db, store.OpUp); err != nil {
		t.Fatalf("up 00006 again with data: %v", err)
	}
	check("second up")
}

// downThrough00006 rolls back one migration at a time until 00006 is no longer
// applied, so later migrations do not break this test.
func downThrough00006(t *testing.T, db *sql.DB) {
	t.Helper()
	ctx := context.Background()
	for range 100 {
		statuses, err := store.RunMigrations(ctx, db, store.OpStatus)
		if err != nil {
			t.Fatalf("status: %v", err)
		}
		applied := false
		for _, st := range statuses {
			if st.Source.Version == 6 && st.State == goose.StateApplied {
				applied = true
			}
		}
		if !applied {
			return
		}
		if _, err := store.RunMigrations(ctx, db, store.OpDown); err != nil {
			t.Fatalf("down: %v", err)
		}
	}
	t.Fatal("00006 still applied after 100 down steps")
}
