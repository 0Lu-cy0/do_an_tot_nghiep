-- =====================================================
-- Migration 033: Gói bài tập 2 (2026-10-26) — lưu kết quả
-- phiên bài tập + nới trần AI cho dạng Mixed
-- =====================================================
-- Bối cảnh:
--   * Gói 1: kết quả phiên bài tập CHỈ ở client — làm xong là
--     mất dấu, trang Thống kê không biết tới. Bảng
--     exercise_sessions lưu MỘT DÒNG MỖI PHIÊN đã hoàn tất
--     (tổng số câu, số đúng, và breakdown đúng/tổng theo từng
--     dạng gốc) để trang Thống kê tổng hợp; phiên Mixed lưu
--     kind 'mixed' và breakdown theo dạng gốc của từng câu —
--     thống kê cộng câu Mixed vào dạng gốc qua breakdown.
--   * Dạng Mixed dùng hàng đếm trần AI riêng kind='mixed'
--     trong exercise_ai_usage (031) → nới CHECK của bảng đó
--     thêm 'mixed' (chỉ nới, không đổi dữ liệu hiện hữu).
--
-- Nguyên tắc an toàn (như 013/014/022–032):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE/INDEX IF NOT EXISTS;
--     khối nới CHECK chỉ chạy khi định nghĩa hiện tại chưa
--     chứa 'mixed' (tiền lệ 025/027).
--   * CHỈ THÊM: không sửa/xoá dữ liệu hay cột hiện hữu.
--   * KIỂU KHOÁ NGOẠI khớp bảng đích: profiles.id là TEXT,
--     practice_articles.id là UUID (bài học migration 032).

CREATE TABLE IF NOT EXISTS exercise_sessions (
  id         TEXT PRIMARY KEY,                    -- uuid do app sinh (tiền lệ article_quizzes)
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  article_id UUID NOT NULL REFERENCES practice_articles(id) ON DELETE CASCADE,
  kind       VARCHAR(16) NOT NULL CHECK (kind IN ('word-order', 'order-lines', 'fill-blank', 'spot-error', 'mixed')),
  total      SMALLINT NOT NULL CHECK (total >= 1 AND total <= 10),  -- số câu của phiên (gói bài tập: tối đa 5, trần validate 10)
  correct    SMALLINT NOT NULL CHECK (correct >= 0 AND correct <= total),
  breakdown  JSONB NOT NULL DEFAULT '{}'::jsonb,  -- { "<kind gốc>": { "total": n, "correct": m }, ... } — tổng khớp total/correct (service là trọng tài)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_exercise_sessions_profile_created
  ON exercise_sessions (profile_id, created_at DESC);

-- Nới CHECK exercise_ai_usage.kind thêm 'mixed' cho trần AI
-- của dạng Mixed (hàng đếm riêng, cùng trần 5 bộ/ngày).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'exercise_ai_usage_kind_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%mixed%'
  ) THEN
    ALTER TABLE exercise_ai_usage DROP CONSTRAINT exercise_ai_usage_kind_check;
    ALTER TABLE exercise_ai_usage
      ADD CONSTRAINT exercise_ai_usage_kind_check
      CHECK (kind IN ('fill-blank', 'spot-error', 'mixed'));
  END IF;
END $$;
