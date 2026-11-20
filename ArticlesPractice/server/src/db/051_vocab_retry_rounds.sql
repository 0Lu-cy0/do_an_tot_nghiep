-- =====================================================
-- Migration 051: Siết vòng làm lại Học từ —
-- vocab_session_items.wrong_total_all + retry_round +
-- retry_passed (đợt GÕ NGHIÊM KHẮC + SIẾT VÒNG LÀM LẠI,
-- 2026-11-21; thiết kế:
-- research_notes/vocab-strict-typing/2026-11-21-design.md
-- mục 5)
-- =====================================================
-- Bối cảnh:
--   * Trước đợt này, vòng làm lại cuối phiên chỉ mở ĐÚNG MỘT
--     vòng cho item có wrong_times (số sai ĐÃ LỌC — bỏ sai
--     của stage follow) > 0, và ở vòng làm lại gõ sai tiếp
--     vẫn qua như thường: vòng làm lại chỉ là "luyện lại",
--     không phải "kiểm tra lại".
--   * Đợt này bổ sung ba cột trên vocab_session_items để
--     server siết vòng làm lại theo thiết kế 5.2:
--       - wrong_total_all INT NOT NULL DEFAULT 0: tổng sai
--         CHƯA LỌC của item — cộng effectiveWrong sau mỗi
--         lần nộp stage của item GỐC (is_retry = false, gồm
--         cả sai ở follow). Đây là căn cứ chọn ứng viên vòng
--         làm lại: từ chỉ sai ở follow (sai đã lọc = 0) vẫn
--         vào vòng làm lại. Điểm hạng vẫn dùng wrong_times
--         đã lọc như cũ — hai con số sống song song, không
--         trộn.
--       - retry_round INT NOT NULL DEFAULT 0: vòng làm lại
--         hiện tại của item (0 = chưa từng làm lại). Mỗi lần
--         mở vòng mới cộng 1; trần 3 vòng.
--       - retry_passed BOOLEAN (nullable): kết quả vòng làm
--         lại — true khi stage spell của vòng làm lại nộp
--         0 sai ("qua sạch"), false khi hết vòng mà vẫn sai
--         (gồm cả hết trần 3 vòng), NULL khi item chưa từng
--         khép một vòng làm lại nào. Ứng viên vòng kế là
--         item có retry_passed IS NOT TRUE.
--   * Grade/lịch FSRS KHÔNG đổi vì vòng làm lại (thiết kế
--     5.4): ba cột này chỉ phục vụ vòng làm lại, không cột
--     nào tham gia chốt hạng.
--
-- Nguyên tắc an toàn (như 023/048):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS — runner chạy lại toàn bộ
--     migration mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM: không sửa/xoá cột hay dữ liệu hiện hữu,
--     không backfill (DEFAULT tự áp cho mọi dòng sẵn có:
--     wrong_total_all = 0, retry_round = 0, retry_passed
--     = NULL — đúng nghĩa "chưa có dữ liệu vòng làm lại").

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocab_session_items') THEN
    ALTER TABLE vocab_session_items ADD COLUMN IF NOT EXISTS wrong_total_all INT NOT NULL DEFAULT 0;
    ALTER TABLE vocab_session_items ADD COLUMN IF NOT EXISTS retry_round INT NOT NULL DEFAULT 0;
    ALTER TABLE vocab_session_items ADD COLUMN IF NOT EXISTS retry_passed BOOLEAN;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 051 không tự chạy rollback):
   ALTER TABLE vocab_session_items
     DROP COLUMN IF EXISTS wrong_total_all,
     DROP COLUMN IF EXISTS retry_round,
     DROP COLUMN IF EXISTS retry_passed;
-- Lưu ý: sau khi DROP, submitItemResult của đợt siết vòng làm
-- lại sẽ lỗi khi đọc/ghi ba cột này cho tới khi rollback cả
-- code về trước đợt này; dữ liệu vòng làm lại đã ghi sẽ mất.
*/
