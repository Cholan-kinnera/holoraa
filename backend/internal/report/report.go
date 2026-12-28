// Package report keeps reports about people for the owner to read (M20a).
//
// Messages are end-to-end encrypted, so a report holds only the text its
// reporter chose to show. The server checks that the reported person sent a
// message with that ID to the reporter; it cannot check what it said.
package report

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Cholan-kinnera/holoraa/backend/internal/mail"
	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

const (
	// MaxMessages is how many messages one report may show.
	MaxMessages  = 5
	maxNoteChars = 500
	maxTextChars = 4000
	mailTimeout  = 5 * time.Second

	foreignKeyViolation = "23503"
)

// Reasons are the allowed reasons, the same as in the database and contract.
var Reasons = []string{"harassment", "spam", "sexual", "violence", "underage", "impersonation", "other"}

var (
	// ErrNotFound means there is no such person or report, or the caller may not see reports.
	ErrNotFound = errors.New("not found")
	// ErrSelf means the caller reported themselves.
	ErrSelf = errors.New("cannot report yourself")
)

// InvalidError says what is wrong with a report, in words for the caller.
type InvalidError struct{ Reason string }

func (e *InvalidError) Error() string { return "invalid report: " + e.Reason }

// Picked is one message the reporter chose to show.
type Picked struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// Message is a shown message as stored: the time is the server's, the text the reporter's.
type Message struct {
	SentAt time.Time `json:"sentAt"`
	Text   string    `json:"text"`
}

// Report is one report as the owner reads it.
type Report struct {
	ID string `json:"id"`
	// ReporterUsername is null once the reporter deleted their account.
	ReporterUsername *string    `json:"reporterUsername"`
	ReportedUsername string     `json:"reportedUsername"`
	AccountDeleted   bool       `json:"accountDeleted"`
	Reason           string     `json:"reason"`
	Note             string     `json:"note"`
	Messages         []Message  `json:"messages"`
	CreatedAt        time.Time  `json:"createdAt"`
	ResolvedAt       *time.Time `json:"resolvedAt"`
	// Suspended is whether the reported account is suspended now.
	Suspended bool `json:"suspended"`
}

// Service stores reports and shows them to one person.
type Service struct {
	pool    *pgxpool.Pool
	queries *dbstore.Queries
	mail    mail.Sender
	ownerID string // empty: nobody can read reports
	siteURL string
	log     *slog.Logger
	// ponytail: one API instance; more need the claim in the database.
	announcing sync.Mutex
}

// New returns the service. ownerID is the account that may read reports.
func New(pool *pgxpool.Pool, sender mail.Sender, ownerID, siteURL string, log *slog.Logger) *Service {
	return &Service{pool: pool, queries: dbstore.New(pool), mail: sender, ownerID: strings.ToLower(ownerID), siteURL: siteURL, log: log}
}

func tooLong(s string, limit int) bool {
	return !utf8.ValidString(s) || utf8.RuneCountInString(s) > limit || strings.ContainsRune(s, 0)
}

// Create stores a report. The reported person is never told.
func (s *Service) Create(ctx context.Context, reporterID, username, reason, note string, picked []Picked) error {
	note = strings.TrimSpace(note)
	switch {
	case !slices.Contains(Reasons, reason):
		return &InvalidError{"Choose a reason."}
	case tooLong(note, maxNoteChars):
		return &InvalidError{fmt.Sprintf("Keep the note under %d characters.", maxNoteChars)}
	case len(picked) > MaxMessages:
		return &InvalidError{fmt.Sprintf("Choose up to %d messages.", MaxMessages)}
	}
	ids := make([]string, 0, len(picked))
	for _, p := range picked {
		id := strings.ToLower(p.ID)
		if !messaging.IsValidUUID(id) || slices.Contains(ids, id) || p.Text == "" || tooLong(p.Text, maxTextChars) {
			return &InvalidError{"One of the messages can't be reported."}
		}
		ids = append(ids, id)
	}
	username, err := profile.ValidateUsername(username)
	if err != nil {
		return ErrNotFound
	}
	who, err := s.queries.GetPublicProfile(ctx, username)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("lookup reported user: %w", err)
	}
	if who.ID == reporterID {
		return ErrSelf
	}

	shown := make([]Message, 0, len(picked))
	if len(ids) > 0 {
		rows, err := s.queries.ListReportableMessages(ctx, dbstore.ListReportableMessagesParams{Ids: ids, ReportedID: who.ID, ReporterID: reporterID})
		if err != nil {
			return fmt.Errorf("check messages: %w", err)
		}
		sentAt := make(map[string]time.Time, len(rows))
		for _, r := range rows {
			sentAt[r.ID] = r.CreatedAt.Time
		}
		for i, p := range picked {
			at, ok := sentAt[ids[i]]
			if !ok {
				return &InvalidError{"One of the messages was deleted. Choose again."}
			}
			shown = append(shown, Message{SentAt: at, Text: p.Text})
		}
		slices.SortFunc(shown, func(a, b Message) int { return a.SentAt.Compare(b.SentAt) })
	}
	raw, err := json.Marshal(shown)
	if err != nil {
		return fmt.Errorf("encode messages: %w", err)
	}
	err = s.queries.CreateReport(ctx, dbstore.CreateReportParams{
		ReporterID: reporterID, ReportedID: who.ID, ReportedUsername: username, Reason: reason, Note: note, Messages: raw,
	})
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == foreignKeyViolation {
		return ErrNotFound // one of the accounts was deleted just now
	}
	if err != nil {
		return fmt.Errorf("store report: %w", err)
	}
	// The report is stored either way, and the next sweep tries the email again.
	if err := s.Announce(context.WithoutCancel(ctx)); err != nil {
		s.log.ErrorContext(ctx, "email about a report", "error", err.Error())
	}
	return nil
}

// Announce emails the owner that there is something new to read, and nothing
// about it. At most once an hour, so it can't eat the sign-in codes' quota;
// the sweep calls it too, so a report that came within the hour isn't missed.
func (s *Service) Announce(ctx context.Context) error {
	if s.ownerID == "" {
		return nil
	}
	// Reports that arrive together must not each send one. The sweep picks up
	// whatever the call that holds the lock misses.
	if !s.announcing.TryLock() {
		return nil
	}
	defer s.announcing.Unlock()
	ctx, cancel := context.WithTimeout(ctx, mailTimeout)
	defer cancel()
	due, err := s.queries.ShouldAnnounceReports(ctx)
	if err != nil {
		return fmt.Errorf("check new reports: %w", err)
	}
	if !due {
		return nil
	}
	me, err := s.queries.GetProfileMe(ctx, s.ownerID)
	if err != nil {
		return fmt.Errorf("lookup owner: %w", err)
	}
	if me.Email == "" {
		return nil
	}
	sendErr := s.mail.Send(ctx, mail.Message{
		To:      me.Email,
		Subject: "New report on Holoraa",
		Text:    "Someone sent a new report. Sign in to read it:\n" + s.siteURL + "/app/reports\n",
	})
	// One that may have gone out counts as sent: a retry could repeat it for hours.
	if sendErr != nil && !errors.Is(sendErr, mail.ErrAmbiguousDelivery) {
		return fmt.Errorf("send: %w", sendErr)
	}
	// Its own time limit: the send may have used up the other one.
	markCtx, markCancel := context.WithTimeout(context.WithoutCancel(ctx), mailTimeout)
	defer markCancel()
	if err := s.queries.MarkReportsAnnounced(markCtx); err != nil {
		return fmt.Errorf("mark reports announced: %w", err)
	}
	return nil
}

// may reports whether this person may read reports.
func (s *Service) may(callerID string) bool {
	return s.ownerID != "" && callerID == s.ownerID
}

// List returns the newest 100 reports, open ones first. For anyone but the
// owner there is nothing here.
func (s *Service) List(ctx context.Context, callerID string) ([]Report, error) {
	if !s.may(callerID) {
		return nil, ErrNotFound
	}
	rows, err := s.queries.ListReports(ctx)
	if err != nil {
		return nil, fmt.Errorf("list reports: %w", err)
	}
	out := make([]Report, 0, len(rows))
	for _, r := range rows {
		rep := Report{
			ID: r.ID, ReportedUsername: r.ReportedUsername, AccountDeleted: r.AccountDeleted,
			Reason: r.Reason, Note: r.Note, CreatedAt: r.CreatedAt.Time, Suspended: r.Suspended,
		}
		if r.ReporterUsername != "" {
			rep.ReporterUsername = &r.ReporterUsername
		}
		if r.ResolvedAt.Valid {
			rep.ResolvedAt = &r.ResolvedAt.Time
		}
		if err := json.Unmarshal(r.Messages, &rep.Messages); err != nil {
			return nil, fmt.Errorf("decode messages: %w", err)
		}
		out = append(out, rep)
	}
	return out, nil
}

// Resolve marks a report as handled. Doing it twice is fine.
func (s *Service) Resolve(ctx context.Context, callerID, id string) error {
	if !s.may(callerID) {
		return ErrNotFound
	}
	if !messaging.IsValidUUID(id) {
		return ErrNotFound
	}
	n, err := s.queries.ResolveReport(ctx, id)
	if err != nil {
		return fmt.Errorf("resolve report: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// Suspend suspends the account a report is about, or lifts the suspension. It
// returns the sessions it ended, so the caller can close their live sockets.
func (s *Service) Suspend(ctx context.Context, callerID, reportID string, suspend bool) ([]string, error) {
	if !s.may(callerID) || !messaging.IsValidUUID(reportID) {
		return nil, ErrNotFound
	}
	who, err := s.queries.GetReportedID(ctx, reportID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && who == nil) {
		return nil, ErrNotFound // no such report, or the account is gone
	}
	if err != nil {
		return nil, fmt.Errorf("read report: %w", err)
	}
	id := *who
	if id == callerID {
		return nil, ErrSelf
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := s.queries.WithTx(tx)
	// The row lock this takes holds off a sign-in until the sessions are gone.
	if err := q.SetSuspended(ctx, dbstore.SetSuspendedParams{ID: id, Suspended: suspend}); err != nil {
		return nil, fmt.Errorf("set suspended: %w", err)
	}
	var ended []string
	if suspend {
		if ended, err = q.RevokeUserSessions(ctx, id); err != nil {
			return nil, fmt.Errorf("end sessions: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}
	return ended, nil
}

// Purge deletes reports older than 90 days.
func (s *Service) Purge(ctx context.Context) error {
	if err := s.queries.PurgeOldReports(ctx); err != nil {
		return fmt.Errorf("purge reports: %w", err)
	}
	return nil
}
