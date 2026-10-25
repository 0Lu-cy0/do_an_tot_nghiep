-- =====================================================
-- Migration 020: Khoá idempotency cho tạo job (P2-14)
-- =====================================================
-- Bối cảnh:
--   * POST /api/practice/upload và /upload-url trả 202 { jobId }
--     rồi pipeline chạy nền. Nếu response 202 mất giữa đường (rớt
--     mạng, đóng tab, proxy timeout), client không có cách biết
--     job đã tạo hay chưa — gửi lại là NHÂN ĐÔI bài trong thư
--     viện (phát hiện G10, đợt rà soát UI/UX 2026-10-23).
--   * Hợp đồng P2-14: client gửi header `Idempotency-Key` (tuỳ
--     chọn). Server khoá theo (account_id, key): lần đầu xử lý
--     bình thường và ghi lại job_id; các lần sau cùng khoá trả
--     lại ĐÚNG job_id gốc (202) — không tạo job mới, không chạy
--     pipeline lại. Không có header thì hành vi như cũ.
--   * Thời hạn khoá 24 giờ: đủ dài cho mọi vòng retry thực tế
--     (mất response, tải lại trang, thử lại sau vài giờ) mà
--     không tích khoá vô hạn. Hết hạn được dọn LƯỜI ở tầng code
--     khi tra cứu/claim (db/idempotency.ts) — không cần job nền.
--
-- Thiết kế:
--   * PRIMARY KEY (account_id, idempotency_key): một khoá chỉ
--     thuộc một tài khoản; cùng chuỗi key ở hai tài khoản khác
--     nhau là hai khoá độc lập (đúng hợp đồng xuyên đội).
--   * job_id KHÔNG đặt khoá ngoại sang jobs(id): khoá chỉ sống
--     tối đa 24 giờ rồi tự hết hạn, và đường ghi luôn tạo job
--     TRƯỚC khi claim khoá; tránh ràng buộc vòng đời hai bảng
--     cho một dữ kiện có hạn dùng ngắn.
--   * Index trên expires_at để việc dọn lười/quét khoá hết hạn
--     không phải seq-scan khi bảng phình.
--
-- Nguyên tắc an toàn (như 013/017/018/019):
--   * IDEMPOTENT: CREATE TABLE/INDEX IF NOT EXISTS — runner
--     chạy lại toàn bộ migration mỗi lần boot vẫn vô hại.
--   * Tầng code (db/idempotency.ts) tự suy giảm mềm nếu bảng
--     chưa tồn tại (42P01): bỏ qua idempotency, tạo job như cũ
--     — migration chưa chạy KHÔNG được làm hỏng luồng tạo bài.

CREATE TABLE IF NOT EXISTS job_idempotency_keys (
  account_id      UUID NOT NULL,
  idempotency_key TEXT NOT NULL,
  job_id          UUID NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours'),
  PRIMARY KEY (account_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_job_idempotency_keys_expires_at
  ON job_idempotency_keys (expires_at);

/* Rollback SQL (tham khảo — 020 không tự chạy rollback):
DROP INDEX IF EXISTS idx_job_idempotency_keys_expires_at;
DROP TABLE IF EXISTS job_idempotency_keys;
-- Lưu ý: sau khi DROP, POST /upload + /upload-url vẫn chạy bình
-- thường (tầng code suy giảm mềm khi thiếu bảng) nhưng mất khả
-- năng chống trùng: client retry sau khi mất response 202 sẽ
-- tạo job mới như trước P2-14.
*/
