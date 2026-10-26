-- =====================================================
-- Migration 032: Tiến trình học theo tài khoản (2026-10-26)
-- =====================================================
-- Bối cảnh:
--   * Trước đợt này tiến trình học (đang học tới câu nào) CHỈ
--     sống trong localStorage của từng trình duyệt/thiết bị —
--     user học trên điện thoại rồi mở thư viện trên máy tính
--     thấy "Đã học 0/37 câu (0%)" dù đã học nhiều lần (báo cáo
--     kèm ảnh ngày 2026-10-26). Bảng này đưa tiến trình lên
--     server theo (profile, bài): học máy nào, máy khác mở ra
--     thấy đúng tiến trình đó.
--   * Lưu đủ để KHÔI PHỤC buổi học y như bản ghi local cũ:
--     vị trí (segment_index, word_index), chế độ dấu câu của
--     buổi (PM-01: khôi phục chỉ hợp lệ khi khớp chế độ), thống
--     kê đếm (correct/wrong + danh sách từ sai để Backspace trừ
--     điểm gần đúng như engine vẫn làm), thời gian đã học.
--   * completed_at: mốc hoàn thành bài (thay dấu
--     practice_completed_ ở localStorage). NULL = chưa xong.
--   * Xoá bài / xoá hồ sơ → tiến trình tự xoá theo (CASCADE),
--     khớp hành vi dọn local khi xoá bài trước đây.
--
-- Nguyên tắc an toàn (như 013/014/022–031):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE IF NOT EXISTS —
--     runner chạy lại mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM: không sửa/xoá dữ liệu hay cột hiện hữu.
--   * KIỂU KHOÁ NGOẠI phải khớp bảng đích: profiles.id là TEXT
--     còn practice_articles.id là UUID (bản đầu khai article_id
--     TEXT → FK "cannot be implemented", migration bị runner
--     nuốt lỗi ở boot đầu — kiểm chứng live 2026-10-26 bắt được
--     và đã sửa trước khi bảng kịp tồn tại ở bất kỳ môi trường
--     nào, nên sửa thẳng trong file này là an toàn).

CREATE TABLE IF NOT EXISTS article_progress (
  profile_id         TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  article_id         UUID NOT NULL REFERENCES practice_articles(id) ON DELETE CASCADE,
  segment_index      INTEGER NOT NULL DEFAULT 0,     -- câu đang học dở (frontier đã chốt)
  word_index         INTEGER NOT NULL DEFAULT 0,     -- từ đang học dở trong câu đó
  punctuation_mode   BOOLEAN NOT NULL DEFAULT false, -- chế độ "Gõ cả dấu câu" của buổi đã lưu (PM-01)
  correct_count      INTEGER NOT NULL DEFAULT 0,     -- số từ đúng đã chốt (khôi phục thống kê)
  wrong_count        INTEGER NOT NULL DEFAULT 0,     -- số từ sai đã chốt
  wrong_words        JSONB NOT NULL DEFAULT '[]'::jsonb, -- danh sách từ sai (thường hoá thường) để khôi phục
  time_spent_seconds INTEGER NOT NULL DEFAULT 0,     -- tổng thời gian đã học bài này (giây)
  completed_at       TIMESTAMPTZ,                    -- NULL = chưa hoàn thành
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, article_id)
);
