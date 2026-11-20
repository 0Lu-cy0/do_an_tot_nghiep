-- =====================================================
-- Migration 050: Streak luyện tập toàn cục (2026-11-20)
-- =====================================================
-- Thiết kế: ~/workspace/research_notes/streak-implementation/
-- 2026-11-20-design.md mục 2 (user duyệt bản đầy đủ theo công
-- thức nghiên cứu streak). Một streak toàn cục cho cả ba hoạt
-- động: lượt luyện bài (practice), phiên Học từ (vocab), ván
-- Nối Từ (wordchain). Trạng thái streak KHÔNG lưu sẵn — suy
-- xác định bằng thuật toán fold trong services/streak.ts từ
-- streak_activity + streak_repairs + user_streaks.
--
-- Ba bảng:
--   streak_activity — nhật ký hoạt động đã hoàn thành; mỗi
--     dòng là MỘT đơn vị (attempt / phiên / ván). UNIQUE
--     (user_id, kind, ref_id) chống ghi trùng theo nguồn;
--     ref_id NULL thì không chống trùng (chỉ dùng khi nguồn
--     không có id — hiện mọi điểm móc đều có id).
--   user_streaks — cấu hình + mốc đã ăn mừng + cờ khôi phục
--     chưa báo của MỖI tài khoản. Hai cột NGOÀI bản thiết kế
--     gốc, ghi rõ lý do:
--       repair_unseen_streak (mục 5 của thiết kế YÊU CẦU cơ
--         chế này: GET trả repairJustApplied từ cột này, FE
--         báo đã thấy qua POST /api/streak/repair-seen);
--       backfilled_at (dấu mốc đã nạp dữ liệu cũ — fold chỉ
--         backfill đúng một lần cho mỗi tài khoản thay vì suy
--         từ "streak_activity trống", vì một hoạt động mới ghi
--         trước lần fold đầu sẽ làm mất lượt backfill).
--   streak_repairs — mỗi lần khôi phục streak thành công
--     (giới hạn 1 lần / 30 ngày, đếm từ bảng này).
--
-- Tên bảng tài khoản đã đối chiếu schema thật: accounts (004),
-- khoá UUID. article_attempts khoá theo profile_id (TEXT) nên
-- backfill practice nối qua profiles.account_id; ván Nối Từ
-- lưu ở game_sessions/game_session_players (007) — hai bảng
-- matches/match_participants của 002 là di sản, không còn
-- đường ghi nào chạm vào.
--
-- Nguyên tắc an toàn (như 013–049):
--   * IDEMPOTENT: CREATE TABLE/INDEX IF NOT EXISTS — runner
--     chạy lại toàn bộ migration mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM BẢNG MỚI: không sửa/xoá dữ liệu hay cột hiện
--     hữu, không ADD CONSTRAINT lên bảng cũ nên không cần
--     bọc DO/EXCEPTION.

CREATE TABLE IF NOT EXISTS streak_activity (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('practice','vocab','wordchain')),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ref_id TEXT,
  UNIQUE (user_id, kind, ref_id)
);
CREATE INDEX IF NOT EXISTS idx_streak_activity_user_time ON streak_activity (user_id, occurred_at);

CREATE TABLE IF NOT EXISTS user_streaks (
  user_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  freeze_cap INT NOT NULL DEFAULT 2,
  last_milestone INT NOT NULL DEFAULT 0,
  repair_unseen_streak INT,
  backfilled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS streak_repairs (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  break_day DATE NOT NULL,
  restored_streak INT NOT NULL,
  used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_streak_repairs_user_time ON streak_repairs (user_id, used_at);
