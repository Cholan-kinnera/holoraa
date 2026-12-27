-- +goose Up
-- M18: a colour theme and wallpaper per chat, shared by both people.
ALTER TABLE conversations
    ADD COLUMN theme text NOT NULL DEFAULT 'default' CHECK (theme IN ('default', 'ocean', 'forest', 'sunset', 'rose')),
    ADD COLUMN wallpaper text NOT NULL DEFAULT 'default' CHECK (wallpaper IN ('default', 'plain', 'aurora', 'dusk', 'grid'));

-- The runtime role may update only named conversation columns (00004).
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT UPDATE (theme, wallpaper) ON conversations TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
ALTER TABLE conversations DROP COLUMN theme, DROP COLUMN wallpaper;
