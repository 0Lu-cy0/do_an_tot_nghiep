/**
 * Streak route — tính năng streak luyện tập toàn cục
 * (thiết kế research_notes/streak-implementation/2026-11-20-design.md
 * mục 4). Base: /api/streak — MỌI endpoint bắt buộc đăng nhập
 * bằng tài khoản (requireAuth; token khách → 401, khách không
 * có streak). Logic nằm ở services/streak.ts (fold xác định).
 *
 *   GET  /api/streak              — trạng thái streak đầy đủ
 *   POST /api/streak/timezone     — báo múi giờ IANA của thiết bị
 *   POST /api/streak/celebrate    — ghi nhận đã ăn mừng cột mốc
 *   POST /api/streak/repair-seen  — ghi nhận đã thấy toast khôi phục
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/authMiddleware';
import {
  getStreakState,
  setStreakTimezone,
  celebrateStreakMilestone,
  markStreakRepairSeen,
} from '../services/streak';

const router = Router();

router.get('/', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const state = await getStreakState(req.accountId!);
    res.json(state);
  } catch (err: unknown) {
    console.error('[Streak Route] GET / error:', err);
    res
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể tải trạng thái streak' } });
  }
});

router.post('/timezone', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const timeZone = (req.body as { timezone?: unknown } | undefined)?.timezone;
    // Validate IANA: Intl ném RangeError với múi giờ không tồn tại.
    if (typeof timeZone !== 'string' || timeZone.length === 0 || timeZone.length > 64) {
      res
        .status(422)
        .json({ error: { code: 'VALIDATION_ERROR', message: 'Múi giờ không hợp lệ' } });
      return;
    }
    try {
      new Intl.DateTimeFormat(undefined, { timeZone });
    } catch {
      res
        .status(422)
        .json({ error: { code: 'VALIDATION_ERROR', message: 'Múi giờ không hợp lệ' } });
      return;
    }
    const result = await setStreakTimezone(req.accountId!, timeZone);
    res.json(result);
  } catch (err: unknown) {
    console.error('[Streak Route] POST /timezone error:', err);
    res
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lưu múi giờ' } });
  }
});

router.post('/celebrate', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const milestone = (req.body as { milestone?: unknown } | undefined)?.milestone;
    if (typeof milestone !== 'number' || !Number.isInteger(milestone) || milestone <= 0) {
      res
        .status(422)
        .json({ error: { code: 'VALIDATION_ERROR', message: 'Cột mốc không hợp lệ' } });
      return;
    }
    const result = await celebrateStreakMilestone(req.accountId!, milestone);
    res.json(result);
  } catch (err: unknown) {
    console.error('[Streak Route] POST /celebrate error:', err);
    res
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể ghi nhận ăn mừng' } });
  }
});

router.post('/repair-seen', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await markStreakRepairSeen(req.accountId!);
    res.json(result);
  } catch (err: unknown) {
    console.error('[Streak Route] POST /repair-seen error:', err);
    res
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể ghi nhận đã xem khôi phục' } });
  }
});

export default router;
