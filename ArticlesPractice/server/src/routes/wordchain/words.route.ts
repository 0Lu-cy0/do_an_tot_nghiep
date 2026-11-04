/**
 * Word Chain — Words route (Dictionary lookup)
 * GET /api/wordchain/words/lookup?word=xxx   — cache-first dictionary lookup (FR-09, FR-10, FR-11)
 */

import { Router, Request, Response } from 'express';
import { normalizeLookupToken } from './validation';
import { lookupWord, searchWordSuggestions, browseDictionaryWords, getRateLimitRetryAfterSeconds } from './dictionary';
import { optionalAuthenticateProfile } from '../../middleware/auth';

const router = Router();

// GET /words/lookup?word=running
// WC-07: rate limit gắn với danh tính thật khi đã đăng nhập — không
// tin ?userId= tự khai, X-Guest-Id không hiệu lực.
// Đợt Từ điển mở cho khách (user duyệt 2026-10-26): route chuyển sang
// optionalAuthenticateProfile — dữ liệu từ điển là dữ liệu CHUNG nên
// khách tra được; khách bị rate limit theo IP (guest:ip:...) với cùng
// trần 30/60s, vì lookup cache-miss có thể kích hoạt đường nạp từ mới
// (API ngoài + AI dịch) tốn chi phí. Mọi endpoint wordchain khác vẫn
// giữ authenticateProfile như cũ.
router.get('/lookup', optionalAuthenticateProfile, async (req: Request, res: Response) => {
  // WC-07: rate limit key = profile đã xác thực + IP; khách = IP thuần.
  // TUYỆT ĐỐI không dùng req.query.userId — client đổi giá trị là có "xô" mới.
  // Khai báo ngoài try để nhánh 429 dùng lại khi tính Retry-After.
  const rateLimitKey = req.profileId
    ? `profile:${req.profileId}:ip:${req.ip || 'unknown'}`
    : `guest:ip:${req.ip || 'unknown'}`;

  // Chuẩn hoá token RIÊNG cho tra từ (validateWord giữ nguyên luật
  // chặt cho các endpoint kiểm-tra-từ khác): token lấy thẳng từ văn
  // bản ("what's", "friends.", "lunch,") KHÔNG còn 422 oan mà thành
  // danh sách ứng viên tra lần lượt. 422 chỉ còn cho đầu vào thật sự
  // rỗng/không có ký tự chữ/quá dài (xem normalizeLookupToken).
  const norm = normalizeLookupToken(req.query.word);
  if (!norm.ok) {
    res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: norm.error } });
    return;
  }

  let lastError: unknown = null;
  for (const candidate of norm.candidates) {
    try {
      // Lookup (cache-first)
      const result = await lookupWord(candidate, rateLimitKey);

      res.json({
        word: result.word,
        phonetic: result.phonetic,
        audioUrl: result.audioUrl,
        // Hệ số cân bằng âm lượng của audioUrl (đợt cân bằng loudness
        // 2026-11-04) — cộng thêm cạnh audioUrl như các trường camelCase
        // gốc; client cũ bỏ qua vẫn chạy.
        audioGain: result.audioGain,
        definitions: result.definitions,
        cached: result.cached,
        // Trường bổ sung của bộ dữ liệu nạp sẵn (migration 014) — cộng thêm
        // thuần tuý, client cũ bỏ qua vẫn chạy. Hợp đồng đầy đủ:
        // dictionary-data/design/API-CONTRACT-FINAL.md
        cefr_level: result.cefrLevel,
        // CEFR GĐ1: cờ cấp ước lượng + truy vết nguồn cấp (cộng thêm
        // thuần tuý như các trường 014) để FE hiển thị trung thực.
        cefr_suggested: result.cefrSuggested,
        cefr_basis: result.cefrBasis,
        level_inherited: result.levelInherited,
        family_root: result.familyRoot,
        family: result.family,
        form_of: result.formOf,
        form_alternatives: result.formAlternatives,
        resolved_from: result.resolvedFrom,
        // P1-16 (Đợt 2): biến hình của từ đang xem — trước đợt này route
        // không trả trường này nên chips "Các dạng khác:" phía FE (vốn đọc
        // `forms` dạng string[]) chết lặng. Cộng thêm thuần tuý, client cũ
        // bỏ qua vẫn chạy. resolved_from/form_alternatives giữ nguyên dù
        // FE hiện chưa đọc (đã đối chiếu src/ — giữ để không phá hợp đồng,
        // dọn ở đợt hợp đồng riêng nếu cần).
        forms: result.forms,
      });
      return;
    } catch (err: any) {
      if (err.message === 'RATE_LIMITED') {
        // P2-14 (G9): 429 phải kèm Retry-After (giây tới khi cửa
        // sổ giới hạn của chính key này reset) để client backoff
        // có căn cứ thay vì thử lại mù.
        res.setHeader('Retry-After', String(getRateLimitRetryAfterSeconds(rateLimitKey)));
        res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Vui lòng thử lại sau' } });
        return;
      }

      // NOT_FOUND hoặc lỗi lạ khác (kể cả lỗi upstream lọt qua lớp hạ
      // cấp trong dictionary service): ghi nhận rồi thử ứng viên tiếp
      // theo — hết ứng viên mới kết luận "không tìm thấy". Endpoint
      // này KHÔNG còn trả 502: hộp thoại tra từ chỉ có nghĩa, hoặc
      // "chưa có nghĩa", hoặc 429.
      lastError = err;
    }
  }

  if (lastError && (lastError as Error).message !== 'NOT_FOUND') {
    console.error('[WordChain] GET /words/lookup error:', lastError);
  }
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy từ trong từ điển' } });
});

// GET /words/search?q=res   — gợi ý headword theo tiền tố cho trang
// Từ điển độc lập (2026-10-26). Đợt Từ điển mở cho khách: cùng mở
// như /lookup qua optionalAuthenticateProfile.
// Tiền tố không hợp lệ KHÔNG phải lỗi: trả danh sách rỗng (hộp gợi ý
// phía client gọi theo từng phím gõ). Chỉ đọc kho nội bộ, không gọi
// API ngoài, không qua rate limit của tra từ (mỗi lần gọi là 1 query
// theo index trên PK word, trần 10 dòng).
router.get('/search', optionalAuthenticateProfile, async (req: Request, res: Response) => {
  try {
    const suggestions = await searchWordSuggestions(req.query.q);
    res.json({
      suggestions: suggestions.map((s) => ({ word: s.word, cefr_level: s.cefrLevel })),
    });
  } catch (err) {
    console.error('[WordChain] GET /words/search error:', err);
    res.status(500).json({ error: { code: 'SEARCH_FAILED', message: 'Không tải được gợi ý từ' } });
  }
});

// GET /words/browse?level=A1&tag=ngsl-1&q=res&hasAudio=1&includeEstimated=1&limit=20&cursor=apply
// Duyệt từ điển theo cấp/thẻ/tiền tố/audio (DICTIONARY-BROWSE-DESIGN
// mục 3, 2026-10-28). Cùng chính sách mở cho khách như /search qua
// optionalAuthenticateProfile: chỉ đọc kho nội bộ, không gọi API
// ngoài, không áp rate-limit tra từ; bù lại limit kẹp ≤ 50 và
// facet/total được cache trong tiến trình ở tầng service.
// level/tag sai → 422 VALIDATION_ERROR; lỗi DB → 500 BROWSE_FAILED.
router.get('/browse', optionalAuthenticateProfile, async (req: Request, res: Response) => {
  try {
    const result = await browseDictionaryWords(req.query);
    res.json(result);
  } catch (err: any) {
    if (err?.statusCode === 422 || err?.code === 'VALIDATION_ERROR') {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: err.message } });
      return;
    }
    console.error('[WordChain] GET /words/browse error:', err);
    res.status(500).json({ error: { code: 'BROWSE_FAILED', message: 'Không tải được danh sách duyệt từ' } });
  }
});

export default router;
