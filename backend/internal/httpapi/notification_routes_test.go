package httpapi

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
)

func TestNotificationsFollowSeenAndBlock(t *testing.T) {
	f := newAuthFixture(t)
	alice := f.signIn(t, "n-alice@example.test")
	bob := f.signIn(t, "n-bob@example.test")
	write := func(cookie *http.Cookie) map[string]string {
		return map[string]string{"Origin": testOrigin, "X-CSRF-Token": f.csrf(t, cookie), "Content-Type": jsonCT}
	}
	for cookie, name := range map[*http.Cookie]string{alice: "n_alice", bob: "n_bob"} {
		if rec := f.do(http.MethodPatch, "/v1/me", `{"username":"`+name+`"}`, write(cookie), cookie); rec.Code != http.StatusOK {
			t.Fatalf("set username: %d %s", rec.Code, rec.Body.String())
		}
	}
	list := func() []profile.Notification {
		rec := f.do(http.MethodGet, "/v1/notifications", "", nil, alice)
		if rec.Code != http.StatusOK {
			t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
		}
		var body notificationsResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body.Notifications
	}

	if rec := f.do(http.MethodPost, "/v1/users/n_alice/follow", "", write(bob), bob); rec.Code != http.StatusNoContent {
		t.Fatalf("follow: %d %s", rec.Code, rec.Body.String())
	}
	got := list()
	if len(got) != 1 || got[0].Kind != "follow" || got[0].Username != "n_bob" || !got[0].Unread {
		t.Fatalf("after follow: %+v", got)
	}

	through := `{"through":"` + got[0].At.Format(time.RFC3339Nano) + `"}`
	if rec := f.do(http.MethodPost, "/v1/notifications/seen", through, map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, alice); rec.Code != http.StatusForbidden {
		t.Fatalf("seen without CSRF token: %d, want 403", rec.Code)
	}
	older := `{"through":"` + got[0].At.Add(-time.Second).Format(time.RFC3339Nano) + `"}`
	if rec := f.do(http.MethodPost, "/v1/notifications/seen", older, write(alice), alice); rec.Code != http.StatusNoContent || !list()[0].Unread {
		t.Fatalf("something newer than what was shown must stay unread: %d", rec.Code)
	}
	if rec := f.do(http.MethodPost, "/v1/notifications/seen", through, write(alice), alice); rec.Code != http.StatusNoContent {
		t.Fatalf("seen: %d %s", rec.Code, rec.Body.String())
	}
	if got := list(); len(got) != 1 || got[0].Unread {
		t.Fatalf("after seen: %+v", got)
	}

	rec := f.do(http.MethodGet, "/v1/users/n_alice", "", nil, bob)
	var public publicProfileBody
	if err := json.Unmarshal(rec.Body.Bytes(), &public); err != nil || !public.IsFollowing {
		t.Fatalf("public profile should say bob follows alice: %d %s", rec.Code, rec.Body.String())
	}
	var counts struct {
		Followers *int `json:"followersCount"`
		Following *int `json:"followingCount"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &counts); err != nil || counts.Followers == nil || *counts.Followers != 1 || *counts.Following != 0 {
		t.Fatalf("alice should show one follower and follow nobody: %s", rec.Body)
	}

	if _, err := f.pool.Exec(t.Context(), `INSERT INTO blocks (blocker_id, blocked_id)
		SELECT a.id, b.id FROM users a, users b WHERE a.username = 'n_alice' AND b.username = 'n_bob'`); err != nil {
		t.Fatal(err)
	}
	if got := list(); len(got) != 0 {
		t.Fatalf("blocked person still listed: %+v", got)
	}

	// The blocked side must not be able to tell: what was there stays.
	if _, err := f.pool.Exec(t.Context(), `DELETE FROM blocks`); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO blocks (blocker_id, blocked_id)
		SELECT b.id, a.id FROM users a, users b WHERE a.username = 'n_alice' AND b.username = 'n_bob'`); err != nil {
		t.Fatal(err)
	}
	if got := list(); len(got) != 1 {
		t.Fatalf("an older notification vanished when its sender blocked the reader: %+v", got)
	}
	if rec := f.do(http.MethodGet, "/v1/notifications", "", nil, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("without a session: %d, want 401", rec.Code)
	}
}
