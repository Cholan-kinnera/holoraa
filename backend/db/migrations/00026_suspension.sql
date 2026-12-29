-- +goose Up
-- M20c: the owner can suspend an account. A suspended account has no sessions
-- and can't start one. Nothing of it is deleted.
ALTER TABLE users ADD COLUMN suspended_at timestamptz;

-- +goose Down
ALTER TABLE users DROP COLUMN suspended_at;
