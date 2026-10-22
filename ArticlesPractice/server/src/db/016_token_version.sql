-- =====================================================
-- Migration 016: Thu hồi phiên — accounts.token_version
-- =====================================================
-- Bối cảnh:
--   * JWT tài khoản là stateless, hạn 7 ngày (auth/jwt.ts). Trước 016,
--     KHÔNG có cách nào vô hiệu hoá token đã cấp: đổi mật khẩu, đặt lại
--     mật khẩu hay đăng xuất đều không cắt được phiên ở thiết bị khác
--     (rủi ro R2 trong đợt rà soát auth 2026-10-22).
--   * Cơ chế token version: mỗi tài khoản có một số nguyên token_version.
--     Khi ký token, server nhúng phiên bản hiện tại vào payload (claim
--     `tv` — xem auth/jwt.ts). requireAuth đối chiếu `tv` trong token
--     với token_version trong DB, lệch là 401. Khi đổi/đặt lại mật khẩu,
--     server TĂNG token_version lên 1 (auth/tokenVersion.ts —
--     bumpTokenVersion) nên mọi token đã cấp trước đó lập tức hết hiệu
--     lực ở mọi thiết bị, kể cả token bị lộ.
--
-- Nguyên tắc an toàn (như 013):
--   * IDEMPOTENT: ADD COLUMN IF NOT EXISTS — runner chạy lại toàn bộ
--     migration mỗi lần boot vẫn vô hại, không lỗi, không đổi kết quả.
--   * CHỈ THÊM: một cột mới. NOT NULL DEFAULT 0 nên mọi dòng hiện hữu
--     nhận ngay giá trị 0.
--   * TƯƠNG THÍCH NGƯỢC: token cấp trước 016 không có claim `tv` —
--     requireAuth hiểu chúng là tv = 0, khớp token_version = 0 mặc định
--     nên người dùng đang đăng nhập KHÔNG bị văng hàng loạt khi 016 vừa
--     áp dụng. Các token đó chỉ bị thu hồi ở lần đổi/đặt lại mật khẩu
--     đầu tiên sau 016 (token_version tăng lên 1).

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'accounts') THEN
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 016 không tự chạy rollback):
ALTER TABLE accounts DROP COLUMN IF EXISTS token_version;
-- Lưu ý: sau khi DROP, claim `tv` trong các token đang lưu hành bị bỏ qua
-- và cơ chế thu hồi phiên ngừng hoạt động (quay lại trạng thái trước 016).
*/
