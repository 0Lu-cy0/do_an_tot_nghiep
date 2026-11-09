-- =====================================================
-- Migration 048: Nhịp dừng sau khi gõ xong (Học từ) —
-- vocab_study_settings.advance_delay_ms + advance_manual
-- (đợt ADVANCE-PAUSE, 2026-11-09)
-- =====================================================
-- Bối cảnh:
--   * Trong phiên Học từ, gõ xong ký tự cuối của một bước gõ
--     (follow/listen/spell) là kết quả được nộp ngay và bước/từ
--     tiếp theo hiện lên gần như tức thì — người học chưa kịp
--     nhìn lại từ vừa gõ đã bị chuyển.
--   * Hai cấu hình theo tài khoản lưu PHÍA SERVER (cùng bảng
--     vocab_study_settings như các cấu hình học khác, theo
--     tiền lệ 030):
--       - advance_delay_ms: độ trễ tự chuyển sau khi gõ xong,
--         thuộc {0, 500, 1000, 1500, 2000}; 0 = chuyển ngay
--         như hành vi cũ. Mặc định 1000.
--       - advance_manual: true = đứng yên chờ người học bấm
--         "Tiếp tục" (hoặc Enter/Space) mới chuyển, bỏ qua độ
--         trễ. Mặc định false.
--   * Bước identify KHÔNG dùng hai cấu hình này (vốn đã là bấm
--     tay chọn mức tự đánh giá).
--
-- Nguyên tắc an toàn (như 026/029/030):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS; runner chạy lại mỗi lần boot vô hại.
--   * CHỈ THÊM: không sửa/xoá cột hay dữ liệu hiện hữu, không backfill
--     (DEFAULT tự áp cho mọi dòng sẵn có).

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocab_study_settings') THEN
    ALTER TABLE vocab_study_settings
      ADD COLUMN IF NOT EXISTS advance_delay_ms INTEGER NOT NULL DEFAULT 1000,
      ADD COLUMN IF NOT EXISTS advance_manual BOOLEAN NOT NULL DEFAULT false;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 048 không tự chạy rollback):
ALTER TABLE vocab_study_settings DROP COLUMN IF EXISTS advance_delay_ms;
ALTER TABLE vocab_study_settings DROP COLUMN IF EXISTS advance_manual;
-- Lưu ý: sau khi DROP, các endpoint /api/vocab có đọc/ghi hai cột
-- này sẽ lỗi cho tới khi rollback cả code về trước đợt này.
*/
