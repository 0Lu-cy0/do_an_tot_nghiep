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
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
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

  try {
    const payload: JwtPayload = verifyToken(token);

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

    req.accountId = payload.accountId;
    req.accountEmail = payload.email;
    next();
  } catch {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn',
      },
    });
  }
}
