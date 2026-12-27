-- Queries for groups (M21a, ADR 0016). Membership checks elsewhere go through
-- GetConversationMember, which only knows active members.

-- name: CreateGroup :execrows
INSERT INTO conversations (id, type, status) VALUES (@id::uuid, 'group', 'accepted')
ON CONFLICT (id) DO NOTHING;

-- name: IsOwnDeviceKey :one
SELECT EXISTS (SELECT 1 FROM devices WHERE user_id = @user_id::uuid AND identity_key = @identity_key::bytea)::boolean;

-- name: InsertRoster :exec
INSERT INTO group_rosters (conversation_id, n, body, signature, identity_key)
VALUES (@conversation_id::uuid, @n::integer, @body::text, @signature::bytea, @identity_key::bytea);

-- name: LatestRoster :one
SELECT * FROM group_rosters WHERE conversation_id = @conversation_id::uuid ORDER BY n DESC LIMIT 1;

-- name: ListRosters :many
SELECT * FROM group_rosters
WHERE conversation_id = @conversation_id::uuid AND n > @after::integer
ORDER BY n
LIMIT 100;

-- name: CheckAddable :one
-- What the caller may do with someone: nothing across a block, add an accepted
-- contact at once, invite anyone else and whoever was in this group before. No row when the person does not exist.
SELECT blocked_between(u.id, @caller_id::uuid)::boolean AS blocked,
       (NOT EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = @conversation_id::uuid AND m.user_id = u.id)
       AND EXISTS (SELECT 1 FROM conversations c
               WHERE c.user_a_id = LEAST(u.id, @caller_id::uuid) AND c.user_b_id = GREATEST(u.id, @caller_id::uuid)
                 AND c.status = 'accepted'))::boolean AS at_once,
       (SELECT count(*) FROM conversation_members m JOIN conversations g ON g.id = m.conversation_id
        WHERE m.user_id = u.id AND g.type = 'group' AND m.state = 'active') AS active_groups,
       (SELECT count(*) FROM conversation_members m WHERE m.user_id = u.id AND m.state = 'invited') AS invitations
FROM users u WHERE u.id = @user_id::uuid AND u.username IS NOT NULL;

-- name: PutGroupMember :exec
-- Joins, or invites, from the newest message on. Someone who left is only ever
-- invited back, whatever was asked.
INSERT INTO conversation_members (conversation_id, user_id, role, state, joined_sequence, last_read_sequence, receipt_baseline_sequence)
SELECT c.id, @user_id::uuid, @role::text, @state::text, c.last_message_sequence, c.last_message_sequence, c.last_message_sequence
FROM conversations c WHERE c.id = @conversation_id::uuid
ON CONFLICT (conversation_id, user_id) DO UPDATE
SET role = EXCLUDED.role, state = 'invited';

-- name: SetGroupRole :exec
UPDATE conversation_members SET role = @role::text
WHERE conversation_id = @conversation_id::uuid AND user_id = @user_id::uuid AND role <> @role::text;

-- name: AcceptGroupInvite :execrows
UPDATE conversation_members cm
SET state = 'active', joined_sequence = c.last_message_sequence,
    last_read_sequence = GREATEST(cm.last_read_sequence, c.last_message_sequence),
    receipt_baseline_sequence = c.last_message_sequence
FROM conversations c
WHERE c.id = cm.conversation_id AND cm.conversation_id = @conversation_id::uuid
  AND cm.user_id = @user_id::uuid AND cm.state = 'invited';

-- name: LeaveGroup :execrows
UPDATE conversation_members SET state = 'left'
WHERE conversation_id = @conversation_id::uuid AND user_id = @user_id::uuid AND state <> 'left';

-- name: ListGroupMemberRows :many
SELECT user_id, role, state, muted FROM conversation_members
WHERE conversation_id = @conversation_id::uuid AND state <> 'left'
ORDER BY user_id;

-- name: ListGroupAudience :many
-- Who gets something `actor` did in the group: active members, without anyone
-- who has a block with them.
SELECT cm.user_id, cm.muted FROM conversation_members cm
WHERE cm.conversation_id = @conversation_id::uuid AND cm.state = 'active'
  AND NOT blocked_between(cm.user_id, @actor_id::uuid)
ORDER BY cm.user_id;

-- name: CountActiveGroups :one
SELECT count(*) FROM conversation_members m JOIN conversations g ON g.id = m.conversation_id
WHERE m.user_id = @user_id::uuid AND g.type = 'group' AND m.state = 'active';

-- name: PutGroupCard :execrows
-- Only over the card the caller had seen, so an old one can't bury a newer one.
INSERT INTO group_cards (conversation_id, sender_id, client_id, content)
VALUES (@conversation_id::uuid, @sender_id::uuid, @client_id::uuid, @content::text)
ON CONFLICT (conversation_id) DO UPDATE
SET sender_id = EXCLUDED.sender_id, client_id = EXCLUDED.client_id, content = EXCLUDED.content, updated_at = now()
WHERE group_cards.client_id = sqlc.narg('replaces')::uuid OR group_cards.client_id = EXCLUDED.client_id;

-- name: ListGroupsForUser :many
-- The caller's groups and invitations, or just one of them.
SELECT c.id, c.last_message_sequence, c.created_at, c.updated_at,
       cm.role, cm.state, cm.joined_sequence, cm.last_read_sequence, cm.pinned, cm.muted,
       (SELECT max(r.n) FROM group_rosters r WHERE r.conversation_id = c.id)::integer AS roster_n,
       COALESCE(g.content, '')::text AS card_content,
       COALESCE(g.sender_id::text, '')::text AS card_sender_id,
       COALESCE(g.client_id::text, '')::text AS card_client_id,
       (SELECT count(*) FROM messages m
        WHERE m.conversation_id = c.id AND m.sequence_num > GREATEST(cm.last_read_sequence, cm.joined_sequence)
          AND m.sender_id <> cm.user_id AND m.deleted_at IS NULL
          AND NOT blocked_between(m.sender_id, cm.user_id)) AS unread_count,
       COALESCE(lm.id::text, '')::text AS last_message_id,
       COALESCE(lm.sender_id::text, '')::text AS last_message_sender_id,
       COALESCE(lm.content, '')::text AS last_message_content,
       COALESCE(lm.client_message_id::text, '')::text AS last_message_client_id,
       lm.created_at AS last_message_created_at,
       COALESCE(lm.sequence_num, 0)::bigint AS last_message_sequence_num
FROM conversations c
JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = @user_id::uuid AND cm.state <> 'left'
LEFT JOIN group_cards g ON g.conversation_id = c.id AND cm.state = 'active'
LEFT JOIN LATERAL (
    SELECT m.* FROM messages m
    WHERE m.conversation_id = c.id AND m.deleted_at IS NULL AND cm.state = 'active'
      AND m.sequence_num > cm.joined_sequence AND NOT blocked_between(m.sender_id, cm.user_id)
    ORDER BY m.sequence_num DESC LIMIT 1
) lm ON true
WHERE c.type = 'group' AND (sqlc.narg('id')::uuid IS NULL OR c.id = sqlc.narg('id')::uuid)
ORDER BY c.updated_at DESC
LIMIT 200;

-- name: ListGroupPeople :many
-- Read marks are hidden across a block, like the messages. The baseline is how
-- far they read in private, so it shows only once they have shared more.
SELECT cm.conversation_id, cm.user_id, cm.role, cm.state, u.username, u.display_name, u.avatar_url,
       (CASE WHEN r.shown THEN cm.receipt_sequence ELSE 0 END)::bigint AS read_sequence,
       (CASE WHEN r.shown THEN GREATEST(cm.receipt_baseline_sequence, cm.joined_sequence) ELSE 0 END)::bigint AS read_baseline
FROM conversation_members cm JOIN users u ON u.id = cm.user_id
CROSS JOIN LATERAL (SELECT cm.receipt_sequence > GREATEST(cm.receipt_baseline_sequence, cm.joined_sequence)
                       AND NOT blocked_between(cm.user_id, @viewer_id::uuid) AS shown) r
WHERE cm.conversation_id = ANY(@conversation_ids::uuid[]) AND cm.state <> 'left'
ORDER BY cm.conversation_id, (cm.role = 'admin') DESC, u.username;

-- name: ListGroupMessagesBefore :many
SELECT m.* FROM messages m
JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = @viewer_id::uuid AND cm.state = 'active'
WHERE m.conversation_id = @conversation_id::uuid AND m.sequence_num < @before_sequence::bigint
  AND m.sequence_num > cm.joined_sequence AND m.deleted_at IS NULL
  AND NOT blocked_between(m.sender_id, cm.user_id)
ORDER BY m.sequence_num DESC
LIMIT @page_limit::int;

-- name: ListGroupMessagesAfter :many
SELECT m.* FROM messages m
JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = @viewer_id::uuid AND cm.state = 'active'
WHERE m.conversation_id = @conversation_id::uuid AND m.sequence_num > @after_sequence::bigint
  AND m.sequence_num > cm.joined_sequence AND m.deleted_at IS NULL
  AND NOT blocked_between(m.sender_id, cm.user_id)
ORDER BY m.sequence_num ASC
LIMIT @page_limit::int;

-- name: LockGroupMessage :one
-- A message the viewer can see in this group.
SELECT m.id, m.sequence_num FROM messages m
JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = @viewer_id::uuid AND cm.state = 'active'
WHERE m.id = @message_id::uuid AND m.conversation_id = @conversation_id::uuid
  AND m.sequence_num > cm.joined_sequence AND m.deleted_at IS NULL
  AND NOT blocked_between(m.sender_id, cm.user_id)
FOR SHARE OF m;

-- name: ListGroupReactions :many
SELECT r.message_id, r.user_id, r.client_reaction_id, r.content
FROM message_reactions r
JOIN messages m ON m.id = r.message_id
JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = @viewer_id::uuid AND cm.state = 'active'
WHERE m.conversation_id = @conversation_id::uuid AND m.sequence_num > cm.joined_sequence
  AND NOT blocked_between(m.sender_id, cm.user_id) AND NOT blocked_between(r.user_id, cm.user_id)
ORDER BY r.updated_at DESC
LIMIT 500;

-- name: AdvanceGroupReceipt :exec
UPDATE conversation_members
SET receipt_message_id = @message_id::uuid, receipt_sequence = @sequence_num::bigint, receipt_at = now()
WHERE conversation_id = @conversation_id::uuid AND user_id = @user_id::uuid AND receipt_sequence < @sequence_num::bigint;

-- name: DeleteEmptyGroups :exec
DELETE FROM conversations c
WHERE c.type = 'group'
  AND NOT EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = c.id AND cm.state = 'active');

-- name: FilterGroupTargets :many
-- Who may still hear of an event: active members without a block with whoever
-- caused it, who can see the message it is about.
SELECT cm.user_id FROM conversation_members cm
WHERE cm.conversation_id = @conversation_id::uuid AND cm.state = 'active' AND cm.user_id = ANY(@user_ids::uuid[])
  AND NOT EXISTS (
      SELECT 1 FROM blocks b
      WHERE (b.blocker_id = cm.user_id AND b.blocked_id::text = @actor_id::text)
         OR (b.blocked_id = cm.user_id AND b.blocker_id::text = @actor_id::text))
  AND NOT EXISTS (
      SELECT 1 FROM messages m
      WHERE m.id = sqlc.narg('message_id')::uuid
        AND (m.sequence_num <= cm.joined_sequence OR blocked_between(m.sender_id, cm.user_id)));
