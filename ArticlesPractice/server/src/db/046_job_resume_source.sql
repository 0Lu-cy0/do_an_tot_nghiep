-- =====================================================
-- Migration 046: Nguồn chạy lại của job URL — jobs.source_url /
-- jobs.title / jobs.resume_attempts (đợt sửa OOM tạo bài qua URL,
-- 2026-11-03)
-- =====================================================
-- Bối cảnh:
--   * Backend Render free (512Mi) liên tục bị oomKilled ở bước
--     DOWNLOADING của pipeline tạo bài qua URL — đặc biệt job thứ
--     hai trong vòng đời một tiến trình. Job chết theo tiến trình
--     nên kẹt 'processing' trong DB; jobReaper ở boot (đợt 1) đánh
--     failed ngay để người dùng khỏi nhìn vòng xoay vô hạn, nhưng
--     bài của người dùng vẫn hỏng và họ phải tạo lại từ đầu.
--   * Ba cột này cho phép reaper TỰ CHẠY LẠI job URL sau khi
--     server khởi động lại thay vì đánh failed:
--       source_url     — URL nguồn của job tạo bài qua URL; NULL
--                        với mọi loại job khác (file / văn bản)
--                        nên cũng là dấu phân biệt "job URL".
--       title          — tiêu đề bài người dùng đã nhập (pipeline
--                        chạy lại cần đúng tiêu đề gốc).
--       resume_attempts— số lần job đã được chạy lại; reaper chỉ
--                        chạy lại khi < 1 (một lần duy nhất) để
--                        job lỗi thật không lặp sập–chạy lại vô hạn.
--   * profile_id của job đã có sẵn từ migration 013 — bộ ba
--     (source_url, title, profile_id) + resume_attempts < 1 là
--     điều kiện đủ để chạy lại ở tầng service (jobReaper).
--
-- Nguyên tắc an toàn (như 013–045):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS; runner chạy lại mỗi lần boot
--     vẫn vô hại.
--   * CHỈ THÊM CỘT: không sửa/xoá cột hay dữ liệu hiện hữu,
--     không backfill (job cũ giữ source_url NULL → reaper vẫn
--     đánh failed như trước).

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'jobs') THEN
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS source_url TEXT;
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS title TEXT;
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS resume_attempts INT NOT NULL DEFAULT 0;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 046 không tự chạy rollback):
ALTER TABLE jobs DROP COLUMN IF EXISTS source_url;
ALTER TABLE jobs DROP COLUMN IF EXISTS title;
ALTER TABLE jobs DROP COLUMN IF EXISTS resume_attempts;
*/
