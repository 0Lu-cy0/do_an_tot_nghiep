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
  // Tài khoản kiểm chứng riêng của B4b: tạo để kiểm chứng sống trường
  // `me` cho người gọi KHÔNG bị lọc (hạng khớp tập hiển thị), kiểm chứng
  // xong đưa vào danh sách như mọi tài khoản kiểm thử khác.
  'dot2-me-2710@example.com',
  // Bổ sung Đợt 4 (27/10): tài khoản kiểm chứng của Đợt 3 sót ngoài danh
  // sách (đang hiển thị công khai trên BXH) và tài khoản reality-check
  // của chính Đợt 4 — quan sát trên bảng live, ghi ở checkpoint Đợt 4.
  'dot3-verify-2710@example.com',
  'dot4-check-2710@example.com',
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
  // Lượt 2 (27/10, sau khi lượt 1 live): lớp fixture kiểm chứng thứ hai
  // nổi lên top 20 khi lớp đầu bị lọc — vẫn là hồ sơ do agent tạo trong
  // các đợt kiểm chứng trước (E2E*, RevokeProbe, Kiểm Tra PGSSL, W2/W7
  // Check, các tài khoản *Test* của đợt audit game). ID cụ thể quan sát
  // trên bảng live, ghi trong checkpoint mục B4b.
  '3ba632d0-7e5a-4608-86c8-1336fe5042cd',
  'b5cc8738-3527-4565-a540-bc2c74155f8d',
  'eca33a6f-ed78-4dbe-a713-469a36f8741e',
  'ff87b6b3-65f0-47ce-af63-5278581af80d',
  'bda8f317-3d4e-415e-867e-9997fc320526',
  'eb733de6-6400-4c9c-b466-e91e220dacad',
  '845a5f4d-1b3a-4dc0-8863-76c2691976e5',
  'cc5b6391-b9ba-4233-9263-f60e092c3f66',
  '5126863a-4792-4113-88be-93eb7eb2e657',
  '6c589c02-d81c-4bc0-b2b8-d34a46e7c21c',
  'bb1efb31-ca96-4845-97a6-938dd71e3b9b',
  'fb1595dd-5445-433c-8b60-f2d5bd232f3a',
  '0df83ecd-9fb4-40b9-8078-c158b55d5c35',
  'd28ad399-32a6-4c2a-bf34-cf8816821f65',
  '9db93ae4-f739-4daf-bd72-ffc884b8a1c3',
  '32bb898c-cec3-4938-9c0a-aeb0aa80dfd0',
  '64b35ebf-779c-4bfe-b405-811aa0b51a22',
  // Lượt 3 (27/10): lớp fixture của các đợt audit game 25/10 (Joiner*/
  // Clean*/Private*/LifelineLimit25/RankedFollow25) nổi lên sau lượt 2.
  // Cùng quy tắc: ID cụ thể quan sát trên bảng live, ghi ở checkpoint.
  '1fbbc920-1a9f-4eb5-868d-1d082dbf6918',
  'f1bbd955-665a-4e91-a0d6-72b236624f84',
  'ad7aca27-4b30-414f-b844-729180ed8aac',
  'e3845e3e-f8b9-4566-8f54-9df4aade7b99',
  'c7195ee9-f047-46da-94e1-ab0fd8871edc',
  'a324af1f-b3eb-4785-8b56-0bfee3043122',
  '66b1a875-9c6e-467d-b15d-ddd262d2b0b7',
  'fc630895-a7a1-40f4-a4d3-4126ff992717',
  '8c24cdc2-f222-4dd2-aa4b-80a2bd6356d5',
  '9e58206a-07da-416b-b5a4-25e3b2399b5b',
  'f071dd61-62c1-4799-9480-e4f1ef907fa0',
  '4222c6a0-e262-4778-bba3-aaa93db46905',
  'a1b75508-209b-4843-99ca-93cd87fa3e1d',
  '702ea1ec-7cba-41f0-971a-5fafca0d1b4a',
  'aec9c30b-c367-44a6-bf26-e6a7f253c584',
  'f17507f1-f1f2-4bf3-aa94-c34430aaf43c',
  '85d30c51-de0d-4f82-adb5-6bf579226f81',
  // Lượt 4 (27/10): phần fixture còn lại của toàn bộ tập hiển thị sau
  // lượt 3 (PrivateWinJ2 + các hồ sơ Exp*/Visual của các đợt trải
  // nghiệm) — sau lượt này tập hiển thị chỉ còn hồ sơ người dùng thật
  // và hai hồ sơ không có bằng chứng là kiểm thử (giữ hiển thị).
  '7c23ccbd-bd02-476c-9dd9-e5bd67f36527',
  'e8dca4e8-6bfb-4701-b83f-88cefd0fb7cc',
  'd7764fb5-d960-4ea1-b78f-f86d8a4fd823',
  '6653f6bc-c284-4533-a4a7-ddd7431e76b5',
  '6c66aa69-14ef-4c80-9791-2b1585fd2137',
  '61bab5be-ab09-4bee-a6a5-16ba9bd9fbf6',
];
