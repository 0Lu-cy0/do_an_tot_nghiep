-- =====================================================
-- Migration 022: Nền học từ vựng TT-01 (FSRS) + ghi vết tra cứu TT-05
-- =====================================================
-- Bối cảnh:
--   * TT-01 "Phiên học từ mới + ôn giãn cách" và TT-05 "Tra–ôn liền
--     mạch" (thiết kế: TT01-TT05-THIET-KE-TRIEN-KHAI.md). Đợt 1 chỉ
--     dựng NỀN dữ liệu + ghi vết tra; phiên học/FSRS dùng tiếp chính
--     schema này ở các đợt sau (không cần migration thêm cột).
--   * Nguyên tắc "mở rộng, không song song": trạng thái thẻ học sống
--     trên user_vocabularies (007, đang có dữ liệu encounter thật từ
--     game Word Chain), nhật ký ôn sống trên vocabulary_reviews (007,
--     đang bỏ không). Chỉ tạo mới 4 bảng chưa có khái niệm tương ứng:
--     vocab_study_sessions, vocab_session_items, vocab_lookup_events,
--     vocab_study_settings.
--   * Giá trị mặc định đã chốt với user (2026-10-24): liều từ mới
--     15/ngày (new_per_day DEFAULT 15), trần ôn = 2 × liều
--     (review_ratio DEFAULT 2), mọi lượt tra thành công tự vào hàng ôn.
--
-- Nguyên tắc an toàn (như 013/017/018/021):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS cho phần mở rộng; CREATE TABLE/INDEX
--     IF NOT EXISTS cho bảng mới — runner chạy lại toàn bộ migration
--     mỗi lần boot vẫn vô hại, không lỗi, không đổi dữ liệu.
--   * CHỈ THÊM: không sửa/xoá cột hay dữ liệu hiện hữu; một UPDATE
--     backfill duy nhất (source='game' cho dòng cũ đang NULL) cũng
--     idempotent vì sau lần chạy đầu không còn dòng NULL nào khớp.

-- 1) Cột FSRS + sổ cho user_vocabularies
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'user_vocabularies') THEN
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS fsrs_state     SMALLINT NOT NULL DEFAULT 0;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS stability      DOUBLE PRECISION;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS difficulty     DOUBLE PRECISION;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS due_at         TIMESTAMPTZ;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS last_review_at TIMESTAMPTZ;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS reps           INT NOT NULL DEFAULT 0;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS lapses         INT NOT NULL DEFAULT 0;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS elapsed_days   INT NOT NULL DEFAULT 0;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS scheduled_days INT NOT NULL DEFAULT 0;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS learning_steps INT NOT NULL DEFAULT 0;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS wrong_total    INT NOT NULL DEFAULT 0;
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS source         VARCHAR(32);
    ALTER TABLE user_vocabularies ADD COLUMN IF NOT EXISTS mastered_at    TIMESTAMPTZ;
    -- Dòng cũ đều sinh từ encounter trong game Word Chain:
    UPDATE user_vocabularies SET source = 'game' WHERE source IS NULL;
    -- Index hàng ôn đến hạn (truy vấn nóng nhất của TT-01):
    CREATE INDEX IF NOT EXISTS idx_user_vocab_due
      ON user_vocabularies (profile_id, due_at) WHERE due_at IS NOT NULL;
  END IF;
END $$;

-- 2) Cột nhật ký FSRS cho vocabulary_reviews
-- (ease_factor là di sản SM-2 của 007 — giữ nguyên, FSRS không dùng.)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocabulary_reviews') THEN
    ALTER TABLE vocabulary_reviews ADD COLUMN IF NOT EXISTS session_id       TEXT;
    ALTER TABLE vocabulary_reviews ADD COLUMN IF NOT EXISTS exercise_type    VARCHAR(24);
    ALTER TABLE vocabulary_reviews ADD COLUMN IF NOT EXISTS wrong_times      INT;
    ALTER TABLE vocabulary_reviews ADD COLUMN IF NOT EXISTS grade            SMALLINT;
    ALTER TABLE vocabulary_reviews ADD COLUMN IF NOT EXISTS stability_after  DOUBLE PRECISION;
    ALTER TABLE vocabulary_reviews ADD COLUMN IF NOT EXISTS difficulty_after DOUBLE PRECISION;
  END IF;
END $$;

-- 3) Phiên học + chi tiết phiên
CREATE TABLE IF NOT EXISTS vocab_study_sessions (
  id            TEXT PRIMARY KEY,
  profile_id    TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  study_date    DATE NOT NULL,              -- ngày học theo Asia/Saigon
  status        VARCHAR(16) NOT NULL DEFAULT 'in_progress'
                CHECK (status IN ('in_progress','completed','abandoned')),
  new_quota     INT NOT NULL DEFAULT 0,     -- liều từ mới đã chốt khi tạo phiên
  review_quota  INT NOT NULL DEFAULT 0,     -- trần từ ôn đã chốt khi tạo phiên
  source_config JSONB NOT NULL DEFAULT '{}'::jsonb,  -- lát cắt nguồn đã chọn
  current_position INT NOT NULL DEFAULT 0,  -- vị trí item đang học dở trong phiên
  total_items   INT NOT NULL DEFAULT 0,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Mỗi người dùng tối đa MỘT phiên đang mở tại một thời điểm (mọi ngày):
CREATE UNIQUE INDEX IF NOT EXISTS uq_vocab_sessions_one_open
  ON vocab_study_sessions (profile_id) WHERE status = 'in_progress';
CREATE INDEX IF NOT EXISTS idx_vocab_sessions_profile_date
  ON vocab_study_sessions (profile_id, study_date DESC);

CREATE TABLE IF NOT EXISTS vocab_session_items (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES vocab_study_sessions(id) ON DELETE CASCADE,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  word        VARCHAR(64) NOT NULL REFERENCES word_definitions(word) ON DELETE CASCADE,
  item_kind   VARCHAR(16) NOT NULL CHECK (item_kind IN ('new','review','lookup')),
  position    INT NOT NULL,                 -- thứ tự trình bày trong phiên (0-based)
  stage       VARCHAR(16) NOT NULL DEFAULT 'follow',  -- dạng bài hiện tại của từ này
  status      VARCHAR(16) NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending','in_progress','done','skipped')),
  is_retry    BOOLEAN NOT NULL DEFAULT false,  -- đang ở vòng làm lại cuối phiên
  wrong_times INT NOT NULL DEFAULT 0,          -- số lần sai trong phiên (đã lọc)
  grade       SMALLINT,                        -- hạng chốt khi item done (1..4)
  sentence    TEXT,                            -- câu gốc snapshot (TT-05 / bài của user)
  article_id  UUID,                            -- bài nguồn của câu gốc (nếu có)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, word)
);
CREATE INDEX IF NOT EXISTS idx_vocab_items_session_pos
  ON vocab_session_items (session_id, position);

-- 4) Hàng đợi tra cứu (TT-05): ghi vết từng lượt tra thành công.
-- Tra lặp cùng từ khi event chưa consumed thì GỘP ở tầng service
-- (cập nhật event cũ) — không đặt UNIQUE ở đây vì sau khi consumed,
-- tra lại phải sinh event mới.
CREATE TABLE IF NOT EXISTS vocab_lookup_events (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  word        VARCHAR(64) NOT NULL REFERENCES word_definitions(word) ON DELETE CASCADE,
  token_raw   VARCHAR(64),                  -- token gốc người dùng bấm (trước resolve)
  article_id  UUID,                         -- NULL khi tra ngoài ngữ cảnh bài (vd trong game)
  segment_index INT,
  sentence    TEXT,                         -- câu chứa từ tại thời điểm tra (snapshot)
  consumed    BOOLEAN NOT NULL DEFAULT false,
  consumed_session_id TEXT REFERENCES vocab_study_sessions(id) ON DELETE SET NULL,
  looked_up_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vocab_lookup_pending
  ON vocab_lookup_events (profile_id, looked_up_at) WHERE consumed = false;

-- 5) Cấu hình học theo tài khoản (phía server — liều lượng điều khiển
-- việc tạo phiên ở server nên không để ở localStorage phía client).
CREATE TABLE IF NOT EXISTS vocab_study_settings (
  profile_id    TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  new_per_day   SMALLINT NOT NULL DEFAULT 15 CHECK (new_per_day BETWEEN 1 AND 100),
  review_ratio  SMALLINT NOT NULL DEFAULT 2  CHECK (review_ratio BETWEEN 0 AND 10),
  easy_max_wrong SMALLINT NOT NULL DEFAULT 0,
  good_max_wrong SMALLINT NOT NULL DEFAULT 3,
  hard_max_wrong SMALLINT NOT NULL DEFAULT 6,
  cefr_levels   TEXT[] NOT NULL DEFAULT ARRAY['A1','A2','B1','B2','C1'],
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

/* Rollback SQL (tham khảo — 022 không tự chạy rollback):
   DROP TABLE IF EXISTS vocab_study_settings;
   DROP TABLE IF EXISTS vocab_lookup_events;
   DROP TABLE IF EXISTS vocab_session_items;
   DROP TABLE IF EXISTS vocab_study_sessions;
   ALTER TABLE vocabulary_reviews
     DROP COLUMN IF EXISTS session_id, DROP COLUMN IF EXISTS exercise_type,
     DROP COLUMN IF EXISTS wrong_times, DROP COLUMN IF EXISTS grade,
     DROP COLUMN IF EXISTS stability_after, DROP COLUMN IF EXISTS difficulty_after;
   DROP INDEX IF EXISTS idx_user_vocab_due;
   ALTER TABLE user_vocabularies
     DROP COLUMN IF EXISTS fsrs_state, DROP COLUMN IF EXISTS stability,
     DROP COLUMN IF EXISTS difficulty, DROP COLUMN IF EXISTS due_at,
     DROP COLUMN IF EXISTS last_review_at, DROP COLUMN IF EXISTS reps,
     DROP COLUMN IF EXISTS lapses, DROP COLUMN IF EXISTS elapsed_days,
     DROP COLUMN IF EXISTS scheduled_days, DROP COLUMN IF EXISTS learning_steps,
     DROP COLUMN IF EXISTS wrong_total, DROP COLUMN IF EXISTS source,
     DROP COLUMN IF EXISTS mastered_at;
-- Lưu ý: sau khi DROP, các endpoint /api/vocab có ghi các cột/bảng này
-- sẽ lỗi cho tới khi rollback cả code về trước 022; dữ liệu thẻ FSRS,
-- phiên học và hàng đợi tra cứu đã ghi sẽ mất hẳn.
*/
