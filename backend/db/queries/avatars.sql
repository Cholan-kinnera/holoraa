-- name: UpsertAvatar :one
INSERT INTO avatars (user_id, image)
VALUES ($1, $2)
ON CONFLICT (user_id) DO UPDATE
    SET id = gen_random_uuid(), image = EXCLUDED.image, updated_at = now()
RETURNING id;

-- name: GetAvatar :one
SELECT image FROM avatars WHERE id = $1;

-- name: DeleteAvatar :exec
DELETE FROM avatars WHERE user_id = $1;

-- name: SetAvatarURL :execrows
UPDATE users SET avatar_url = $2, updated_at = now() WHERE id = $1;
