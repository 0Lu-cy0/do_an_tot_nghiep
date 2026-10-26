-- =====================================================
-- Migration 026: TT-04 — Nhãn độ khó cá nhân hoá cho mọi bài
-- =====================================================
-- Bối cảnh (TT04-THIET-KE-TRIEN-KHAI.md mục 5):
--   * Hồ sơ độ khó của bài là dữ kiện SUY RA (tính lại được bất cứ
--     lúc nào từ segments + dataset): tách bảng riêng khỏi
--     practice_articles, có algo_version để nâng thuật toán mà
--     không cần migration dữ liệu — hàng version cũ bị tính lại
--     lười ở lần đọc kế tiếp. Phán quyết theo người học KHÔNG lưu
--     (phụ thuộc người đọc — tính lúc đọc).
--   * vocab_study_settings.current_level: cấp người học TỰ KHAI
--     BÁO — tầng thắng tuyệt đối của cơ chế lai ba tầng (khai báo →
--     suy từ tiến độ từ vựng chỉ-đếm-cấp-chuẩn → mặc định A2).
--     NULL = chưa khai báo.
--   * tagged_suggested_count: thiết kế mục 2.3 yêu cầu ghi nhận số
--     từ gợi ý có thẻ kỳ thi/học thuật đã kiểm chứng vào hồ sơ ở
--     "trường phân tích riêng" — bảng ở mục 5 chưa có cột này nên
--     cộng thêm một cột INT (chỉ phục vụ phân tích, không tham gia
--     suy nhãn/phán quyết ở bản đầu).
--
-- Nguyên tắc an toàn (như 013/014/022/023/024/025):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE/INDEX IF NOT EXISTS;
--     ADD COLUMN IF NOT EXISTS; khối CHECK cho current_level chỉ
--     chạy khi constraint chưa tồn tại — runner chạy lại toàn bộ
--     migration mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM: không sửa/xoá dữ liệu hay cột hiện hữu.

-- 1) Hồ sơ độ khó của bài (một dòng/bài)
CREATE TABLE IF NOT EXISTS article_difficulty (
  article_id           UUID PRIMARY KEY REFERENCES practice_articles(id) ON DELETE CASCADE,
  algo_version         SMALLINT NOT NULL,            -- tăng khi thuật toán đổi → hàng cũ bị coi là cũ và tính lại lười
  level                VARCHAR(2) CHECK (level IS NULL OR level IN ('A1','A2','B1','B2','C1','C2')),
  distribution         JSONB NOT NULL DEFAULT '{}'::jsonb,  -- {"A1": n, "A2": n, ...} trên từ PHÂN BIỆT rổ standard
  standard_distinct    INT NOT NULL DEFAULT 0,
  distinct_content     INT NOT NULL DEFAULT 0,
  total_tokens         INT NOT NULL DEFAULT 0,
  speech_wpm           INT,                          -- NULL khi không có timestamp dùng được
  outside_rate         REAL,                         -- 0..1, NULL khi distinct_content = 0
  suggested_share      REAL,
  standard_coverage    REAL,
  proper_noun_count    INT NOT NULL DEFAULT 0,
  tagged_suggested_count INT NOT NULL DEFAULT 0,
  computed_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2) Cấp tự khai báo của người học trên vocab_study_settings
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocab_study_settings') THEN
    ALTER TABLE vocab_study_settings ADD COLUMN IF NOT EXISTS current_level VARCHAR(2);
    IF NOT EXISTS (
      SELECT FROM pg_constraint
       WHERE conrelid = 'public.vocab_study_settings'::regclass
         AND conname = 'vocab_study_settings_current_level_check'
    ) THEN
      ALTER TABLE vocab_study_settings
        ADD CONSTRAINT vocab_study_settings_current_level_check
        CHECK (current_level IS NULL OR current_level IN ('A1','A2','B1','B2','C1','C2'));
    END IF;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 026 không tự chạy rollback):
ALTER TABLE vocab_study_settings DROP CONSTRAINT IF EXISTS vocab_study_settings_current_level_check;
ALTER TABLE vocab_study_settings DROP COLUMN IF EXISTS current_level;
DROP TABLE IF EXISTS article_difficulty;
-- Hồ sơ độ khó là dữ kiện suy ra: xoá bảng chỉ mất cache tính toán,
-- mọi bài tự tính lại lười khi TT-04 còn chạy; dữ kiện gốc
-- (practice_articles/segments/dataset) không bị đụng.
*/
