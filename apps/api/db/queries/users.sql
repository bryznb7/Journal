-- name: GetUserByClerkID :one
SELECT id, clerk_user_id, created_at
FROM users
WHERE clerk_user_id = $1;

-- name: ResolveUser :one
WITH resolved_user AS (
    INSERT INTO users (clerk_user_id, created_at)
    VALUES ($1, $2)
    ON CONFLICT (clerk_user_id)
    DO UPDATE SET clerk_user_id = EXCLUDED.clerk_user_id
    RETURNING id
), inserted_settings AS (
    INSERT INTO app_settings (user_id)
    SELECT id FROM resolved_user
    ON CONFLICT (user_id) DO NOTHING
)
SELECT id FROM resolved_user;
