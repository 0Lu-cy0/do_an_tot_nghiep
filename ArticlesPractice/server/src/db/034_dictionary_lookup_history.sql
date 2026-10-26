-- =====================================================
-- Migration 034: Lịch sử tra từ điển theo tài khoản (2026-10-26)
-- =====================================================
-- Bối cảnh:
--   * Đợt "Từ điển mở cho khách + lịch sử tra từ" (user duyệt đề
--     xuất đầy đủ 2026-10-26): trang Từ điển thay khối giải thích/
--     gợi ý tĩnh bằng khối LỊCH SỬ TRA TỪ. Khách chưa đăng nhập lưu
--     lịch sử ở localStorage của trình duyệt; người dùng đã đăng
--     nhập lưu vào bảng này để đồng bộ mọi thiết bị, và lịch sử
--     khách trên máy được GỘP (merge) vào đây ở lần đăng nhập đầu
--     tiên còn lịch sử local.
--   * Một dòng MỖI (profile, từ): tra lặp cộng dồn lookup_count,
--     first_looked_at giữ mốc đầu tiên, last_looked_at là mốc gần
--     nhất — đủ vẽ hai kiểu sắp xếp của khối lịch sử (Gần đây /
--     Tra nhiều nhất) và dòng thời-gian-tương-đối phía FE.
--   * cefr_level/gloss là ẢNH CHỤP tại lần tra gần nhất (headword
--     chuẩn hoá thường) để danh sách vẽ được ngay không cần tra lại
--     từng từ; kho từ điển vẫn là nguồn sự thật khi mở thẻ từ.
--   * CHỈ ghi lượt tra THÀNH CÔNG từ trang Từ điển (phía FE là
--     trọng tài điểm ghi; server chỉ upsert theo payload hợp lệ).
--
-- Nguyên tắc an toàn (như 013–033):
--   * IDEMPOTENT TUYỆT ĐỐI: CREATE TABLE/INDEX IF NOT EXISTS.
--   * CHỈ THÊM: không sửa/xoá dữ liệu hay cột hiện hữu.
--   * KIỂU KHOÁ NGOẠI khớp bảng đích: profiles.id là TEXT.

CREATE TABLE IF NOT EXISTS dictionary_lookup_history (
  profile_id      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  word            TEXT NOT NULL,              -- headword đã chuẩn hoá thường phía service
  cefr_level      TEXT,                       -- ảnh chụp cấp CEFR tại lần tra gần nhất (NULL = chưa có cấp)
  gloss           TEXT,                       -- nghĩa rút gọn tại lần tra gần nhất (service kẹp 300 ký tự)
  lookup_count    INTEGER NOT NULL DEFAULT 1 CHECK (lookup_count >= 1),
  first_looked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_looked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, word)
);

-- Sắp xếp "Gần đây": last_looked_at giảm dần trong một profile.
CREATE INDEX IF NOT EXISTS idx_dict_lookup_history_recent
  ON dictionary_lookup_history (profile_id, last_looked_at DESC);

-- Sắp xếp "Tra nhiều nhất": count giảm dần, hoà thì gần nhất trước.
CREATE INDEX IF NOT EXISTS idx_dict_lookup_history_frequent
  ON dictionary_lookup_history (profile_id, lookup_count DESC, last_looked_at DESC);
