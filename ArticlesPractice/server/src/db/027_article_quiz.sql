-- =====================================================
-- Migration 027: TT-03 — Kiểm tra chủ động bằng AI trên
-- chính bài vừa học (TT03-THIET-KE-TRIEN-KHAI.md mục 2)
-- =====================================================
-- Bối cảnh:
--   * article_quizzes: một dòng là cả bộ đề (sinh một lần) +
--     trạng thái làm bài (answers/score). Unique index một bộ
--     active cho mỗi (profile, bài) bảo đảm không hai bộ mở
--     song song; "làm lại bộ cũ" = reset answers trên cùng dòng,
--     "bộ mới" = đóng dòng active rồi sinh dòng mới.
--   * vocab_lookup_events.origin: phân biệt event sinh từ quiz
--     sai (origin='quiz') với tra thật ('lookup') và nút đưa vào
--     phiên học ('manual'). Dòng cũ mặc định 'lookup': lịch sử
--     hỗn hợp trước 027 không phân biệt lại được — ghi nhận
--     trung thực, không đoán lại.
--   * Nới CHECK item_kind của vocab_session_items thêm 'quiz'
--     (khuôn 025 đã nới cho 'drill') để Nhóm 2 của createSession
--     gắn item_kind='quiz' cho event origin='quiz'.
--
-- Nguyên tắc an toàn (như 013/014/022/023/024/025/026):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE/INDEX IF NOT EXISTS;
--     ADD COLUMN IF NOT EXISTS; các khối CHECK chỉ chạy khi
--     constraint/định nghĩa hiện tại chưa chứa giá trị mới —
--     runner chạy lại toàn bộ migration mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM: không sửa/xoá dữ liệu hay cột hiện hữu.

-- 1) Bộ câu hỏi kiểm tra của một bài cho một người học
CREATE TABLE IF NOT EXISTS article_quizzes (
  id             TEXT PRIMARY KEY,               -- uuid (khớp tiền lệ vocab_study_sessions.id TEXT)
  profile_id     TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  article_id     UUID NOT NULL REFERENCES practice_articles(id) ON DELETE CASCADE,
  attempt_id     TEXT,                           -- attempt vừa hoàn thành đã gợi ý mở quiz (article_attempts.id là TEXT); NULL khi mở từ đường khác
  source         VARCHAR(16) NOT NULL CHECK (source IN ('ai', 'mechanical')),
  provider       VARCHAR(16),                    -- 'gemini' | 'groq' (NULL khi mechanical)
  model          VARCHAR(64),
  prompt_version VARCHAR(16),                    -- 'quiz-v1' (NULL khi mechanical)
  llm_calls      SMALLINT NOT NULL DEFAULT 0,    -- số lời gọi LLM đã tốn (0 khi mechanical)
  questions      JSONB NOT NULL,                 -- bộ câu hỏi ĐẦY ĐỦ gồm đáp án + giải thích — CHỈ server đọc, không bao giờ trả nguyên cho client
  answers        JSONB NOT NULL DEFAULT '{}'::jsonb,  -- { "<questionIndex>": <choiceIndex> } — đáp án user đã khoá
  status         VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
  score          SMALLINT,                       -- số câu đúng (NULL tới khi completed)
  wrong_words    JSONB NOT NULL DEFAULT '[]'::jsonb,  -- headword của các câu sai đã chảy vào hàng ôn (truy vết)
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at   TIMESTAMPTZ
);
-- Tối đa MỘT bộ đang mở cho mỗi (user, bài):
CREATE UNIQUE INDEX IF NOT EXISTS uq_article_quizzes_one_active
  ON article_quizzes (profile_id, article_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_article_quizzes_profile_time
  ON article_quizzes (profile_id, created_at DESC);

-- 2) Nguồn gốc cho sự kiện hàng đợi: phân biệt event sinh từ quiz sai
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocab_lookup_events') THEN
    ALTER TABLE vocab_lookup_events ADD COLUMN IF NOT EXISTS origin VARCHAR(16) NOT NULL DEFAULT 'lookup';
    IF NOT EXISTS (
      SELECT FROM pg_constraint
       WHERE conrelid = 'public.vocab_lookup_events'::regclass
         AND conname = 'vocab_lookup_events_origin_check'
    ) THEN
      ALTER TABLE vocab_lookup_events
        ADD CONSTRAINT vocab_lookup_events_origin_check
        CHECK (origin IN ('lookup', 'manual', 'quiz'));
    END IF;
  END IF;
END $$;

-- 3) Nới CHECK item_kind của phiên học cho kênh quiz:
-- vocab_session_items_item_kind_check → IN ('new','review','lookup','drill','quiz').
-- Chỉ can thiệp khi có CHECK trên cột item_kind mà định nghĩa chưa
-- chứa 'quiz' (lần chạy đầu); các lần sau không còn dòng nào khớp
-- điều kiện → không đổi gì (idempotent). Giữ nguyên tên constraint.
DO $$
DECLARE
  r RECORD;
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocab_session_items') THEN
    FOR r IN
      SELECT conname
        FROM pg_constraint
       WHERE conrelid = 'public.vocab_session_items'::regclass
         AND contype = 'c'
         AND pg_get_constraintdef(oid) LIKE '%item_kind%'
         AND pg_get_constraintdef(oid) NOT LIKE '%''quiz''%'
    LOOP
      EXECUTE format('ALTER TABLE vocab_session_items DROP CONSTRAINT %I', r.conname);
      EXECUTE format(
        'ALTER TABLE vocab_session_items ADD CONSTRAINT %I CHECK (item_kind IN (''new'', ''review'', ''lookup'', ''drill'', ''quiz''))',
        r.conname
      );
    END LOOP;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 027 không tự chạy rollback):
ALTER TABLE vocab_session_items DROP CONSTRAINT IF EXISTS vocab_session_items_item_kind_check;
ALTER TABLE vocab_session_items ADD CONSTRAINT vocab_session_items_item_kind_check
  CHECK (item_kind IN ('new', 'review', 'lookup', 'drill'));
-- LƯU Ý: rollback bước trên sẽ LỖI nếu đã tồn tại item 'quiz' —
-- phải xoá/chuyển các item đó trước.
ALTER TABLE vocab_lookup_events DROP CONSTRAINT IF EXISTS vocab_lookup_events_origin_check;
ALTER TABLE vocab_lookup_events DROP COLUMN IF EXISTS origin;
DROP TABLE IF EXISTS article_quizzes;
-- Bộ đề quiz đã sinh sẽ mất; dữ liệu gốc (bài/segments/dataset)
-- và hàng ôn đã chảy từ câu sai không bị đụng.
*/
