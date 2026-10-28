-- =====================================================
-- Migration 045: Trần chẩn đoán lại (force) của TT-02 —
-- INP-04 trong báo cáo bảo mật 2026-10-28
-- =====================================================
-- Bối cảnh:
--   * POST /api/practice/stats/error-diagnosis với
--     { force: true } bỏ qua cache của kỳ và sinh lại chẩn
--     đoán bằng LLM. Trước migration này đó là đường AI duy
--     nhất KHÔNG có trần: không giới hạn số lần/ngày, không
--     cooldown — một tài khoản bấm lặp liên tục có thể đốt
--     cạn pool Gemini/Groq dùng chung toàn hệ thống.
--   * Bảng đếm riêng này là nguồn sự thật của hai chốt ở
--     tầng service (typingDiagnosis.generateDiagnosis):
--       - Trần ngày: tối đa 5 lần force/ngày/hồ sơ (ngày
--         Asia/Saigon qua saigonToday — khớp khuôn
--         QUIZ_DAILY_LIMIT = 5/ngày của TT-03).
--       - Cooldown 10 phút giữa hai lần force: last_forced_at
--         của MỌI ngày được đọc bằng MAX để lần force cuối
--         ngày hôm trước vẫn chặn đầu ngày hôm sau.
--   * Chỉ đếm lượt force SINH LẠI THẬT: service chỉ UPSERT
--     sau khi bản chẩn đoán mới đã ghi thành công — lượt bị
--     chặn 429, lượt chưa qua cổng dữ liệu (insufficient)
--     và lượt không-force (cache/sinh lần đầu) KHÔNG đếm.
--   * profile_id là TEXT như profiles.id (cuid) và như
--     exercise_ai_usage (031) / tts_usage (038) — KHÔNG
--     phải UUID.
--
-- Nguyên tắc an toàn (như 013–044):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE IF NOT EXISTS —
--     runner chạy lại mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM BẢNG MỚI: không sửa/xoá dữ liệu hay cột
--     hiện hữu.

CREATE TABLE IF NOT EXISTS typing_diagnosis_force_usage (
  profile_id     TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  day            DATE NOT NULL,                    -- ngày Asia/Saigon tại thời điểm force sinh lại
  force_count    INT NOT NULL DEFAULT 0,           -- số lần force đã sinh lại thật trong ngày
  last_forced_at TIMESTAMPTZ,                      -- mốc force sinh lại gần nhất của (hồ sơ, ngày) này; cooldown đọc MAX qua mọi ngày
  PRIMARY KEY (profile_id, day)
);
