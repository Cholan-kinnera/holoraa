package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestNotesAudienceBlockAndExpiry(t *testing.T) {
	f := newAuthFixture(t)
	alice, bob, mallory := f.signIn(t, "note-a@example.test"), f.signIn(t, "note-b@example.test"), f.signIn(t, "note-m@example.test")
	write := func(cookie *http.Cookie) map[string]string {
		return map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: f.csrf(t, cookie)}
	}
	for cookie, name := range map[*http.Cookie]string{alice: "t_alice", bob: "t_bob", mallory: "t_mallory"} {
		if rec := f.do(http.MethodPatch, "/v1/me", `{"username":"`+name+`"}`, write(cookie), cookie); rec.Code != http.StatusOK {
			t.Fatalf("username: %d %s", rec.Code, rec.Body)
		}
	}
	f.do(http.MethodPost, "/v1/users/t_bob/follow", "", write(alice), alice)
	f.do(http.MethodPost, "/v1/users/t_alice/follow", "", write(bob), bob)
	if rec := f.do(http.MethodPost, "/v1/conversations/direct", `{"targetUsername":"t_bob"}`, write(alice), alice); rec.Code >= 300 {
		t.Fatalf("direct chat: %d %s", rec.Code, rec.Body)
	}
	seen := func(cookie *http.Cookie) []string {
		t.Helper()
		rec := f.do(http.MethodGet, "/v1/notes", "", nil, cookie)
		var got struct {
			Notes []struct {
				Body string `json:"body"`
			} `json:"notes"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || rec.Code != http.StatusOK {
			t.Fatalf("list: %d %s", rec.Code, rec.Body)
		}
		out := []string{}
		for _, n := range got.Notes {
			out = append(out, n.Body)
		}
		return out
	}
	put := func(body string, headers map[string]string, want int) {
		t.Helper()
		if rec := f.do(http.MethodPut, "/v1/me/note", body, headers, alice); rec.Code != want {
			t.Fatalf("put %s: %d, want %d: %s", body, rec.Code, want, rec.Body)
		}
	}

	put(`{"body":"   "}`, write(alice), http.StatusBadRequest)
	put(`{"body":"two\nlines"}`, write(alice), http.StatusBadRequest)
	put(`{"body":"`+strings.Repeat("é", 61)+`"}`, write(alice), http.StatusBadRequest)
	put(`{"body":"x"}`, map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, http.StatusForbidden)
	put(`{"body":"`+strings.Repeat("é", 60)+`"}`, write(alice), http.StatusNoContent)
	put(`{"body":" at the library "}`, write(alice), http.StatusNoContent)

	if got := seen(bob); len(got) != 1 || got[0] != "at the library" {
		t.Fatalf("a chat partner should see the latest note: %v", got)
	}
	if got := seen(mallory); len(got) != 0 {
		t.Fatalf("a stranger sees notes: %v", got)
	}
	if rec := f.do(http.MethodGet, "/v1/notes", "", nil, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("signed out: %d", rec.Code)
	}

	exec := func(sql string) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), sql); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO blocks (blocker_id, blocked_id)
		SELECT a.id, b.id FROM users a, users b WHERE a.username = 't_bob' AND b.username = 't_alice'`)
	if got := seen(bob); len(got) != 0 {
		t.Fatalf("blocked pair still shares notes: %v", got)
	}
	exec(`DELETE FROM blocks`)
	exec(`UPDATE notes SET created_at = now() - interval '25 hours'`)
	if len(seen(bob)) != 0 || len(seen(alice)) != 0 {
		t.Fatal("an expired note is still shown")
	}
	put(`{"body":"new"}`, write(alice), http.StatusNoContent)
	if rec := f.do(http.MethodDelete, "/v1/me/note", "", write(alice), alice); rec.Code != http.StatusNoContent || len(seen(bob)) != 0 {
		t.Fatalf("delete: %d", rec.Code)
	}
}
