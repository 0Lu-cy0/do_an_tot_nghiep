/**
 * Word Chain — Main router
 * Mounts all sub-routes under /api/wordchain/*
 * Spec: Section 7.1
 */

import { Router } from 'express';
import usersRoute from './users.route';
import leaderboardRoute from './leaderboard.route';
import matchesRoute from './matches.route';
import wordsRoute from './words.route';

const router = Router();

router.use('/users', usersRoute);
router.use('/leaderboard', leaderboardRoute);
router.use('/matches', matchesRoute);
router.use('/words', wordsRoute);

export default router;
