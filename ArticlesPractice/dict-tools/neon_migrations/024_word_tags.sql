-- =====================================================
-- Migration 024: Lớp thẻ kỳ thi/học thuật (word_tags) + cờ cấp gợi ý (cefr_suggested)
-- =====================================================
-- Bối cảnh:
--   * Đợt ÁP BẰNG CHỨNG + LỚP THẺ (2026-10-24, theo kết quả Pha ĐO
--     nguồn bổ sung Oxford/Cambridge — PHA-DO-BAO-CAO.md): gắn THẺ
--     THÀNH VIÊN lên từ điển chung làm trục lọc học theo kỳ thi
--     (không phải sổ riêng): cambridge (PET ∪ FCE) · business
--     (Business Preliminary) · academic (OPAL words) · ielts (AWL
--     Coxhead 2000). Thẻ TOEIC hoãn — nguồn Drive yếu, user đã duyệt.
--   * word_definitions lấy `word` làm khoá chính (002) — bảng không
--     có cột id — nên word_tags tham chiếu theo word; khoá chính
--     (word, tag) giữ đúng ý thiết kế "(definition_id, tag)".
--   * cefr_suggested: DB chưa từng có cột này (cờ "cấp gợi ý — ước
--     lượng" của lô mở rộng 6.798 từ trước nay chỉ sống trong bản
--     ghi JSONL của pipeline). Thêm cột để script áp bằng chứng
--     (apply_evidence.py) có nơi ghi nhận "đã có bằng chứng": hạ
--     cấp + xoá cờ; bước tiền lệ --mark-suggested của script đó
--     đặt cờ cho đúng các từ thuộc lô mở rộng ở đợt phát hành.
--
-- Nguyên tắc an toàn (như 013/014/022/023):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS; CREATE TABLE/INDEX IF NOT EXISTS —
--     runner chạy lại toàn bộ migration mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM: không sửa/xoá cột hay dữ liệu hiện hữu; không
--     backfill trong migration (việc đặt cờ gợi ý thuộc script dữ
--     liệu của đợt phát hành, có backup riêng).

-- 1) Cờ cấp gợi ý trên word_definitions
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'word_definitions') THEN
    ALTER TABLE word_definitions ADD COLUMN IF NOT EXISTS cefr_suggested BOOLEAN NOT NULL DEFAULT false;
  END IF;
END $$;

-- 2) Bảng thẻ: một dòng = một (từ, thẻ); source ghi truy vết nguồn
--    gắn thẻ (vd 'pet', 'pet,fce', 'opal-spoken-words', 'awl-coxhead').
CREATE TABLE IF NOT EXISTS word_tags (
  word       VARCHAR(64) NOT NULL REFERENCES word_definitions(word) ON DELETE CASCADE,
  tag        VARCHAR(32) NOT NULL,
  source     VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (word, tag)
);

-- Lọc/học theo thẻ là chiều truy vấn chính (đếm từ theo thẻ, chọn từ
-- theo thẻ khi trộn gói phiên) — PK (word, tag) không phục vụ được.
CREATE INDEX IF NOT EXISTS idx_word_tags_tag ON word_tags (tag);
