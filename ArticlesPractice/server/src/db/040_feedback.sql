-- =====================================================
-- Migration 040: Kênh góp ý tối thiểu (B13 + mục 3.6 —
-- chương trình "Sửa cả cụm trước 7/11", 2026-10-27)
-- =====================================================
-- Bối cảnh:
--   * Trước đợt tốt nghiệp và vòng bạn bè dùng thử, app cần
--     một kênh góp ý TỐI THIỂU ngay trong app: người dùng ĐÃ
--     ĐĂNG NHẬP gửi ý kiến qua POST /api/feedback; mỗi góp ý
--     tự kèm định danh tài khoản (profile_id lấy từ phiên phía
--     server, không nhận từ client), trang FE đang mở (page)
--     và thời điểm (created_at); email liên hệ là TUỲ CHỌN do
--     người gửi tự điền (contact_email, nullable).
--   * Chủ đích KHÔNG làm trong đợt này (thiết kế 3.6): không
--     trang quản trị, không vai trò mới — khi cần đọc lại, chủ
--     dự án truy vấn trực tiếp bảng này.
--   * Trần độ dài do tầng service chặn (message ≤ 2000 ký tự,
--     page ≤ 300, contact_email ≤ 254) như các endpoint ghi
--     khác; bảng chỉ lưu những gì đã qua validate.
--
-- Nguyên tắc an toàn (như 013–039):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE/INDEX IF NOT EXISTS —
--     runner chạy lại mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM BẢNG MỚI: không sửa/xoá dữ liệu hay cột hiện hữu.
--   * KIỂU KHOÁ khớp tiền lệ: id TEXT do app sinh uuid (như
--     exercise_sessions ở 033); profile_id TEXT như profiles.id.

CREATE TABLE IF NOT EXISTS feedback (
  id            TEXT PRIMARY KEY,              -- uuid do app sinh (tiền lệ exercise_sessions)
  profile_id    TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  page          TEXT NOT NULL,                 -- đường dẫn FE tại thời điểm gửi (service kẹp 300 ký tự)
  contact_email TEXT,                          -- email liên hệ TUỲ CHỌN do người gửi điền (NULL = không để lại)
  message       TEXT NOT NULL,                 -- nội dung góp ý (service kẹp 2000 ký tự)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Đọc lại theo thời gian (mới nhất trước) khi chủ dự án trích danh sách.
CREATE INDEX IF NOT EXISTS idx_feedback_created_at
  ON feedback (created_at DESC);

-- Gom góp ý theo một tài khoản khi cần đối chiếu.
CREATE INDEX IF NOT EXISTS idx_feedback_profile
  ON feedback (profile_id, created_at DESC);
