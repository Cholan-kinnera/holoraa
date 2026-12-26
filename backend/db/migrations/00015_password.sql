-- +goose Up
-- ADR 0013: password sign-in. hash is self-describing:
-- pbkdf2-sha256$iterations$salt$key.
CREATE TABLE passwords (
    user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    hash       text NOT NULL CHECK (char_length(hash) BETWEEN 60 AND 200),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- True while a session started with an email code has not yet set a password.
ALTER TABLE sessions ADD COLUMN via_code boolean NOT NULL DEFAULT false;

ALTER TABLE auth_events DROP CONSTRAINT auth_events_kind_check;
ALTER TABLE auth_events ADD CONSTRAINT auth_events_kind_check
    CHECK (kind IN ('otp_sent', 'verify_failed', 'password_failed'));

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON passwords TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DELETE FROM auth_events WHERE kind = 'password_failed';
ALTER TABLE auth_events DROP CONSTRAINT auth_events_kind_check;
ALTER TABLE auth_events ADD CONSTRAINT auth_events_kind_check
    CHECK (kind IN ('otp_sent', 'verify_failed'));
ALTER TABLE sessions DROP COLUMN via_code;
DROP TABLE passwords;
