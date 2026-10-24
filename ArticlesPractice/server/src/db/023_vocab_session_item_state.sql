-- =====================================================
-- Migration 023: Bổ sung trạng thái item cho TT-01 —
-- self_rating + duration_ms trên vocab_session_items
-- =====================================================
-- Bối cảnh (kiểm chứng chéo sau Đợt 2, thiết kế mục 2.3 + 6.2):
--   * Item review có chuỗi stage identify → listen → spell:
--     selfRating nộp ở identify (stage ĐẦU) trước đây không có chỗ
--     lưu nên bị rơi trước khi item chốt grade ở stage cuối. Thiết
--     kế 2.3 yêu cầu ghi đè tự kiểm tra là TUYỆT ĐỐI cho mọi item:
--     "Biết" → grade tối thiểu Good; "Không biết" → Again. Cột
--     self_rating giữ đúng một giá trị đó sang tới lúc chốt grade.
--   * durationMs của các stage trung gian trước đây không được
--     lưu (chỉ duration của stage cuối vào
--     vocabulary_reviews.response_time). Khối thống kê thói quen
--     học (thiết kế 6.2 khối 5, đã duyệt bổ sung 2026-10-24) cần
--     thời lượng cộng dồn thật của cả item: duration_ms cộng dồn
--     qua từng lần nộp result (vòng làm lại không cộng thêm).
--
-- Nguyên tắc an toàn (như 013/017/018/021/022):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS — runner chạy lại toàn bộ migration
--     mỗi lần boot vẫn vô hại, không lỗi, không đổi dữ liệu.
--   * CHỈ THÊM: không sửa/xoá cột hay dữ liệu hiện hữu; dòng cũ
--     nhận duration_ms = 0 và self_rating = NULL (chưa từng nộp
--     tự kiểm tra được lưu) — đúng nghĩa "chưa có dữ liệu".

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocab_session_items') THEN
    ALTER TABLE vocab_session_items ADD COLUMN IF NOT EXISTS self_rating VARCHAR(16);
    ALTER TABLE vocab_session_items ADD COLUMN IF NOT EXISTS duration_ms INT NOT NULL DEFAULT 0;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 023 không tự chạy rollback):
   ALTER TABLE vocab_session_items
     DROP COLUMN IF EXISTS self_rating,
     DROP COLUMN IF EXISTS duration_ms;
-- Lưu ý: sau khi DROP, submitItemResult của TT-01 (bản có 023) sẽ
-- lỗi khi ghi hai cột này cho tới khi rollback cả code về trước 023;
-- self_rating đã lưu và thời lượng cộng dồn đã ghi sẽ mất hẳn.
*/
