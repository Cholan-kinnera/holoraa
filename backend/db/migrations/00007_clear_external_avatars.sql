-- +goose Up
-- Avatars were links to images on other sites. The CSP never let them load,
-- and loading them would tell those sites who viewed a profile. The API now
-- refuses them, so clear what is stored; initials show instead.
UPDATE users SET avatar_url = NULL WHERE avatar_url IS NOT NULL;

-- +goose Down
-- Nothing to restore: the old links are not kept.
SELECT 1;
