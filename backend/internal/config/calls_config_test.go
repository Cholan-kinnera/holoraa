package config

import (
	"strings"
	"testing"
)

func TestLoadCallSettings(t *testing.T) {
	load := func(extra map[string]string) (Config, error) {
		env := map[string]string{
			EnvEnv:            "development",
			EnvDatabaseURL:    "postgres://u:p@localhost:5432/db",
			EnvAuthSecret:     strings.Repeat("s", 32),
			EnvAllowedOrigins: "http://localhost:3000",
		}
		for k, v := range extra {
			env[k] = v
		}
		return Load(func(k string) string { return env[k] })
	}
	cfg, err := load(nil)
	if err != nil || !cfg.CallsEnabled() || cfg.CallMinutesPerMonth != DefaultCallMinutesPerMonth {
		t.Fatalf("defaults: %v %+v", err, cfg)
	}
	cfg.Env = EnvProduction
	if cfg.CallsEnabled() {
		t.Fatal("production without a relay has calls on")
	}
	cfg, err = load(map[string]string{EnvTURNKeyID: "abc123", EnvTURNKeyToken: "tok", EnvCallMinutesPerMonth: "5"})
	if err != nil || cfg.TURNKeyID != "abc123" || cfg.CallMinutesPerMonth != 5 {
		t.Fatalf("set: %v", err)
	}
	r2 := func(endpoint string) map[string]string {
		return map[string]string{EnvR2Endpoint: endpoint, EnvR2Bucket: "holoraa-files", EnvR2AccessKeyID: "abc", EnvR2SecretAccessKey: "def"}
	}
	for _, good := range []string{"https://0a1b.r2.cloudflarestorage.com", "http://127.0.0.1:9000"} {
		if cfg, err = load(r2(good)); err != nil || cfg.R2Endpoint != good {
			t.Fatalf("r2 %s: %v", good, err)
		}
	}
	production := Config{Env: EnvProduction}
	if err := loadR2(&production, func(k string) string { return r2("http://127.0.0.1:9000")[k] }); err == nil {
		t.Fatal("production took a plain http bucket")
	}
	for _, bad := range []map[string]string{
		{EnvR2Bucket: "holoraa-files"},
		r2("https://evil.example"),
		r2("https://0a1b.r2.cloudflarestorage.com/path"),
		r2("https://evil.example/.r2.cloudflarestorage.com"),
		{EnvTURNKeyID: "abc"},
		{EnvTURNKeyToken: "tok"},
		{EnvTURNKeyID: "../x", EnvTURNKeyToken: "tok"},
		{EnvTURNKeyID: "abc", EnvTURNKeyToken: "a b"},
		{EnvCallMinutesPerMonth: "0"},
		{EnvCallMinutesPerMonth: "many"},
		{EnvHangoutGBPerMonth: "0"},
		{EnvHangoutGBPerMonth: "1001"},
	} {
		if _, err := load(bad); err == nil {
			t.Fatalf("accepted %v", bad)
		}
	}
}
