CREATE FUNCTION move_content_rev_on_settings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE users SET content_rev = content_rev + 1 WHERE id = NEW.user_id;
    RETURN NULL;
END
$$;

CREATE TRIGGER app_settings_content_rev_update AFTER UPDATE OF appearance_mode, accent_color, birth_date ON app_settings
    FOR EACH ROW
    WHEN ((OLD.appearance_mode, OLD.accent_color, OLD.birth_date) IS DISTINCT FROM (NEW.appearance_mode, NEW.accent_color, NEW.birth_date))
    EXECUTE FUNCTION move_content_rev_on_settings();
