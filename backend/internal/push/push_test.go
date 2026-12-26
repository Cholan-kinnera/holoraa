package push

import (
	"strings"
	"testing"
)

func TestValidEndpoint(t *testing.T) {
	for endpoint, want := range map[string]bool{
		"https://fcm.googleapis.com/fcm/send/abc":                 true,
		"https://web.push.apple.com/abc":                          true,
		"https://api.push.apple.com/abc":                          true,
		"https://updates.push.services.mozilla.com/wpush/v2/a":    true,
		"https://wns2-by3p.notify.windows.com/w/?token=a":         true,
		"http://fcm.googleapis.com/a":                             false,
		"https://fcm.googleapis.com:443/a":                        false,
		"https://fcm.googleapis.com:8443/a":                       false,
		"https://user@fcm.googleapis.com/a":                       false,
		"https://evil.fcm.googleapis.com/a":                       false,
		"https://fcm.googleapis.com.evil.test/a":                  false,
		"https://evilpush.apple.com/a":                            false,
		"https://push.services.mozilla.com/a":                     false,
		"https://evil.test/.notify.windows.com":                   false,
		"https://evil.test?.push.apple.com":                       false,
		"https://127.0.0.1/a":                                     false,
		"https://localhost/a":                                     false,
		"fcm.googleapis.com/a":                                    false,
		"":                                                        false,
		"https://fcm.googleapis.com/" + strings.Repeat("a", 1024): false,
	} {
		if got := ValidEndpoint(endpoint); got != want {
			t.Errorf("ValidEndpoint(%.80q) = %v, want %v", endpoint, got, want)
		}
	}
}

func TestKeyIsStableAndDependsOnTheSecret(t *testing.T) {
	public := func(secret string) string {
		s, err := New(nil, []byte(secret), "https://example.test", nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		return s.PublicKey()
	}
	if public("one") != public("one") || public("one") == public("two") || len(public("one")) != 87 {
		t.Fatalf("unexpected keys: %q %q", public("one"), public("two"))
	}
}
