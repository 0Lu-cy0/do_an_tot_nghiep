-- Ban sao cua doan ALTER inline trong server/src/db/migrate.ts (chay ngay sau schema.sql):
-- Migration to allow NULL audio_clip_url for segments
ALTER TABLE segments
  ALTER COLUMN audio_clip_url DROP NOT NULL;
