// Package config loads and validates runtime configuration from the environment.
//
// Validation fails closed: any invalid or missing required value stops the
// process before it listens. Error messages name the setting but never
// include its value, because some values are secrets.
package config

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// Environment variable names.
const (
	EnvEnv            = "HOLORAA_ENV"
	EnvHTTPAddr       = "HOLORAA_HTTP_ADDR"
	EnvLogLevel       = "HOLORAA_LOG_LEVEL"
	EnvDatabaseURL    = "HOLORAA_DATABASE_URL"
	EnvAuthSecret     = "HOLORAA_AUTH_SECRET"
	EnvAllowedOrigins = "HOLORAA_ALLOWED_ORIGINS"
	EnvTrustedProxies = "HOLORAA_TRUSTED_PROXIES"
	EnvClientIPSecret = "HOLORAA_CLIENT_IP_SECRET"
	EnvCookieSecure   = "HOLORAA_COOKIE_SECURE"
	EnvMailProvider   = "HOLORAA_MAIL_PROVIDER"
	EnvMailOutboxDir  = "HOLORAA_MAIL_OUTBOX_DIR"
	EnvMailFrom       = "HOLORAA_MAIL_FROM"
	EnvResendAPIKey   = "HOLORAA_RESEND_API_KEY"

	// EnvWSMaxConnsPerUser caps live WebSocket connections per user (one per open tab or device).
	EnvWSMaxConnsPerUser = "HOLORAA_WS_MAX_CONNS_PER_USER"

	// The Cloudflare TURN key that relays voice calls: both or neither.
	EnvTURNKeyID           = "HOLORAA_TURN_KEY_ID"
	EnvTURNKeyToken        = "HOLORAA_TURN_KEY_TOKEN"
	EnvR2Endpoint          = "HOLORAA_R2_ENDPOINT"
	EnvR2Bucket            = "HOLORAA_R2_BUCKET"
	EnvR2AccessKeyID       = "HOLORAA_R2_ACCESS_KEY_ID"
	EnvR2SecretAccessKey   = "HOLORAA_R2_SECRET_ACCESS_KEY"
	EnvCallMinutesPerMonth = "HOLORAA_CALL_MINUTES_PER_MONTH"
	EnvHangoutGBPerMonth   = "HOLORAA_HANGOUT_GB_PER_MONTH"

	// EnvOwnerUserID is the account that may read reports. Unset: nobody can.
	EnvOwnerUserID = "HOLORAA_OWNER_USER_ID"
)

// Defaults and limits.
const (
	// EnvProduction is the default. A missing HOLORAA_ENV fails closed.
	EnvProduction  = "production"
	EnvDevelopment = "development"

	DefaultHTTPAddr      = "127.0.0.1:8080"
	DefaultLogLevel      = "info"
	DefaultMailProvider  = "fake"
	DefaultMailOutboxDir = ".local/mail"

	// DefaultWSMaxConnsPerUser leaves room for many tabs and devices while bounding what one
	// account can hold open. MaxWSMaxConnsPerUser is the largest value the setting accepts.
	DefaultWSMaxConnsPerUser = 20
	MaxWSMaxConnsPerUser     = 100

	// DefaultCallMinutesPerMonth caps answered call time across all users.
	DefaultCallMinutesPerMonth = 10000
	maxCallMinutesPerMonth     = 1_000_000
	maxHangoutGBPerMonth       = 1000 // the relay's whole free month
	maxTURNTokenLen            = 256

	MailProviderFake   = "fake"
	MailProviderResend = "resend"

	// minAuthSecretLen is the least acceptable length for the HMAC key (32 bytes
	// of input, as characters).
	minAuthSecretLen = 32

	// maxDatabaseURLLen bounds an external input (AGENTS.md: every external
	// input has a size limit).
	maxDatabaseURLLen    = 2048
	maxOriginsLen        = 1024
	maxTrustedProxiesLen = 2048
	maxClientIPSecretLen = 256
	maxMailFromLen       = 320
	maxResendKeyLen      = 256
	maxOutboxDirLen      = 512

	cookieNameSecure = "__Host-holoraa_session"
	cookieNameLocal  = "holoraa_session"
)

// MailConfig selects and configures the email sender.
type MailConfig struct {
	Provider     string
	OutboxDir    string
	From         string
	ResendAPIKey string
}

// Config is the validated runtime configuration.
type Config struct {
	// Env is production or development. Production refuses the fake mail
	// provider and insecure cookies.
	Env            string
	HTTPAddr       string
	LogLevel       slog.Level
	DatabaseURL    string
	AuthSecret     []byte
	AllowedOrigins []string
	TrustedProxies []netip.Prefix
	// ClientIPSecret is shared with the web server, which uses it to pass on the
	// browser's address. Empty means forwarded addresses are never trusted.
	ClientIPSecret []byte
	CookieSecure   bool
	// CookieName follows the production rule: the __Host- prefix applies when
	// the cookie is Secure, and plain HTTP development uses the unprefixed name.
	CookieName string
	Mail       MailConfig
	// WSMaxConnsPerUser is the most live WebSocket connections one user may hold at once.
	WSMaxConnsPerUser int
	// TURNKeyID and TURNKeyToken are both empty when no relay is configured.
	TURNKeyID           string
	TURNKeyToken        string
	CallMinutesPerMonth int
	HangoutGBPerMonth   int // zero means the hub's default
	// The R2 settings are all empty when photos and voice notes are off.
	R2Endpoint, R2Bucket, R2AccessKeyID, R2SecretAccessKey string
	// OwnerUserID may read reports; empty means nobody.
	OwnerUserID string
}

// CallsEnabled reports whether voice calls work. Production needs the relay, so
// that the two people never learn each other's IP address.
func (c Config) CallsEnabled() bool {
	return c.TURNKeyID != "" || c.Env != EnvProduction
}

// The key ID goes into a URL path.
var validTURNKeyID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

var validUserID = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

// Error reports one invalid setting. It deliberately has no value field.
type Error struct {
	Setting string
	Reason  string
}

func (e *Error) Error() string {
	return fmt.Sprintf("invalid configuration: %s: %s", e.Setting, e.Reason)
}

// Load reads configuration through getenv, which is os.Getenv in production
// and a fake in tests.
func Load(getenv func(string) string) (Config, error) {
	var cfg Config

	env, err := parseEnv(valueOr(getenv(EnvEnv), EnvProduction))
	if err != nil {
		return Config{}, &Error{Setting: EnvEnv, Reason: err.Error()}
	}
	cfg.Env = env

	addr := valueOr(getenv(EnvHTTPAddr), DefaultHTTPAddr)
	if err := validateAddr(addr); err != nil {
		return Config{}, &Error{Setting: EnvHTTPAddr, Reason: err.Error()}
	}
	cfg.HTTPAddr = addr

	level, err := parseLevel(valueOr(getenv(EnvLogLevel), DefaultLogLevel))
	if err != nil {
		return Config{}, &Error{Setting: EnvLogLevel, Reason: err.Error()}
	}
	cfg.LogLevel = level

	dsn := getenv(EnvDatabaseURL)
	if err := validateDatabaseURL(dsn); err != nil {
		return Config{}, &Error{Setting: EnvDatabaseURL, Reason: err.Error()}
	}
	cfg.DatabaseURL = dsn

	secret := strings.TrimSpace(getenv(EnvAuthSecret))
	if err := validateAuthSecret(secret); err != nil {
		return Config{}, &Error{Setting: EnvAuthSecret, Reason: err.Error()}
	}
	cfg.AuthSecret = []byte(secret)

	origins, err := parseOrigins(getenv(EnvAllowedOrigins))
	if err != nil {
		return Config{}, &Error{Setting: EnvAllowedOrigins, Reason: err.Error()}
	}
	cfg.AllowedOrigins = origins

	trustedProxies, err := parseTrustedProxies(getenv(EnvTrustedProxies))
	if err != nil {
		return Config{}, &Error{Setting: EnvTrustedProxies, Reason: err.Error()}
	}
	cfg.TrustedProxies = trustedProxies

	clientIPSecret := strings.TrimSpace(getenv(EnvClientIPSecret))
	if clientIPSecret != "" && (len(clientIPSecret) < minAuthSecretLen || len(clientIPSecret) > maxClientIPSecretLen) {
		return Config{}, &Error{Setting: EnvClientIPSecret, Reason: fmt.Sprintf("must be %d to %d characters when set", minAuthSecretLen, maxClientIPSecretLen)}
	}
	cfg.ClientIPSecret = []byte(clientIPSecret)

	secure, err := parseBool(valueOr(getenv(EnvCookieSecure), "true"))
	if err != nil {
		return Config{}, &Error{Setting: EnvCookieSecure, Reason: err.Error()}
	}
	if env == EnvProduction && !secure {
		return Config{}, &Error{Setting: EnvCookieSecure, Reason: "must be true in production"}
	}
	cfg.CookieSecure = secure
	cfg.CookieName = cookieNameLocal
	if secure {
		cfg.CookieName = cookieNameSecure
	}

	maxConns, err := parseWSMaxConns(getenv(EnvWSMaxConnsPerUser))
	if err != nil {
		return Config{}, &Error{Setting: EnvWSMaxConnsPerUser, Reason: err.Error()}
	}
	cfg.WSMaxConnsPerUser = maxConns

	keyID := strings.TrimSpace(getenv(EnvTURNKeyID))
	token := strings.TrimSpace(getenv(EnvTURNKeyToken))
	if keyID != "" || token != "" {
		if !validTURNKeyID.MatchString(keyID) {
			return Config{}, &Error{Setting: EnvTURNKeyID, Reason: "must be 1 to 64 letters, digits, _ or -, and set together with the token"}
		}
		if token == "" || len(token) > maxTURNTokenLen || strings.ContainsAny(token, " \t\r\n") {
			return Config{}, &Error{Setting: EnvTURNKeyToken, Reason: "must be set together with the key ID, without spaces"}
		}
	}
	cfg.TURNKeyID, cfg.TURNKeyToken = keyID, token

	cfg.CallMinutesPerMonth = DefaultCallMinutesPerMonth
	if raw := strings.TrimSpace(getenv(EnvCallMinutesPerMonth)); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > maxCallMinutesPerMonth {
			return Config{}, &Error{Setting: EnvCallMinutesPerMonth, Reason: fmt.Sprintf("must be a whole number from 1 to %d", maxCallMinutesPerMonth)}
		}
		cfg.CallMinutesPerMonth = n
	}

	if raw := strings.TrimSpace(getenv(EnvHangoutGBPerMonth)); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > maxHangoutGBPerMonth {
			return Config{}, &Error{Setting: EnvHangoutGBPerMonth, Reason: fmt.Sprintf("must be a whole number from 1 to %d", maxHangoutGBPerMonth)}
		}
		cfg.HangoutGBPerMonth = n
	}

	cfg.OwnerUserID = strings.ToLower(strings.TrimSpace(getenv(EnvOwnerUserID)))
	if cfg.OwnerUserID != "" && !validUserID.MatchString(cfg.OwnerUserID) {
		return Config{}, &Error{Setting: EnvOwnerUserID, Reason: "must be the account ID shown in Settings, Edit profile"}
	}

	if err := loadR2(&cfg, getenv); err != nil {
		return Config{}, err
	}

	mail, err := loadMail(env, getenv)
	if err != nil {
		return Config{}, err
	}
	cfg.Mail = mail

	return cfg, nil
}

var (
	r2Host   = regexp.MustCompile(`^https://[a-z0-9]{1,64}(\.(eu|us|fedramp))?\.r2\.cloudflarestorage\.com$`)
	r2Local  = regexp.MustCompile(`^http://127\.0\.0\.1:[0-9]{1,5}$`)
	r2Bucket = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$`)
	r2Key    = regexp.MustCompile(`^[A-Za-z0-9]{1,128}$`)
)

// loadR2 reads the four R2 settings: all of them or none.
func loadR2(cfg *Config, getenv func(string) string) error {
	get := func(name string) string { return strings.TrimSpace(getenv(name)) }
	endpoint, bucket, id, secret := get(EnvR2Endpoint), get(EnvR2Bucket), get(EnvR2AccessKeyID), get(EnvR2SecretAccessKey)
	if endpoint+bucket+id+secret == "" {
		return nil
	}
	const together = ", and all four R2 settings go together"
	if !r2Host.MatchString(endpoint) && (cfg.Env == EnvProduction || !r2Local.MatchString(endpoint)) {
		return &Error{Setting: EnvR2Endpoint, Reason: "must be https://<account>.r2.cloudflarestorage.com without a path" + together}
	}
	if !r2Bucket.MatchString(bucket) {
		return &Error{Setting: EnvR2Bucket, Reason: "must be a bucket name" + together}
	}
	if !r2Key.MatchString(id) {
		return &Error{Setting: EnvR2AccessKeyID, Reason: "must be letters and digits" + together}
	}
	if !r2Key.MatchString(secret) {
		return &Error{Setting: EnvR2SecretAccessKey, Reason: "must be letters and digits" + together}
	}
	cfg.R2Endpoint, cfg.R2Bucket, cfg.R2AccessKeyID, cfg.R2SecretAccessKey = endpoint, bucket, id, secret
	return nil
}

// loadMail selects the email provider. In production an explicit, supported
// provider is required and the fake provider is refused: a production process
// must never silently drop sign-in codes into a local file.
func loadMail(env string, getenv func(string) string) (MailConfig, error) {
	var m MailConfig
	raw := strings.TrimSpace(getenv(EnvMailProvider))
	if raw == "" {
		if env == EnvProduction {
			return MailConfig{}, &Error{Setting: EnvMailProvider, Reason: "is required in production; set resend"}
		}
		raw = DefaultMailProvider
	}
	m.Provider = raw
	switch m.Provider {
	case MailProviderFake:
		if env == EnvProduction {
			return MailConfig{}, &Error{Setting: EnvMailProvider, Reason: "fake is for development only; set resend in production"}
		}
		dir := valueOr(getenv(EnvMailOutboxDir), DefaultMailOutboxDir)
		if len(dir) > maxOutboxDirLen {
			return MailConfig{}, &Error{Setting: EnvMailOutboxDir, Reason: fmt.Sprintf("must be at most %d characters", maxOutboxDirLen)}
		}
		m.OutboxDir = dir
	case MailProviderResend:
		from := strings.TrimSpace(getenv(EnvMailFrom))
		if from == "" || len(from) > maxMailFromLen || !strings.Contains(from, "@") {
			return MailConfig{}, &Error{Setting: EnvMailFrom, Reason: "is required when the mail provider is resend, and must be an email address"}
		}
		key := strings.TrimSpace(getenv(EnvResendAPIKey))
		if key == "" || len(key) > maxResendKeyLen || strings.ContainsAny(key, " \t\r\n") {
			return MailConfig{}, &Error{Setting: EnvResendAPIKey, Reason: "is required when the mail provider is resend, and must not contain spaces"}
		}
		m.From = from
		m.ResendAPIKey = key
	default:
		return MailConfig{}, &Error{Setting: EnvMailProvider, Reason: "must be fake (development only) or resend"}
	}
	return m, nil
}

// parseWSMaxConns reads the per-user WebSocket connection cap. Unset means the default.
func parseWSMaxConns(raw string) (int, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return DefaultWSMaxConnsPerUser, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 || n > MaxWSMaxConnsPerUser {
		return 0, fmt.Errorf("must be a whole number from 1 to %d", MaxWSMaxConnsPerUser)
	}
	return n, nil
}

func parseEnv(s string) (string, error) {
	switch s {
	case EnvProduction, EnvDevelopment:
		return s, nil
	default:
		return "", fmt.Errorf("must be production or development")
	}
}

func valueOr(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return strings.TrimSpace(v)
}

func validateAddr(addr string) error {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return fmt.Errorf("must be host:port")
	}
	if host == "" {
		return fmt.Errorf("host must not be empty")
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return fmt.Errorf("port must be a number from 1 to 65535")
	}
	return nil
}

func parseLevel(s string) (slog.Level, error) {
	switch strings.ToLower(s) {
	case "debug":
		return slog.LevelDebug, nil
	case "info":
		return slog.LevelInfo, nil
	case "warn":
		return slog.LevelWarn, nil
	case "error":
		return slog.LevelError, nil
	default:
		return 0, fmt.Errorf("must be one of debug, info, warn, error")
	}
}

func parseBool(s string) (bool, error) {
	b, err := strconv.ParseBool(s)
	if err != nil {
		return false, fmt.Errorf("must be true or false")
	}
	return b, nil
}

func validateDatabaseURL(dsn string) error {
	if dsn == "" {
		return fmt.Errorf("is required")
	}
	if len(dsn) > maxDatabaseURLLen {
		return fmt.Errorf("must be at most %d characters", maxDatabaseURLLen)
	}
	u, err := url.Parse(dsn)
	if err != nil {
		// url.Parse errors can echo the input, so the message is not reused.
		return fmt.Errorf("must be a valid postgres:// URL")
	}
	if u.Scheme != "postgres" && u.Scheme != "postgresql" {
		return fmt.Errorf("must start with postgres://")
	}
	if u.Host == "" {
		return fmt.Errorf("must include a host")
	}
	return nil
}

func validateAuthSecret(secret string) error {
	if secret == "" {
		return fmt.Errorf("is required; make dev-env generates it for development")
	}
	if len(secret) < minAuthSecretLen {
		return fmt.Errorf("must be at least %d characters", minAuthSecretLen)
	}
	return nil
}

// parseOrigins accepts a comma-separated list of origins. Each origin is a
// scheme and host, with an optional port and no path, query, fragment, or
// credentials.
func parseOrigins(raw string) ([]string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, fmt.Errorf("is required")
	}
	if len(raw) > maxOriginsLen {
		return nil, fmt.Errorf("must be at most %d characters", maxOriginsLen)
	}
	var origins []string
	for _, part := range strings.Split(raw, ",") {
		o := strings.TrimSpace(part)
		u, err := url.Parse(o)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return nil, fmt.Errorf("each origin must be an http or https origin")
		}
		if (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
			return nil, fmt.Errorf("each origin must be scheme and host only")
		}
		origins = append(origins, u.Scheme+"://"+u.Host)
	}
	return origins, nil
}

// parseTrustedProxies parses a comma-separated list of IPv4/IPv6 addresses and
// CIDR subnets allowed to forward client addresses via X-Forwarded-For (D11).
// An empty or unset value returns nil, nil (trusted proxies disabled by default).
func parseTrustedProxies(raw string) ([]netip.Prefix, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	if len(raw) > maxTrustedProxiesLen {
		return nil, fmt.Errorf("must be at most %d characters", maxTrustedProxiesLen)
	}

	parts := strings.Split(raw, ",")
	prefixes := make([]netip.Prefix, 0, len(parts))
	for _, part := range parts {
		token := strings.TrimSpace(part)
		if token == "" {
			return nil, errors.New("empty entry in trusted proxies list")
		}
		if strings.Contains(token, "/") {
			prefix, err := netip.ParsePrefix(token)
			if err != nil {
				return nil, fmt.Errorf("invalid CIDR %q", token)
			}
			if prefix.Masked() != prefix {
				return nil, fmt.Errorf("invalid CIDR %q: host bits set", token)
			}
			prefixes = append(prefixes, prefix)
		} else {
			addr, err := netip.ParseAddr(token)
			if err != nil {
				return nil, fmt.Errorf("invalid IP address %q", token)
			}
			prefixes = append(prefixes, netip.PrefixFrom(addr, addr.BitLen()))
		}
	}
	return prefixes, nil
}
