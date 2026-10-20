-- =====================================================
-- Migration 002: Word Chain module tables
-- Additive-only — does NOT alter existing tables
-- =====================================================

-- users: guest identity + rank progression
CREATE TABLE IF NOT EXISTS profiles (
  id            TEXT PRIMARY KEY,             -- cuid, generated client-side, stored in localStorage
  display_name  VARCHAR(32) NOT NULL,
  avatar        VARCHAR(16),                  -- emoji
  rp            INTEGER NOT NULL DEFAULT 0,   -- rank points, floor = 0
  wins          INTEGER NOT NULL DEFAULT 0,
  best_streak   INTEGER NOT NULL DEFAULT 0,
  total_words   INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT rp_non_negative CHECK (rp >= 0)
);

-- matches: one game session
CREATE TABLE IF NOT EXISTS matches (
  id           TEXT PRIMARY KEY,              -- cuid
  mode         VARCHAR(16) NOT NULL,          -- 'solo_rank' | 'custom_room' | 'vocab_practice'
  room_code    VARCHAR(6),                     -- only for custom_room
  word_chain   JSONB NOT NULL,                 -- ordered list of words played
  started_at   TIMESTAMPTZ NOT NULL,
  ended_at     TIMESTAMPTZ NOT NULL
);

-- match_participants: per-player results in a match
CREATE TABLE IF NOT EXISTS match_participants (
  id           TEXT PRIMARY KEY,
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id      TEXT REFERENCES profiles(id),      -- NULL if bot
  is_bot       BOOLEAN NOT NULL DEFAULT false,
  placement    INTEGER NOT NULL,               -- 1..5
  rp_before    INTEGER,
  rp_delta     INTEGER,
  rp_after     INTEGER,
  words_count  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (match_id, user_id)
);

-- word_definitions: permanent dictionary cache
CREATE TABLE IF NOT EXISTS word_definitions (
  word          VARCHAR(64) PRIMARY KEY,       -- raw word form, no lemmatization
  phonetic      VARCHAR(64),
  audio_url     TEXT,
  definitions   JSONB NOT NULL,                -- [{pos, meaning_en, meaning_vi, example}]
  source        VARCHAR(16) NOT NULL DEFAULT 'dictionaryapi',
  cached_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- user_vocabulary: reserved for flashcard feature (v2), created now but no UI in v1
CREATE TABLE IF NOT EXISTS user_vocabulary (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  word       VARCHAR(64) NOT NULL REFERENCES word_definitions(word),
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, word)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_profiles_rp ON profiles (rp DESC);
CREATE INDEX IF NOT EXISTS idx_match_participants_user ON match_participants (user_id);
CREATE INDEX IF NOT EXISTS idx_match_participants_match ON match_participants (match_id);
