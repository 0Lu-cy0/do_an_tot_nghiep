/**
 * Word Chain — Words route (Dictionary lookup)
 * GET /api/wordchain/words/lookup?word=xxx   — cache-first dictionary lookup (FR-09, FR-10, FR-11)
 */

import { Router, Request, Response } from 'express';
import { validateWord, sanitizeWord } from './validation';
import { lookupWord, getRateLimitRetryAfterSeconds } from './dictionary';
import { authenticateProfile } from '../../middleware/auth';

const router = Router();

// GET /words/lookup?word=running
// WC-07 + siết quyền khách mức chặt: bắt buộc JWT tài khoản qua
// authenticateProfile để rate limit gắn với danh tính thật — khách và
// X-Guest-Id không còn hiệu lực, không tin ?userId= tự khai.
router.get('/lookup', authenticateProfile, async (req: Request, res: Response) => {
  // WC-07: rate limit key = profile đã xác thực + IP.
  // TUYỆT ĐỐI không dùng req.query.userId — client đổi giá trị là có "xô" mới.
  // Khai báo ngoài try để nhánh catch (429) dùng lại khi tính Retry-After.
  const rateLimitKey = `profile:${req.profileId}:ip:${req.ip || 'unknown'}`;

  try {
    const rawWord = req.query.word as string;

    // Validate word format
    const wordResult = validateWord(rawWord);
    if (!wordResult.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: wordResult.error } });
      return;
    }

    // Sanitize: lowercase, no lemmatization (FR-10)
    const word = sanitizeWord(rawWord);

    // Lookup (cache-first)
    const result = await lookupWord(word, rateLimitKey);

    res.json({
      word: result.word,
      phonetic: result.phonetic,
      audioUrl: result.audioUrl,
      definitions: result.definitions,
      cached: result.cached,
      // Trường bổ sung của bộ dữ liệu nạp sẵn (migration 014) — cộng thêm
      // thuần tuý, client cũ bỏ qua vẫn chạy. Hợp đồng đầy đủ:
      // dictionary-data/design/API-CONTRACT-FINAL.md
      cefr_level: result.cefrLevel,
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
  } catch (err: any) {
    if (err.message === 'RATE_LIMITED') {
      // P2-14 (G9): 429 phải kèm Retry-After (giây tới khi cửa
      // sổ giới hạn của chính key này reset) để client backoff
      // có căn cứ thay vì thử lại mù.
      res.setHeader('Retry-After', String(getRateLimitRetryAfterSeconds(rateLimitKey)));
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Vui lòng thử lại sau' } });
      return;
    }

    if (err.message === 'NOT_FOUND') {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy từ trong từ điển' } });
      return;
    }

    console.error('[WordChain] GET /words/lookup error:', err);
    res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: 'Lỗi tra từ điển, vui lòng thử lại' } });
  }
});

export default router;
