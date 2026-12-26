-- name: UpsertPushSubscription :exec
-- A shared browser moves to whoever subscribed last.
INSERT INTO push_subscriptions (endpoint, user_id, session_id)
VALUES (@endpoint::text, @user_id::uuid, @session_id::uuid)
ON CONFLICT (endpoint) DO UPDATE
SET user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id, created_at = now();

-- name: PurgeDeadPushSubscriptions :exec
DELETE FROM push_subscriptions p USING sessions s
WHERE p.user_id = @user_id::uuid AND s.id = p.session_id
  AND (s.revoked_at IS NOT NULL OR s.idle_expires_at <= now() OR s.absolute_expires_at <= now());

-- name: TrimPushSubscriptions :exec
-- Keeps the newest ten.
DELETE FROM push_subscriptions
WHERE endpoint IN (
    SELECT p.endpoint FROM push_subscriptions p
    WHERE p.user_id = @user_id::uuid
    ORDER BY p.created_at DESC, p.endpoint
    OFFSET 10
);

-- name: DeletePushSubscription :exec
DELETE FROM push_subscriptions WHERE endpoint = @endpoint::text AND user_id = @user_id::uuid;

-- name: DeletePushEndpoint :exec
-- The push service said the subscription is gone.
DELETE FROM push_subscriptions WHERE endpoint = @endpoint::text;

-- name: ListLivePushEndpoints :many
SELECT p.endpoint
FROM push_subscriptions p
JOIN sessions s ON s.id = p.session_id AND s.user_id = p.user_id
WHERE p.user_id = @user_id::uuid
  AND s.revoked_at IS NULL
  AND s.idle_expires_at > now()
  AND s.absolute_expires_at > now();
