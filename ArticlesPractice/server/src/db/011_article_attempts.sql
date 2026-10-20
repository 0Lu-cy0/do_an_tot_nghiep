-- =====================================================
-- Migration 011: Practice attempts history
-- =====================================================

CREATE TABLE IF NOT EXISTS article_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  article_id UUID NOT NULL REFERENCES practice_articles(id) ON DELETE CASCADE,
  accuracy FLOAT CHECK (accuracy IS NULL OR (accuracy >= 0 AND accuracy <= 100)),
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for querying attempts
CREATE INDEX IF NOT EXISTS idx_article_attempts_profile ON article_attempts(profile_id);
CREATE INDEX IF NOT EXISTS idx_article_attempts_article ON article_attempts(article_id);


/* Rollback SQL:
DROP TABLE IF EXISTS article_attempts CASCADE;
*/
