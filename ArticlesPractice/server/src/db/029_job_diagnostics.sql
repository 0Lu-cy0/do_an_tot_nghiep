-- =====================================================
-- Migration 029: Chẩn đoán theo job (jobs.diagnostics) — đợt khoá
-- tách câu + cổng phủ cứng 2026-10-26
-- =====================================================
-- Bối cảnh:
--   * Điều tra dao động số câu (DIEU-TRA-TIKTOK-96-112-2026-10-26):
--     cùng một video cho 84/96/96/112 câu, và một bài mất ~24,5% nội
--     dung vẫn được lưu im lặng. Việc hồi cứu bị chặn vì bảng jobs
--     KHÔNG lưu số từ bản chép / độ phủ / model thực dùng — điều tra
--     phải suy luận từ segments của bài đã lưu.
--   * Cột diagnostics JSONB gom mọi số đo của một lượt chạy vào MỘT
--     chỗ (không phình cột theo từng đợt đo sau này):
--       transcriptWords  — số từ bản chép (token nguồn của tách câu)
--       outputWords      — tổng số từ các câu đầu ra
--       outputSentences  — số câu đầu ra
--       coveragePct      — độ phủ toàn bài % (cổng cứng 95%)
--       splitProvider    — provider LLM theo cấu hình lúc tách câu
--       splitModel       — model LLM theo cấu hình lúc tách câu
--       splitRoute       — route thực served: gemini | groq |
--                          groq-failover
--       failedStage      — giai đoạn đang chạy khi job failed
--     Ghi best-effort bởi pipeline qua JobContext.onDiagnostics —
--     lỗi ghi chẩn đoán không bao giờ làm hỏng job. NULL = job chạy
--     trước migration này hoặc chưa đo được mốc nào.
--
-- Nguyên tắc an toàn (như 013/014/022/023/024/028):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS; runner chạy lại mỗi lần boot vô hại.
--   * CHỈ THÊM: không sửa/xoá cột hay dữ liệu hiện hữu, không backfill.

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'jobs') THEN
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS diagnostics JSONB;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 029 không tự chạy rollback):
ALTER TABLE jobs DROP COLUMN IF EXISTS diagnostics;
*/
