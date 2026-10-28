/**
 * Word Chain — Main router
 * Mounts all sub-routes under /api/wordchain/*
 * Spec: Section 7.1
 */

import { Router, type Request, type Response } from 'express';
import usersRoute from './users.route';
import leaderboardRoute from './leaderboard.route';
import wordsRoute from './words.route';
import dailyRoute from './daily.route';
import { authenticateProfile } from '../../middleware/auth';
import { getGradedPool, ensureGradedPoolLoading } from '../../game/gradedPool';

const router = Router();

router.use('/users', usersRoute);
router.use('/leaderboard', leaderboardRoute);
// P1-17: lịch sử đấu chỉ còn MỘT nguồn — bản nhúng trong GET /users/me và
// GET /users/:id. Endpoint GET /matches/history đã gỡ (không còn nơi gọi).
router.use('/words', wordsRoute);
// Đợt 2 Daily Chain + thách đấu (mục 5d): daily.route tự khai
// đầy đủ tiền tố /daily/* và /challenges/* nên mount ở gốc —
// đường /challenges/:id/public trong đó là endpoint wordchain
// duy nhất không qua authenticateProfile (bản công khai tối thiểu).
router.use('/', dailyRoute);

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
