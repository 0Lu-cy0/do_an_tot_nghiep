import { Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

// ─── Rate limit tra thông tin URL (INP-01) ──────────────────
// Áp cho GET /api/practice/url-info — đường tra metadata của
// một URL trước khi tạo bài. Mỗi lượt gọi (trừ URL trùng đã có
// trong cache LRU của fetchUrlMetadata) sinh một tiến trình
// yt-dlp tới 90 giây trên instance 512MB — không có trần thì
// đây là đường gây quá tải rẻ nhất hệ thống: không cần tạo
// job, không tốn quota tạo bài, chỉ cần gọi dồn dập với các
// URL khác nhau là sinh hàng loạt tiến trình con.
// Đặt SAU resolvePracticeIdentity (khoá theo TÀI KHOẢN, không
// theo IP — người dùng đổi mạng không reset quota, nhiều
// người dùng chung một IP không ăn quota của nhau; khách ẩn
// danh khoá theo hồ sơ khách, hệt như jobCreationLimiter).
//
// Con số: 20 lần / 10 phút / khoá. Lý do: FE chỉ gọi url-info
// một lần mỗi lần người dùng chủ động bấm "Lấy thông tin"
// hoặc nhấn Enter trong ô URL (không debounce, không gọi lặp,
// nút bị khoá trong lúc đang chờ) — một buổi tạo bài thật
// chỉ cần vài lượt kiểm tra, kể cả khi thử qua nhiều liên
// kết khác nhau; 20 lần/10 phút cao hơn hẳn nhu cầu dùng
// thật nhưng đủ thấp để cắt vòng gọi dồn dập bằng script.
// Vượt giới hạn: 429 + header Retry-After + error.code
// RATE_LIMITED (cùng shape lỗi toàn app; FE auth cũng đã map
// sẵn mã RATE_LIMITED).

export const URL_INFO_LIMIT = 20;
export const URL_INFO_WINDOW_MS = 10 * 60 * 1000; // 10 phút

export const urlInfoLimiter = rateLimit({
  windowMs: URL_INFO_WINDOW_MS,
  limit: URL_INFO_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => req.accountId ?? req.profileId ?? ipKeyGenerator(req.ip ?? ''),
  handler: (_req: Request, res: Response) => {
    const retryAfterSeconds = Math.ceil(URL_INFO_WINDOW_MS / 1000);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      error: {
        code: 'RATE_LIMITED',
        message: 'Bạn đã kiểm tra quá nhiều liên kết trong thời gian ngắn. Vui lòng thử lại sau ít phút.',
      },
    });
  },
});
