-- Queries for social graph follow relationships.

-- name: FollowUser :exec
INSERT INTO follows (follower_id, following_id)
VALUES (
    @follower_id::uuid,
    (SELECT id FROM users WHERE username = lower(@following_username::text))
)
ON CONFLICT (follower_id, following_id) DO NOTHING;

-- name: UnfollowUser :exec
DELETE FROM follows
WHERE follower_id = @follower_id::uuid
  AND following_id = (SELECT id FROM users WHERE username = lower(@following_username::text));

-- name: IsFollowing :one
SELECT EXISTS (
    SELECT 1 FROM follows
    WHERE follower_id = @follower_id::uuid
      AND following_id = @following_id::uuid
) AS is_following;

-- name: GetFollowCounts :one
SELECT
    (SELECT count(*) FROM follows WHERE following_id = @user_id::uuid) AS followers_count,
    (SELECT count(*) FROM follows WHERE follower_id = @user_id::uuid) AS following_count;

-- name: ListFollowPeople :many
-- Everyone the caller follows or is followed by, except those the caller blocked.
-- Someone who blocked the caller stays, as in the counts: a gap would say so.
SELECT
    u.id, u.username, u.display_name, u.avatar_url,
    EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = @user_id::uuid AND f.following_id = u.id) AS you_follow,
    EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.following_id = @user_id::uuid) AS follows_you
FROM users u
WHERE u.username IS NOT NULL
  AND u.id IN (
      SELECT following_id FROM follows WHERE follower_id = @user_id::uuid
      UNION
      SELECT follower_id FROM follows WHERE following_id = @user_id::uuid
  )
  AND NOT EXISTS (
      SELECT 1 FROM blocks b
      WHERE b.blocker_id = @user_id::uuid AND b.blocked_id = u.id
  )
-- Follows first, so followers can never push them past the limit.
ORDER BY you_follow DESC, lower(COALESCE(u.display_name, u.username)), u.username
LIMIT 1000;

-- name: RemoveFollower :exec
DELETE FROM follows
WHERE following_id = @user_id::uuid
  AND follower_id = (SELECT id FROM users WHERE username = lower(@follower_username::text));
