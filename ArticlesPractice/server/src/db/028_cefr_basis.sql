-- =====================================================
-- Migration 028: Truy vết nguồn cấp CEFR (cefr_basis) — đợt CEFR GĐ1
-- =====================================================
-- Bối cảnh:
--   * Kiểm toán CEFR 2026-10-26 (CEFR-AUDIT-2026-10-26.md +
--     CEFR-GD0-KET-QUA.md): rổ "cấp chuẩn" cefr_suggested=false phình
--     7.803 → 21.724 từ vì 11.814 từ file sóng FVDP ghi gợi ý nhưng
--     manifest lượt suggested-apply cuối không phủ, nên ở production
--     vẫn mang false. GĐ1 đặt lại cờ cho đúng nhóm đó bằng script dữ
--     liệu qua service tạm (có backup dict_backup_20261026_cefr) —
--     KHÔNG backfill trong migration này.
--   * cefr_basis: truy vết NGUỒN của cấp CEFR cho từng từ, phục vụ
--     các đợt rà soát GĐ2/GĐ3 (lọc đúng đích theo nguồn thay vì đoán)
--     và hiển thị trung thực. Tập giá trị:
--       frame              — khung CEFR-J/Octanove (bộ gốc + direct frame)
--       evidence           — bằng chứng Pha Đo (evidence-apply 71 từ,
--                            Oxford-3000 exact, trần/dải PET/FCE/business)
--       efllex             — graded pool EFLLex/Octanove (direct)
--       family_inflection  — kế thừa từ lemma qua biến hình (word_forms)
--       family_derivation  — kế thừa qua phái sinh Kaikki/hậu tố hình thái
--       freq_default       — mặc định theo dải tần suất OpenSubtitles
--       llm_suggested      — AI gợi ý (lô expansion + 53 từ bộ gốc)
--       unknown            — không truy được nguồn ở đợt GĐ1
--     NULL = chưa điền (trạng thái trước đợt apply GĐ1). Việc điền
--     basis thuộc script dữ liệu của đợt GĐ1, không nằm trong
--     migration. Migration này KHÔNG đổi bất kỳ cefr_level nào và
--     KHÔNG đổi cefr_suggested của bất kỳ dòng nào.
--
-- Nguyên tắc an toàn (như 013/014/022/023/024):
--   * IDEMPOTENT TUYỆT ĐỐI: DO block kiểm tra bảng tồn tại +
--     ADD COLUMN IF NOT EXISTS; CHECK chỉ cộng khi chưa tồn tại —
--     runner chạy lại toàn bộ migration mỗi lần boot vẫn vô hại.
--   * CHỈ THÊM: không sửa/xoá cột hay dữ liệu hiện hữu.

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'word_definitions') THEN
    ALTER TABLE word_definitions ADD COLUMN IF NOT EXISTS cefr_basis VARCHAR(24);
    IF NOT EXISTS (
      SELECT FROM pg_constraint
       WHERE conrelid = 'public.word_definitions'::regclass
         AND conname = 'word_definitions_cefr_basis_check'
    ) THEN
      ALTER TABLE word_definitions
        ADD CONSTRAINT word_definitions_cefr_basis_check
        CHECK (cefr_basis IS NULL OR cefr_basis IN (
          'frame', 'evidence', 'efllex', 'family_inflection',
          'family_derivation', 'freq_default', 'llm_suggested', 'unknown'));
    END IF;
  END IF;
END $$;

/* Rollback SQL (tham khảo — 028 không tự chạy rollback):
ALTER TABLE word_definitions DROP CONSTRAINT IF EXISTS word_definitions_cefr_basis_check;
ALTER TABLE word_definitions DROP COLUMN IF EXISTS cefr_basis;
*/
