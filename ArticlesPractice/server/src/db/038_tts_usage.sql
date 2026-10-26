-- =====================================================
-- Migration 038: Đợt tích hợp TTS (2026-10-27) — bộ đếm số câu
-- TTS đã tổng hợp THẬT theo (profile, ngày) cho trần ngày của
-- tính năng tạo bài từ văn bản
-- =====================================================
-- Bối cảnh:
--   * Tạo bài từ văn bản (POST /api/practice/upload-document)
--     tổng hợp giọng đọc TTS cho từng câu qua Fish Audio (dự
--     phòng Edge TTS). Mỗi câu tổng hợp thật tốn một lượt gọi
--     API ngoài (trễ ~9,5s/lượt ở vòng thử) nên cần trần theo
--     ngày như tiền lệ QUIZ_DAILY_LIMIT của TT-03 và trần AI
--     của gói bài tập (exercise_ai_usage, migration 031).
--   * Chỉ đếm câu TỔNG HỢP THẬT (cache miss): câu đã có trong
--     cache TTS trên kho lưu trữ (khoá tts-cache/<sha256>) được
--     dùng lại miễn phí, không trừ quota — pipeline cộng số
--     câu miss thật sau khi bước tổng hợp xong. Route kiểm tra
--     trước theo TỔNG số câu của văn bản (bảo thủ: văn bản toàn
--     câu đã cache vẫn có thể bị chặn ở route nếu tổng câu vượt
--     phần trần còn lại — đánh đổi có chủ đích để chặn sớm).
--   * Ngày lưu theo Asia/Saigon (saigonToday ở tầng service) —
--     khớp cách đếm của TT-03 / gói bài tập.
--   * profile_id là TEXT như profiles.id (cuid) và như
--     exercise_ai_usage của 031 — KHÔNG phải UUID.
--
-- Nguyên tắc an toàn (như 013–037):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE IF NOT EXISTS — runner
--     chạy lại mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM BẢNG MỚI: không sửa/xoá dữ liệu hay cột hiện hữu.

CREATE TABLE IF NOT EXISTS tts_usage (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  day        DATE NOT NULL,                    -- ngày Asia/Saigon tại thời điểm tổng hợp
  sentences  INTEGER NOT NULL DEFAULT 0,       -- số câu TTS đã tổng hợp thật (cache miss) trong ngày
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (profile_id, day)
);
