/**
 * Word Chain — Danh sách loại trừ khỏi bảng xếp hạng công khai (B4b).
 *
 * Nguồn gốc: danh sách này được lập trong checkpoint chương trình
 * "Sửa cả cụm trước 7/11" — xem SUA-CA-CUM-CHECKPOINT.md tại hồ sơ dự án
 * (~/workspace/articles-practice-viet-hoa/SUA-CA-CUM-CHECKPOINT.md), mục B4b
 * (Đợt 2). Đây là các tài khoản/hồ sơ kiểm thử do agent tạo trong quá trình
 * kiểm chứng live, KHÔNG phải người dùng thật.
 *
 * Nguyên tắc: đây CHỈ là bộ lọc HIỂN TRUY VẤN của GET /api/wordchain/leaderboard
 * (leaderboard.route.ts) — dữ liệu gốc trong DB không bị sửa/xoá. Muốn thêm
 * một tài khoản kiểm thử mới vào danh sách, cập nhật checkpoint trước rồi
 * mới thêm vào đây.
 *
 * So khớp email: không phân biệt hoa thường (route dùng LOWER(accounts.email);
 * accounts.email vốn là CITEXT nên bản thân cột cũng đã không phân biệt,
 * LOWER chỉ để hợp đồng lọc rõ ràng ở tầng truy vấn).
 */

/** Email tài khoản kiểm thử (khớp qua profiles.account_id → accounts.email). */
export const LEADERBOARD_EXCLUDED_EMAILS: readonly string[] = [
  'browser-demo-2310@example.com',
  'tagdemo-2410@example.com',
  'rpverify-2510@example.com',
  'exp-gd6-2610@example.com',
  'exp-vocab-2610@example.com',
  'tw2-2610@example.com',
  'exp-quizcap-2610@example.com',
  'guestclaim-2610@example.com',
  'guestperf-2610@example.com',
  'dot1-b2-2710@example.com',
  'dot2-p2-2710@example.com',
];

/**
 * Profile ID kiểm thử cụ thể (đã quan sát trên bảng live, là fixture kiểm
 * chứng do agent tạo — một số hồ sơ không gắn tài khoản nên không bắt được
 * bằng email).
 */
export const LEADERBOARD_EXCLUDED_PROFILE_IDS: readonly string[] = [
  '60c564b8-6ba4-4a07-81cb-c45b55fd9690',
  'f7724fde-90a6-4843-8c30-8cd7e41ebaa8',
  '569ceae5-382e-4a7a-b624-86274be2eb0d',
  'f970b81d-5e49-4302-abc8-da9ff7064678',
  '04e0d906-f859-4abe-b3ad-0553d1bbd798',
  '5106fc4e-477e-41f1-b5cc-40b5006a5956',
  '80f95c2e-7d82-4887-882b-c4230958a927',
  '8d232d6b-f99a-4005-a9e5-8806a987a32c',
];
