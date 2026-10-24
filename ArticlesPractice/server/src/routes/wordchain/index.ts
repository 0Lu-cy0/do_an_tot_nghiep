/**
 * Word Chain — Main router
 * Mounts all sub-routes under /api/wordchain/*
 * Spec: Section 7.1
 */

import { Router, type Request, type Response } from 'express';
import usersRoute from './users.route';
import leaderboardRoute from './leaderboard.route';
import wordsRoute from './words.route';
import { authenticateProfile } from '../../middleware/auth';
import { getGradedPool, ensureGradedPoolLoading } from '../../game/gradedPool';

const router = Router();

router.use('/users', usersRoute);
router.use('/leaderboard', leaderboardRoute);
// P1-17: lịch sử đấu chỉ còn MỘT nguồn — bản nhúng trong GET /users/me và
// GET /users/:id. Endpoint GET /matches/history đã gỡ (không còn nơi gọi).
router.use('/words', wordsRoute);

// Pha 0 game theo cấp: kiểm chứng pool CEFR khi phát hành — số đếm luỹ
// tiến từng cấp (lemma / tổng gồm forms / bị loại vì x / chơi được) đối
// chiếu phụ lục bản thiết kế. Pool chưa nạp xong → 503 POOL_NOT_READY
// và kích hoạt nạp lại; không để lộ nội dung pool ra ngoài.
router.get('/pool-info', authenticateProfile, (_req: Request, res: Response) => {
  const data = getGradedPool();
  if (!data) {
    void ensureGradedPoolLoading();
    res.status(503).json({
      error: {
        code: 'POOL_NOT_READY',
        message: 'Pool từ vựng theo cấp đang được nạp — thử lại sau ít giây',
      },
    });
    return;
  }
  res.json({ ready: true, levels: data.levelStats });
});

export default router;
