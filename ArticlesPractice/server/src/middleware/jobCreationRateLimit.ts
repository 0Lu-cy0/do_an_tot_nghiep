import { Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

// ─── Rate limit tạo job (P2-14) ─────────────────────────────
// Áp cho POST /api/practice/upload + /upload-url — hai đường
// tạo job tốn tài nguyên thật (tải file/URL, Whisper, LLM).
// Đặt SAU authenticateProfile (khoá theo TÀI KHOẢN, không theo
// IP — người dùng đổi mạng không reset quota, nhiều người
// dùng chung một IP không ăn quota của nhau) và SAU
// idempotentReplay (request retry trúng khoá idempotency trả
// job cũ, không tạo job mới nên không bị tính vào giới hạn).
//
// Con số: 30 lần / giờ / tài khoản. Lý do: một job dài tốn
// vài phút pipeline và quota LLM ngày rất hữu hạn; người dùng
// thật tạo bài theo cụm vài bài rồi chờ xử lý — 30/giờ (trung
// bình 2 phút một bài, liên tục cả giờ) cao hơn hẳn nhu cầu
// dùng thật và mọi buổi diễn tập demo, nhưng đủ thấp để cắt
// vòng retry lỗi/bot spam tạo job. Vượt giới hạn: 429 +
// header Retry-After + error.code RATE_LIMITED (cùng shape
// lỗi toàn app; FE auth cũng đã map sẵn mã RATE_LIMITED).

export const JOB_CREATION_LIMIT = 30;
export const JOB_CREATION_WINDOW_MS = 60 * 60 * 1000; // 1 giờ

export const jobCreationLimiter = rateLimit({
  windowMs: JOB_CREATION_WINDOW_MS,
  limit: JOB_CREATION_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => req.accountId ?? req.profileId ?? ipKeyGenerator(req.ip ?? ''),
  handler: (_req: Request, res: Response) => {
    const retryAfterSeconds = Math.ceil(JOB_CREATION_WINDOW_MS / 1000);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      error: {
        code: 'RATE_LIMITED',
        message: 'Bạn đã tạo quá nhiều bài trong thời gian ngắn. Vui lòng thử lại sau ít phút.',
      },
    });
  },
});
