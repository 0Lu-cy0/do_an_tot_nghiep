import type { TypingDisplayBaseColor } from '../types';

/**
 * ĐỢT 2 — RÀ SOÁT UI/UX (P9): mã hex của các màu chữ nền vùng gõ —
 * NGUỒN DUY NHẤT dùng chung cho TypingArea (áp màu khi render câu) và
 * SettingsSections (chấm màu swatch trong Cài đặt). Trước đây bộ hex
 * này khai trùng ở cả hai nơi, sửa một nơi dễ lệch nơi kia.
 *
 * CẢNH BÁO: key ('white' | 'warm' | 'silver' | 'ice') là giá trị đã
 * lưu theo tài khoản và giá trị hex là màu người dùng đang thấy —
 * TUYỆT ĐỐI không đổi key/nhãn/hex, chỉ đổi nơi định nghĩa.
 */
export const TYPING_BASE_COLOR_HEX: Record<TypingDisplayBaseColor, string> = {
  white: '#FFFFFF',
  warm: '#F3EDE4',
  silver: '#CBD5E1',
  ice: '#BAE6FD',
};
