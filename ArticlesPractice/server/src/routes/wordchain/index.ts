/**
 * Word Chain — Main router
 * Mounts all sub-routes under /api/wordchain/*
 * Spec: Section 7.1
 */

import { Router } from 'express';
import usersRoute from './users.route';
import leaderboardRoute from './leaderboard.route';
import wordsRoute from './words.route';

const router = Router();

router.use('/users', usersRoute);
router.use('/leaderboard', leaderboardRoute);
// P1-17: lịch sử đấu chỉ còn MỘT nguồn — bản nhúng trong GET /users/me và
// GET /users/:id. Endpoint GET /matches/history đã gỡ (không còn nơi gọi).
router.use('/words', wordsRoute);

export default router;
