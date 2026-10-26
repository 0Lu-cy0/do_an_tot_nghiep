-- =====================================================
-- Migration 031: Gói bài tập nhẹ (2026-10-26) — bộ đếm lượt
-- sinh câu hỏi bằng AI cho hai dạng Điền từ / Tìm từ sai
-- =====================================================
-- Bối cảnh:
--   * Hai dạng bài tập này dùng AI làm nguồn sinh chính (prompt
--     exercises-v1 qua tầng llm.ts), luật thuần client là đường
--     lui. Mỗi lần sinh thành công tốn 1 lời gọi LLM nên cần trần
--     theo ngày như tiền lệ QUIZ_DAILY_LIMIT của TT-03 — nhưng
--     bài tập KHÔNG lưu bộ đề ở server (kết quả phiên chỉ ở
--     client) nên không có bảng đề để đếm như article_quizzes;
--     bảng đếm riêng này là nguồn sự thật duy nhất của trần.
--   * Đếm RIÊNG theo (profile, ngày, dạng): hết lượt Điền từ
--     không khoá Tìm từ sai trong cùng ngày. Ngày lưu theo
--     Asia/Saigon (saigonToday ở tầng service) — khớp cách đếm
--     của TT-03.
--   * Chỉ cộng khi sinh AI THÀNH CÔNG: lượt gọi hỏng/sai cấu
--     trúc không trừ quota của người học.
--
-- Nguyên tắc an toàn (như 013/014/022/023/024/025/026/027):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE IF NOT EXISTS —
--     runner chạy lại mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM: không sửa/xoá dữ liệu hay cột hiện hữu.

CREATE TABLE IF NOT EXISTS exercise_ai_usage (
  profile_id     TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  day            DATE NOT NULL,                    -- ngày Asia/Saigon tại thời điểm sinh
  kind           VARCHAR(16) NOT NULL CHECK (kind IN ('fill-blank', 'spot-error')),
  sets_generated SMALLINT NOT NULL DEFAULT 0,      -- số bộ AI đã sinh thành công trong ngày
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, day, kind)
);
