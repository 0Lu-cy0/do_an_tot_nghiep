-- =====================================================
-- Migration 025: TT-02 — AI Gia sư lỗi gõ (tiền đề dữ liệu + cache chẩn đoán)
-- =====================================================
-- Bối cảnh (TT02-THIET-KE-TRIEN-KHAI.md mục 2):
--   * Đợt 1 TT-02: POST /attempts bắt đầu ghi CHI TIẾT LỖI THEO TỪ
--     (từ nào sai, sai mấy vị trí, mẫu gõ sai đại diện) — trước đây
--     attempt chỉ có 7 số tổng hợp (011/018/021), không có dữ kiện
--     theo từ ở bất kỳ đâu. Bảng chi tiết theo attempt (phương án A
--     của thiết kế): giữ trọn chiều thời gian + chiều bài để đợt 2
--     tổng hợp hồ sơ lỗi theo cửa sổ 7/28 ngày bằng GROUP BY.
--   * Bảng cache chẩn đoán tạo SẴN ở đợt này dù đợt 2 mới dùng:
--     một bản chẩn đoán cho mỗi (user, cửa sổ, kỳ); trạng thái
--     'insufficient' KHÔNG lưu (tính tươi mỗi lần đọc — ngưỡng dữ
--     liệu thay đổi theo từng attempt mới, cache sẽ sai lệch ngay).
--   * Nới CHECK item_kind của vocab_session_items thêm 'drill' để
--     đợt 4 tạo phiên luyện 5 phút từ chẩn đoán (nguồn
--     diagnosisPattern) — chỉ nới, không đổi giá trị hiện hữu.
--
-- Nguyên tắc an toàn (như 013/014/022/023/024):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE/INDEX IF NOT EXISTS; khối
--     nới CHECK chỉ chạy khi định nghĩa constraint hiện tại chưa
--     chứa 'drill' — runner chạy lại toàn bộ migration mỗi lần
--     boot vẫn vô hại, lần 2 không đổi gì thêm.
--   * CHỈ THÊM: không sửa/xoá dữ liệu hay cột hiện hữu.

-- 1) Chi tiết lỗi theo từ của từng attempt
-- LƯU Ý KIỂU: article_attempts.id là TEXT trên schema hiệu lực
-- (migration 007 tạo bảng trước với id TEXT; bản UUID của 011 thua
-- IF NOT EXISTS) — attempt_id phải là TEXT mới dựng được FK.
CREATE TABLE IF NOT EXISTS attempt_word_errors (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id      TEXT NOT NULL REFERENCES article_attempts(id) ON DELETE CASCADE,
  profile_id      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  article_id      UUID NOT NULL,            -- denormalize từ attempt để lọc theo bài
                                            -- (không FK — tiền lệ vocab_session_items.article_id ở 022)
  word            VARCHAR(64) NOT NULL,     -- dạng bề mặt đã chuẩn hoá: thường hoá + bóc dấu câu gộp, vd 'walked'
  headword        VARCHAR(64),              -- resolve về mục từ điển (walked → walk); NULL = ngoài dataset/chưa resolve
  typed_sample    VARCHAR(64),              -- MỘT mẫu input chốt sai đại diện (lần lệch nhiều vị trí nhất)
  error_positions INT NOT NULL CHECK (error_positions >= 1),  -- tổng vị trí ký tự lệch qua mọi lần xuất hiện trong attempt
  occurrences     INT NOT NULL CHECK (occurrences >= 1),      -- số lần xuất hiện chốt-sai của từ trong attempt
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, word)
);
-- Tổng hợp hồ sơ lỗi theo cửa sổ (đợt 2): quét theo profile + thời gian
CREATE INDEX IF NOT EXISTS idx_attempt_word_errors_profile_time
  ON attempt_word_errors (profile_id, created_at DESC);
-- Tổng hợp theo từng từ trong cửa sổ (đợt 2): GROUP BY word của profile
CREATE INDEX IF NOT EXISTS idx_attempt_word_errors_profile_word
  ON attempt_word_errors (profile_id, word);

-- 2) Cache chẩn đoán mẫu lỗi
CREATE TABLE IF NOT EXISTS typing_error_diagnoses (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id    TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  window_days   SMALLINT NOT NULL CHECK (window_days IN (7, 28)),
  period_end    DATE NOT NULL,              -- ngày cuối cửa sổ (Asia/Saigon)
  status        VARCHAR(16) NOT NULL CHECK (status IN ('ready', 'failed')),
                                            -- 'insufficient' KHÔNG lưu: đó là trạng thái dữ liệu, tính tươi mỗi lần GET
  source        VARCHAR(16) NOT NULL CHECK (source IN ('ai', 'rules')),
  provider      VARCHAR(16),                -- 'gemini' | 'groq' tại thời điểm sinh (NULL khi source='rules')
  model         VARCHAR(64),
  prompt_version VARCHAR(16),               -- vd 'tt02-v1' (NULL khi source='rules')
  input_summary JSONB NOT NULL,             -- hồ sơ lỗi đã tổng hợp (đặc trưng theo từ + bộ đếm cổng) — bằng chứng tái lập
  result        JSONB,                      -- chẩn đoán đã qua validate (NULL khi status='failed')
  llm_calls     SMALLINT NOT NULL DEFAULT 0,-- số lời gọi LLM đã tốn cho bản này (0 khi rules/insufficient)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (profile_id, window_days, period_end)
);
CREATE INDEX IF NOT EXISTS idx_typing_diagnoses_profile_time
  ON typing_error_diagnoses (profile_id, created_at DESC);

-- 3) Nới CHECK item_kind của phiên học cho lượt luyện TT-02:
-- vocab_session_items_item_kind_check → IN ('new','review','lookup','drill').
-- Chỉ can thiệp khi có CHECK trên cột item_kind mà định nghĩa chưa
-- chứa 'drill' (lần chạy đầu); các lần sau không còn dòng nào khớp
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
         AND pg_get_constraintdef(oid) NOT LIKE '%''drill''%'
    LOOP
      EXECUTE format('ALTER TABLE vocab_session_items DROP CONSTRAINT %I', r.conname);
      EXECUTE format(
        'ALTER TABLE vocab_session_items ADD CONSTRAINT %I CHECK (item_kind IN (''new'', ''review'', ''lookup'', ''drill''))',
        r.conname
      );
    END LOOP;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 025 không tự chạy rollback):
ALTER TABLE vocab_session_items DROP CONSTRAINT IF EXISTS vocab_session_items_item_kind_check;
ALTER TABLE vocab_session_items ADD CONSTRAINT vocab_session_items_item_kind_check
  CHECK (item_kind IN ('new', 'review', 'lookup'));
-- LƯU Ý: rollback bước trên sẽ LỖI nếu đã tồn tại item 'drill' —
-- phải xoá/chuyển các item đó trước.
DROP TABLE IF EXISTS typing_error_diagnoses;
DROP TABLE IF EXISTS attempt_word_errors;
-- Dữ liệu chi tiết lỗi + chẩn đoán đã ghi sẽ mất hẳn; các số tổng hợp
-- của article_attempts vẫn còn nguyên.
*/
