-- name: GetWishlistItem :one
SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at
FROM wishlist_items
WHERE user_id = $1 AND id = $2;

-- name: CreateWishlistItem :one
INSERT INTO wishlist_items (
    user_id, title, notes, category, progress, timeframe, starts_on, ends_on,
    completed_at, dropped_at, created_at, updated_at
)
VALUES ($1, $2, $3, $4, $5, 'custom', $6, $7, $8, $9, $10, $10)
RETURNING id;

-- name: UpdateWishlistItem :one
UPDATE wishlist_items
SET title = $3, notes = $4, category = $5, progress = $6, timeframe = 'custom',
    starts_on = $7, ends_on = $8, completed_at = $9, dropped_at = $10, updated_at = $11
WHERE user_id = $1 AND id = $2
RETURNING id;

-- name: DeleteWishlistItem :execrows
DELETE FROM wishlist_items
WHERE user_id = $1 AND id = $2;

-- name: ListWishlistItems :many
SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at
FROM wishlist_items
WHERE user_id = $1
ORDER BY starts_on, ends_on, id;
