// Package app wires configuration, the database pool, and the HTTP server together
// and runs them until the context is cancelled.
package app

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/Cholan-kinnera/holoraa/backend/internal/auth"
	"github.com/Cholan-kinnera/holoraa/backend/internal/config"
	"github.com/Cholan-kinnera/holoraa/backend/internal/health"
	"github.com/Cholan-kinnera/holoraa/backend/internal/httpapi"
	"github.com/Cholan-kinnera/holoraa/backend/internal/mail"
	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/objectstore"
	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
	"github.com/Cholan-kinnera/holoraa/backend/internal/push"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/report"
	"github.com/Cholan-kinnera/holoraa/backend/internal/store"
	"github.com/Cholan-kinnera/holoraa/backend/internal/turn"
)

// Timeouts and limits for the HTTP server. They protect against slow clients
// and oversized headers.
const (
	readHeaderTimeout = 5 * time.Second
	readTimeout       = 10 * time.Second
	writeTimeout      = 10 * time.Second
	idleTimeout       = 60 * time.Second
	// The application enforces 16 KiB for headers with Problem Details (see
	// httpapi). This server limit is higher, so only headers above 64 KiB reach
	// net/http's own plain-text 431 response.
	maxHeaderBytes = 64 << 10

	readinessTimeout = 2 * time.Second
	shutdownTimeout  = 10 * time.Second
)

// Serve runs the API until ctx is cancelled, then shuts down gracefully.
// A database that is unreachable at startup does not stop the server; the
// readiness endpoint reports it instead.
func Serve(ctx context.Context, cfg config.Config, log *slog.Logger) error {
	pool, err := store.Open(cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("open database pool: %w", err)
	}
	defer pool.Close()

	sender, err := newSender(cfg)
	if err != nil {
		return err
	}

	msgSvc := messaging.NewService(pool)
	if cfg.R2Endpoint != "" {
		msgSvc.SetFileStore(objectstore.New(cfg.R2Endpoint, cfg.R2Bucket, cfg.R2AccessKeyID, cfg.R2SecretAccessKey))
	}
	tickets := realtime.NewTicketService(pool)
	var relayKey *turn.Client
	if cfg.TURNKeyID != "" {
		relayKey = turn.New(cfg.TURNKeyID, cfg.TURNKeyToken, nil)
	}
	hub := realtime.NewHub(pool, msgSvc, log, realtime.HubConfig{
		MaxConnsPerUser:     cfg.WSMaxConnsPerUser,
		CallsEnabled:        cfg.CallsEnabled(),
		Turn:                relayKey,
		CallMinutesPerMonth: cfg.CallMinutesPerMonth,
		HangoutGBPerMonth:   cfg.HangoutGBPerMonth,
	})
	relay := realtime.NewOutboxRelay(pool, hub, tickets, log, realtime.RelayConfig{})
	hub.SetRelayNotifier(relay)
	msgSvc.SetRealtimeHooks(relay, hub)

	var siteURL string
	if len(cfg.AllowedOrigins) > 0 {
		siteURL = cfg.AllowedOrigins[0]
	}
	pushSvc, err := push.New(pool, cfg.AuthSecret, siteURL, log, nil)
	if err != nil {
		return err
	}
	defer pushSvc.Close() // before the pool closes
	reports := report.New(pool, sender, cfg.OwnerUserID, siteURL, log)
	hub.SetOnAway(pushSvc.Notify)

	// A restart means everyone left their chats. If this fails, the next leave
	// in each chat deletes them.
	if err := msgSvc.PurgeStaleTemporary(ctx, true); err != nil {
		log.ErrorContext(ctx, "purge temporary messages", "error", err.Error())
	}

	relayCtx, relayCancel := context.WithCancel(ctx)
	relayDone := make(chan struct{})
	go func() {
		defer close(relayDone)
		relay.Run(relayCtx)
	}()

	// Temporary messages nobody has seen still go after 24 hours, and call
	// records after 60 days, reports after 90. Files without a message go too.
	go func() {
		ticker := time.NewTicker(10 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-relayCtx.Done():
				return
			case <-ticker.C:
				if err := msgSvc.PurgeStaleTemporary(relayCtx, false); err != nil {
					log.ErrorContext(relayCtx, "expire temporary messages", "error", err.Error())
				}
				if err := hub.PurgeOldCalls(relayCtx); err != nil {
					log.ErrorContext(relayCtx, "delete old calls", "error", err.Error())
				}
				if err := msgSvc.PurgeEmptyGroups(relayCtx); err != nil {
					log.ErrorContext(relayCtx, "delete empty groups", "error", err.Error())
				}
				if err := reports.Purge(relayCtx); err != nil {
					log.ErrorContext(relayCtx, "delete old reports", "error", err.Error())
				}
				if err := reports.Announce(relayCtx); err != nil {
					log.ErrorContext(relayCtx, "email about reports", "error", err.Error())
				}
				if err := msgSvc.SweepFiles(relayCtx); err != nil {
					log.ErrorContext(relayCtx, "delete files", "error", err.Error())
				}
			}
		}
	}()

	srv := &http.Server{
		Addr: cfg.HTTPAddr,
		Handler: httpapi.NewRouter(httpapi.Deps{
			Log:       log,
			Health:    health.New(pool, readinessTimeout, log),
			Auth:      auth.New(pool, cfg.AuthSecret, sender, rand.Reader),
			Profiles:  profile.NewRepo(pool),
			Messaging: msgSvc,
			Tickets:   tickets,
			Hub:       hub,
			Push:      pushSvc,
			Reports:   reports,
			Security: httpapi.Security{
				CookieName:     cfg.CookieName,
				CookieSecure:   cfg.CookieSecure,
				AllowedOrigins: cfg.AllowedOrigins,
				TrustedProxies: cfg.TrustedProxies,
				ClientIPSecret: cfg.ClientIPSecret,
			},
		}),
		ReadHeaderTimeout: readHeaderTimeout,
		ReadTimeout:       readTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       idleTimeout,
		MaxHeaderBytes:    maxHeaderBytes,
	}

	serveErr := make(chan error, 1)
	go func() {
		serveErr <- srv.ListenAndServe()
	}()
	log.Info("api listening", "addr", cfg.HTTPAddr)

	select {
	case err := <-serveErr:
		relayCancel()
		hub.Close()
		<-relayDone
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return fmt.Errorf("serve http: %w", err)
	case <-ctx.Done():
		log.Info("shutting down")
	}

	relayCancel()
	hub.Close()
	<-relayDone
	// After the last request: messages sent here must not outlive this process.
	defer func() {
		purgeCtx, purgeCancel := context.WithTimeout(context.Background(), shutdownTimeout)
		defer purgeCancel()
		if err := msgSvc.PurgeStaleTemporary(purgeCtx, true); err != nil {
			log.ErrorContext(purgeCtx, "purge temporary messages", "error", err.Error())
		}
	}()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("shutdown http: %w", err)
	}
	if err := <-serveErr; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve http: %w", err)
	}
	log.Info("stopped")
	return nil
}

// newSender returns the configured email sender. It refuses the fake provider
// in production even when the configuration asks for it, so a production
// process cannot silently drop sign-in codes into a local file.
func newSender(cfg config.Config) (mail.Sender, error) {
	switch cfg.Mail.Provider {
	case config.MailProviderFake:
		if cfg.Env == config.EnvProduction {
			return nil, fmt.Errorf("the fake mail provider is not allowed in production")
		}
		return mail.NewFake(cfg.Mail.OutboxDir), nil
	case config.MailProviderResend:
		return mail.NewResend(cfg.Mail.ResendAPIKey, cfg.Mail.From), nil
	default:
		return nil, fmt.Errorf("unknown mail provider")
	}
}
