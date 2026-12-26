package profile

import (
	"bytes"
	"image"
	"image/jpeg"
	"testing"
)

func testJPEG(t *testing.T, side int) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, side, side)), nil); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestNormaliseAvatar(t *testing.T) {
	const hidden = "SECRET-TRAILER"
	out, err := normaliseAvatar(append(testJPEG(t, 256), hidden...))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(out, []byte(hidden)) {
		t.Fatal("data after the image survived re-encoding")
	}
	for name, raw := range map[string][]byte{
		"too large": testJPEG(t, 257),
		"not jpeg":  []byte("<svg onload=alert(1)>"),
		"empty":     nil,
	} {
		if _, err := normaliseAvatar(raw); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestValidateAvatarURLAllowsOnlyCharacters(t *testing.T) {
	for _, ok := range []string{"", "/avatars/nova.svg"} {
		if _, err := ValidateAvatarURL(ok); err != nil {
			t.Errorf("%q: %v", ok, err)
		}
	}
	for _, bad := range []string{"https://x.test/a.png", "/avatars/u/123", "/avatars/../x.svg", "/avatars/nobody.svg", "nova"} {
		if _, err := ValidateAvatarURL(bad); err == nil {
			t.Errorf("%q: accepted", bad)
		}
	}
}
