/**
 * Feedback Routes — /api/feedback (mục 3.6, chương trình "Sửa cả
 * cụm trước 7/11").
 *
 * POST / — gửi một góp ý. CHỈ tài khoản đã đăng nhập (requireAuth
 *   — khách ẩn danh bị 401 ở middleware, đúng mô hình đã chốt:
 *   vòng bạn bè là người có tài khoản, không mở bề mặt ghi ẩn
 *   danh rước spam không định danh). Rate-limit theo IP như các
 *   endpoint ghi khác + trần độ dài ở tầng service.
 *
 * Logic nằm ở services/feedback.ts (trả { status, body } như tiền
 * lệ vocab); route chỉ chuyển tiếp. Không có endpoint đọc trong
 * đợt này — không trang quản trị, không vai trò mới.
 */

import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/authMiddleware';
import { createFeedback } from '../services/feedback';

const router = Router();

// Góp ý là thao tác ghi rẻ nhưng là bề mặt ghi mới duy nhất của
// đợt: trần 10 lần/giờ/IP, cùng khuôn rate-limit của guest.route.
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

router.post('/', feedbackLimiter, requireAuth, async (req: Request, res: Response): Promise<void> => {
  const result = await createFeedback(req.accountId!, req.body);
  res.status(result.status).json(result.body);
});

export default router;
