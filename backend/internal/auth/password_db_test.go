package auth

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
)

const testPassword = "correct horse battery"

// codeSession signs in with a code and returns the session and its token.
func codeSession(t *testing.T, s *Service, sender *captureSender, email, presented string) (Session, string) {
	t.Helper()
	ctx := context.Background()
	if _, err := s.pool.Exec(ctx, `UPDATE auth_events SET created_at = created_at - interval '2 hours' WHERE kind = 'otp_sent'`); err != nil {
		t.Fatal(err)
	}
	id, err := s.SendCode(ctx, email, "192.0.2.50")
	if err != nil {
		t.Fatal(err)
	}
	res, err := s.VerifyCode(ctx, id, sender.lastCode(t), "192.0.2.50", presented)
	if err != nil {
		t.Fatal(err)
	}
	sess, err := s.ValidateSession(ctx, res.Token)
	if err != nil {
		t.Fatal(err)
	}
	return sess, res.Token
}

func passwordAccount(t *testing.T) (*Service, *captureSender, Session, string) {
	t.Helper()
	s, pool, sender := newTestService(t)
	s.iterations = 1
	sess, token := codeSession(t, s, sender, "pw@example.test", "")
	if _, err := pool.Exec(context.Background(), `UPDATE users SET username = 'pwuser_name' WHERE id = $1`, sess.UserID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetPassword(context.Background(), sess, testPassword, "", "192.0.2.50"); err != nil {
		t.Fatalf("first password: %v", err)
	}
	return s, sender, sess, token
}

func TestSignInByUsernameAndEmail(t *testing.T) {
	s, _, sess, _ := passwordAccount(t)
	ctx := context.Background()
	for _, id := range []string{"pwuser_name", " PwUser_Name ", "PW@example.test"} {
		res, err := s.SignInWithPassword(ctx, id, testPassword, "192.0.2.51", "")
		if err != nil || res.UserID != sess.UserID || res.Token == "" {
			t.Fatalf("%q: %v", id, err)
		}
		got, err := s.ValidateSession(ctx, res.Token)
		if err != nil {
			t.Fatal(err)
		}
		if has, canSet, err := s.PasswordState(ctx, got); err != nil || !has || canSet {
			t.Fatalf("password session state: %v %v %v", has, canSet, err)
		}
	}
	// A presented session is rotated.
	first, err := s.SignInWithPassword(ctx, "pwuser_name", testPassword, "192.0.2.51", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SignInWithPassword(ctx, "pwuser_name", testPassword, "192.0.2.51", first.Token); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ValidateSession(ctx, first.Token); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("rotated session: %v", err)
	}
	for _, c := range [][2]string{{"pwuser_name", "wrong password"}, {"nobody_here", testPassword}, {"nobody@example.test", testPassword}} {
		if _, err := s.SignInWithPassword(ctx, c[0], c[1], "192.0.2.51", ""); !errors.Is(err, ErrBadCredentials) {
			t.Fatalf("%v: %v", c, err)
		}
	}
	var hash string
	if err := s.pool.QueryRow(ctx, `SELECT hash FROM passwords`).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(hash, "pbkdf2-sha256$1$") || strings.Contains(hash, testPassword) {
		t.Fatal("unexpected stored form")
	}
}

func TestSixthAttemptIsLimited(t *testing.T) {
	s, _, _, _ := passwordAccount(t)
	ctx := context.Background()
	for i := range MaxPasswordFailuresPerID {
		if _, err := s.SignInWithPassword(ctx, "pwuser_name", "wrong password", "192.0.2.52", ""); !errors.Is(err, ErrBadCredentials) {
			t.Fatalf("attempt %d: %v", i+1, err)
		}
	}
	var rl *RateLimitError
	if _, err := s.SignInWithPassword(ctx, "PWUSER_NAME", testPassword, "192.0.2.53", ""); !errors.As(err, &rl) || rl.RetryAfter <= 0 {
		t.Fatalf("sixth attempt: %v", err)
	}
}

func TestParallelAttemptsCannotPassTheLimit(t *testing.T) {
	s, _, _, _ := passwordAccount(t)
	var wg sync.WaitGroup
	errs := make([]error, 20)
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = s.SignInWithPassword(context.Background(), "pwuser_name", "wrong password", "192.0.2.54", "")
		}()
	}
	wg.Wait()
	tried := 0
	for _, err := range errs {
		var rl *RateLimitError
		if errors.Is(err, ErrBadCredentials) {
			tried++
		} else if !errors.As(err, &rl) {
			t.Fatal(err)
		}
	}
	if tried != MaxPasswordFailuresPerID {
		t.Fatalf("passwords tried = %d, want %d", tried, MaxPasswordFailuresPerID)
	}
}

func TestPerAddressLimit(t *testing.T) {
	s, _, _, _ := passwordAccount(t)
	ctx := context.Background()
	for i := range MaxPasswordFailuresPerIP {
		id := "nobody_" + strings.Repeat("x", i)
		if _, err := s.SignInWithPassword(ctx, id, "wrong password", "192.0.2.55", ""); !errors.Is(err, ErrBadCredentials) {
			t.Fatalf("attempt %d: %v", i+1, err)
		}
	}
	var rl *RateLimitError
	if _, err := s.SignInWithPassword(ctx, "pwuser_name", testPassword, "192.0.2.55", ""); !errors.As(err, &rl) {
		t.Fatalf("beyond address limit: %v", err)
	}
}

func TestSetPasswordRules(t *testing.T) {
	s, sender, sess, token := passwordAccount(t)
	ctx := context.Background()
	const next = "another long password"
	set := func(se Session, pw, current string) ([]string, error) {
		return s.SetPassword(ctx, se, pw, current, "192.0.2.56")
	}
	for _, bad := range []string{"short", strings.Repeat("é", 129), "PWUSER_NAME", "PW@Example.test"} {
		if _, err := set(sess, bad, testPassword); !errors.Is(err, ErrPasswordRejected) {
			t.Fatalf("%q: %v", bad, err)
		}
	}
	// The code privilege was used by the first password.
	if _, err := set(sess, next, ""); !errors.Is(err, ErrCodeRequired) {
		t.Fatalf("second use: %v", err)
	}
	if _, err := set(sess, next, "wrong password"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("wrong current: %v", err)
	}

	other, err := s.SignInWithPassword(ctx, "pwuser_name", testPassword, "192.0.2.56", "")
	if err != nil {
		t.Fatal(err)
	}
	revoked, err := set(sess, next, testPassword)
	if err != nil || len(revoked) != 1 {
		t.Fatalf("change: %v %v", revoked, err)
	}
	if _, err := s.ValidateSession(ctx, other.Token); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("other session: %v", err)
	}
	if _, err := s.ValidateSession(ctx, token); err != nil {
		t.Fatalf("own session: %v", err)
	}
	if _, err := s.SignInWithPassword(ctx, "pwuser_name", testPassword, "192.0.2.56", ""); !errors.Is(err, ErrBadCredentials) {
		t.Fatalf("old password: %v", err)
	}

	// A code session older than the window is refused; a fresh one resets.
	stale, _ := codeSession(t, s, sender, "pw@example.test", "")
	if _, err := s.pool.Exec(ctx, `UPDATE sessions SET created_at = now() - interval '16 minutes' WHERE id = $1`, stale.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := set(stale, "reset password one", ""); !errors.Is(err, ErrCodeRequired) {
		t.Fatalf("stale code session: %v", err)
	}
	fresh, _ := codeSession(t, s, sender, "pw@example.test", "")
	if _, err := set(fresh, "reset password two", ""); err != nil {
		t.Fatalf("reset: %v", err)
	}
}

func TestWrongCurrentPasswordIsLimited(t *testing.T) {
	s, _, sess, _ := passwordAccount(t)
	ctx := context.Background()
	for range MaxPasswordFailuresPerID {
		if _, err := s.SetPassword(ctx, sess, "another long password", "wrong password", "192.0.2.57"); !errors.Is(err, ErrWrongPassword) {
			t.Fatal(err)
		}
	}
	var rl *RateLimitError
	if _, err := s.SetPassword(ctx, sess, "another long password", testPassword, "192.0.2.57"); !errors.As(err, &rl) {
		t.Fatalf("sixth: %v", err)
	}
	// Renaming the account does not give the guesser a new allowance.
	if _, err := s.pool.Exec(ctx, `UPDATE users SET username = 'renamed_user' WHERE id = $1`, sess.UserID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetPassword(ctx, sess, "another long password", testPassword, "192.0.2.57"); !errors.As(err, &rl) {
		t.Fatalf("after rename: %v", err)
	}
}
