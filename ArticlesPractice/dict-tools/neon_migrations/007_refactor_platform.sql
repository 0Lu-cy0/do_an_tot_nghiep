-- =====================================================
-- Migration 007: English Learning Game Platform Refactor
-- =====================================================

-- 1. Create game_types table (Game Registry)
CREATE TABLE IF NOT EXISTS game_types (
  id           TEXT PRIMARY KEY, -- e.g. 'word_chain', 'dictation'
  code         VARCHAR(32) UNIQUE NOT NULL,
  name         VARCHAR(64) NOT NULL,
  icon         VARCHAR(64),
  description  TEXT,
  is_enabled   BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seed existing game types
INSERT INTO game_types (id, code, name, icon, description, is_enabled)
VALUES 
  ('word_chain', 'WORD_CHAIN', 'Word Chain', 'link', 'Nối từ tiếng Anh đầy kịch tính', true),
  ('dictation', 'DICTATION', 'Dictation', 'mic', 'Luyện nghe chép chính tả bài viết', true)
ON CONFLICT (id) DO NOTHING;

-- 2. Create game_sessions table (Generic Session)
CREATE TABLE IF NOT EXISTS game_sessions (
  id            TEXT PRIMARY KEY,
  game_type_id  TEXT NOT NULL REFERENCES game_types(id),
  started_at    TIMESTAMPTZ NOT NULL,
  ended_at      TIMESTAMPTZ NOT NULL,
  metadata      JSONB,
  CONSTRAINT session_dates_check CHECK (ended_at >= started_at)
);

CREATE INDEX IF NOT EXISTS idx_game_sessions_type ON game_sessions(game_type_id);

-- 3. Create game_session_players table (Junction Table)
CREATE TABLE IF NOT EXISTS game_session_players (
  session_id  TEXT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  placement   INTEGER,
  score       INTEGER NOT NULL DEFAULT 0,
  reward      JSONB,
  metadata    JSONB,
  PRIMARY KEY (session_id, profile_id),
  CONSTRAINT score_non_negative CHECK (score >= 0)
);

CREATE INDEX IF NOT EXISTS idx_game_session_players_profile ON game_session_players(profile_id);

-- 4. Create word_chain_sessions table (Word Chain specific session data)
CREATE TABLE IF NOT EXISTS word_chain_sessions (
  session_id  TEXT PRIMARY KEY REFERENCES game_sessions(id) ON DELETE CASCADE,
  room_code   VARCHAR(6),
  mode        VARCHAR(16) NOT NULL, -- 'solo_rank' | 'custom_room' | 'vocab_practice'
  word_chain  JSONB NOT NULL,
  metadata    JSONB
);

-- 5. Create word_chain_session_players table (Word Chain specific player stats)
CREATE TABLE IF NOT EXISTS word_chain_session_players (
  session_id   TEXT NOT NULL,
  profile_id   TEXT NOT NULL,
  rp_before    INTEGER,
  rp_delta     INTEGER,
  rp_after     INTEGER,
  words_count  INTEGER NOT NULL DEFAULT 0,
  is_bot       BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (session_id, profile_id),
  FOREIGN KEY (session_id, profile_id) REFERENCES game_session_players(session_id, profile_id) ON DELETE CASCADE,
  CONSTRAINT rp_consistency CHECK (rp_after = rp_before + rp_delta),
  CONSTRAINT words_count_non_negative CHECK (words_count >= 0)
);

-- 6. Create dictation_sessions table (Dictation specific session data)
CREATE TABLE IF NOT EXISTS dictation_sessions (
  session_id     TEXT PRIMARY KEY REFERENCES game_sessions(id) ON DELETE CASCADE,
  article_id     UUID NOT NULL, -- Reference will be added via foreign key constraint below
  accuracy       FLOAT NOT NULL,
  duration       INTEGER NOT NULL, -- in seconds
  mistake_count  INTEGER NOT NULL,
  CONSTRAINT accuracy_range CHECK (accuracy BETWEEN 0 AND 100),
  CONSTRAINT duration_non_negative CHECK (duration >= 0),
  CONSTRAINT mistake_count_non_negative CHECK (mistake_count >= 0)
);

-- 7. Create user_vocabularies table (Vocabulary Domain)
CREATE TABLE IF NOT EXISTS user_vocabularies (
  id                  TEXT PRIMARY KEY,
  profile_id          TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  word                VARCHAR(64) NOT NULL REFERENCES word_definitions(word) ON DELETE CASCADE,
  learning_state      VARCHAR(20) NOT NULL DEFAULT 'NEW',
  mastery_level       INTEGER NOT NULL DEFAULT 0,
  personal_note       TEXT,
  is_saved            BOOLEAN NOT NULL DEFAULT false,
  encounter_count     INTEGER NOT NULL DEFAULT 1,
  last_encountered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_game         VARCHAR(32),
  source_session      TEXT REFERENCES game_sessions(id) ON DELETE SET NULL,
  added_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT learning_state_check CHECK (learning_state IN ('NEW', 'LEARNING', 'REVIEWING', 'MASTERED')),
  CONSTRAINT mastery_level_non_negative CHECK (mastery_level >= 0),
  CONSTRAINT encounter_count_positive CHECK (encounter_count >= 1),
  CONSTRAINT user_vocab_unique UNIQUE (profile_id, word)
);

CREATE INDEX IF NOT EXISTS idx_user_vocabularies_profile ON user_vocabularies(profile_id);
CREATE INDEX IF NOT EXISTS idx_user_vocabularies_word ON user_vocabularies(word);

-- 8. Create vocabulary_categories table (Vocabulary Domain)
CREATE TABLE IF NOT EXISTS vocabulary_categories (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name        VARCHAR(64) NOT NULL,
  color       VARCHAR(30),
  icon        VARCHAR(30),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT vocab_category_unique UNIQUE (profile_id, name)
);

CREATE INDEX IF NOT EXISTS idx_vocabulary_categories_profile ON vocabulary_categories(profile_id);

-- 9. Create user_vocabulary_categories table (Vocabulary Domain - Junction)
CREATE TABLE IF NOT EXISTS user_vocabulary_categories (
  vocabulary_id  TEXT NOT NULL REFERENCES user_vocabularies(id) ON DELETE CASCADE,
  category_id    TEXT NOT NULL REFERENCES vocabulary_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (vocabulary_id, category_id)
);

-- 10. Create vocabulary_reviews table (Vocabulary Domain - Spaced Repetition)
CREATE TABLE IF NOT EXISTS vocabulary_reviews (
  id              TEXT PRIMARY KEY,
  vocabulary_id   TEXT NOT NULL REFERENCES user_vocabularies(id) ON DELETE CASCADE,
  review_time     TIMESTAMPTZ NOT NULL DEFAULT now(),
  result          VARCHAR(16) NOT NULL,
  response_time   INTEGER,
  game_type       VARCHAR(32) NOT NULL,
  next_review_at  TIMESTAMPTZ,
  ease_factor     FLOAT NOT NULL DEFAULT 2.5,
  interval        INTEGER NOT NULL DEFAULT 0,
  review_count    INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT ease_factor_min CHECK (ease_factor >= 1.3),
  CONSTRAINT interval_non_negative CHECK (interval >= 0),
  CONSTRAINT review_count_non_negative CHECK (review_count >= 0)
);

CREATE INDEX IF NOT EXISTS idx_vocabulary_reviews_vocab ON vocabulary_reviews(vocabulary_id);

-- 11. Create segment_words table (Content Domain - Word Indexing)
CREATE TABLE IF NOT EXISTS segment_words (
  segment_id  VARCHAR(50) NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
  word        VARCHAR(64) NOT NULL,
  position    INTEGER NOT NULL,
  is_keyword  BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (segment_id, word, position)
);

CREATE INDEX IF NOT EXISTS idx_segment_words_word ON segment_words(word);

-- 12. Create article_attempts table (Content Domain - Learning History)
CREATE TABLE IF NOT EXISTS article_attempts (
  id             TEXT PRIMARY KEY,
  profile_id     TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  article_id     UUID NOT NULL REFERENCES practice_articles(id) ON DELETE CASCADE,
  accuracy       FLOAT NOT NULL,
  duration       INTEGER NOT NULL,
  mistake_count  INTEGER NOT NULL,
  completed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT attempt_accuracy_range CHECK (accuracy BETWEEN 0 AND 100),
  CONSTRAINT attempt_duration_non_negative CHECK (duration >= 0),
  CONSTRAINT attempt_mistake_non_negative CHECK (mistake_count >= 0)
);

CREATE INDEX IF NOT EXISTS idx_article_attempts_profile ON article_attempts(profile_id);

-- 13. Data migration from old matches & match_participants (Phase 1: Copy, keep old tables)
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'matches') AND
       EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'match_participants') THEN
        
        -- A. Populate game_sessions
        INSERT INTO game_sessions (id, game_type_id, started_at, ended_at, metadata)
        SELECT 
            id AS id, 
            'word_chain' AS game_type_id, 
            started_at AS started_at, 
            ended_at AS ended_at, 
            NULL::jsonb AS metadata
        FROM matches
        ON CONFLICT (id) DO NOTHING;

        -- B. Populate word_chain_sessions
        INSERT INTO word_chain_sessions (session_id, room_code, mode, word_chain, metadata)
        SELECT 
            id AS session_id,
            room_code AS room_code,
            mode AS mode,
            word_chain AS word_chain,
            NULL::jsonb AS metadata
        FROM matches
        ON CONFLICT (session_id) DO NOTHING;

        -- C. Populate game_session_players for real players (user_id IS NOT NULL)
        INSERT INTO game_session_players (session_id, profile_id, placement, score, reward, metadata)
        SELECT 
            match_id AS session_id,
            user_id AS profile_id,
            placement AS placement,
            words_count AS score,
            NULL::jsonb AS reward,
            NULL::jsonb AS metadata
        FROM match_participants
        WHERE user_id IS NOT NULL
        ON CONFLICT (session_id, profile_id) DO NOTHING;

        -- D. Populate word_chain_session_players for real players
        INSERT INTO word_chain_session_players (session_id, profile_id, rp_before, rp_delta, rp_after, words_count, is_bot)
        SELECT 
            match_id AS session_id,
            user_id AS profile_id,
            rp_before AS rp_before,
            rp_delta AS rp_delta,
            rp_after AS rp_after,
            words_count AS words_count,
            is_bot AS is_bot
        FROM match_participants
        WHERE user_id IS NOT NULL
        ON CONFLICT (session_id, profile_id) DO NOTHING;

        -- Note: As per the staged migration strategy, we DO NOT drop matches & match_participants tables yet.
    END IF;
END $$;

-- 14. Refactor practice_articles guest_id to profile_id
DO $$
BEGIN
    -- If both guest_id and profile_id exist, drop the redundant guest_id
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'profile_id') AND
       EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'guest_id') THEN
        ALTER TABLE practice_articles DROP COLUMN guest_id;
    END IF;

    -- Rename guest_id to profile_id if guest_id exists and profile_id does not
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'guest_id') AND
       NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'practice_articles'::regclass AND attname = 'profile_id') THEN
        ALTER TABLE practice_articles RENAME COLUMN guest_id TO profile_id;
    END IF;
    
    -- Drop old guest_id index if it exists
    DROP INDEX IF EXISTS idx_practice_articles_guest_id;
END $$;

-- Ensure profile_id has foreign key constraint and index
ALTER TABLE practice_articles DROP CONSTRAINT IF EXISTS fk_practice_articles_profile;
ALTER TABLE practice_articles ADD CONSTRAINT fk_practice_articles_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_practice_articles_profile_id ON practice_articles(profile_id);

-- Ensure segment_words has foreign key to dictation_sessions and segments
ALTER TABLE dictation_sessions DROP CONSTRAINT IF EXISTS fk_dictation_sessions_article;
ALTER TABLE dictation_sessions ADD CONSTRAINT fk_dictation_sessions_article FOREIGN KEY (article_id) REFERENCES practice_articles(id) ON DELETE CASCADE;

-- 15. Enforce profile stats non-negative check constraints
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_wins_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_wins_check CHECK (wins >= 0);

ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_best_streak_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_best_streak_check CHECK (best_streak >= 0);

ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_total_words_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_total_words_check CHECK (total_words >= 0);
