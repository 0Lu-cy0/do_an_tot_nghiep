-- =====================================================
-- Migration 018: Số liệu từ vựng/tốc độ cho article_attempts
-- =====================================================
-- Bối cảnh:
--   * Bảng article_attempts (011, hợp nhất ở 013) mới lưu accuracy +
--     duration_seconds. Nhưng mô hình Stats phía FE có thêm
--     wordsPerMinute / totalWords / correctWords / wrongWords — POST
--     /attempts không nhận các trường này nên số liệu chi tiết của mỗi
--     lượt luyện bị mất, và endpoint tổng hợp GET /stats/summary (Đợt 2
--     rà soát UI/UX, mục P0-1) không có dữ liệu để tính WPM trung bình
--     và tổng số từ đã luyện.
--   * 018 bổ sung đúng 4 cột tương ứng, đặt tên snake_case theo cột DB:
--       words_per_minute  FLOAT   — tốc độ gõ của lượt (từ/phút)
--       total_words       INTEGER — tổng số từ trong lượt
--       correct_words     INTEGER — số từ gõ đúng
--       wrong_words       INTEGER — số từ gõ sai
--
-- Nguyên tắc an toàn (như 013/017):
--   * IDEMPOTENT: DO block kiểm tra bảng tồn tại + ADD COLUMN IF NOT
--     EXISTS — runner chạy lại toàn bộ migration mỗi lần boot vẫn vô
--     hại, không lỗi, không đổi kết quả.
--   * CHỈ THÊM: 4 cột mới, tất cả đều nullable và không DEFAULT, nên
--     mọi lượt luyện hiện hữu nhận NULL — đúng nghĩa "chưa ghi số liệu
--     này" (hợp đồng tổng hợp: averageWpm chỉ tính trên các dòng có
--     words_per_minute NOT NULL; SUM số từ coi NULL là chưa đóng góp
--     vì dùng COALESCE ở phía truy vấn).
--   * CHECK >= 0 khớp validate phía route (422 khi số âm) để dữ liệu
--     bẩn không lọt qua đường ghi khác trong tương lai.

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'article_attempts') THEN
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS words_per_minute FLOAT
      CHECK (words_per_minute IS NULL OR words_per_minute >= 0);
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS total_words INTEGER
      CHECK (total_words IS NULL OR total_words >= 0);
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS correct_words INTEGER
      CHECK (correct_words IS NULL OR correct_words >= 0);
    ALTER TABLE article_attempts ADD COLUMN IF NOT EXISTS wrong_words INTEGER
      CHECK (wrong_words IS NULL OR wrong_words >= 0);
  END IF;
END $$;

/* Rollback SQL (tham khảo — 018 không tự chạy rollback):
ALTER TABLE article_attempts DROP COLUMN IF EXISTS words_per_minute;
ALTER TABLE article_attempts DROP COLUMN IF EXISTS total_words;
ALTER TABLE article_attempts DROP COLUMN IF EXISTS correct_words;
ALTER TABLE article_attempts DROP COLUMN IF EXISTS wrong_words;
-- Lưu ý: sau khi DROP, các lượt luyện đã ghi 4 số liệu này sẽ mất hẳn
-- phần chi tiết (accuracy/duration_seconds vẫn còn); POST /attempts có
-- ghi các cột này sẽ lỗi cho tới khi rollback cả code route về trước 018.
*/
