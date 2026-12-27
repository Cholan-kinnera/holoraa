-- +goose Up
-- M19c: a line in the chat for each call. The value is how it went: "missed",
-- "declined", "failed", or how many seconds it lasted.
ALTER TABLE chat_notices
    DROP CONSTRAINT chat_notices_kind_check,
    ADD CONSTRAINT chat_notices_kind_check CHECK (kind IN ('theme', 'wallpaper', 'nickname', 'call'));
-- Call lines are deleted by age, like the calls themselves.
CREATE INDEX idx_chat_notices_calls ON chat_notices (created_at) WHERE kind = 'call';

-- +goose Down
DROP INDEX idx_chat_notices_calls;
DELETE FROM chat_notices WHERE kind = 'call';
ALTER TABLE chat_notices
    DROP CONSTRAINT chat_notices_kind_check,
    ADD CONSTRAINT chat_notices_kind_check CHECK (kind IN ('theme', 'wallpaper', 'nickname'));
