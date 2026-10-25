CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY,
  status VARCHAR(20) NOT NULL DEFAULT 'processing',
  -- status values: 'processing' | 'completed' | 'failed'
  article_id UUID,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS practice_articles (
  id UUID PRIMARY KEY,
  title TEXT NOT NULL,
  audio_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS segments (
  id VARCHAR(50) PRIMARY KEY,
  article_id UUID NOT NULL REFERENCES practice_articles(id) ON DELETE CASCADE,
  start_time FLOAT NOT NULL,
  end_time FLOAT NOT NULL,
  text TEXT NOT NULL,
  translation TEXT NOT NULL,
  audio_clip_url TEXT,
  sort_order INT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_segments_article_id ON segments(article_id);
CREATE INDEX IF NOT EXISTS idx_jobs_article_id ON jobs(article_id);