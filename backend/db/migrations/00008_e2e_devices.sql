-- +goose Up
-- End-to-end encryption (ADR 0011). The server keeps only public keys.
CREATE TABLE devices (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    identity_key bytea NOT NULL CHECK (octet_length(identity_key) = 32),
    enc_key      bytea NOT NULL CHECK (octet_length(enc_key) = 32),
    enc_key_id   integer NOT NULL CHECK (enc_key_id >= 1),
    enc_key_sig  bytea NOT NULL CHECK (octet_length(enc_key_sig) = 64),
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_devices_identity UNIQUE (user_id, identity_key)
);
CREATE INDEX idx_devices_user ON devices (user_id, last_seen_at DESC);

-- Encrypted envelopes are longer than the old 4000-character text limit.
-- The API accepts only "e2e1." envelopes; old rows stay as they are.
ALTER TABLE messages DROP CONSTRAINT messages_content_check;
ALTER TABLE messages ADD CONSTRAINT messages_content_check
    CHECK (char_length(content) BETWEEN 1 AND 32768);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON devices TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE IF EXISTS devices;
-- Restoring the old limit fails if longer rows exist, which is the safe outcome.
ALTER TABLE messages DROP CONSTRAINT messages_content_check;
ALTER TABLE messages ADD CONSTRAINT messages_content_check
    CHECK (char_length(content) BETWEEN 1 AND 4000);
