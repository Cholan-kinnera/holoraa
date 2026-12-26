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
	for _, bad := range []map[string]string{
		{EnvTURNKeyID: "abc"},
		{EnvTURNKeyToken: "tok"},
		{EnvTURNKeyID: "../x", EnvTURNKeyToken: "tok"},
		{EnvTURNKeyID: "abc", EnvTURNKeyToken: "a b"},
		{EnvCallMinutesPerMonth: "0"},
		{EnvCallMinutesPerMonth: "many"},
	} {
		if _, err := load(bad); err == nil {
			t.Fatalf("accepted %v", bad)
		}
	}
}
