-- =====================================================
-- Migration 010: Indexes on foreign keys and queries
-- =====================================================

-- Index for segment sorting
CREATE INDEX IF NOT EXISTS idx_segments_article_sort
  ON segments(article_id, sort_order);

-- Indexes for legacy wordchain matches & participants (if they exist)
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'match_participants') THEN
        IF NOT EXISTS (SELECT FROM pg_class WHERE relname = 'idx_match_participants_match') THEN
            CREATE INDEX idx_match_participants_match ON match_participants(match_id);
        END IF;
        
        IF NOT EXISTS (SELECT FROM pg_class WHERE relname = 'idx_match_participants_user') THEN
            CREATE INDEX idx_match_participants_user ON match_participants(user_id);
        END IF;
    END IF;

    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'user_vocabulary') THEN
        IF NOT EXISTS (SELECT FROM pg_class WHERE relname = 'idx_user_vocabulary_user') THEN
            CREATE INDEX idx_user_vocabulary_user ON user_vocabulary(user_id);
        END IF;
    END IF;
END $$;

-- Index for password reset tokens account
CREATE INDEX IF NOT EXISTS idx_password_reset_account
  ON password_reset_tokens(account_id);

-- Index for profiles account_id mapping
CREATE INDEX IF NOT EXISTS idx_profiles_account_id
  ON profiles(account_id) WHERE account_id IS NOT NULL;


/* Rollback SQL:
DROP INDEX IF EXISTS idx_segments_article_sort;
DROP INDEX IF EXISTS idx_match_participants_match;
DROP INDEX IF EXISTS idx_match_participants_user;
DROP INDEX IF EXISTS idx_user_vocabulary_user;
DROP INDEX IF EXISTS idx_password_reset_account;
DROP INDEX IF EXISTS idx_profiles_account_id;
*/
