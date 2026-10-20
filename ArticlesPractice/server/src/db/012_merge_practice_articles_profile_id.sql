-- =====================================================
-- Migration 012: Merge practice_articles guest_id into profile_id
-- =====================================================

DO $$
BEGIN
    -- 1. Create a backup table of the guest_id mapping if guest_id exists
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'guest_id') THEN
        CREATE TABLE IF NOT EXISTS backup_practice_articles_guest_id (
            article_id UUID PRIMARY KEY,
            guest_id TEXT
        );
        
        -- Copy guest_id values to the backup table
        INSERT INTO backup_practice_articles_guest_id (article_id, guest_id)
        SELECT id, guest_id FROM practice_articles WHERE guest_id IS NOT NULL
        ON CONFLICT (article_id) DO UPDATE SET guest_id = EXCLUDED.guest_id;
    END IF;

    -- 2. Add profile_id if it does not exist yet (as a fallback)
    IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'profile_id') THEN
        ALTER TABLE practice_articles ADD COLUMN profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL;
    END IF;
    
    -- 3. If guest_id exists, migrate the data to profile_id and drop the legacy guest_id column
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'guest_id') THEN
        UPDATE practice_articles SET profile_id = guest_id WHERE profile_id IS NULL AND guest_id IS NOT NULL;
        ALTER TABLE practice_articles DROP COLUMN guest_id;
    END IF;
END $$;


/* Rollback SQL:
-- Note: Reversing a column drop is destructive, but can be recreated:
-- ALTER TABLE practice_articles ADD COLUMN guest_id TEXT;
-- UPDATE practice_articles SET guest_id = profile_id;
*/
