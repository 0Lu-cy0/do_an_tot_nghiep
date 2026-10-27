-- =====================================================
-- Migration 039: Tiến trình SONG SONG theo chế độ dấu câu
-- (B2 — chương trình Sửa cả cụm trước 7/11, 2026-10-27)
-- =====================================================
-- Bối cảnh:
--   * Migration 032 keyed article_progress theo
--     (profile_id, article_id): MỘT bản tiến trình cho mỗi
--     (tài khoản, bài), cột punctuation_mode chỉ ghi lại chế
--     độ của buổi đã lưu. Luật ghi ở tầng service so vị trí
--     thắng/thua KHÔNG xét mode → khi user đổi công tắc "Gõ
--     cả dấu câu" giữa chừng, bản của mode mới và bản của
--     mode cũ đạp lên nhau trên cùng một dòng: modal Học tiếp
--     hứa vị trí của mode này, engine mở buổi ở mode kia vứt
--     bản khôi phục (van an toàn PM-01) và tiến trình tụt —
--     vòng lặp tiến trình đã rà soát được ngày 2026-10-27.
--   * Quyết định của user (chương trình Sửa cả cụm, mục 0.4):
--     HAI TIẾN TRÌNH SONG SONG — mỗi mode (Tắt=false /
--     Bật=true) giữ một bản riêng cho mỗi (tài khoản, bài);
--     đổi công tắc không bao giờ chạm vào bản của mode kia.
--     Migration này hiện thực hoá bằng cách đưa
--     punctuation_mode VÀO khoá chính:
--       (profile_id, article_id) → (profile_id, article_id,
--       punctuation_mode).
--   * Hệ quả cho dòng cũ: dòng cũ mang theo đúng mode đã ghi
--     trong cột của nó — dòng sinh dưới chế độ mặc định Tắt
--     (gần như toàn bộ dữ liệu hiện hữu) tự thành tiến trình
--     mode Tắt, đúng quyết định "dòng cũ gán về mode Tắt";
--     dòng nào thật sự học ở mode Bật giữ ở mode Bật, là nhà
--     đúng sự thật duy nhất của nó. Không nhân đôi, không
--     xoá dòng nào.
--
-- Nguyên tắc an toàn (như 013–038):
--   * IDEMPOTENT TUYỆT ĐỐI: khối DO chỉ DROP/ADD khoá khi
--     khoá chính hiện tại CHƯA đúng bộ ba cột đích (so chuỗi
--     cột theo thứ tự qua pg_constraint/pg_attribute) —
--     runner chạy lại mỗi lần boot vẫn vô hại.
--   * KHÔNG VIẾT LẠI DỮ LIỆU: chỉ đổi ràng buộc khoá. Việc
--     ADD khoá mới không thể đụng độ trùng lặp: khoá cũ
--     (profile_id, article_id) đã đảm bảo mỗi cặp là duy
--     nhất, nên mở rộng thêm một cột không sinh bản sao.
--   * Tên ràng buộc khoá cũ lấy động từ pg_constraint (không
--     ghim cứng 'article_progress_pkey') để migration vẫn
--     đúng nếu môi trường nào đó đặt tên khác.

DO $$
DECLARE
  pk_name text;
  pk_cols text;
BEGIN
  -- Bảng chưa tồn tại (môi trường lạ/032 chưa chạy) → bỏ qua,
  -- 032 chạy trước 039 trong migrate.ts sẽ tạo bảng ở boot sau.
  IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'article_progress') THEN
    RETURN;
  END IF;

  -- Bộ cột của khoá chính hiện tại, theo đúng thứ tự khai báo.
  SELECT string_agg(a.attname, ',' ORDER BY k.ord)
    INTO pk_cols
    FROM pg_constraint c
    JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
   WHERE c.conrelid = 'article_progress'::regclass
     AND c.contype = 'p';

  -- Đã đúng khoá đích → không làm gì (idempotent).
  IF pk_cols IS NOT DISTINCT FROM 'profile_id,article_id,punctuation_mode' THEN
    RETURN;
  END IF;

  SELECT conname INTO pk_name
    FROM pg_constraint
   WHERE conrelid = 'article_progress'::regclass
     AND contype = 'p';

  IF pk_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE article_progress DROP CONSTRAINT %I', pk_name);
  END IF;

  ALTER TABLE article_progress
    ADD PRIMARY KEY (profile_id, article_id, punctuation_mode);
END $$;
