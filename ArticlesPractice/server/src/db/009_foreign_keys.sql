-- =====================================================
-- Migration 009: Foreign keys and data clean up
-- =====================================================

-- Clean up orphaned job records (setting article_id to NULL)
UPDATE jobs
SET article_id = NULL
WHERE article_id IS NOT NULL 
  AND NOT EXISTS (SELECT 1 FROM practice_articles pa WHERE pa.id = jobs.article_id);

-- Enforce foreign key from jobs.article_id to practice_articles(id)
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS fk_jobs_article;
ALTER TABLE jobs ADD CONSTRAINT fk_jobs_article
  FOREIGN KEY (article_id) REFERENCES practice_articles(id) ON DELETE SET NULL;


/* Rollback SQL:
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS fk_jobs_article;
*/
