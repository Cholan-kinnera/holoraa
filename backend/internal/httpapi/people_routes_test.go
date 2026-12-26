package httpapi

import (
	"net/http"
	"strings"
	"testing"
)

// Followers and follows: only your own list, and only you can drop your followers.
func TestFollowPeopleAndRemoveFollower(t *testing.T) {
	f := newRealtimeFixture(t)
	alice := f.signIn(t, "people-a@example.test")
	bob := f.signIn(t, "people-b@example.test")
	write := func(cookie *http.Cookie, username string) map[string]string {
		h := map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: f.csrf(t, cookie)}
		if rec := f.do(http.MethodPatch, "/v1/me", `{"username":"`+username+`"}`, h, cookie); rec.Code != http.StatusOK {
			t.Fatalf("username: %d %s", rec.Code, rec.Body)
		}
		return h
	}
	aliceH, bobH := write(alice, "people_alice"), write(bob, "people_bob")
	do := func(method, path string, headers map[string]string, cookie *http.Cookie, want int) string {
		t.Helper()
		rec := f.do(method, path, "", headers, cookie)
		if rec.Code != want {
			t.Fatalf("%s %s: %d, want %d: %s", method, path, rec.Code, want, rec.Body)
		}
		return rec.Body.String()
	}
	do(http.MethodPost, "/v1/users/people_alice/follow", bobH, bob, http.StatusNoContent)

	list := do(http.MethodGet, "/v1/me/people", nil, alice, http.StatusOK)
	if !strings.Contains(list, `"username":"people_bob"`) || !strings.Contains(list, `"followsYou":true`) || !strings.Contains(list, `"youFollow":false`) {
		t.Fatalf("list: %s", list)
	}
	do(http.MethodGet, "/v1/me/people", nil, nil, http.StatusUnauthorized)

	// A block by the other side must not show; the caller's own block does.
	do(http.MethodPost, "/v1/users/people_alice/block", bobH, bob, http.StatusNoContent)
	if list = do(http.MethodGet, "/v1/me/people", nil, alice, http.StatusOK); !strings.Contains(list, "people_bob") {
		t.Fatalf("block revealed: %s", list)
	}
	if list = do(http.MethodGet, "/v1/me/people", nil, bob, http.StatusOK); list != "{\"people\":[]}\n" {
		t.Fatalf("blocked person listed: %q", list)
	}
	do(http.MethodDelete, "/v1/users/people_alice/block", bobH, bob, http.StatusNoContent)

	// Needs the CSRF header; and Bob removing Alice as his follower changes nothing of hers.
	do(http.MethodDelete, "/v1/me/followers/people_bob", map[string]string{"Origin": testOrigin}, alice, http.StatusForbidden)
	do(http.MethodDelete, "/v1/me/followers/people_alice", bobH, bob, http.StatusNoContent)
	if list = do(http.MethodGet, "/v1/me/people", nil, alice, http.StatusOK); !strings.Contains(list, "people_bob") {
		t.Fatalf("follower lost: %s", list)
	}
	do(http.MethodDelete, "/v1/me/followers/people_bob", aliceH, alice, http.StatusNoContent)
	for _, c := range []*http.Cookie{alice, bob} {
		if list = do(http.MethodGet, "/v1/me/people", nil, c, http.StatusOK); list != "{\"people\":[]}\n" {
			t.Fatalf("after removal: %q", list)
		}
	}
}
