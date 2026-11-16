/**
 * Gập dấu phụ (diacritic folding) — đợt vá 2026-11-16.
 *
 * Bối cảnh: các từ tiếng Anh vay mượn giữ dấu phụ trong mặt chữ
 * (café, naïve, résumé, façade…) xuất hiện trong bài luyện và trong
 * từ điển, nhưng người học gõ trên bàn phím thường không có dấu —
 * gõ "cafe" cho "café" là cách gõ ĐÚNG được chấp nhận. Mọi phép
 * SO SÁNH khi gõ/chấm vì thế đều đi qua phép gập này: hai ký tự
 * được coi là khớp khi dạng đã gập (hạ thường) của chúng bằng nhau.
 * Mặt chữ hiển thị LUÔN giữ nguyên dạng gốc — helper này chỉ phục
 * vụ so sánh, không bao giờ dùng để ghi đè dữ liệu hiển thị.
 *
 * Cách gập: normalize('NFD') tách chữ có dấu thành chữ gốc + dấu
 * kết hợp (U+0300–U+036F) rồi xoá phần dấu; các chữ KHÔNG phân rã
 * bằng NFD (æ, œ, ø, ß, đ, ł, ð, þ…) đi qua bảng tay dưới đây.
 * Nhờ NFD, tiếng Việt cũng gập trọn: ơ/ư/â/ê/ô đều phân rã về
 * o/u/a/e/o + dấu kết hợp, riêng đ nằm trong bảng tay.
 */

/** Các chữ không phân rã bằng NFD → dạng gập (giữ nguyên hoa/thường tương đối). */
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

/**
 * Gập dấu phụ của một chuỗi, GIỮ nguyên hoa/thường và mọi ký tự
 * không phải chữ có dấu. Vd: "Café" → "Cafe", "résumé" → "resume",
 * "chào" → "chao". Chuỗi rỗng/dấu kết hợp đơn độc gập thành "".
 */
export function foldDiacritics(text: string): string {
  return text
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(SPECIAL_CHARS, (ch) => SPECIAL_FOLDS[ch] ?? ch);
}

/**
 * So khớp HAI KÝ TỰ theo luật gập dấu + không phân biệt hoa/thường
 * — phép so sánh chuẩn của engine gõ và các lớp hiển thị trạng thái
 * gõ: "e" khớp "é"/"É", "c" khớp "ç", "d" khớp "đ".
 */
export function foldedCharsEqual(a: string, b: string): boolean {
  if (a === b) return true;
  return foldDiacritics(a).toLowerCase() === foldDiacritics(b).toLowerCase();
}
