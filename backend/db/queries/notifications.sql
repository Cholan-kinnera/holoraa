-- name: ListNotifications :many
-- New followers, incoming requests, accepted requests and missed calls for one
-- user, newest first. People the caller blocked are left out. When the block is the other
-- way round, only what happened after it is hidden: removing older rows would
-- tell the caller they had been blocked.
SELECT n.kind, n.at, n.conversation_id, u.username, u.display_name, u.avatar_url,
       (n.at > me.notifications_seen_at)::boolean AS unread
FROM (
    SELECT 'follow'::text AS kind, f.created_at AS at, f.follower_id AS actor_id, NULL::uuid AS conversation_id
    FROM follows f
    WHERE f.following_id = @user_id::uuid
    UNION ALL
    SELECT 'request'::text, c.created_at, c.initiated_by, c.id
    FROM conversations c
    WHERE c.status = 'pending' AND c.initiated_by <> @user_id::uuid
      AND (c.user_a_id = @user_id::uuid OR c.user_b_id = @user_id::uuid)
    UNION ALL
    SELECT 'accepted'::text, c.accepted_at,
           CASE WHEN c.user_a_id = @user_id::uuid THEN c.user_b_id ELSE c.user_a_id END, c.id
    FROM conversations c
    WHERE c.status = 'accepted' AND c.accepted_at IS NOT NULL AND c.initiated_by = @user_id::uuid
    UNION ALL
    SELECT 'missed_call'::text, k.ended_at, k.caller_id, c.id
    FROM calls k
    JOIN conversations c ON c.id = k.conversation_id
    WHERE k.answered_at IS NULL AND k.ended_at IS NOT NULL AND NOT k.declined
      AND k.caller_id <> @user_id::uuid
      AND (c.user_a_id = @user_id::uuid OR c.user_b_id = @user_id::uuid)
) n
JOIN users u ON u.id = n.actor_id
JOIN users me ON me.id = @user_id::uuid
WHERE u.username IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM blocks b
      WHERE (b.blocker_id = me.id AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = me.id AND n.at >= b.created_at)
  )
ORDER BY n.at DESC
LIMIT 50;

-- name: MarkNotificationsSeen :exec
-- Only up to the newest one shown, never backwards and never into the future.
UPDATE users
SET notifications_seen_at = GREATEST(notifications_seen_at, LEAST(@through::timestamptz, now()))
WHERE id = @user_id::uuid;
