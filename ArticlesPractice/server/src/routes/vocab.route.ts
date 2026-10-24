/**
 * Vocab route — TT-01 (học từ vựng) + TT-05 (tra–ôn liền mạch), Đợt 1.
 * Base: /api/vocab — mọi endpoint qua authenticateProfile (chính sách
 * khách mức chặt: tính năng yêu cầu tài khoản), danh tính chỉ lấy từ
 * token phía server (req.profileId), không nhận profileId từ client.
 *
 * Đợt 1 chỉ cài thật:
 *   GET  /api/vocab/settings                 — cấu hình học (3.2)
 *   PUT  /api/vocab/settings                 — cập nhật cấu hình (3.2)
 *   POST /api/vocab/lookups                  — ghi vết tra cứu (3.6)
 *   POST /api/vocab/words/:word/favorite     — Lưu/bỏ lưu từ (3.7)
 * today/sessions/words-list/progress là Đợt 2 — chưa có ở đây.
 * Logic nằm ở services/vocab.ts (trả { status, body } như tiền lệ
 * wordchainMatches); route chỉ chuyển tiếp.
 */

import { Router, Request, Response } from 'express';
import { authenticateProfile } from '../middleware/auth';
import { getSettings, updateSettings, recordLookup, setFavorite } from '../services/vocab';

const router = Router();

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

router.post('/words/:word/favorite', authenticateProfile, async (req: Request, res: Response) => {
  const result = await setFavorite(req.profileId!, req.params.word, req.body);
  res.status(result.status).json(result.body);
});

export default router;
