-- =====================================================
-- Migration 017: Tiến độ xử lý bài — jobs.stage / stage_index / ...
-- =====================================================
-- Bối cảnh:
--   * Trước 017, job tạo bài chỉ có status ('processing' | 'completed' |
--     'failed'). Client poll GET /api/practice/job/:jobId chỉ biết "đang
--     xử lý" chung chung, không biết pipeline đang ở bước nào (tải video,
--     tách tiếng, chép lời, tách câu, dịch...) cũng như còn bao lâu nữa —
--     trong khi một job thật chạy 2-10 phút. 017 bổ sung các cột để
--     pipeline ghi tiến độ và route trả về cho FE hiển thị thanh tiến độ.
--   * stage là mã giai đoạn dạng text (StageCode ở types/pipeline.ts):
--     'downloading' | 'extracting' | 'uploading' | 'transcribing' |
--     'splitting' | 'translating' | 'saving'. stage_index/stage_total là
--     vị trí 1-based của giai đoạn trong tổng số giai đoạn của mode chạy
--     (URL: 7, file: 6 — mode file không có 'downloading').
--   * sub_done/sub_total là tiến độ CON trong giai đoạn có tín hiệu đếm
--     được (tách câu theo đoạn, dịch theo batch); giai đoạn không có
--     tín hiệu thì cả hai đều NULL.
--
-- Nguyên tắc an toàn (như 013/016):
--   * IDEMPOTENT: ADD COLUMN IF NOT EXISTS — runner chạy lại toàn bộ
--     migration mỗi lần boot vẫn vô hại, không lỗi, không đổi kết quả.
--   * CHỈ THÊM: 5 cột mới, tất cả đều nullable và không DEFAULT, nên mọi
--     dòng job hiện hữu nhận NULL — đúng nghĩa "chưa có tiến độ", và
--     getJob/route coi NULL là chưa báo tiến độ (tương thích ngược với
--     job tạo trước 017).

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'jobs') THEN
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS stage TEXT;
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS stage_index INT;
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS stage_total INT;
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS sub_done INT;
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS sub_total INT;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 017 không tự chạy rollback):
ALTER TABLE jobs DROP COLUMN IF EXISTS stage;
ALTER TABLE jobs DROP COLUMN IF EXISTS stage_index;
ALTER TABLE jobs DROP COLUMN IF EXISTS stage_total;
ALTER TABLE jobs DROP COLUMN IF EXISTS sub_done;
ALTER TABLE jobs DROP COLUMN IF EXISTS sub_total;
-- Lưu ý: sau khi DROP, các job đang chạy sẽ mất tín hiệu tiến độ (client
-- chỉ còn thấy status 'processing' như trước 017); job vẫn chạy xong
-- bình thường vì ghi tiến độ là best-effort (lỗi được nuốt ở pipeline).
*/
