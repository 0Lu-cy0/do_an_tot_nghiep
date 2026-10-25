-- =====================================================
-- Migration 014: Bộ dữ liệu từ điển — cefr_level + gia đình từ + word_forms
-- =====================================================
-- Áp dụng từ bản thiết kế dictionary-data/design/014_dictionary_dataset.DRAFT.sql
-- (LOAD-DESIGN.md), đã được chủ dự án duyệt tích hợp ngày 2026-10-21.
-- Nội dung gồm toàn bộ draft 014 (3 cột + nới source + 2 index từng phần)
-- và MỘT bổ sung tối thiểu ngoài draft: bảng `word_forms` — nơi lưu ánh xạ
-- biến hình → từ gốc (form → lemma) theo WORD-FORMS-DESIGN.md mục 2 (đặc tả
-- gốc có sẵn dạng bảng tương đương: word_forms(form, lemma, pos, form_class,
-- label_vi, PK (form, lemma, pos, form_class))). TEST-PLAN DICT-12/13/14 yêu
-- cầu API tra được biến hình nên dữ liệu này cần chỗ lưu phía server; cột
-- `priority` là phần mở rộng duy nhất so với đặc tả — giữ thứ tự ứng viên đã
-- sắp sẵn trong file word-forms.json (mốc CEFR của lemma tăng dần, hoà thì
-- a→z) để API chọn ứng viên mặc định tất định, không phải sắp lại lúc tra.
--
-- Nguyên tắc an toàn (theo đúng tiền lệ migration 013):
--   * IDEMPOTENT: migrate.ts chạy lại TOÀN BỘ migration mỗi lần server
--     khởi động (dự án không có bảng theo dõi migration), nên mọi lệnh ở
--     đây phải chạy lại bao nhiêu lần cũng an toàn, không lỗi.
--   * CHỈ THÊM: thêm cột/bảng/index/constraint mới. Không DROP đối tượng
--     nào, không sửa dữ liệu, không siết ràng buộc lên dữ liệu hiện có.
--     Ngoại lệ duy nhất: NỚI source VARCHAR(16) -> VARCHAR(32) — nới
--     rộng kiểu, PostgreSQL xử lý metadata-only (không rewrite bảng,
--     không mất dữ liệu).
--   * Mọi lệnh đều bọc DO block kiểm tra bảng/cột/constraint có tồn
--     tại hay không — chạy trên DB ở bất kỳ trạng thái nào cũng không gãy.
--
-- Nội dung:
--   1. cefr_level VARCHAR(2): mốc CEFR của từ (A1..C1 theo khung OLP;
--      CHECK cho phép thêm C2 để dành tương lai). NULL = từ chưa được
--      gắn mốc (mọi dòng cache runtime hiện tại đều rơi vào nhóm này).
--   2. family_root VARCHAR(64): từ gốc của "gia đình từ" mà từ này là
--      thành viên phái sinh; NULL = chính từ này là gốc (hoặc chưa rõ).
--      CỐ Ý không đặt khoá ngoại tự tham chiếu về word_definitions(word):
--        - Thứ tự nạp không còn quan trọng (phái sinh nạp trước gốc vẫn
--          được), script nạp không phải sắp xếp topo.
--        - Dòng cache runtime không có khái niệm gia đình từ vẫn hợp lệ.
--        - Tính toàn vẹn (mọi family_root đều trỏ tới một từ gốc có
--          thật, không vòng lặp) được kiểm bằng truy vấn QC sau nạp —
--          xem LOAD-DESIGN.md mục 4.5 và 6 (rủi ro R8).
--      Lưu ý: loader làm PHẲNG chuỗi family_root nhiều cấp về gốc cuối
--      ngay khi nạp (điều kiện C5 của QC-REPORT) nên trong DB, family_root
--      luôn trỏ thẳng về từ gốc cuối của họ.
--   3. level_inherited BOOLEAN: TRUE khi cefr_level là mốc KẾ THỪA từ
--      family_root (từ phái sinh không có trong danh sách CEFR chính
--      thức), FALSE khi cefr_level là mốc chính thức của chính từ đó.
--      Tách cờ riêng để truy vấn phân biệt được hai loại "có mốc".
--   4. source VARCHAR(16) -> VARCHAR(32): mã nguồn của đợt nạp là
--      'kaikki+fvdp' (11) và 'kaikki' (6) — đều vừa 16, việc nới là dư
--      địa phòng mã nguồn tương lai dài hơn, không phải nhu cầu bắt buộc.
--   5. Hai index từng phần (partial) phục vụ đúng 2 đường truy vấn mới:
--      lọc theo mốc CEFR và tra cứu theo gia đình từ. Dùng index từng
--      phần (WHERE ... IS NOT NULL) để loại toàn bộ dòng cache runtime
--      (vốn NULL ở hai cột này) khỏi index — index nhỏ và rẻ.
--      KHÔNG dùng CREATE INDEX CONCURRENTLY: migrate.ts nạp file qua
--      pool.query (một khối giao dịch ẩn của Postgres) nên CONCURRENTLY
--      bị cấm trong transaction block; bảng đích ~8.000 dòng nên index
--      thường chỉ khoá ghi trong tích tắc. Khớp tiền lệ 010/013.
--   6. Bảng word_forms: tra theo `form` đi qua tiền tố PRIMARY KEY
--      (form, ...) nên không cần index phụ.

-- -----------------------------------------------------
-- 1–3. Cột mới + CHECK cho cefr_level
-- -----------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'word_definitions') THEN
    ALTER TABLE word_definitions ADD COLUMN IF NOT EXISTS cefr_level VARCHAR(2);
    ALTER TABLE word_definitions ADD COLUMN IF NOT EXISTS family_root VARCHAR(64);
    ALTER TABLE word_definitions ADD COLUMN IF NOT EXISTS level_inherited BOOLEAN NOT NULL DEFAULT false;

    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'word_definitions_cefr_level_check') THEN
      ALTER TABLE word_definitions ADD CONSTRAINT word_definitions_cefr_level_check
        CHECK (cefr_level IS NULL OR cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2'));
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------
-- 4. Nới source VARCHAR(16) -> VARCHAR(32) (chỉ khi đang hẹp hơn)
-- -----------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'word_definitions'
               AND column_name = 'source' AND character_maximum_length < 32) THEN
    ALTER TABLE word_definitions ALTER COLUMN source TYPE VARCHAR(32);
  END IF;
END $$;

-- -----------------------------------------------------
-- 5. Index cho hai đường truy vấn mới
-- -----------------------------------------------------
-- Lọc theo mốc + sắp xếp/trang theo word: index phức hợp (cefr_level, word)
CREATE INDEX IF NOT EXISTS idx_word_definitions_cefr_level
  ON word_definitions (cefr_level, word)
  WHERE cefr_level IS NOT NULL;

-- Tra mọi thành viên của một gia đình từ theo family_root
CREATE INDEX IF NOT EXISTS idx_word_definitions_family_root
  ON word_definitions (family_root)
  WHERE family_root IS NOT NULL;

-- -----------------------------------------------------
-- 6. Bảng ánh xạ biến hình word_forms (form -> lemma)
-- -----------------------------------------------------
CREATE TABLE IF NOT EXISTS word_forms (
  form       VARCHAR(64) NOT NULL,
  lemma      VARCHAR(64) NOT NULL,
  pos        VARCHAR(32) NOT NULL,
  form_class VARCHAR(40) NOT NULL,
  label_vi   TEXT        NOT NULL,
  priority   INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (form, lemma, pos, form_class)
);

/* Rollback SQL (tham khảo — 014 không tự chạy rollback):
DROP TABLE IF EXISTS word_forms;
DROP INDEX IF EXISTS idx_word_definitions_cefr_level;
DROP INDEX IF EXISTS idx_word_definitions_family_root;
ALTER TABLE word_definitions DROP CONSTRAINT IF EXISTS word_definitions_cefr_level_check;
ALTER TABLE word_definitions DROP COLUMN IF EXISTS level_inherited;
ALTER TABLE word_definitions DROP COLUMN IF EXISTS family_root;
ALTER TABLE word_definitions DROP COLUMN IF EXISTS cefr_level;
-- source: chỉ thu hẹp về VARCHAR(16) khi chắc chắn không còn giá trị nào dài hơn 16 ký tự:
-- ALTER TABLE word_definitions ALTER COLUMN source TYPE VARCHAR(16);
-- LƯU Ý: DROP các cột trên sẽ huỷ toàn bộ metadata CEFR/gia đình từ đã nạp.
-- Việc xoá DỮ LIỆU đợt nạp (giữ nguyên schema) xem LOAD-DESIGN.md mục 7 —
-- tuyệt đối không DELETE mù theo source vì user_vocabularies có FK
-- ON DELETE CASCADE trỏ vào word_definitions(word).
*/
