import { Request, Response, NextFunction } from 'express';
import { findIdempotentJob } from '../db/idempotency';

declare global {
  namespace Express {
    interface Request {
      /** Khoá Idempotency-Key đã chuẩn hoá của request tạo job (nếu có). */
      idempotencyKey?: string;
    }
  }
}

// ─── Idempotency-Key cho tạo job (P2-14) ────────────────────
// Đặt middleware này SAU authenticateProfile và TRƯỚC rate
// limit trong chuỗi route của POST /upload + /upload-url:
//   - Có header + đã có job ghi cho (account, key): trả ngay
//     202 { jobId } gốc — không qua rate limit (không tạo job
//     mới thì không tốn quota tạo), không chạy pipeline lại.
//   - Có header + chưa có: gắn req.idempotencyKey để handler
//     claim khoá sau khi createJob thành công.
//   - Không có header (hoặc header không hợp lệ): hành vi y
//     như trước P2-14.
// Lỗi tầng tra cứu KHÔNG bao giờ chặn tạo job: db/idempotency
// đã suy giảm mềm khi thiếu bảng; lỗi bất ngờ khác ở đây cũng
// chỉ log rồi cho qua (mất chống trùng một lần còn hơn 500).

const MAX_KEY_LENGTH = 255;

/** Đọc + chuẩn hoá header Idempotency-Key; null = coi như không gửi. */
export function readIdempotencyKey(req: Request): string | null {
  const raw = req.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const key = value.trim();
  if (key.length === 0 || key.length > MAX_KEY_LENGTH) return null;
  return key;
}

export async function idempotentReplay(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const key = readIdempotencyKey(req);
  if (!key || !req.accountId) {
    next();
    return;
  }

  try {
    const existingJobId = await findIdempotentJob(req.accountId, key);
    if (existingJobId) {
      res.status(202).json({ jobId: existingJobId });
      return;
    }
  } catch (err) {
    console.error('[Idempotency] Tra khoá thất bại — bỏ qua chống trùng cho request này:', err);
  }

  req.idempotencyKey = key;
  next();
}
