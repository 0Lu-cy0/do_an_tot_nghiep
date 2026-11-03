-- =====================================================
-- Migration 043: Daily Chain + thách đấu bất đồng bộ —
-- Đợt 2 áp khuyến nghị Nối Từ (WORDCHAIN-APPLY-DESIGN
-- mục 5c, 2026-10-28)
-- =====================================================
-- Bối cảnh:
--   * Mode solo thật 'daily_chain': mỗi ngày (giờ Việt Nam)
--     + mỗi cấp CEFR có MỘT từ mở đầu tất định (seed phía
--     server, module game/dailySeed) — mọi người chơi cùng
--     cấp bắt đầu bằng cùng một từ, so sánh công bằng ở mức
--     seed; chuỗi đường đi vẫn do người chơi chọn.
--   * word_chain_sessions.mode trước đây bị CHECK
--     chk_wcs_mode (migration 008) khoá ở 3 mode nhiều
--     người — migration này nới thêm 'daily_chain' để tầng
--     lưu trận (services/wordchainMatches) ghi được ván
--     Daily như mọi mode khác.
--   * Ba bảng mới:
--     - word_chain_daily_attempts: MỘT dòng mỗi lượt Daily
--       đã lưu (match_id UNIQUE — một trận lưu đúng một
--       lần, khớp kỷ luật idempotent 409 của saveMatchResult).
--       Streak KHÔNG có bảng riêng: suy từ bảng này (dãy
--       ngày liên tiếp theo date_key) ở services/wordchainDaily.
--     - word_chain_challenges: một thử thách bất đồng bộ —
--       người tạo đã có ≥1 lượt Daily ở (date_key, level),
--       start_word do SERVER suy từ seed của ngày/cấp đó
--       (client không tự khai seed).
--     - word_chain_challenge_attempts: các lượt chơi thử
--       thách; date_key/level/start_word suy từ thử thách
--       nên không lặp lại ở đây.
--
-- Nguyên tắc an toàn (như 013–042):
--   * IDEMPOTENT: DROP CONSTRAINT IF EXISTS trước ADD như
--     khuôn 008; CREATE TABLE/INDEX IF NOT EXISTS — runner
--     chạy lại toàn bộ migration mỗi lần boot vẫn vô hại.
--   * CHỈ NỚI CHECK + THÊM BẢNG MỚI: không sửa/xoá dữ liệu
--     hay cột hiện hữu.
--   * KIỂU KHOÁ khớp tiền lệ: id TEXT do app sinh (cuid2
--     như match_id của game); profile_id TEXT như profiles.id.

-- ─── 1. Nới CHECK mode của word_chain_sessions ─────────
-- Câu ADD bọc DO/EXCEPTION đối xứng với migration 008: nếu dữ
-- liệu hiện hữu có mode ngoài tập chuẩn thì chỉ bỏ qua
-- constraint này (RAISE NOTICE), không làm chết các migration
-- phía sau trong chuỗi boot.
ALTER TABLE word_chain_sessions DROP CONSTRAINT IF EXISTS chk_wcs_mode;
DO $$
BEGIN
    ALTER TABLE word_chain_sessions ADD CONSTRAINT chk_wcs_mode
      CHECK (mode IN ('solo_rank', 'custom_room', 'vocab_practice', 'daily_chain'));
EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'chk_wcs_mode: bỏ qua — dữ liệu word_chain_sessions hiện hữu vi phạm tập mode chuẩn';
END $$;

-- ─── 2. Lượt Daily ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS word_chain_daily_attempts (
  id              TEXT PRIMARY KEY,              -- cuid2 do app sinh
  profile_id      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  match_id        TEXT NOT NULL UNIQUE,          -- một trận lưu đúng một lần (idempotent như game_sessions)
  date_key        DATE NOT NULL,                 -- ngày Daily theo giờ Việt Nam của lượt
  level           VARCHAR(2) NOT NULL,           -- cấp CEFR của ván: A1..C1
  start_word      VARCHAR(24) NOT NULL,          -- từ mở đầu của seed (ngày, cấp)
  chain_length    INT NOT NULL,                  -- số từ NGƯỜI CHƠI nối được (wordsCount của participant duy nhất)
  total_words     INT NOT NULL,                  -- độ dài chuỗi đầy đủ gồm cả từ mở đầu
  rare_connections INT NOT NULL DEFAULT 0,       -- số lần tự nối chữ hiếm trong lượt
  lifelines_used  INT NOT NULL DEFAULT 0,        -- số phao đã dùng trong lượt
  best_streak     INT NOT NULL DEFAULT 0,        -- chuỗi đúng liên tiếp dài nhất trong lượt
  duration_ms     INT NOT NULL DEFAULT 0,        -- thời lượng ván (endedAt − startedAt)
  word_chain      JSONB NOT NULL,                -- chuỗi đầy đủ đã chơi (xem lại/thẻ chia sẻ — chỉ chủ sở hữu + người đã chơi thử thách mới thấy)
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Streak + kỷ lục ngày của một hồ sơ; tổng hợp theo (ngày, cấp).
CREATE INDEX IF NOT EXISTS idx_wc_daily_attempts_profile_date
  ON word_chain_daily_attempts (profile_id, date_key);
CREATE INDEX IF NOT EXISTS idx_wc_daily_attempts_date_level
  ON word_chain_daily_attempts (date_key, level);

-- ─── 3. Thử thách bất đồng bộ ──────────────────────────
CREATE TABLE IF NOT EXISTS word_chain_challenges (
  id                TEXT PRIMARY KEY,            -- cuid2 do app sinh (như match_id)
  creator_profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  date_key          DATE NOT NULL,               -- ngày Daily được thách
  level             VARCHAR(2) NOT NULL,         -- cấp của thử thách (cố định — công bằng cùng seed)
  start_word        VARCHAR(24) NOT NULL,        -- seed do server suy, KHÔNG nhận từ client
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wc_challenges_creator
  ON word_chain_challenges (creator_profile_id);

-- ─── 4. Lượt chơi thử thách ────────────────────────────
-- Như daily_attempts nhưng thay (date_key, level, start_word)
-- bằng challenge_id — ba dữ kiện đó suy từ word_chain_challenges.
CREATE TABLE IF NOT EXISTS word_chain_challenge_attempts (
  id              TEXT PRIMARY KEY,              -- cuid2 do app sinh
  profile_id      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  match_id        TEXT NOT NULL UNIQUE,          -- một trận lưu đúng một lần
  challenge_id    TEXT NOT NULL REFERENCES word_chain_challenges(id) ON DELETE CASCADE,
  chain_length    INT NOT NULL,
  total_words     INT NOT NULL,
  rare_connections INT NOT NULL DEFAULT 0,
  lifelines_used  INT NOT NULL DEFAULT 0,
  best_streak     INT NOT NULL DEFAULT 0,
  duration_ms     INT NOT NULL DEFAULT 0,
  word_chain      JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bảng so sánh của một thử thách + lịch sử thử thách của một hồ sơ.
CREATE INDEX IF NOT EXISTS idx_wc_challenge_attempts_challenge
  ON word_chain_challenge_attempts (challenge_id);
CREATE INDEX IF NOT EXISTS idx_wc_challenge_attempts_profile
  ON word_chain_challenge_attempts (profile_id);
