-- =====================================================
-- Migration 003: Rename users to profiles & Add Guest ID
-- =====================================================

-- Rename the users table to profiles if it exists
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'users') THEN
        IF NOT EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'profiles') THEN
            ALTER TABLE users RENAME TO profiles;
        ELSE
            -- If users was recreated by previous run of 002_wordchain.sql but profiles already exists,
            -- we can safely drop users.
            DROP TABLE users CASCADE;
        END IF;
    END IF;
END $$;

-- Add guest_id to practice_articles only if profile_id does not exist
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'profile_id') THEN
        IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'guest_id') THEN
            ALTER TABLE practice_articles ADD COLUMN guest_id TEXT;
        END IF;
        
        -- Index for guest_id in practice_articles
        IF NOT EXISTS (SELECT FROM pg_class WHERE relname = 'idx_practice_articles_guest_id') THEN
            CREATE INDEX idx_practice_articles_guest_id ON practice_articles(guest_id);
        END IF;
    END IF;
END $$;
