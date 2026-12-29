// Password sign-in (ADR 0013). Lock order: typed identifier, then client
// address. Password changes lock the user, then the password row, then sessions.
package auth

import (
	"context"
	"crypto/pbkdf2"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Password limits.
const (
	MinPasswordRunes             = 10
	MaxPasswordRunes             = 128
	MaxPasswordFailuresPerID     = 5
	MaxPasswordFailuresPerIP     = 30
	CodeSessionWindow            = 15 * time.Minute
	passwordIterations           = 600_000
	passwordScheme               = "pbkdf2-sha256"
	maxIdentifierBytes           = 254
	minIdentifierBytes           = 3
	passwordSaltLen, passwordLen = 16, 32
)

var (
	// ErrBadCredentials covers an unknown account, no password and a wrong one.
	ErrBadCredentials = errors.New("wrong identifier or password")
	// ErrPasswordRejected means the new password breaks a rule.
	ErrPasswordRejected = errors.New("password not allowed")
	// ErrCodeRequired means only a fresh email-code session may do this.
	ErrCodeRequired = errors.New("fresh code sign-in required")
	// ErrWrongPassword means the current password did not match.
	ErrWrongPassword = errors.New("current password is wrong")
)

// ponytail: two hashes at a time for the whole process, so a flood of password
// requests queues instead of taking the CPU; raise with a bigger instance.
var hashing = make(chan struct{}, 2)

func derive(password string, salt []byte, iterations int) ([]byte, error) {
	hashing <- struct{}{}
	defer func() { <-hashing }()
	return pbkdf2.Key(sha256.New, password, salt, iterations, passwordLen)
}

func (s *Service) hashPassword(password string) (string, error) {
	salt := make([]byte, passwordSaltLen)
	if _, err := io.ReadFull(s.rnd, salt); err != nil {
		return "", fmt.Errorf("new salt: %w", err)
	}
	key, err := derive(password, salt, s.iterations)
	if err != nil {
		return "", fmt.Errorf("derive key: %w", err)
	}
	b64 := base64.RawStdEncoding.EncodeToString
	return fmt.Sprintf("%s$%d$%s$%s", passwordScheme, s.iterations, b64(salt), b64(key)), nil
}

// checkPassword compares in constant time. An empty stored value (no account or
// no password) does the same work and never matches.
func (s *Service) checkPassword(stored, password string) (bool, error) {
	iterations, salt, want := s.iterations, make([]byte, passwordSaltLen), make([]byte, passwordLen)
	if stored != "" {
		parts := strings.Split(stored, "$")
		if len(parts) != 4 || parts[0] != passwordScheme {
			return false, errors.New("unknown password hash format")
		}
		var err1, err2, err3 error
		iterations, err1 = strconv.Atoi(parts[1])
		salt, err2 = base64.RawStdEncoding.DecodeString(parts[2])
		want, err3 = base64.RawStdEncoding.DecodeString(parts[3])
		if err := errors.Join(err1, err2, err3); err != nil {
			return false, fmt.Errorf("parse password hash: %w", err)
		}
	}
	got, err := derive(password, salt, iterations)
	if err != nil {
		return false, fmt.Errorf("derive key: %w", err)
	}
	return subtle.ConstantTimeCompare(got, want) == 1 && stored != "", nil
}

// reserveAttempt counts an attempt as failed before the slow hash runs, so
// parallel requests cannot pass the limits and no connection is held while
// hashing. The caller deletes the returned row when the password is right.
func (s *Service) reserveAttempt(ctx context.Context, identifier, clientIP string) (int64, error) {
	idKey := s.mac("password-id", identifier)
	ipKey := s.mac("ip", clientIP)

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lock(ctx, tx, "password-id:"+hex.EncodeToString(idKey)); err != nil {
		return 0, err
	}
	if err := lock(ctx, tx, "password-ip:"+hex.EncodeToString(ipKey)); err != nil {
		return 0, err
	}
	for _, l := range []struct {
		query string
		key   []byte
		limit int
	}{
		{`SELECT count(*), COALESCE(CEIL(EXTRACT(EPOCH FROM (min(created_at) + interval '15 minutes' - now()))), 0)::int
		    FROM auth_events
		   WHERE kind = 'password_failed' AND email_hash = $1 AND created_at > now() - interval '15 minutes'`,
			idKey, MaxPasswordFailuresPerID},
		{`SELECT count(*), COALESCE(CEIL(EXTRACT(EPOCH FROM (min(created_at) + interval '15 minutes' - now()))), 0)::int
		    FROM auth_events
		   WHERE kind = 'password_failed' AND ip_hash = $1 AND created_at > now() - interval '15 minutes'`,
			ipKey, MaxPasswordFailuresPerIP},
	} {
		if err := s.checkHourly(ctx, tx, l.query, l.key, l.limit); err != nil {
			return 0, err
		}
	}
	var id int64
	if err := tx.QueryRow(ctx,
		`INSERT INTO auth_events (kind, ip_hash, email_hash) VALUES ('password_failed', $1, $2) RETURNING id`,
		ipKey, idKey).Scan(&id); err != nil {
		return 0, fmt.Errorf("record attempt: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit attempt: %w", err)
	}
	return id, nil
}

// SignInWithPassword signs in with a username or email. presentedToken is
// revoked, as in VerifyCode.
func (s *Service) SignInWithPassword(ctx context.Context, identifier, password, clientIP, presentedToken string) (VerifyResult, error) {
	if n := utf8.RuneCountInString(password); n < 1 || n > MaxPasswordRunes {
		return VerifyResult{}, ErrMalformed
	}
	identifier = strings.ToLower(strings.TrimSpace(identifier))
	query := `SELECT p.user_id::text, p.hash FROM users u JOIN passwords p ON p.user_id = u.id WHERE u.username = $1`
	if strings.Contains(identifier, "@") {
		email, err := NormalizeEmail(identifier)
		if err != nil {
			return VerifyResult{}, err
		}
		identifier = email
		query = `SELECT p.user_id::text, p.hash FROM email_identities e JOIN passwords p ON p.user_id = e.user_id WHERE e.email = $1`
	}
	if len(identifier) < minIdentifierBytes || len(identifier) > maxIdentifierBytes ||
		!utf8.ValidString(identifier) || strings.ContainsRune(identifier, 0) {
		return VerifyResult{}, ErrMalformed
	}

	attempt, err := s.reserveAttempt(ctx, identifier, clientIP)
	if err != nil {
		return VerifyResult{}, err
	}
	var userID, stored string
	if err := s.pool.QueryRow(ctx, query, identifier).Scan(&userID, &stored); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return VerifyResult{}, fmt.Errorf("read password: %w", err)
	}
	ok, err := s.checkPassword(stored, password)
	if err != nil {
		return VerifyResult{}, err
	}
	if !ok {
		return VerifyResult{}, ErrBadCredentials
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return VerifyResult{}, fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// The share lock holds off a password change until this session exists, so
	// that change revokes it. A change that already happened refuses us.
	var one int
	err = tx.QueryRow(ctx, `SELECT 1 FROM passwords WHERE user_id = $1 AND hash = $2 FOR SHARE`, userID, stored).Scan(&one)
	if errors.Is(err, pgx.ErrNoRows) {
		return VerifyResult{}, ErrBadCredentials
	}
	if err != nil {
		return VerifyResult{}, fmt.Errorf("confirm password: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM auth_events WHERE id = $1`, attempt); err != nil {
		return VerifyResult{}, fmt.Errorf("clear attempt: %w", err)
	}
	res, err := s.startSession(ctx, tx, userID, presentedToken, false)
	if errors.Is(err, ErrSuspended) {
		// The password was right: don't count it against the wrong ones.
		_ = tx.Rollback(ctx)
		if _, derr := s.pool.Exec(ctx, `DELETE FROM auth_events WHERE id = $1`, attempt); derr != nil {
			return VerifyResult{}, fmt.Errorf("clear attempt: %w", derr)
		}
	}
	if err != nil {
		return VerifyResult{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return VerifyResult{}, fmt.Errorf("commit sign-in: %w", err)
	}
	return res, nil
}

// PasswordState reports whether the user has a password, and whether this
// session may set one without giving the current password.
func (s *Service) PasswordState(ctx context.Context, sess Session) (hasPassword, canSet bool, err error) {
	err = s.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM passwords WHERE user_id = s.user_id),
		        s.via_code AND s.created_at > now() - make_interval(secs => $2)
		   FROM sessions s WHERE s.id = $1`,
		sess.ID, CodeSessionWindow.Seconds()).Scan(&hasPassword, &canSet)
	if err != nil {
		return false, false, fmt.Errorf("read password state: %w", err)
	}
	return hasPassword, canSet, nil
}

// SetPassword sets or changes the password and revokes every other session. It
// returns their IDs so the caller can close their sockets.
func (s *Service) SetPassword(ctx context.Context, sess Session, password, currentPassword, clientIP string) ([]string, error) {
	if n := utf8.RuneCountInString(password); n < MinPasswordRunes || n > MaxPasswordRunes {
		return nil, ErrPasswordRejected
	}
	if utf8.RuneCountInString(currentPassword) > MaxPasswordRunes {
		return nil, ErrMalformed
	}
	var username, email, stored string
	if err := s.pool.QueryRow(ctx,
		`SELECT COALESCE(u.username, ''),
		        COALESCE((SELECT email FROM email_identities WHERE user_id = u.id ORDER BY created_at LIMIT 1), ''),
		        COALESCE((SELECT hash FROM passwords WHERE user_id = u.id), '')
		   FROM users u WHERE u.id = $1`,
		sess.UserID).Scan(&username, &email, &stored); err != nil {
		return nil, fmt.Errorf("read account: %w", err)
	}
	if strings.EqualFold(password, username) || strings.EqualFold(password, email) {
		return nil, ErrPasswordRejected
	}

	_, fresh, err := s.PasswordState(ctx, sess)
	if err != nil {
		return nil, err
	}
	if !fresh && (currentPassword == "" || stored == "") {
		return nil, ErrCodeRequired
	}
	// Counted before any hashing, so parallel requests are bounded. The keys
	// cannot be changed by renaming the account, and a fresh code session has its
	// own, so guesses from a stolen session never block the owner's reset.
	bucket := "user:" + sess.UserID
	if fresh {
		bucket = "fresh:" + sess.ID
	}
	attempt, err := s.reserveAttempt(ctx, bucket, clientIP)
	if err != nil {
		return nil, err
	}
	if !fresh {
		ok, err := s.checkPassword(stored, currentPassword)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, ErrWrongPassword
		}
	}
	hash, err := s.hashPassword(password)
	if err != nil {
		return nil, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// One change at a time per user, so a request whose session was just revoked
	// by another change, or whose code privilege was just used, sees that.
	if err := lock(ctx, tx, "password-user:"+sess.UserID); err != nil {
		return nil, err
	}
	var stillFresh bool
	err = tx.QueryRow(ctx,
		`SELECT via_code AND created_at > now() - make_interval(secs => $2)
		   FROM sessions WHERE id = $1 AND revoked_at IS NULL`,
		sess.ID, CodeSessionWindow.Seconds()).Scan(&stillFresh)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrUnauthenticated
	}
	if err != nil {
		return nil, fmt.Errorf("read session: %w", err)
	}
	if fresh && !stillFresh {
		return nil, ErrCodeRequired
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO passwords (user_id, hash) VALUES ($1, $2)
		 ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now()`,
		sess.UserID, hash); err != nil {
		return nil, fmt.Errorf("save password: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM auth_events WHERE id = $1`, attempt); err != nil {
		return nil, fmt.Errorf("clear attempt: %w", err)
	}
	rows, err := tx.Query(ctx,
		`UPDATE sessions SET revoked_at = now()
		  WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL
		  RETURNING id::text`, sess.UserID, sess.ID)
	if err != nil {
		return nil, fmt.Errorf("revoke sessions: %w", err)
	}
	revoked, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("revoke sessions: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE sessions SET via_code = false WHERE id = $1`, sess.ID); err != nil {
		return nil, fmt.Errorf("use code privilege: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit password: %w", err)
	}
	return revoked, nil
}
