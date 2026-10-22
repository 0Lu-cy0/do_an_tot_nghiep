/**
 * Auth Middleware — JWT-based authentication
 * Spec: P9, SR-07
 *
 * optionalAuth: Attaches req.accountId if valid JWT cookie exists, otherwise continues
 * requireAuth:  Returns 401 if no valid JWT cookie
 *
 * These are SEPARATE from Guest auth (X-Guest-Id header).
 * SR-07: requireAuth only trusts JWT from cookie, never client-supplied headers.
 */

import { Request, Response, NextFunction } from 'express';
import { verifyToken, JwtPayload } from '../auth/jwt';
import { COOKIE_NAME } from '../auth/cookieConfig';
import { getTokenVersion } from '../auth/tokenVersion';

// Extend Express Request to include auth info
declare global {
  namespace Express {
    interface Request {
      accountId?: string;
      accountEmail?: string;
      profileId?: string;
    }
  }
}

/**
 * Optional auth: attach account info if JWT cookie is valid, otherwise continue
 * Does NOT return 401 — allows Guest users through
 */
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[COOKIE_NAME];
  if (token) {
    try {
      const payload: JwtPayload = verifyToken(token);
      req.accountId = payload.accountId;
      req.accountEmail = payload.email;
    } catch {
      // Invalid/expired token — just continue as guest
    }
  }
  next();
}

/**
 * Require auth: return 401 if no valid JWT cookie
 * Use for endpoints that require a logged-in account (not Guest)
 *
 * Thu hồi phiên (migration 016): sau khi verify chữ ký, đối chiếu claim
 * `tv` trong token với accounts.token_version hiện tại. Đổi/đặt lại mật
 * khẩu làm tăng token_version nên mọi token ký trước đó bị từ chối ở đây
 * dù chưa hết hạn 7 ngày. Token không có `tv` (cấp trước 016) được hiểu
 * là tv = 0 — chỉ bị từ chối khi token_version đã tăng khỏi 0.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Yêu cầu đăng nhập để thực hiện thao tác này',
      },
    });
    return;
  }

  let payload: JwtPayload;
  try {
    payload = verifyToken(token);
  } catch {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn',
      },
    });
    return;
  }

  // Reject guest-only tokens from account-required endpoints
  if (payload.isGuest || !payload.accountId) {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Yêu cầu đăng nhập bằng tài khoản để thực hiện thao tác này',
      },
    });
    return;
  }

  // Đối chiếu token version — 1 truy vấn theo khoá chính của accounts.
  // Fail-closed: không đọc được phiên bản hiện tại (DB lỗi hoặc tài khoản
  // đã bị xoá) thì từ chối, thay vì cho qua một phiên không kiểm chứng được.
  try {
    const currentVersion = await getTokenVersion(payload.accountId);
    const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 0;
    if (tokenVersion !== currentVersion) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Phiên đăng nhập đã bị thu hồi, vui lòng đăng nhập lại',
        },
      });
      return;
    }
  } catch {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn',
      },
    });
    return;
  }

  req.accountId = payload.accountId;
  req.accountEmail = payload.email;
  next();
}
