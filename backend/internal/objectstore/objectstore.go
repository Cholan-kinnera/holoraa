// Package objectstore signs short links to one private Cloudflare R2 bucket
// (S3 Signature Version 4, query form). The secret and the links are never put
// into errors.
package objectstore

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	// LinkTTL is how long a link works, and it can be used again until then.
	LinkTTL        = time.Minute
	requestTimeout = 10 * time.Second
	region         = "auto"
)

// ErrNotFound means the bucket has no such object.
var ErrNotFound = errors.New("object not found")

// Client signs for one bucket.
type Client struct {
	base      string // endpoint/bucket/
	accessKey string
	secret    string
	http      *http.Client
}

// New returns a client. endpoint is an origin without a trailing slash.
func New(endpoint, bucket, accessKey, secret string) *Client {
	return &Client{
		base: endpoint + "/" + bucket + "/", accessKey: accessKey, secret: secret,
		http: &http.Client{
			Timeout:       requestTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

// PutURL lets its holder store exactly size bytes under key.
func (c *Client) PutURL(key string, size int64) (string, error) {
	return c.link(http.MethodPut, key, map[string]string{"content-length": strconv.FormatInt(size, 10)})
}

// GetURL lets its holder read key.
func (c *Client) GetURL(key string) (string, error) {
	return c.link(http.MethodGet, key, nil)
}

// Size asks the bucket how large key is.
func (c *Client) Size(ctx context.Context, key string) (int64, error) {
	res, err := c.do(ctx, http.MethodHead, key)
	if err != nil {
		return 0, err
	}
	_ = res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
		return res.ContentLength, nil
	case http.StatusNotFound:
		return 0, ErrNotFound
	default:
		return 0, fmt.Errorf("object size: status %d", res.StatusCode)
	}
}

// Delete removes key. An object that is already gone is not an error.
func (c *Client) Delete(ctx context.Context, key string) error {
	res, err := c.do(ctx, http.MethodDelete, key)
	if err != nil {
		return err
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusNoContent && res.StatusCode != http.StatusNotFound {
		return fmt.Errorf("delete object: status %d", res.StatusCode)
	}
	return nil
}

func (c *Client) do(ctx context.Context, method, key string) (*http.Response, error) {
	link, err := c.link(method, key, nil)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, link, nil)
	if err != nil {
		return nil, errors.New("object request could not be built")
	}
	res, err := c.http.Do(req)
	if err != nil {
		// The error text holds the signed link.
		return nil, errors.New("object store could not be reached")
	}
	return res, nil
}

func (c *Client) link(method, key string, headers map[string]string) (string, error) {
	u, err := url.Parse(c.base + url.PathEscape(key))
	if err != nil {
		return "", errors.New("object link could not be built")
	}
	return sign(method, u, headers, c.accessKey, c.secret, region, LinkTTL, time.Now()), nil
}

// sign returns u with the signature in its query. headers holds at most
// content-length, which sorts before host.
func sign(method string, u *url.URL, headers map[string]string, accessKey, secret, region string, ttl time.Duration, now time.Time) string {
	stamp := now.UTC().Format("20060102T150405Z")
	scope := stamp[:8] + "/" + region + "/s3/aws4_request"
	signed, canonical := "host", "host:"+u.Host+"\n"
	if n, ok := headers["content-length"]; ok {
		signed, canonical = "content-length;host", "content-length:"+n+"\n"+canonical
	}
	q := url.Values{
		"X-Amz-Algorithm":     {"AWS4-HMAC-SHA256"},
		"X-Amz-Credential":    {accessKey + "/" + scope},
		"X-Amz-Date":          {stamp},
		"X-Amz-Expires":       {strconv.Itoa(int(ttl.Seconds()))},
		"X-Amz-SignedHeaders": {signed},
	}.Encode()
	request := strings.Join([]string{method, u.EscapedPath(), q, canonical, signed, "UNSIGNED-PAYLOAD"}, "\n")
	hash := sha256.Sum256([]byte(request))
	toSign := "AWS4-HMAC-SHA256\n" + stamp + "\n" + scope + "\n" + hex.EncodeToString(hash[:])
	key := []byte("AWS4" + secret)
	for _, part := range []string{stamp[:8], region, "s3", "aws4_request"} {
		key = mac(key, part)
	}
	return u.Scheme + "://" + u.Host + u.EscapedPath() + "?" + q + "&X-Amz-Signature=" + hex.EncodeToString(mac(key, toSign))
}

func mac(key []byte, data string) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(data))
	return h.Sum(nil)
}
