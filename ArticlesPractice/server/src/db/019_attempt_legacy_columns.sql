-- =====================================================
-- Migration 019: Dọn hai cột di sản NOT NULL của article_attempts
-- =====================================================
-- Bối cảnh:
--   * 007 tạo article_attempts với `duration INTEGER NOT NULL` và
--     `mistake_count INTEGER NOT NULL` (đều không có DEFAULT) — hình
--     dạng trước khi thời lượng được tách thành duration_seconds.
--   * 011 định nghĩa lại bảng theo hình mới nhưng thua CREATE TABLE
--     IF NOT EXISTS của 007; 013 hợp nhất hai hình theo nguyên tắc
--     "chỉ thêm" (thêm duration_seconds/created_at còn thiếu) và CỐ
--     Ý chưa đụng hai ràng buộc này — chính 013 đã ghi việc còn
--     treo: code không hề gửi mistake_count và ghi thời lượng vào
--     duration_seconds, nên INSERT của route vẫn có thể bị chặn
--     NOT NULL trên DB hình 007.
--   * Đợt 2 rà soát UI/UX (2026-10-23), kiểm chứng live trên
--     production xác nhận đúng lỗi đó: POST
--     /api/practice/:articleId/attempts trả 500 với log
--     `null value in column "duration" of relation
--     "article_attempts" violates not-null constraint` — route từ
--     lâu chỉ INSERT duration_seconds (+ bộ cột 018), nên trên DB
--     hình 007 mọi lượt luyện đều không lưu được.
--   * Rà soát lại toàn bộ server/src ngay trước migration này:
--     KHÔNG code nào đọc hay ghi article_attempts.duration /
--     article_attempts.mistake_count — route attempts ghi
--     (accuracy, duration_seconds, words_per_minute, total_words,
--     correct_words, wrong_words, created_at), route summary đọc
--     duration_seconds và bộ cột 018; hai cột di sản chỉ còn xuất
--     hiện trong chính 007/013.
--
-- Xử lý — DROP COLUMN cả hai cột, thay vì chỉ DROP NOT NULL:
--   * Đã rà soát dứt điểm là không nơi nào dùng: giữ cột lại (dù
--     nới NOT NULL) chỉ tích thêm nghĩa vụ vô hình cho mọi đường
--     ghi tương lai và để schema mang hai tên gần trùng nhau
--     (duration / duration_seconds) gây nhầm lẫn.
--   * Về dữ liệu cũ trong hai cột: cột duration là bản tiền thân
--     của duration_seconds và 013 đã backfill duration ->
--     duration_seconds cho mọi dòng cũ, nên phần thời lượng code
--     đang đọc không mất. mistake_count không có cột thay thế nào
--     đang được đọc/hiển thị/tổng hợp kể từ khi code chuyển sang
--     hình 011 — giá trị của nó không còn bề mặt nào tiêu thụ.
--   * Hai CHECK đi kèm (attempt_duration_non_negative,
--     attempt_mistake_non_negative ở 007) ràng buộc đúng hai cột
--     này và tự biến mất cùng cột khi DROP COLUMN.
--
-- Nguyên tắc an toàn (như 013/017/018):
--   * IDEMPOTENT: DO block kiểm tra bảng tồn tại + DROP COLUMN IF
--     EXISTS — runner chạy lại toàn bộ migration mỗi lần boot vẫn
--     vô hại; DB nào đã tự dọn hai cột này từ trước cũng đi qua
--     không lỗi.

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'article_attempts') THEN
    ALTER TABLE article_attempts DROP COLUMN IF EXISTS duration;
    ALTER TABLE article_attempts DROP COLUMN IF EXISTS mistake_count;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 019 không tự chạy rollback):
ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS duration INTEGER;
ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS mistake_count INTEGER;
-- Lưu ý: hai cột được ADD lại ở dạng nullable; muốn khôi phục đúng
-- ràng buộc NOT NULL gốc của 007 phải backfill mọi dòng đang NULL
-- trước rồi mới ALTER COLUMN ... SET NOT NULL — và dữ liệu đã bị
-- xoá cùng cột ở 019 thì không khôi phục được.
*/
