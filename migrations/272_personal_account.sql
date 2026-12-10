CREATE TABLE user_personal_settings (
  user_id uuid PRIMARY KEY REFERENCES user_account(id) ON DELETE CASCADE,
  locale text CHECK (locale IN ('ar','en','fr')),
  appearance text CHECK (appearance IN ('light','dark')),
  photo_version uuid,
  photo_mime text CHECK (photo_mime IN ('image/jpeg','image/png')),
  photo_bytes bytea CHECK (octet_length(photo_bytes) BETWEEN 1 AND 327680),
  CHECK (num_nonnulls(photo_version,photo_mime,photo_bytes) IN (0,3))
);

ALTER TABLE user_session ADD COLUMN device_label text CHECK (char_length(device_label)<=200);
