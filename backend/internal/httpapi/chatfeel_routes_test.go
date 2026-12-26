package httpapi

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestReactionsAndLastSeenSetting(t *testing.T) {
	f := newAuthFixture(t)
	alice, bob, mallory := f.signIn(t, "feel-a@example.test"), f.signIn(t, "feel-b@example.test"), f.signIn(t, "feel-m@example.test")
	write := func(cookie *http.Cookie) map[string]string {
		return map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: f.csrf(t, cookie)}
	}
	for cookie, name := range map[*http.Cookie]string{alice: "f_alice", bob: "f_bob", mallory: "f_mallory"} {
		if rec := f.do(http.MethodPatch, "/v1/me", `{"username":"`+name+`"}`, write(cookie), cookie); rec.Code != http.StatusOK {
			t.Fatalf("username: %d %s", rec.Code, rec.Body)
		}
	}

	// Alice and Bob follow each other, so their chat is accepted at once.
	f.do(http.MethodPost, "/v1/users/f_bob/follow", "", write(alice), alice)
	f.do(http.MethodPost, "/v1/users/f_alice/follow", "", write(bob), bob)
	rec := f.do(http.MethodPost, "/v1/conversations/direct", `{"targetUsername":"f_bob"}`, write(alice), alice)
	var conv struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &conv); err != nil || conv.Status != "accepted" {
		t.Fatalf("direct chat: %d %s", rec.Code, rec.Body)
	}
	rec = f.do(http.MethodPost, "/v1/conversations/"+conv.ID+"/messages",
		`{"clientMessageId":"11111111-1111-4111-8111-111111111111","content":"e2e1.a.b"}`, write(alice), alice)
	var msg struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &msg); err != nil || msg.ID == "" {
		t.Fatalf("send: %d %s", rec.Code, rec.Body)
	}

	path := "/v1/conversations/" + conv.ID + "/messages/" + msg.ID + "/reaction"
	body := `{"clientReactionId":"22222222-2222-4222-8222-222222222222","content":"e2e1.c.d"}`
	list := func(cookie *http.Cookie, want int) int {
		t.Helper()
		rec := f.do(http.MethodGet, "/v1/conversations/"+conv.ID+"/reactions", "", nil, cookie)
		var got struct {
			Reactions []any `json:"reactions"` // any: only the count is checked
		}
		if rec.Code == http.StatusOK {
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
		}
		if rec.Code != want {
			t.Fatalf("list: %d, want %d: %s", rec.Code, want, rec.Body)
		}
		return len(got.Reactions)
	}
	put := func(cookie *http.Cookie, body string, want int) {
		t.Helper()
		if rec := f.do(http.MethodPut, path, body, write(cookie), cookie); rec.Code != want {
			t.Fatalf("put: %d, want %d: %s", rec.Code, want, rec.Body)
		}
	}

	put(bob, `{"clientReactionId":"22222222-2222-4222-8222-222222222222","content":"plain heart"}`, http.StatusBadRequest)
	put(mallory, body, http.StatusNotFound)
	list(mallory, http.StatusNotFound)
	put(bob, body, http.StatusNoContent)
	put(bob, body, http.StatusNoContent)
	if n := list(alice, http.StatusOK); n != 1 {
		t.Fatalf("one reaction per person, got %d", n)
	}
	if rec := f.do(http.MethodDelete, path, "", write(bob), bob); rec.Code != http.StatusNoContent || list(alice, http.StatusOK) != 0 {
		t.Fatalf("remove: %d", rec.Code)
	}

	// Each setting can be changed on its own.
	rec = f.do(http.MethodPatch, "/v1/me/settings", `{"showLastSeen":false}`, write(alice), alice)
	if rec.Code != http.StatusOK || rec.Body.String() != `{"readReceiptsEnabled":true,"showLastSeen":false}`+"\n" {
		t.Fatalf("settings: %d %q", rec.Code, rec.Body.String())
	}

	// A block stops reactions.
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO blocks (blocker_id, blocked_id)
		SELECT a.id, b.id FROM users a, users b WHERE a.username = 'f_alice' AND b.username = 'f_bob'`); err != nil {
		t.Fatal(err)
	}
	put(bob, body, http.StatusNotFound)
}
