/**
 * Feedback Routes — /api/feedback (mục 3.6, chương trình "Sửa cả
 * cụm trước 7/11"; mở cho khách ở Bong bóng trợ giúp GĐ0,
 * HELP-BUBBLE-DESIGN mục 4).
 *
 * POST / — gửi một góp ý. MỞ CHO CẢ KHÁCH (optionalAuth — gắn
 *   req.accountId nếu JWT cookie hợp lệ, không chặn khách):
 *   tài khoản đã đăng nhập thì góp ý gắn đúng profile như cũ;
 *   khách chưa đăng nhập thì ghi với profile_id = NULL (không
 *   gắn tài khoản, không gắn hồ sơ khách). Lớp chống spam chính
 *   là rate-limit theo IP (feedbackLimiter 10 lần/giờ/IP như
 *   các đường khách khác) + trần độ dài ở tầng service.
 *
 * Logic nằm ở services/feedback.ts (trả { status, body } như tiền
 * lệ vocab); route chỉ chuyển tiếp. Không có endpoint đọc trong
 * đợt này — không trang quản trị, không vai trò mới.
 */

import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { optionalAuth } from '../middleware/authMiddleware';
import { createFeedback } from '../services/feedback';

const router = Router();

// Góp ý là thao tác ghi rẻ nhưng là bề mặt ghi mở cho khách:
// trần 10 lần/giờ/IP, cùng khuôn rate-limit của guest.route.
const feedbackLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Quá nhiều yêu cầu, vui lòng thử lại sau',
    },
  },
});

router.post('/', feedbackLimiter, optionalAuth, async (req: Request, res: Response): Promise<void> => {
  const result = await createFeedback(req.accountId ?? null, req.body);
  res.status(result.status).json(result.body);
});

export default router;
