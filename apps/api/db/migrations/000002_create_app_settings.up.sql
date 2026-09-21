CREATE TABLE app_settings (
    user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    appearance_mode text NOT NULL DEFAULT 'system'
        CHECK (appearance_mode IN ('light', 'dark', 'system')),
    accent_color text NOT NULL DEFAULT 'green'
        CHECK (accent_color IN ('green', 'blue', 'plum', 'terracotta', 'gold')),
    birth_date date
);
