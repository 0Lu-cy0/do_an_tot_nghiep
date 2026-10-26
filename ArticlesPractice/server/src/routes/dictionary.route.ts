/**
 * Dictionary — Lịch sử tra từ theo tài khoản (đợt "Từ điển mở cho
 * khách + lịch sử tra từ", 2026-10-26; service: services/
 * dictionaryHistory.ts, bảng: migration 034).
 *
 *   POST   /api/dictionary/history         — ghi 1 lượt tra thành công
 *   GET    /api/dictionary/history         — danh sách (?sort&limit)
 *   DELETE /api/dictionary/history         — xoá toàn bộ lịch sử
 *   POST   /api/dictionary/history/merge   — gộp lịch sử khách (local)
 *
 * Toàn bộ là DỮ LIỆU CÁ NHÂN nên đứng sau authenticateProfile —
 * khác hẳn hai đường ĐỌC dữ liệu từ điển chung (/api/wordchain/
 * words/lookup|search) đã mở cho khách qua optional-auth.
 */

import { Router, Request, Response } from 'express';
import { authenticateProfile } from '../middleware/auth';
import {
  recordHistoryItem,
  getHistoryList,
  clearHistoryFor,
  mergeHistoryItems,
} from '../services/dictionaryHistory';

const router = Router();

router.use(authenticateProfile);

router.post('/history', async (req: Request, res: Response) => {
  try {
    const result = await recordHistoryItem(req.profileId!, req.body);
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[Dictionary] POST /history error:', err);
    res.status(500).json({ error: { code: 'HISTORY_SAVE_FAILED', message: 'Không lưu được lịch sử tra từ' } });
  }
});

router.get('/history', async (req: Request, res: Response) => {
  try {
    const result = await getHistoryList(req.profileId!, {
      sort: req.query.sort,
      limit: req.query.limit,
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[Dictionary] GET /history error:', err);
    res.status(500).json({ error: { code: 'HISTORY_LOAD_FAILED', message: 'Không tải được lịch sử tra từ' } });
  }
});

router.delete('/history', async (req: Request, res: Response) => {
  try {
    const result = await clearHistoryFor(req.profileId!);
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[Dictionary] DELETE /history error:', err);
    res.status(500).json({ error: { code: 'HISTORY_CLEAR_FAILED', message: 'Không xoá được lịch sử tra từ' } });
  }
});

router.post('/history/merge', async (req: Request, res: Response) => {
  try {
    const result = await mergeHistoryItems(req.profileId!, req.body);
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[Dictionary] POST /history/merge error:', err);
    res.status(500).json({ error: { code: 'HISTORY_MERGE_FAILED', message: 'Không gộp được lịch sử tra từ' } });
  }
});

export default router;
