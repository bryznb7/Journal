-- name: GetUserByClerkID :one
SELECT id, clerk_user_id, created_at
FROM users
WHERE clerk_user_id = $1;
