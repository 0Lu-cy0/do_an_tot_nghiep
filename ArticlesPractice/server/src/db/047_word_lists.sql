-- =====================================================
-- Migration 047: Từ điển của tôi — danh sách từ cá nhân
-- (MY-DICTIONARY Cách 1, 2026-11-04)
-- =====================================================
-- Bối cảnh:
--   * Người học tự gom bộ từ riêng ("Từ điển của tôi") bên cạnh
--     các tập lọc có sẵn của trang Từ điển: tạo nhiều danh sách
--     đặt tên, thêm từng từ (ánh xạ về headword như mọi đường
--     học khác), thêm cả tập đang lọc ở DictionaryBrowse, và
--     HỌC theo danh sách qua nguồn phiên sources.wordListId
--     (khuôn drill TT-02: server tự đọc items, quota 0).
--   * word_lists: một dòng mỗi danh sách của một profile.
--     word_list_items: từ trong danh sách — word LUÔN là
--     headword đã resolve (tầng service chặn từ ngoài từ điển
--     bằng WORD_NOT_FOUND trước khi INSERT) nên không cần FK
--     sang word_definitions; PK (list_id, word) là chốt khử
--     trùng tự nhiên cho cả thêm-tay lẫn thêm-cả-tập.
--
-- Nguyên tắc an toàn (như 013–046):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE/INDEX IF NOT EXISTS —
--     runner chạy lại toàn bộ migration mỗi lần boot vẫn vô
--     hại (bài học 008: SQL lỗi ở đây chặn MỌI migration sau).
--   * CHỈ THÊM BẢNG MỚI: không sửa/xoá dữ liệu hay cột hiện hữu.
--   * KIỂU KHOÁ khớp bảng đích: profiles.id là TEXT (tiền lệ
--     022/034) nên profile_id là TEXT; id giữ giá trị uuid
--     (service sinh bằng crypto.randomUUID; DEFAULT
--     gen_random_uuid()::text là đường lui cho dòng chèn tay).

CREATE TABLE IF NOT EXISTS word_lists (
  id         TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_word_lists_profile ON word_lists(profile_id);

CREATE TABLE IF NOT EXISTS word_list_items (
  list_id  TEXT NOT NULL REFERENCES word_lists(id) ON DELETE CASCADE,
  word     TEXT NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (list_id, word)
);
