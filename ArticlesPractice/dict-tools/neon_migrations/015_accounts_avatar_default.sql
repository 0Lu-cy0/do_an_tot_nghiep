-- =====================================================
-- Migration 015: Chuẩn hoá avatar mặc định của accounts về '👤'
-- =====================================================
-- Bối cảnh: migration 004 tạo cột accounts.avatar dạng TEXT nullable,
-- KHÔNG có DEFAULT, và câu INSERT lúc đăng ký không set avatar — nên
-- accounts.avatar của mọi tài khoản đều là NULL vĩnh viễn, GET
-- /api/auth/me trả avatar: null. Trong khi đó '👤' vốn là avatar mặc
-- định của cả hệ thống: hồ sơ game được gán '👤' khi đăng ký tài khoản
-- (auth.route.ts) và khi tạo khách, và '👤' đã nằm trong whitelist
-- avatar phía wordchain (vá ở commit 90d59fa3). Migration này chuẩn
-- hoá phía accounts về cùng một nguồn sự thật đó.
--
-- Nguyên tắc an toàn (theo đúng tiền lệ migration 013/014):
--   * IDEMPOTENT: migrate.ts chạy lại TOÀN BỘ migration mỗi lần server
--     khởi động (dự án không có bảng theo dõi migration), nên mọi lệnh
--     ở đây phải chạy lại bao nhiêu lần cũng an toàn, không lỗi:
--       - SET DEFAULT cùng một giá trị là no-op về ngữ nghĩa.
--       - UPDATE backfill có điều kiện WHERE avatar IS NULL — lần chạy
--         sau khớp 0 dòng, và TUYỆT ĐỐI không ghi đè avatar user đã chọn.
--   * Ngoại lệ "sửa dữ liệu" duy nhất và có chủ đích: backfill các dòng
--     đang NULL (dữ liệu cũ sinh ra trước khi có DEFAULT). Không DROP
--     đối tượng nào, không siết ràng buộc lên dữ liệu hiện có.
--   * Mọi lệnh đều bọc DO block kiểm tra bảng/cột có tồn tại hay không
--     — chạy trên DB ở bất kỳ trạng thái nào cũng không gãy.

-- -----------------------------------------------------
-- 1. Đặt DEFAULT '👤' cho accounts.avatar (tài khoản tạo mới)
-- -----------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'accounts'
               AND column_name = 'avatar') THEN
    ALTER TABLE accounts ALTER COLUMN avatar SET DEFAULT '👤';
  END IF;
END $$;

-- -----------------------------------------------------
-- 2. Backfill các tài khoản hiện có đang avatar IS NULL
-- -----------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'accounts'
               AND column_name = 'avatar') THEN
    UPDATE accounts SET avatar = '👤' WHERE avatar IS NULL;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 015 không tự chạy rollback):
ALTER TABLE accounts ALTER COLUMN avatar DROP DEFAULT;
-- Backfill KHÔNG rollback được theo từng dòng: sau 015, dòng được
-- backfill và dòng user tự chọn '👤' không còn phân biệt được với nhau.
-- Nếu thật sự cần quay lại trạng thái cũ, chấp nhận để avatar giữ '👤'
-- (đây cũng là fallback hiển thị phía client trước nay vẫn dùng).
*/
