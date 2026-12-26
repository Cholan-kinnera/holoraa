-- +goose Up
-- Uploaded profile pictures, re-encoded by the API (ADR 0012). One per user,
-- removed with the account. A new upload gets a new id, so URLs can be cached.
CREATE TABLE avatars (
    user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    id         uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    image      bytea NOT NULL CHECK (octet_length(image) <= 131072),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
UPDATE users SET avatar_url = NULL WHERE avatar_url LIKE '/avatars/%';
DROP TABLE avatars;
