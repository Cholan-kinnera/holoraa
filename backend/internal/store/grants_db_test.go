package store_test

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

// The runtime role has column-level grants, so a new column can work for the
// owner and fail in production. Everything happens in one rolled-back
// transaction, so the role never outlives the test.
func TestRuntimeRoleCanDoWhatTheCodeDoes(t *testing.T) {
	pool := testdb.Pool(t)
	ctx := context.Background()
	files, err := filepath.Glob("../../db/migrations/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("migrations: %v", err)
	}
	blocks := regexp.MustCompile(`(?s)-- \+goose StatementBegin\s*(DO \$\$.*?\$\$;)`)

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	exec := func(sql string) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	var exists bool
	if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app')").Scan(&exists); err != nil {
		t.Fatal(err)
	}
	if !exists {
		exec("CREATE ROLE holoraa_app NOLOGIN")
	}
	exec("GRANT USAGE ON SCHEMA public TO holoraa_app")
	for _, file := range files {
		sql, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		body, _, _ := strings.Cut(string(sql), "-- +goose Down")
		for _, block := range blocks.FindAllStringSubmatch(body, -1) {
			if regexp.MustCompile(`holoraa_app`).MatchString(block[1]) {
				exec(block[1])
			}
		}
	}
	exec("SET LOCAL ROLE holoraa_app")
	exec("UPDATE conversations SET temp_on = true WHERE false")
	exec("UPDATE conversations SET theme = 'ocean', wallpaper = 'grid' WHERE false")
	exec("UPDATE conversations SET nickname_a = 'x', nickname_b = 'y' WHERE false")
	exec("UPDATE conversations SET status = 'accepted', accepted_at = now(), updated_at = now() WHERE false")
	exec("UPDATE users SET last_seen_at = now() WHERE false")
	exec("SELECT 1 FROM conversation_members WHERE false FOR UPDATE")
	exec("UPDATE conversation_members SET pinned = true, muted = true WHERE false")
	exec("INSERT INTO kept_messages (message_id, conversation_id) SELECT id, conversation_id FROM messages WHERE false")
	exec("SELECT count(*) FROM kept_messages")
	exec("INSERT INTO chat_notices (conversation_id, actor_id, kind, value) SELECT id, user_a_id, 'theme', 'ocean' FROM conversations WHERE false RETURNING *")
	exec("UPDATE chat_notices SET value = 'rose', created_at = now() WHERE false RETURNING *")
	exec("DELETE FROM chat_notices WHERE false")
	exec("DELETE FROM kept_messages WHERE false")
	exec("INSERT INTO files (id, conversation_id, user_id, size) SELECT id, id, user_a_id, 1 FROM conversations WHERE false")
	exec("UPDATE files SET message_id = NULL, sent = true WHERE false")
	exec("DELETE FROM files WHERE false")
	exec("UPDATE messages SET content = 'x', opened_at = now() WHERE false")
	exec("DELETE FROM messages WHERE false")
	exec(`INSERT INTO push_subscriptions (endpoint, user_id, session_id)
		SELECT 'x', user_id, id FROM sessions WHERE false
		ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id, created_at = now()`)
	exec("DELETE FROM push_subscriptions p USING sessions s WHERE s.id = p.session_id AND false")
	exec(`INSERT INTO passwords (user_id, hash) SELECT id, 'x' FROM users WHERE false
		ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now()`)
	exec("SELECT 1 FROM passwords WHERE false FOR SHARE")
	exec("UPDATE sessions SET via_code = false WHERE false")
	exec(`INSERT INTO sessions (user_id, token_hash, idle_expires_at, absolute_expires_at, via_code)
		SELECT id, ''::bytea, now(), now(), true FROM users WHERE false`)
	exec(`INSERT INTO auth_events (kind, ip_hash) VALUES ('password_failed', decode(repeat('00', 32), 'hex'))`)
	exec("DELETE FROM auth_events WHERE kind = 'password_failed'")
}
