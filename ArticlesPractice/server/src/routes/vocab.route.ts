/**
 * Vocab route — TT-01 (học từ vựng) + TT-05 (tra–ôn liền mạch).
 * Base: /api/vocab — mọi endpoint qua authenticateProfile (chính sách
 * khách mức chặt: tính năng yêu cầu tài khoản), danh tính chỉ lấy từ
 * token phía server (req.profileId), không nhận profileId từ client.
 *
 *   GET  /api/vocab/settings                          — cấu hình học (3.2)
 *   PUT  /api/vocab/settings                          — cập nhật cấu hình (3.2)
 *   POST /api/vocab/lookups                           — ghi vết tra cứu (3.6)
 *   GET  /api/vocab/today                             — tóm tắt hôm nay (3.3)
 *   GET  /api/vocab/stats                             — thói quen học (đợt 3)
 *   POST /api/vocab/sessions                          — tạo/trả phiên mở (3.4)
 *   GET  /api/vocab/sessions/:id                      — lấy lại phiên (3.4)
 *   POST /api/vocab/sessions/:id/items/:itemId/result — nộp kết quả (3.5)
 *   POST /api/vocab/sessions/:id/complete             — chốt phiên (3.5)
 *   POST /api/vocab/sessions/:id/abandon              — bỏ phiên (3.5)
 *   GET  /api/vocab/words?book=...                    — các sổ từ (3.7)
 *   POST /api/vocab/words/:word/favorite              — Lưu/bỏ lưu (3.7)
 *   GET  /api/vocab/words/:word/favorite              — Đọc trạng thái Lưu (chỉ đọc; vá trạng thái nút Lưu từ điển, 2026-10-26)
 *   POST /api/vocab/words/:word/mastered              — Đã thuộc/bỏ thuộc (3.7)
 *   POST /api/vocab/words/:word/enqueue               — vào hàng đợi ôn (3.7)
 *   GET  /api/vocab/progress                          — bản đồ tiến độ theo cấp (3.7, đợt 4)
 *   GET  /api/vocab/tags                              — danh mục thẻ kỳ thi/học thuật + số từ (đợt lớp thẻ)
 * Logic nằm ở services/vocab.ts + services/vocabSessions.ts + services/wordTags.ts (trả
 * { status, body } như tiền lệ wordchainMatches); route chỉ chuyển tiếp.
 */

import { Router, Request, Response } from 'express';
import { authenticateProfile } from '../middleware/auth';
import {
  getSettings,
  updateSettings,
  recordLookup,
  setFavorite,
  getFavoriteStatus,
  setMastered,
  enqueueWord,
} from '../services/vocab';
import {
  getToday,
  getStats,
  getProgress,
  createSession,
  getSession,
  submitItemResult,
  completeSession,
  abandonSession,
  listWords,
} from '../services/vocabSessions';
import { getTags } from '../services/wordTags';
import { recordStreakActivity } from '../services/streak';

const router = Router();

router.get('/today', authenticateProfile, async (req: Request, res: Response) => {
  const result = await getToday(req.profileId!);
  res.status(result.status).json(result.body);
});

router.get('/stats', authenticateProfile, async (req: Request, res: Response) => {
  const result = await getStats(req.profileId!);
  res.status(result.status).json(result.body);
});

router.get('/progress', authenticateProfile, async (req: Request, res: Response) => {
  const result = await getProgress(req.profileId!);
  res.status(result.status).json(result.body);
});

router.get('/tags', authenticateProfile, async (req: Request, res: Response) => {
  const result = await getTags();
  res.status(result.status).json(result.body);
});

router.get('/settings', authenticateProfile, async (req: Request, res: Response) => {
  const result = await getSettings(req.profileId!);
  res.status(result.status).json(result.body);
});

router.put('/settings', authenticateProfile, async (req: Request, res: Response) => {
  const result = await updateSettings(req.profileId!, req.body);
  res.status(result.status).json(result.body);
});

router.post('/lookups', authenticateProfile, async (req: Request, res: Response) => {
  const result = await recordLookup(req.profileId!, req.body);
  res.status(result.status).json(result.body);
});

router.post('/sessions', authenticateProfile, async (req: Request, res: Response) => {
  const result = await createSession(req.profileId!, req.body);
  res.status(result.status).json(result.body);
});

router.get('/sessions/:id', authenticateProfile, async (req: Request, res: Response) => {
  const result = await getSession(req.profileId!, req.params.id as string);
  res.status(result.status).json(result.body);
});

router.post(
  '/sessions/:id/items/:itemId/result',
  authenticateProfile,
  async (req: Request, res: Response) => {
    const result = await submitItemResult(req.profileId!, req.params.id as string, req.params.itemId as string, req.body);
    res.status(result.status).json(result.body);
  }
);

router.post('/sessions/:id/complete', authenticateProfile, async (req: Request, res: Response) => {
  const result = await completeSession(req.profileId!, req.params.id as string);
  // Streak (050): phiên chốt thành công = một đơn vị Học từ.
  // complete vốn idempotent (phiên đã completed gọi lại vẫn 200)
  // và streak chống trùng theo (user, kind, session id) nên gọi
  // lặp vô hại. Hàm ghi nuốt lỗi — không hỏng luồng chốt phiên.
  if (result.status === 200 && req.accountId) {
    await recordStreakActivity(req.accountId, 'vocab', req.params.id as string);
  }
  res.status(result.status).json(result.body);
});

router.post('/sessions/:id/abandon', authenticateProfile, async (req: Request, res: Response) => {
  const result = await abandonSession(req.profileId!, req.params.id as string);
  res.status(result.status).json(result.body);
});

router.get('/words', authenticateProfile, async (req: Request, res: Response) => {
  const result = await listWords(req.profileId!, req.query as Record<string, unknown>);
  res.status(result.status).json(result.body);
});

router.get('/words/:word/favorite', authenticateProfile, async (req: Request, res: Response) => {
  const result = await getFavoriteStatus(req.profileId!, req.params.word as string);
  res.status(result.status).json(result.body);
});

router.post('/words/:word/favorite', authenticateProfile, async (req: Request, res: Response) => {
  const result = await setFavorite(req.profileId!, req.params.word as string, req.body);
  res.status(result.status).json(result.body);
});

router.post('/words/:word/mastered', authenticateProfile, async (req: Request, res: Response) => {
  const result = await setMastered(req.profileId!, req.params.word as string, req.body);
  res.status(result.status).json(result.body);
});

router.post('/words/:word/enqueue', authenticateProfile, async (req: Request, res: Response) => {
  const result = await enqueueWord(req.profileId!, req.params.word as string);
  res.status(result.status).json(result.body);
});

export default router;
