-- =====================================================
-- Migration 030: Ôn bù ngày trống (TT-01) —
-- vocab_study_settings.fill_review_enabled
-- (đợt học TypeWords vòng 2, 2026-10-26)
-- =====================================================
-- Bối cảnh:
--   * TypeWords có tuỳ chọn "không có từ đến hạn thì lắp ôn ngẫu
--     nhiên từ đã học" để ngày trống không bị phí. ArticlesPractice
--     trước đây trả 409 EMPTY_PACKAGE khi gói phiên rỗng (không từ
--     đến hạn, hết từ mới theo nguồn đã chọn).
--   * Công tắc theo tài khoản lưu PHÍA SERVER (cùng bảng cấu hình
--     học vocab_study_settings như liều/ngưỡng — việc tạo phiên do
--     server quyết nên công tắc không để ở localStorage client).
--   * Mặc định FALSE: hành vi cũ (409 khi gói rỗng) giữ nguyên cho
--     mọi tài khoản hiện hữu cho tới khi tự bật.
--
-- Nguyên tắc an toàn (như 026/029):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS; runner chạy lại mỗi lần boot vô hại.
--   * CHỈ THÊM: không sửa/xoá cột hay dữ liệu hiện hữu, không backfill
--     (DEFAULT false tự áp cho mọi dòng sẵn có).

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocab_study_settings') THEN
    ALTER TABLE vocab_study_settings
      ADD COLUMN IF NOT EXISTS fill_review_enabled BOOLEAN NOT NULL DEFAULT false;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 030 không tự chạy rollback):
ALTER TABLE vocab_study_settings DROP COLUMN IF EXISTS fill_review_enabled;
-- Lưu ý: sau khi DROP, các endpoint /api/vocab có đọc/ghi cột này
-- sẽ lỗi cho tới khi rollback cả code về trước đợt này.
*/
