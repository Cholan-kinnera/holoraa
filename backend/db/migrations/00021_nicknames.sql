-- +goose Up
-- M19b: a nickname for each person in a chat, set by the other one and seen by
-- both. Empty means none.
ALTER TABLE conversations
    ADD COLUMN nickname_a text NOT NULL DEFAULT '' CHECK (char_length(nickname_a) <= 40),
    ADD COLUMN nickname_b text NOT NULL DEFAULT '' CHECK (char_length(nickname_b) <= 40);
COMMENT ON COLUMN conversations.nickname_a IS 'What user_b calls user_a in this chat';
COMMENT ON COLUMN conversations.nickname_b IS 'What user_a calls user_b in this chat';

-- An empty value on a nickname line means it was removed.
ALTER TABLE chat_notices
    DROP CONSTRAINT chat_notices_kind_check,
    DROP CONSTRAINT chat_notices_value_check,
    ADD CONSTRAINT chat_notices_kind_check CHECK (kind IN ('theme', 'wallpaper', 'nickname')),
    ADD CONSTRAINT chat_notices_value_check CHECK (char_length(value) <= 64 AND (value <> '' OR kind = 'nickname'));

-- The runtime role may update only named conversation columns (00004).
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT UPDATE (nickname_a, nickname_b) ON conversations TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DELETE FROM chat_notices WHERE kind = 'nickname';
ALTER TABLE chat_notices
    DROP CONSTRAINT chat_notices_kind_check,
    DROP CONSTRAINT chat_notices_value_check,
    ADD CONSTRAINT chat_notices_kind_check CHECK (kind IN ('theme', 'wallpaper')),
    ADD CONSTRAINT chat_notices_value_check CHECK (char_length(value) BETWEEN 1 AND 64);
ALTER TABLE conversations DROP COLUMN nickname_a, DROP COLUMN nickname_b;
