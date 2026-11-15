-- =====================================================
-- Migration 049: Xác thực email + vá AUTH-01 —
-- accounts.email_verified_at + accounts.google_sub +
-- bảng email_verification_codes (đợt XÁC THỰC EMAIL +
-- AUTH-01, 2026-11-15; thiết kế đã duyệt: Brevo + Mô
-- hình A + grandfather)
-- =====================================================
-- Bối cảnh:
--   * AUTH-01 (báo cáo bảo mật 2026-10-28): /register tạo tài
--     khoản ngay từ email + mật khẩu, KHÔNG xác thực quyền sở
--     hữu email ở bất kỳ đâu; /google lại tự liên kết theo
--     email đã xác thực của Google và cấp phiên ngay cho tài
--     khoản sẵn có. Kẻ tấn công đăng ký trước bằng email của
--     nạn nhân → nạn nhân đăng nhập Google là "liên kết" vào
--     đúng tài khoản kẻ tấn công đang giữ mật khẩu.
--   * Đợt này bổ sung nền dữ liệu cho luồng xác thực email
--     bằng mã 6 số:
--       - accounts.email_verified_at TIMESTAMPTZ — NULL nghĩa
--         là CHƯA xác thực; khác NULL là mốc đã xác thực xong.
--         Dùng timestamp thay cho boolean để vừa có trạng thái
--         vừa có thời điểm (khuôn "mốc thời gian" như
--         profiles.claimed_at ở 035).
--       - accounts.google_sub TEXT — neo danh tính Google ổn
--         định (sub) được lưu ở lần liên kết/đăng nhập Google
--         đầu tiên sau đợt này; nullable, chưa đặt ràng buộc
--         UNIQUE ở đợt này.
--       - email_verification_codes — theo đúng khuôn
--         password_reset_tokens (005): chỉ lưu HASH của mã
--         (SHA-256 của `code:accountId` — mã 6 số entropy thấp
--         nên hash phải trói vào tài khoản), hạn 10 phút, dùng
--         một lần qua used_at, cộng cột attempts làm bộ đếm
--         lần thử sai (quá 5 lần mã bị vô hiệu — xem
--         server/src/auth/verificationCode.ts).
--
-- GRANDFATHER (quyết định đã duyệt — đọc kỹ trước khi sửa):
--   * Mọi tài khoản tồn tại TRƯỚC migration này đều được đánh
--     dấu đã xác thực (email_verified_at = created_at): tài
--     khoản mật khẩu hiện hữu là vòng người dùng thật đã dùng
--     từ lâu — bắt xác thực lại sẽ khoá oan và phá phiên đang
--     sống; tài khoản Google hiện hữu thì Google vốn đã xác
--     thực email của họ. Vì vậy UPDATE grandfather nằm TRONG
--     cùng khối DO với ADD COLUMN và CHỈ chạy khi cột chưa tồn
--     tại (lần boot đầu tiên áp 049): các boot sau cột đã có
--     nên khối bị bỏ qua — tài khoản đăng ký SAU ngày bật mang
--     email_verified_at NULL và KHÔNG bao giờ bị đánh dấu oan
--     bởi các lần chạy lại của runner.
--   * Hệ quả phạm vi có ý thức: AUTH-01 được vá TRIỆT ĐỂ cho
--     tài khoản tạo từ ngày bật trở đi (cổng liên kết Google ở
--     auth.route.ts chỉ chặn tài khoản CHƯA xác thực có mật
--     khẩu); tài khoản cũ nếu đã bị đăng ký trước bằng email
--     của người khác (không phân biệt máy móc được) vẫn liên
--     kết Google như cũ. Ghi rõ ở Specs mục 3.2/7.1.
--
-- Nguyên tắc an toàn (như 015/026/029/030/048):
--   * IDEMPOTENT TUYỆT ĐỐI: khối DO kiểm tra cột qua
--     information_schema, ADD COLUMN IF NOT EXISTS cho
--     google_sub, CREATE TABLE/INDEX IF NOT EXISTS cho bảng
--     mã; runner chạy lại toàn bộ chuỗi mỗi boot vô hại.
--   * Câu UPDATE grandfather là ngoại lệ "sửa dữ liệu" duy
--     nhất và có chủ đích, được chốt chặn bởi điều kiện cột
--     chưa tồn tại như trên — không có đường nào để nó chạy
--     lần thứ hai.

-- -----------------------------------------------------
-- 1. Cột email_verified_at + GRANDFATHER một lần duy nhất
-- -----------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'accounts') THEN
    IF NOT EXISTS (SELECT FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'accounts'
                     AND column_name = 'email_verified_at') THEN
      ALTER TABLE accounts ADD COLUMN email_verified_at TIMESTAMPTZ;
      -- GRANDFATHER: chỉ chạy ở boot đầu tiên tạo cột (xem đầu file).
      UPDATE accounts SET email_verified_at = created_at WHERE email_verified_at IS NULL;
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------
-- 2. Cột google_sub (neo danh tính Google khi liên kết)
-- -----------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'accounts') THEN
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS google_sub TEXT;
  END IF;
END $$;

-- -----------------------------------------------------
-- 3. Bảng mã xác thực email (khuôn 005 + cột attempts)
-- -----------------------------------------------------
CREATE TABLE IF NOT EXISTS email_verification_codes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code_hash   TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  attempts    INT NOT NULL DEFAULT 0,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_verification_codes_account ON email_verification_codes(account_id);

/* Rollback SQL (tham khảo — 049 không tự chạy rollback):
DROP TABLE IF EXISTS email_verification_codes;
ALTER TABLE accounts DROP COLUMN IF EXISTS google_sub;
ALTER TABLE accounts DROP COLUMN IF EXISTS email_verified_at;
-- Lưu ý: sau khi DROP, các endpoint xác thực email và cổng liên kết
-- Google của đợt này sẽ lỗi cho tới khi rollback cả code về trước
-- đợt này; grandfather không rollback được theo từng dòng (dòng
-- được đánh dấu và dòng xác thực thật không còn phân biệt được).
*/
