DROP TABLE media;
DROP FUNCTION count_media_bytes();
ALTER TABLE thoughts DROP CONSTRAINT thoughts_user_id_id_key;
ALTER TABLE users DROP COLUMN media_bytes;
