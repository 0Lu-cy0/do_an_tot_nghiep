-- =====================================================
-- Migration 035: Trải nghiệm khách — danh tính khách ẩn danh (2026-10-26)
-- =====================================================
-- Bối cảnh:
--   * Đợt "Trải nghiệm khách" (user duyệt đề xuất đầy đủ
--     2026-10-26): khách chưa đăng nhập được cấp MỘT danh tính ẩn
--     danh gắn trình duyệt (JWT trong cookie riêng guest_token)
--     để tạo ĐÚNG 1 bài free lưu phía server, và toàn bộ dữ liệu
--     (bài + tiến trình + lượt luyện) tự NHẬN VỀ tài khoản khi
--     người dùng đăng ký/đăng nhập (claim).
--   * Danh tính khách là một dòng profiles MỚI với account_id
--     NULL; hai cột này phân biệt nó với (a) hồ sơ tài khoản
--     (is_guest=false) và (b) hồ sơ khách LỊCH SỬ thời Word Chain
--     mở khách — hồ sơ cũ mặc định is_guest=false nên KHÔNG bao
--     giờ bị resolve nhầm thành khách đợt này (điều kiện resolve
--     ở services/guestIdentity.ts là is_guest=true AND
--     claimed_at IS NULL), đúng chủ đích không tái dùng hồ sơ cũ.
--   * claimed_at: mốc hồ sơ khách đã được claim về một tài
--     khoản; sau mốc này danh tính khách "nghỉ hưu" — JWT khách
--     cũ không resolve được nữa, claim chạy lại là no-op.
--
-- Nguyên tắc an toàn (như 013–034):
--   * IDEMPOTENT TUYỆT ĐỐI: ADD COLUMN IF NOT EXISTS — runner
--     chạy lại mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM: không bảng mới (số bảng giữ 37), không sửa/xoá
--     dữ liệu hay cột hiện hữu, không backfill.

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;
