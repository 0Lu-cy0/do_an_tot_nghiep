-- =====================================================
-- Migration 044: Streak freeze cho Daily Chain —
-- Đợt 3 áp khuyến nghị Nối Từ (WORDCHAIN-APPLY-DESIGN
-- mục 9, 2026-10-28)
-- =====================================================
-- Bối cảnh:
--   * Streak Daily (Đợt 2) vốn KHÔNG có bảng riêng — suy từ
--     word_chain_daily_attempts. Freeze cần TRẠNG THÁI PHỤ
--     không suy lại được từ lượt chơi: số freeze đang có
--     trong túi, mốc chuỗi đã cấp freeze gần nhất, và danh
--     sách các NGÀY đã được freeze giữ (mỗi ngày đó tính
--     như ngày đã chơi cho current + longest).
--   * Quy tắc freeze (chốt ở mục 9 của thiết kế):
--     - Kiếm: run hiện tại chạm mốc bội 7 (7, 14, 21, …)
--       → +1 freeze; TÚI TỐI ĐA 2 (trần chốt ở CHECK dưới);
--       mốc vẫn tính đã qua kể cả khi túi đang đầy.
--     - Dùng: TỰ ĐỘNG khi chốt sổ (settle lười phía đọc,
--       services/wordchainFreeze) — bắc cầu TẤT-CẢ-HOẶC-KHÔNG
--       cho khoảng vắng giữa ngày cuối của run và hôm qua;
--       khoảng vắng dài hơn số freeze đang có → run đứt và
--       KHÔNG tiêu thụ freeze nào.
--
-- Nguyên tắc an toàn (như 013–043):
--   * IDEMPOTENT: CREATE TABLE/INDEX IF NOT EXISTS — runner
--     chạy lại toàn bộ migration mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM BẢNG MỚI: không sửa/xoá dữ liệu hay cột
--     hiện hữu; lỗi ở tầng freeze không bao giờ được làm
--     hỏng dữ liệu lượt Daily (hai bảng khác nhau).
--   * KIỂU KHOÁ khớp tiền lệ: id TEXT do app sinh (cuid2);
--     profile_id TEXT như profiles.id.

-- ─── 1. Trạng thái túi freeze theo hồ sơ ───────────────
CREATE TABLE IF NOT EXISTS word_chain_daily_freeze_state (
  profile_id        TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  freezes_available INT NOT NULL DEFAULT 0,        -- số freeze đang có trong túi (trần 2 — CHECK bên dưới)
  total_granted     INT NOT NULL DEFAULT 0,        -- tổng số freeze đã từng được cấp
  total_used        INT NOT NULL DEFAULT 0,        -- tổng số freeze đã từng tiêu thụ
  run_start_key     DATE NULL,                     -- ngày đầu của run đang sống mà state này neo theo (đổi run → mốc gốc đặt lại)
  last_grant_streak INT NOT NULL DEFAULT 0,        -- mốc gốc: giá trị streak tại lần chốt mốc gần nhất (mốc bội 7 tính từ đây)
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_wc_freeze_available CHECK (freezes_available BETWEEN 0 AND 2)
);

-- ─── 2. Các ngày đã được freeze giữ ────────────────────
-- Một dòng mỗi (hồ sơ, ngày) được freeze bắc cầu. UNIQUE
-- (profile_id, date_key) là chốt idempotent của settle:
-- chạy lại bao nhiêu lần cũng không freeze trùng một ngày.
CREATE TABLE IF NOT EXISTS word_chain_daily_freeze_uses (
  id         TEXT PRIMARY KEY,                     -- cuid2 do app sinh
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  date_key   DATE NOT NULL,                        -- ngày vắng đã được freeze giữ (tính như ngày đã chơi)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_wc_freeze_uses_profile_date UNIQUE (profile_id, date_key)
);

CREATE INDEX IF NOT EXISTS idx_wc_freeze_uses_profile_date
  ON word_chain_daily_freeze_uses (profile_id, date_key);
