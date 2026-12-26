// Package turn issues and revokes short-lived Cloudflare TURN credentials. The
// API token and the credentials are secrets and are never put into errors.
package turn

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	baseURL        = "https://rtc.live.cloudflare.com/v1/turn/keys/"
	requestTimeout = 5 * time.Second
	maxResponse    = 16 << 10
	ttlSeconds     = 3600
)

// ICEServer is one entry of a browser's iceServers list.
type ICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

// Client calls the TURN API for one key.
type Client struct {
	keyURL string
	token  string
	http   *http.Client
}

// New returns a client. A nil transport means the default one.
func New(keyID, token string, transport http.RoundTripper) *Client {
	return &Client{
		keyURL: baseURL + url.PathEscape(keyID) + "/credentials/",
		token:  token,
		http: &http.Client{
			Transport:     transport,
			Timeout:       requestTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

// Issue returns the relay servers only, and the usernames to revoke later.
func (c *Client) Issue(ctx context.Context) (servers []ICEServer, usernames []string, err error) {
	body, err := json.Marshal(map[string]int{"ttl": ttlSeconds})
	if err != nil {
		return nil, nil, fmt.Errorf("encode turn request: %w", err)
	}
	res, err := c.post(ctx, "generate-ice-servers", body)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusCreated {
		return nil, nil, fmt.Errorf("turn issue: status %d", res.StatusCode)
	}
	var out struct {
		ICEServers []ICEServer `json:"iceServers"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, maxResponse)).Decode(&out); err != nil {
		return nil, nil, errors.New("turn issue: unreadable response")
	}
	for _, s := range out.ICEServers {
		var urls []string
		for _, u := range s.URLs {
			if relayURL(u) {
				urls = append(urls, u)
			}
		}
		if len(urls) == 0 || s.Username == "" || s.Credential == "" {
			continue
		}
		s.URLs = urls
		servers = append(servers, s)
		usernames = append(usernames, s.Username)
	}
	if len(servers) == 0 {
		return nil, nil, errors.New("turn issue: no relay servers")
	}
	return servers, usernames, nil
}

// relayURL accepts turn: and turns: except on port 53, which browsers block.
func relayURL(u string) bool {
	hostport, _, _ := strings.Cut(u, "?")
	return (strings.HasPrefix(u, "turn:") || strings.HasPrefix(u, "turns:")) && !strings.HasSuffix(hostport, ":53")
}

// Revoke ends a credential before it expires.
func (c *Client) Revoke(ctx context.Context, username string) error {
	res, err := c.post(ctx, url.PathEscape(username)+"/revoke", nil)
	if err != nil {
		return err
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusNoContent {
		return fmt.Errorf("turn revoke: status %d", res.StatusCode)
	}
	return nil
}

func (c *Client) post(ctx context.Context, path string, body []byte) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.keyURL+path, bytes.NewReader(body))
	if err != nil {
		return nil, errors.New("turn request could not be built")
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Content-Type", "application/json")
	res, err := c.http.Do(req)
	if err != nil {
		// The error text holds the URL, with the key ID and maybe a username.
		return nil, errors.New("turn request failed")
	}
	return res, nil
}
