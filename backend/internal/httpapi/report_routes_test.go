package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/health"
	"github.com/Cholan-kinnera/holoraa/backend/internal/mail"
	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
	"github.com/Cholan-kinnera/holoraa/backend/internal/report"
)

type unsureSender struct{ sent int }

func (u *unsureSender) Send(context.Context, mail.Message) error {
	u.sent++
	return mail.ErrAmbiguousDelivery
}

func TestReports(t *testing.T) {
	f := newAuthFixture(t)
	alice, bob, owner := f.signIn(t, "rep-a@example.test"), f.signIn(t, "rep-b@example.test"), f.signIn(t, "rep-o@example.test")
	log := slog.New(slog.DiscardHandler)
	msgs := messaging.NewService(f.pool)
	serve := func(ownerID string) {
		f.h = NewRouter(Deps{
			Log: log, Health: health.New(f.pool, 0, log), Auth: f.auth, Profiles: profile.NewRepo(f.pool), Messaging: msgs,
			Reports:  report.New(f.pool, f.mail, ownerID, "https://site.example", log),
			Security: Security{CookieName: testCookieName, CookieSecure: true, AllowedOrigins: []string{testOrigin}},
		})
	}
	serve("")
	write := func(cookie *http.Cookie) map[string]string {
		return map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: f.csrf(t, cookie)}
	}
	ids := map[*http.Cookie]string{}
	for cookie, name := range map[*http.Cookie]string{alice: "t_alice", bob: "t_bob", owner: "t_owner"} {
		rec := f.do(http.MethodPatch, "/v1/me", `{"username":"`+name+`"}`, write(cookie), cookie)
		var got struct {
			User struct {
				ID string `json:"id"`
			} `json:"user"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || rec.Code != http.StatusOK || got.User.ID == "" {
			t.Fatalf("username: %d %s", rec.Code, rec.Body)
		}
		ids[cookie] = got.User.ID
	}
	send := func(who *http.Cookie, target, body string, want int) {
		t.Helper()
		if rec := f.do(http.MethodPost, "/v1/users/"+target+"/report", body, write(who), who); rec.Code != want {
			t.Fatalf("report %s: %d, want %d: %s", body, rec.Code, want, rec.Body)
		}
	}
	list := func(who *http.Cookie, want int) []report.Report {
		t.Helper()
		rec := f.do(http.MethodGet, "/v1/reports", "", nil, who)
		if rec.Code != want {
			t.Fatalf("list: %d, want %d: %s", rec.Code, want, rec.Body)
		}
		var got struct {
			Reports []report.Report `json:"reports"`
		}
		if want == http.StatusOK {
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
		}
		return got.Reports
	}

	// Without an owner the page exists for nobody.
	list(owner, http.StatusNotFound)
	serve(ids[owner])
	list(alice, http.StatusNotFound)
	list(nil, http.StatusUnauthorized)

	conv, _, err := msgs.GetOrCreateDirectConversation(t.Context(), ids[alice], "t_bob")
	if err != nil {
		t.Fatal(err)
	}
	mine, err := msgs.SendMessage(t.Context(), ids[alice], conv.ID, messaging.NewUUID(), "e2e1.mine")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := msgs.AcceptConversation(t.Context(), ids[bob], conv.ID); err != nil {
		t.Fatal(err)
	}
	theirs, err := msgs.SendMessage(t.Context(), ids[bob], conv.ID, messaging.NewUUID(), "e2e1.theirs")
	if err != nil {
		t.Fatal(err)
	}
	with := func(messages string) string {
		return `{"reason":"harassment","note":" stop ","messages":[` + messages + `]}`
	}
	show := func(id string) string { return `{"id":"` + id + `","text":"rude words"}` }

	send(alice, "t_bob", `{"reason":"boring","note":"","messages":[]}`, http.StatusBadRequest)
	send(alice, "t_bob", `{"reason":"spam","note":"`+strings.Repeat("x", 501)+`","messages":[]}`, http.StatusBadRequest)
	send(alice, "t_bob", `{"reason":"spam","note":"\u0000","messages":[]}`, http.StatusBadRequest)
	send(alice, "t_alice", with(""), http.StatusBadRequest)
	send(alice, "nobody_here", with(""), http.StatusNotFound)
	send(owner, "%00abc", with(""), http.StatusNotFound)
	send(owner, "%FFabc", with(""), http.StatusNotFound)
	send(alice, "t_bob", with(show(mine.ID)), http.StatusBadRequest)                       // not theirs
	send(owner, "t_bob", with(show(theirs.ID)), http.StatusBadRequest)                     // not in that chat
	send(alice, "t_bob", with(show(theirs.ID)+","+show(theirs.ID)), http.StatusBadRequest) // twice
	if got := list(owner, http.StatusOK); len(got) != 0 {
		t.Fatalf("a refused report was stored: %+v", got)
	}

	f.mail.msgs = nil
	send(alice, "T_Bob", with(show(theirs.ID)), http.StatusNoContent)
	send(alice, "t_bob", with(""), http.StatusNoContent)
	send(alice, "t_bob", with(""), http.StatusNoContent) // the tenth of the day
	send(alice, "t_bob", with(""), http.StatusTooManyRequests)

	// One email for all of them, with no names or words from the report.
	if len(f.mail.msgs) != 1 || f.mail.msgs[0].To != "rep-o@example.test" {
		t.Fatalf("emails: %+v", f.mail.msgs)
	}
	for _, secret := range []string{"alice", "bob", "rude", "stop", "harassment"} {
		if m := f.mail.msgs[0]; strings.Contains(strings.ToLower(m.Subject+m.Text), secret) {
			t.Fatalf("the email says %q: %s", secret, m.Text)
		}
	}

	// The ones that came within the hour are announced after it, once.
	if _, err := f.pool.Exec(t.Context(), `UPDATE reports SET announced_at = announced_at - interval '2 hours'`); err != nil {
		t.Fatal(err)
	}
	sweep := report.New(f.pool, f.mail, ids[owner], "", log)
	var wg sync.WaitGroup
	for range 10 {
		wg.Go(func() {
			if err := sweep.Announce(t.Context()); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if len(f.mail.msgs) != 2 {
		t.Fatalf("emails after an hour: %d, want 2", len(f.mail.msgs))
	}

	// An email that may have gone out is not sent again.
	if _, err := f.pool.Exec(t.Context(), `UPDATE reports SET announced_at = NULL`); err != nil {
		t.Fatal(err)
	}
	unsure := &unsureSender{}
	sweep = report.New(f.pool, unsure, ids[owner], "", log)
	for range 2 {
		if err := sweep.Announce(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if unsure.sent != 1 {
		t.Fatalf("an uncertain email was tried %d times", unsure.sent)
	}

	got := list(owner, http.StatusOK)
	first := got[len(got)-1]
	if len(got) != 3 || first.ReporterUsername == nil || *first.ReporterUsername != "t_alice" || first.ReportedUsername != "t_bob" ||
		first.Note != "stop" || len(first.Messages) != 1 || first.Messages[0].Text != "rude words" ||
		first.Messages[0].SentAt.Unix() != theirs.CreatedAt.Unix() {
		t.Fatalf("reports: %+v", got)
	}

	resolve := func(who *http.Cookie, id string, want int) {
		t.Helper()
		if rec := f.do(http.MethodPost, "/v1/reports/"+id+"/resolve", "", write(who), who); rec.Code != want {
			t.Fatalf("resolve: %d, want %d: %s", rec.Code, want, rec.Body)
		}
	}
	resolve(alice, first.ID, http.StatusNotFound)
	resolve(owner, "nonsense", http.StatusNotFound)
	resolve(owner, first.ID, http.StatusNoContent)

	// Suspending: the owner only, not themselves, and it can be undone.
	suspend := func(who *http.Cookie, id, what string, want int) {
		t.Helper()
		if rec := f.do(http.MethodPost, "/v1/reports/"+id+"/"+what, "", write(who), who); rec.Code != want {
			t.Fatalf("%s: %d, want %d: %s", what, rec.Code, want, rec.Body)
		}
	}
	signInAsBob := func() *http.Response {
		// Forget earlier codes, so the send limits don't get in the way.
		if _, err := f.pool.Exec(t.Context(), `DELETE FROM auth_events`); err != nil {
			t.Fatal(err)
		}
		rec := f.do(http.MethodPost, "/v1/auth/otp", `{"email":"rep-b@example.test"}`,
			map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, nil)
		var sent struct {
			ChallengeID string `json:"challengeId"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &sent); err != nil || rec.Code != http.StatusAccepted {
			t.Fatalf("send: %d %s", rec.Code, rec.Body)
		}
		return f.do(http.MethodPost, "/v1/auth/otp/verify", `{"challengeId":"`+sent.ChallengeID+`","code":"`+f.mail.lastCode(t)+`"}`,
			map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, nil).Result()
	}
	if rec := f.do(http.MethodPut, "/v1/me/password", `{"password":"a long passphrase"}`, write(bob), bob); rec.Code != http.StatusNoContent {
		t.Fatalf("set password: %d %s", rec.Code, rec.Body)
	}
	password := func(want int) {
		t.Helper()
		rec := f.do(http.MethodPost, "/v1/auth/password/sign-in", `{"identifier":"t_bob","password":"a long passphrase"}`,
			map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, nil)
		if rec.Code != want {
			t.Fatalf("password sign-in: %d, want %d: %s", rec.Code, want, rec.Body)
		}
	}
	suspend(alice, first.ID, "suspend", http.StatusNotFound)
	suspend(owner, "nonsense", "suspend", http.StatusNotFound)
	suspend(owner, first.ID, "suspend", http.StatusNoContent)
	suspend(owner, first.ID, "suspend", http.StatusNoContent)
	if rec := f.do(http.MethodGet, "/v1/auth/session", "", nil, bob); rec.Code != http.StatusUnauthorized {
		t.Fatalf("suspended session: %d", rec.Code)
	}
	if res := signInAsBob(); res.StatusCode != http.StatusLocked || len(res.Cookies()) != 0 {
		t.Fatalf("suspended sign-in: %d, %d cookies", res.StatusCode, len(res.Cookies()))
	}
	// More tries than the limit for wrong passwords: the right one never counts.
	for range 8 {
		password(http.StatusLocked)
	}
	suspend(owner, first.ID, "unsuspend", http.StatusNoContent)
	password(http.StatusOK)
	if res := signInAsBob(); res.StatusCode != http.StatusOK {
		t.Fatalf("sign-in after unsuspending: %d", res.StatusCode)
	}
	// A report about the owner cannot suspend the owner.
	var aboutMe string
	if err := f.pool.QueryRow(t.Context(), `INSERT INTO reports (reporter_id, reported_id, reported_username, reason)
		VALUES ($1, $2, 't_owner', 'spam') RETURNING id::text`, ids[alice], ids[owner]).Scan(&aboutMe); err != nil {
		t.Fatal(err)
	}
	suspend(owner, aboutMe, "suspend", http.StatusBadRequest)
	if _, err := f.pool.Exec(t.Context(), `DELETE FROM reports WHERE id = $1`, aboutMe); err != nil {
		t.Fatal(err)
	}

	// Deleting both accounts leaves the report, and the reported name on it.
	if _, err := f.pool.Exec(t.Context(), `DELETE FROM users WHERE username IN ('t_alice', 't_bob')`); err != nil {
		t.Fatal(err)
	}
	got = list(owner, http.StatusOK)
	last := got[len(got)-1]
	if last.ID != first.ID || last.ResolvedAt == nil || !last.AccountDeleted || last.ReporterUsername != nil || last.ReportedUsername != "t_bob" {
		t.Fatalf("after deletion: %+v", last)
	}

	if _, err := f.pool.Exec(t.Context(), `UPDATE reports SET created_at = now() - interval '91 days' WHERE id = $1`, first.ID); err != nil {
		t.Fatal(err)
	}
	if err := report.New(f.pool, f.mail, "", "", log).Purge(t.Context()); err != nil {
		t.Fatal(err)
	}
	var left int
	if err := f.pool.QueryRow(t.Context(), `SELECT count(*) FROM reports`).Scan(&left); err != nil || left != 2 {
		t.Fatalf("after 90 days: %d left, %v", left, err)
	}

	// Of a suspended account's old reports, the newest one stays, so it can be undone.
	var carol, newest string
	if err := f.pool.QueryRow(t.Context(), `INSERT INTO users (username, suspended_at) VALUES ('t_carol', now()) RETURNING id::text`).Scan(&carol); err != nil {
		t.Fatal(err)
	}
	for _, days := range []int{93, 92, 91} {
		if err := f.pool.QueryRow(t.Context(), `INSERT INTO reports (reported_id, reported_username, reason, created_at)
			VALUES ($1, 't_carol', 'spam', now() - make_interval(days => $2)) RETURNING id::text`, carol, days).Scan(&newest); err != nil {
			t.Fatal(err)
		}
	}
	if err := report.New(f.pool, f.mail, "", "", log).Purge(t.Context()); err != nil {
		t.Fatal(err)
	}
	var kept []report.Report
	for _, r := range list(owner, http.StatusOK) {
		if r.ReportedUsername == "t_carol" {
			kept = append(kept, r)
		}
	}
	if len(kept) != 1 || kept[0].ID != newest || !kept[0].Suspended {
		t.Fatalf("a suspended account's old reports: %+v", kept)
	}
}
