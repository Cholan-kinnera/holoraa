-- +goose Up
-- M18: a colour theme and wallpaper per chat, shared by both people.
ALTER TABLE conversations
    ADD COLUMN theme text NOT NULL DEFAULT 'default' CHECK (theme IN ('default', 'ocean', 'forest', 'sunset', 'rose')),
    ADD COLUMN wallpaper text NOT NULL DEFAULT 'default' CHECK (wallpaper IN ('default', 'plain', 'aurora', 'dusk', 'grid'));

-- +goose Down
ALTER TABLE conversations DROP COLUMN theme, DROP COLUMN wallpaper;
