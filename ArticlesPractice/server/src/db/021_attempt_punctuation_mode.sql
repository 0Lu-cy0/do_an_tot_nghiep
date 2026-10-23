-- =====================================================
-- Migration 021: Cờ chế độ "Gõ cả dấu câu" cho article_attempts
-- =====================================================
-- Bối cảnh:
--   * PM-01 (2026-10-24, quyết định user): trang luyện gõ có công tắc
--     "Gõ cả dấu câu". TẮT (mặc định) thì dấu câu/số được engine tự
--     điền (auto-skip) và điểm chính xác chỉ tính trên phần chữ; BẬT
--     thì người học phải gõ đủ dấu câu câu cú ở cuối từ và điểm được
--     chấm trên cả dấu câu — hai thước đo có độ khắt khe KHÁC nhau,
--     không so trực tiếp được với nhau.
--   * Để trang Thống kê về sau phân biệt được hai chế độ, mỗi lượt
--     luyện (attempt) ghi kèm cờ chế độ đã dùng trong buổi đó:
--       punctuation_mode BOOLEAN — true = buổi gõ cả dấu câu.
--   * Client cũ không gửi cờ: route hiểu là false (đúng hành vi cũ),
--     nên cột đặt NOT NULL DEFAULT false — mọi dòng hiện hữu và mọi
--     attempt từ client cũ đều mang nghĩa "không gõ dấu câu", không
--     dòng nào mơ hồ NULL.
--
-- Nguyên tắc an toàn (như 013/017/018/019):
--   * IDEMPOTENT: DO block kiểm tra bảng tồn tại + ADD COLUMN IF NOT
--     EXISTS — runner chạy lại toàn bộ migration mỗi lần boot vẫn vô
--     hại, không lỗi, không đổi kết quả.
--   * CHỈ THÊM: một cột mới; không đụng dữ liệu hay cột hiện hữu.

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'article_attempts') THEN
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS punctuation_mode BOOLEAN NOT NULL DEFAULT false;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 021 không tự chạy rollback):
ALTER TABLE article_attempts DROP COLUMN IF EXISTS punctuation_mode;
-- Lưu ý: sau khi DROP, POST /attempts có ghi cột này sẽ lỗi cho tới
-- khi rollback cả code route về trước 021; dữ liệu cờ chế độ của các
-- lượt đã ghi sẽ mất hẳn (số liệu điểm/tốc độ vẫn còn nguyên).
*/
