/**
 * Gập dấu phụ (diacritic folding) — bản phía server, đợt vá 2026-11-16.
 *
 * Cùng thuật toán với helper phía client (src/utils/foldDiacritics.ts):
 * normalize('NFD') + xoá dấu kết hợp U+0300–U+036F + bảng tay cho các
 * chữ không phân rã NFD (æ→ae, œ→oe, ø→o, ß→ss, đ→d, ł→l, ð→d, þ→th…).
 *
 * Nguyên tắc áp dụng trong game Nối Từ: từ HIỂN THỊ (chuỗi, hạt giống,
 * dữ liệu từ điển) giữ nguyên dạng gốc; mọi phép SO SÁNH/VỆ SINH khi
 * nộp từ đều gập về chữ gốc — người chơi gõ "café" hay "cafe" đều là
 * cùng một nước đi "cafe", và chữ yêu cầu sau một từ kết thúc bằng ký
 * tự có dấu ("café") là chữ đã gập ("e") chứ không phải "é" (không từ
 * nào bắt đầu bằng "é" — trước đây ván tắc hẳn ở đây).
 */

const SPECIAL_FOLDS: Record<string, string> = {
  'æ': 'ae', 'Æ': 'Ae',
  'œ': 'oe', 'Œ': 'Oe',
  'ø': 'o', 'Ø': 'O',
  'ß': 'ss',
  'đ': 'd', 'Đ': 'D',
  'ł': 'l', 'Ł': 'L',
  'ð': 'd', 'Ð': 'D',
  'þ': 'th', 'Þ': 'Th',
  'ħ': 'h', 'Ħ': 'H',
  'ı': 'i',
};

const SPECIAL_CHARS = /[æÆœŒøØßđĐłŁðÐþÞħĦı]/g;
const COMBINING_MARKS = /[\u0300-\u036f]/g;

/** Gập dấu phụ của một chuỗi, giữ nguyên hoa/thường. "Café" → "Cafe". */
export function foldDiacritics(text: string): string {
  return text
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(SPECIAL_CHARS, (ch) => SPECIAL_FOLDS[ch] ?? ch);
}
