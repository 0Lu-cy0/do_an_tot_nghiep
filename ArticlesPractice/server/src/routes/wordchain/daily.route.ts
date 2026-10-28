/**
 * Word Chain — Daily Chain + thách đấu (REST)
 * Đợt 2 áp khuyến nghị Nối Từ, WORDCHAIN-APPLY-DESIGN mục 5d.
 *
 * 6 endpoint (mount ở routes/wordchain/index.ts):
 *   GET  /daily/today              — seed hôm nay từng cấp + kỷ lục của tôi + streak
 *   GET  /daily/me                 — streak + 30 nhóm (ngày, cấp) gần nhất đã chơi
 *   GET  /daily/:dateKey           — mọi lượt của CHÍNH tôi ngày đó (kèm chuỗi đầy đủ)
 *   POST /challenges               — tạo thử thách từ ngày Daily đã chơi
 *   GET  /challenges/:id           — thử thách + bảng so sánh (chuỗi theo quy tắc không-spoiler)
 *   GET  /challenges/:id/public    — bản công khai tối thiểu cho khách (KHÔNG auth)
 *
 * Mọi endpoint trừ bản /public đều qua authenticateProfile —
 * danh tính lấy từ req.profileId do server resolve, client
 * không tự khai được. Toàn bộ logic + validate ở
 * services/wordchainDaily (hàm trả { status, body }); route
 * này chỉ chuyển tiếp, lỗi giữ shape { error: { code, message } }.
 */

import { Router, Request, Response } from 'express';
import { authenticateProfile } from '../../middleware/auth';
import {
  getDailyOverview,
  getMyDailyHistory,
  getDailyDayDetail,
  createChallenge,
  getChallenge,
  getChallengePublic,
  type DailyServiceResult,
} from '../../services/wordchainDaily';

const router = Router();

function send(res: Response, result: DailyServiceResult): void {
  res.status(result.status).json(result.body);
}

// Khai báo /today và /me TRƯỚC /:dateKey để hai tên tĩnh không
// bị nuốt thành một dateKey.
router.get('/daily/today', authenticateProfile, async (req: Request, res: Response) => {
  send(res, await getDailyOverview(req.profileId!));
});

router.get('/daily/me', authenticateProfile, async (req: Request, res: Response) => {
  send(res, await getMyDailyHistory(req.profileId!));
});

router.get('/daily/:dateKey', authenticateProfile, async (req: Request, res: Response) => {
  send(res, await getDailyDayDetail(req.profileId!, req.params.dateKey));
});

router.post('/challenges', authenticateProfile, async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  send(res, await createChallenge(req.profileId!, body.dateKey, body.level));
});

router.get('/challenges/:id', authenticateProfile, async (req: Request, res: Response) => {
  send(res, await getChallenge(String(req.params.id), req.profileId!));
});

// Bản công khai cho khách mở link thử thách: KHÔNG authenticate
// (chỉ chứa lời mời tối thiểu — không lượt chơi, không chuỗi).
router.get('/challenges/:id/public', async (req: Request, res: Response) => {
  send(res, await getChallengePublic(String(req.params.id)));
});

export default router;
