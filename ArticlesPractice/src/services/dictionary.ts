/**
 * Service tra từ — nguồn dữ liệu duy nhất cho WordLookup (Luyện tập)
 * và WordPopup (Word Chain): backend
 * GET /api/wordchain/words/lookup?word=<từ> (route gốc của WordPopup,
 * đã mở rộng thêm trường CEFR/gia đình từ/biến hình — xem
 * dictionary-data/design/API-CONTRACT-FINAL.md).
 *
 * Trước đây WordLookup gọi thẳng api.dictionaryapi.dev từ trình duyệt
 * (không nghĩa Việt, không CEFR/gia đình từ). Sau đợt nạp bộ dữ liệu
 * tự xây, frontend chỉ tra backend của dự án: từ thuộc bộ dữ liệu
 * được trả từ DB nội bộ, không phát request ra API ngoài
 * (TEST-PLAN: DICT-01, cổng "0 request ra api.dictionaryapi.dev").
 */

import type { WordLookupResult } from '../types';
import { normalizeLookupResponse, normalizeLookupToken } from '../utils/dictionaryLookup';

export type LookupOutcome =
  | { status: 'success'; result: WordLookupResult }
  | { status: 'notfound' }
  | { status: 'error'; message: string };

export async function lookupWord(word: string): Promise<LookupOutcome> {
  // Chuẩn hoá token bấm-từ-bài tại cửa ngõ dùng chung: cắt dấu câu
  // bao quanh ("friends." → "friends") để mọi nơi gọi đều hưởng.
  // Token không còn ký tự chữ nào (bấm trúng dấu câu) → trạng thái
  // "chưa có nghĩa" ngay, không tốn một vòng gọi API vô ích.
  const token = normalizeLookupToken(word);
  if (!token) {
    return { status: 'notfound' };
  }

  let res: Response;
  try {
    // Endpoint bắt buộc xác thực tài khoản (authenticateProfile qua
    // cookie JWT). credentials:'include' để gửi cookie như mọi lời gọi
    // API khác của app.
    res = await fetch(
      `/api/wordchain/words/lookup?word=${encodeURIComponent(token)}`,
      { credentials: 'include' },
    );
  } catch {
    return { status: 'error', message: 'Không thể kết nối' };
  }

  // 404 = chưa có nghĩa; 422 (token server không nhận dạng được từ)
  // cũng thuộc nhóm "không tra được từ này" — KHÔNG phải lỗi kết nối,
  // không được hiện nhãn lỗi hệ thống cho người dùng.
  if (res.status === 404 || res.status === 422) {
    return { status: 'notfound' };
  }
  if (res.status === 429) {
    return { status: 'error', message: 'Quá nhiều yêu cầu, thử lại sau' };
  }
  if (!res.ok) {
    return { status: 'error', message: 'Lỗi tra từ điển' };
  }

  try {
    const raw: unknown = await res.json();
    const result = normalizeLookupResponse(raw, token);
    if (!result) {
      return { status: 'notfound' };
    }
    return { status: 'success', result };
  } catch {
    return { status: 'error', message: 'Lỗi tra từ điển' };
  }
}
