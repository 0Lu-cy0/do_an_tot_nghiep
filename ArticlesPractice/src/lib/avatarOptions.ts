/**
 * Avatar options — danh sách emoji avatar dùng chung cho tài khoản và hồ sơ game.
 *
 * PHẢI khớp tuyệt đối với EMOJI_WHITELIST phía backend
 * (server/src/routes/wordchain/validation.ts): 29 emoji người dùng tự chọn
 * (giống bảng chọn trong wordchain/LoginScreen) + '👤' — avatar mặc định của
 * hệ thống (đăng ký khách tự động và tạo hồ sơ tài khoản đều dùng '👤').
 * Gửi avatar ngoài danh sách này sẽ bị server trả 422.
 */
export const AVATAR_OPTIONS: string[] = [
  '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😊',
  '😎', '🤓', '🥳', '😇', '🤗', '🐱', '🐶', '🐻', '🦊', '🐼',
  '🐨', '🐯', '🦁', '🐸', '🐵', '🐲', '🦄', '🐧', '🐰', '🐹',
  '👤',
];

/** Avatar mặc định khi user chưa tự chọn — khớp mặc định phía server. */
export const DEFAULT_AVATAR = '👤';
