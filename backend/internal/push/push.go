// Package push wakes a user's browsers with Web Push messages that carry no
// payload, authorized with VAPID (RFC 8292). Endpoints are user input and are
// never logged.
package push

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

const (
	maxEndpointLen = 1024
	requestTimeout = 5 * time.Second
	// notifyTimeout bounds one notification to all of a user's browsers, and so
	// how long Close can wait.
	notifyTimeout = 10 * time.Second
	throttle      = 5 * time.Second
	maxThrottled  = 10000
	tokenLifetime = time.Hour // RFC 8292 allows up to 24h; push services up to 12h.
)

// ValidEndpoint accepts only https URLs on the browsers' push services, so a
// subscription cannot make this server call anything else.
func ValidEndpoint(endpoint string) bool {
	if len(endpoint) > maxEndpointLen {
		return false
	}
	u, err := url.Parse(endpoint)
	// Host == Hostname rules out any port.
	if err != nil || u.Scheme != "https" || u.User != nil || u.Host != u.Hostname() {
		return false
	}
	switch u.Host {
	case "fcm.googleapis.com", "web.push.apple.com":
		return true
	}
	for _, suffix := range []string{".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com"} {
		if strings.HasSuffix(u.Host, suffix) {
			return true
		}
	}
	return false
}

type key struct{ userID, conversationID string }

// Service stores subscriptions and sends notifications.
type Service struct {
	queries *dbstore.Queries
	log     *slog.Logger
	client  *http.Client
	private *ecdsa.PrivateKey
	public  string
	subject string

	mu     sync.Mutex
	sent   map[key]time.Time
	closed bool
	wg     sync.WaitGroup
}

// New derives the VAPID key from secret, so it survives restarts without being
// stored. subject is the site URL. A nil transport means the default one.
func New(pool *pgxpool.Pool, secret []byte, subject string, log *slog.Logger, transport http.RoundTripper) (*Service, error) {
	private, err := deriveKey(secret)
	if err != nil {
		return nil, err
	}
	public, err := private.PublicKey.Bytes()
	if err != nil {
		return nil, fmt.Errorf("encode vapid key: %w", err)
	}
	return &Service{
		queries: dbstore.New(pool),
		log:     log,
		client: &http.Client{
			Transport:     transport,
			Timeout:       requestTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		private: private,
		public:  base64.RawURLEncoding.EncodeToString(public),
		subject: subject,
		sent:    make(map[key]time.Time),
	}, nil
}

func deriveKey(secret []byte) (*ecdsa.PrivateKey, error) {
	// A scalar outside [1, n-1] is rejected (about 1 in 2^32); try the next one.
	info := "holoraa/vapid/v1"
	var lastErr error
	for range 4 {
		scalar, err := hkdf.Key(sha256.New, secret, nil, info, 32)
		if err != nil {
			return nil, fmt.Errorf("derive vapid key: %w", err)
		}
		private, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), scalar)
		if err == nil {
			return private, nil
		}
		lastErr, info = err, info+"+"
	}
	return nil, fmt.Errorf("derive vapid key: %w", lastErr)
}

// PublicKey is the application server key browsers subscribe with.
func (s *Service) PublicKey() string { return s.public }

// Subscribe saves a validated endpoint for this session and keeps at most ten
// per user.
func (s *Service) Subscribe(ctx context.Context, userID, sessionID, endpoint string) error {
	if err := s.queries.UpsertPushSubscription(ctx, dbstore.UpsertPushSubscriptionParams{
		Endpoint: endpoint, UserID: userID, SessionID: sessionID,
	}); err != nil {
		return fmt.Errorf("save push subscription: %w", err)
	}
	if err := s.queries.PurgeDeadPushSubscriptions(ctx, userID); err != nil {
		return fmt.Errorf("purge push subscriptions: %w", err)
	}
	if err := s.queries.TrimPushSubscriptions(ctx, userID); err != nil {
		return fmt.Errorf("trim push subscriptions: %w", err)
	}
	return nil
}

// Unsubscribe removes the endpoint if it is userID's.
func (s *Service) Unsubscribe(ctx context.Context, userID, endpoint string) error {
	if err := s.queries.DeletePushSubscription(ctx, dbstore.DeletePushSubscriptionParams{
		Endpoint: endpoint, UserID: userID,
	}); err != nil {
		return fmt.Errorf("delete push subscription: %w", err)
	}
	return nil
}

// Notify wakes userID's browsers in the background, at most once per
// conversation in 5 seconds.
func (s *Service) Notify(userID, conversationID string) {
	k, now := key{userID, conversationID}, time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || now.Sub(s.sent[k]) < throttle {
		return
	}
	if len(s.sent) >= maxThrottled {
		for old, at := range s.sent {
			if now.Sub(at) >= throttle {
				delete(s.sent, old)
			}
		}
		if len(s.sent) >= maxThrottled {
			return // ponytail: drops when 10k chats are active within 5s
		}
	}
	s.sent[k] = now
	s.wg.Add(1) // under mu, so Close cannot already be waiting
	go func() {
		defer s.wg.Done()
		s.deliver(userID)
	}()
}

func (s *Service) deliver(userID string) {
	ctx, cancel := context.WithTimeout(context.Background(), notifyTimeout)
	defer cancel()
	endpoints, err := s.queries.ListLivePushEndpoints(ctx, userID)
	if err != nil {
		s.log.ErrorContext(ctx, "list push subscriptions", "error", err.Error())
		return
	}
	// Together, so one slow push service cannot use up the others' time.
	var wg sync.WaitGroup
	defer wg.Wait()
	for _, endpoint := range endpoints {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.deliverOne(ctx, endpoint)
		}()
	}
}

func (s *Service) deliverOne(ctx context.Context, endpoint string) {
	status, err := s.send(ctx, endpoint)
	switch {
	case err != nil:
		// The error text holds the endpoint, so it is not logged.
		s.log.WarnContext(ctx, "push failed")
	case status == http.StatusNotFound || status == http.StatusGone:
		if err := s.queries.DeletePushEndpoint(ctx, endpoint); err != nil {
			s.log.ErrorContext(ctx, "delete gone push subscription", "error", err.Error())
		}
	case status >= 300:
		s.log.WarnContext(ctx, "push refused", "status", status)
	}
}

func (s *Service) send(ctx context.Context, endpoint string) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return 0, err
	}
	token, err := s.token(req.URL.Scheme + "://" + req.URL.Host)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "vapid t="+token+", k="+s.public)
	req.Header.Set("TTL", "3600")
	req.Header.Set("Urgency", "high")
	// An offline device gets one notification, not one per push.
	req.Header.Set("Topic", "holoraa")
	res, err := s.client.Do(req)
	if err != nil {
		return 0, err
	}
	_ = res.Body.Close() // only the status matters
	return res.StatusCode, nil
}

// token is an ES256 JWT for one push service.
func (s *Service) token(audience string) (string, error) {
	claims, err := json.Marshal(map[string]any{ // any: JWT claims
		"aud": audience, "exp": time.Now().Add(tokenLifetime).Unix(), "sub": s.subject,
	})
	if err != nil {
		return "", err
	}
	enc := base64.RawURLEncoding
	signed := enc.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`)) + "." + enc.EncodeToString(claims)
	digest := sha256.Sum256([]byte(signed))
	r, v, err := ecdsa.Sign(rand.Reader, s.private, digest[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	v.FillBytes(sig[32:])
	return signed + "." + enc.EncodeToString(sig), nil
}

// Wait blocks until the notifications already started are done.
func (s *Service) Wait() { s.wg.Wait() }

// Close stops new notifications and waits for the running ones.
func (s *Service) Close() {
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
	s.wg.Wait()
}
