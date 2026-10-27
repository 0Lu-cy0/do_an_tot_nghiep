/**
 * Tên hiển thị NGẪU NHIÊN cho tài khoản mới — đợt Đăng nhập Google
 * + Tên ngẫu nhiên (2026-10-27, GOOGLE-AUTH-DESIGN mục 1).
 *
 * Mọi đường tạo TÀI KHOẢN mới (đăng ký email + đăng nhập Google
 * lần đầu) đều được cấp tên phía server theo mẫu:
 *   <Từ tiếng Anh thân thiện> + <đúng 4 chữ số>
 * ví dụ `Sunny4821`.
 *
 * Quyết định định dạng (chốt trong code này):
 * - 4 chữ số thuộc khoảng 1000–9999 (KHÔNG đệm 0, không có số 0
 *   ở đầu) — chọn một trong hai phương án thiết kế cho phép để
 *   tên luôn trông như một "số hiệu" tự nhiên.
 * - Từ vựng: một từ, chữ cái Latin, viết hoa chữ đầu, ≤ 12 ký tự
 *   → tổng độ dài tên ≤ 16 ký tự, luôn nằm trong giới hạn
 *   validateDisplayName hiện hành (2–20 ký tự, xem
 *   auth/validators.ts — CODE là nguồn sự thật, không phải con
 *   số ≤30 nhắc trong bản thiết kế ban đầu).
 * - Ngẫu nhiên bằng node:crypto (randomInt) — KHÔNG dùng
 *   Math.random cho định danh hiển thị phía server.
 *
 * Tên KHÔNG bắt buộc duy nhất (không có UNIQUE constraint trên
 * accounts.display_name): generateUniqueRandomDisplayName chỉ
 * GIẢM khả năng trùng bằng vài lần thử lại; hết lượt vẫn trả
 * ứng viên cuối cùng thay vì làm hỏng luồng đăng ký.
 */

import { randomInt } from 'node:crypto';

/**
 * Danh sách từ thân thiện tuyển sẵn (~100 từ): tích cực/trung
 * tính, không nhạy cảm, một từ Latin, viết hoa chữ đầu, ≤12 ký tự.
 */
export const FRIENDLY_WORDS: readonly string[] = [
  'Sunny', 'Happy', 'Clever', 'Gentle', 'Brave', 'Lucky', 'Merry', 'Cozy',
  'Bright', 'Cheerful', 'Joyful', 'Playful', 'Lovely', 'Sweet', 'Warm', 'Kind',
  'Calm', 'Swift', 'Bold', 'Wise', 'Noble', 'Loyal', 'Honest', 'Patient',
  'Curious', 'Eager', 'Friendly', 'Peaceful', 'Graceful', 'Radiant', 'Vibrant', 'Serene',
  'Blissful', 'Charming', 'Daring', 'Fearless', 'Jolly', 'Lively', 'Mellow', 'Nimble',
  'Polite', 'Quaint', 'Robust', 'Spry', 'Tender', 'Upbeat', 'Vivid', 'Winsome',
  'Youthful', 'Zealous', 'Agile', 'Breezy', 'Bubbly', 'Chirpy', 'Dainty', 'Earnest',
  'Fluffy', 'Glad', 'Hearty', 'Jaunty', 'Keen', 'Lush', 'Mirthful', 'Nobleheart',
  'Optimist', 'Peppy', 'Quiet', 'Rosy', 'Snappy', 'Thrifty', 'Uplifted', 'Velvet',
  'Whimsical', 'Yearning', 'Zesty', 'Amber', 'Bouncy', 'Coral', 'Dreamy', 'Ember',
  'Fable', 'Golden', 'Harbor', 'Ivory', 'Jazzy', 'Kindred', 'Lilac', 'Meadow',
  'Nectar', 'Ocean', 'Pearl', 'Quill', 'River', 'Solar', 'Topaz', 'Umber',
  'Vale', 'Willow', 'Xenial', 'Yonder', 'Zephyr', 'Astute', 'Benign', 'Candor',
];

/**
 * Sinh một tên hiển thị ngẫu nhiên đúng mẫu /^[A-Z][a-z]+\d{4}$/,
 * tổng độ dài ≤ 20 ký tự (thực tế ≤ 16 với danh sách từ hiện tại).
 */
export function generateRandomDisplayName(): string {
  const word = FRIENDLY_WORDS[randomInt(0, FRIENDLY_WORDS.length)];
  // 1000–9999: đúng 4 chữ số, không đệm 0 (xem ghi chú đầu file).
  const digits = randomInt(1000, 10000);
  return `${word}${digits}`;
}

/**
 * Sinh tên ngẫu nhiên và thử tránh trùng với tên đang có.
 *
 * - `exists` là hàm kiểm tra do caller cung cấp (thường là một
 *   SELECT lên accounts.display_name).
 * - Thử tối đa `maxAttempts` ứng viên; trả ứng viên đầu tiên mà
 *   `exists` báo không trùng.
 * - Hết lượt mà vẫn trùng: TRẢ ỨNG VIÊN CUỐI CÙNG — tên hiển thị
 *   KHÔNG bắt buộc duy nhất (chỉ giảm trùng), không được phép làm
 *   đăng ký/đăng nhập Google thất bại chỉ vì trùng tên.
 */
export async function generateUniqueRandomDisplayName(
  exists: (name: string) => Promise<boolean>,
  maxAttempts = 8
): Promise<string> {
  const attempts = Math.max(1, maxAttempts);
  let candidate = generateRandomDisplayName();
  for (let i = 0; i < attempts; i++) {
    candidate = generateRandomDisplayName();
    // eslint-disable-next-line no-await-in-loop
    if (!(await exists(candidate))) {
      return candidate;
    }
  }
  return candidate;
}
