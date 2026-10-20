-- =====================================================
-- Migration 013: Hardening — bổ sung cột/index còn thiếu
-- =====================================================
-- Nguyên tắc an toàn của migration này:
--   * IDEMPOTENT: chạy lại bao nhiêu lần cũng được, không lỗi, không đổi kết quả.
--   * CHỈ THÊM: thêm cột/index còn thiếu. Không DROP cột/bảng/index nào,
--     không đổi kiểu dữ liệu, không nới/siết ràng buộc của các migration trước.
--   * Mọi lệnh đều được bọc DO block kiểm tra bảng/cột có tồn tại trong
--     schema thật hay không, nên chạy trên DB ở bất kỳ trạng thái nào
--     (DB mới, DB cũ, DB thiếu bảng tuỳ chọn) cũng không gãy.
--
-- Nội dung:
--   1. jobs.profile_id — ghi chủ sở hữu của job xử lý bài (impl-08 kiểm tra
--      quyền xem trạng thái job theo profile này).
--   2. article_attempts — hợp nhất phần cột còn thiếu giữa 007 và 011 (xem
--      comment chi tiết ở mục 2), không chạm vào dữ liệu/kiểu hiện có.
--   3. Các index theo đường truy vấn thật còn thiếu:
--      password_reset_tokens(token_hash), matches(room_code),
--      word_chain_sessions(room_code), vocabulary_reviews(next_review_at).

-- -----------------------------------------------------
-- 1. jobs.profile_id (TEXT — cùng kiểu với profiles.id là TEXT/cuid)
-- -----------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'jobs') THEN
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS profile_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_jobs_profile_id ON jobs(profile_id);
  END IF;
END $$;

-- -----------------------------------------------------
-- 2. article_attempts — xung đột 007 vs 011
-- -----------------------------------------------------
-- Lịch sử:
--   * 007 (mục 12) tạo bảng trước: id TEXT, accuracy / duration /
--     mistake_count đều NOT NULL, completed_at.
--   * 011 định nghĩa lại: id UUID DEFAULT gen_random_uuid(), accuracy
--     nullable có CHECK, duration_seconds, created_at — nhưng vì 007 đã
--     tạo bảng bằng CREATE TABLE IF NOT EXISTS nên trên DB chạy đủ
--     001→012, định nghĩa của 011 bị bỏ qua lặng lẽ.
--   * Code thật (routes/practice.route.ts, POST /attempts) INSERT theo
--     hình 011: (id, profile_id, article_id, accuracy, duration_seconds,
--     created_at), id do code tự sinh bằng uuidv4().
--
-- Xử lý an toàn ở 013 — chỉ THÊM cột còn thiếu để cả hai "hình dạng"
-- cùng tồn tại, dữ liệu cũ giữ nguyên:
--   * DB đang ở hình 007: thêm duration_seconds + created_at của 011.
--   * DB đang ở hình 011: thêm duration + mistake_count + completed_at
--     của 007 (các cột thêm mới đều nullable / có DEFAULT now(), không
--     phá vỡ dữ liệu đang có).
--   * Kiểu của cột id (TEXT ở 007, UUID ở 011) KHÔNG đổi: giá trị
--     uuidv4() dạng chuỗi ghi được vào cả hai kiểu.
--   * Backfill thận trọng: chỉ bổ sung duration_seconds từ duration
--     (cùng ý nghĩa "số giây") cho các dòng cũ đang NULL — không ghi đè
--     giá trị đã có. (Không backfill created_at từ completed_at: cột
--     created_at thêm mới luôn nhận DEFAULT now() nên không phân biệt
--     được dòng cũ/mới một cách an toàn; trên DB hình 007, created_at
--     được hiểu là tính từ thời điểm áp dụng 013.)
--
-- Việc CỐ Ý CHƯA làm trong 013 (cần chủ dự án quyết ở migration sau,
-- vì đụng tới ràng buộc hiện có — ngoài nguyên tắc "chỉ thêm" ở trên):
--   * Hình 007 đặt accuracy NOT NULL và mistake_count NOT NULL, trong
--     khi code cho phép accuracy = NULL và không hề gửi mistake_count,
--     nên INSERT từ code vẫn có thể bị chặn NOT NULL trên DB hình 007.
--     Hướng xử lý đề xuất: hoặc code luôn gửi mistake_count, hoặc một
--     migration riêng ALTER ... DROP NOT NULL cho hai cột này.
--   * Hai cột thời gian completed_at (007) và created_at (011) vẫn tồn
--     tại song song; code hiện đọc/ghi theo created_at.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'article_attempts') THEN
    -- Cột thuộc hình 011
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS duration_seconds INTEGER;
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
    -- Cột thuộc hình 007
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS duration INTEGER;
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS mistake_count INTEGER;
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ NOT NULL DEFAULT now();

    -- Backfill: chỉ điền cho dòng đang NULL, từ cột tương đương nếu có
    IF EXISTS (SELECT FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'article_attempts' AND column_name = 'duration') THEN
      UPDATE article_attempts SET duration_seconds = duration
      WHERE duration_seconds IS NULL AND duration IS NOT NULL;
    END IF;
    -- 007 chỉ tạo index theo profile_id; bổ sung index theo article_id của 011
    CREATE INDEX IF NOT EXISTS idx_article_attempts_profile ON article_attempts(profile_id);
    CREATE INDEX IF NOT EXISTS idx_article_attempts_article ON article_attempts(article_id);
  END IF;
END $$;

-- -----------------------------------------------------
-- 3. Index còn thiếu theo đường truy vấn thật
-- -----------------------------------------------------

-- Reset mật khẩu tra token theo token_hash (005 chỉ index theo account_id)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'password_reset_tokens')
     AND EXISTS (SELECT FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'password_reset_tokens' AND column_name = 'token_hash') THEN
    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_hash ON password_reset_tokens(token_hash);
  END IF;
END $$;

-- Vào phòng chơi tra theo room_code: bảng matches (002)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'matches')
     AND EXISTS (SELECT FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'matches' AND column_name = 'room_code') THEN
    CREATE INDEX IF NOT EXISTS idx_matches_room_code ON matches(room_code);
  END IF;
END $$;

-- Vào phòng chơi tra theo room_code: bảng word_chain_sessions (007)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'word_chain_sessions')
     AND EXISTS (SELECT FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'word_chain_sessions' AND column_name = 'room_code') THEN
    CREATE INDEX IF NOT EXISTS idx_word_chain_sessions_room_code ON word_chain_sessions(room_code);
  END IF;
END $$;

-- Truy vấn "từ đến hạn ôn tập" tra theo next_review_at (007)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'vocabulary_reviews')
     AND EXISTS (SELECT FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'vocabulary_reviews' AND column_name = 'next_review_at') THEN
    CREATE INDEX IF NOT EXISTS idx_vocabulary_reviews_next_review ON vocabulary_reviews(next_review_at);
  END IF;
END $$;

/* Rollback SQL (tham khảo — 013 không tự chạy rollback):
DROP INDEX IF EXISTS idx_jobs_profile_id;
ALTER TABLE jobs DROP COLUMN IF EXISTS profile_id;
DROP INDEX IF EXISTS idx_password_reset_tokens_hash;
DROP INDEX IF EXISTS idx_matches_room_code;
DROP INDEX IF EXISTS idx_word_chain_sessions_room_code;
DROP INDEX IF EXISTS idx_vocabulary_reviews_next_review;
-- Các cột thêm vào article_attempts: cân nhắc kỹ trước khi DROP vì có thể
-- đã chứa dữ liệu do code ghi sau khi 013 áp dụng.
*/
