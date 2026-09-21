-- name: GetSettings :one
SELECT appearance_mode, accent_color, birth_date
FROM app_settings
WHERE user_id = $1;

-- name: UpdateSettings :one
UPDATE app_settings
SET appearance_mode = $2,
    accent_color = $3,
    birth_date = CASE WHEN sqlc.arg(set_birth_date)::boolean THEN $4 ELSE birth_date END
WHERE user_id = $1
RETURNING appearance_mode, accent_color, birth_date;
