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
import { normalizeLookupResponse } from '../utils/dictionaryLookup';

export type LookupOutcome =
  | { status: 'success'; result: WordLookupResult }
  | { status: 'notfound' }
  | { status: 'error'; message: string };

export async function lookupWord(word: string): Promise<LookupOutcome> {
  let res: Response;
  try {
    // Endpoint bắt buộc authenticateProfile (cookie JWT / Bearer /
    // X-Guest-Id). credentials:'include' để gửi cookie như mọi lời gọi
    // API khác của app; X-Guest-Id theo đúng mẫu apiGet của
    // wordChainStore cho người chơi khách chưa có cookie.
    const headers: Record<string, string> = {};
    try {
      const guestId = localStorage.getItem('app:guestId');
      if (guestId) headers['X-Guest-Id'] = guestId;
    } catch {
      // Không có localStorage (môi trường test) — bỏ qua, cookie vẫn gửi.
    }
    res = await fetch(
      `/api/wordchain/words/lookup?word=${encodeURIComponent(word)}`,
      { credentials: 'include', headers },
    );
  } catch {
    return { status: 'error', message: 'Không thể kết nối' };
  }

  if (res.status === 404) {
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
    const result = normalizeLookupResponse(raw, word);
    if (!result) {
      return { status: 'notfound' };
    }
    return { status: 'success', result };
  } catch {
    return { status: 'error', message: 'Lỗi tra từ điển' };
  }
}
