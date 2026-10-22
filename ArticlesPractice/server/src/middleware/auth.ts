import { Request, Response, NextFunction } from 'express';
import { pool } from '../db';
import { verifyToken } from '../auth/jwt';
import { getTokenVersion } from '../auth/tokenVersion';
import { COOKIE_NAME } from '../auth/cookieConfig';

declare global {
  namespace Express {
    interface Request {
      profileId?: string;
    }
  }
}

/**
 * Middleware to resolve the current active profile (either via JWT cookie or X-Guest-Id header).
 * Saves req.profileId on request object.
 * Prevents IDOR by resolving user identities on the server.
 */
export async function authenticateProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
  // Extract token from cookie or Authorization header
  let token = req.cookies?.[COOKIE_NAME];
  if (!token && req.headers.authorization) {
    const parts = req.headers.authorization.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      token = parts[1];
    }
  }

  // 1. Authenticated via JWT (both account users and guests)
  if (token) {
    try {
      const payload = verifyToken(token);

      // 1a. Guest JWT — contains profileId directly
      if (payload.isGuest && payload.profileId) {
        const result = await pool.query('SELECT id FROM profiles WHERE id = $1', [payload.profileId]);
        if (result.rows.length > 0) {
          req.profileId = result.rows[0].id;
          return next();
        }
      }

      // 1b. Account JWT — resolve profile via account_id
      if (payload.accountId) {
        // Thu hồi phiên (migration 016): đối chiếu claim `tv` với
        // accounts.token_version — cùng phép kiểm tra như requireAuth,
        // nếu thiếu bước này token tài khoản đã bị thu hồi vẫn resolve
        // được profile qua middleware này. Fail-closed theo ngữ nghĩa
        // của authenticateProfile: version lệch hoặc không đọc được
        // version → coi token như không hợp lệ và rơi xuống nhánh
        // X-Guest-Id bên dưới (KHÔNG resolve profile tài khoản).
        let versionOk = false;
        try {
          const currentVersion = await getTokenVersion(payload.accountId);
          const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 0;
          versionOk = tokenVersion === currentVersion;
        } catch {
          versionOk = false;
        }

        if (versionOk) {
          req.accountId = payload.accountId;
          req.accountEmail = payload.email;
          const result = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [payload.accountId]);
          if (result.rows.length > 0) {
            req.profileId = result.rows[0].id;
            return next();
          }
        }
      }
    } catch (err) {
      // Invalid token, fall through to X-Guest-Id header validation
    }
  }

  // 2. Fallback: Guest user via X-Guest-Id header (legacy support)
  const guestId = req.headers['x-guest-id'] || req.headers['X-Guest-Id'];
  if (guestId && typeof guestId === 'string') {
    try {
      const result = await pool.query('SELECT id FROM profiles WHERE id = $1', [guestId]);
      if (result.rows.length > 0) {
        req.profileId = result.rows[0].id;
        return next();
      }
    } catch (err) {
      console.error('[Auth Middleware] Error validating guest ID:', err);
    }
  }

  // 3. Unauthenticated fallback
  res.status(401).json({
    error: {
      code: 'UNAUTHENTICATED',
      message: 'Yêu cầu đăng nhập hoặc mã Guest ID hợp lệ',
    },
  });
}

/**
 * Check if the current resolved profile owns the record in the specified table
 */
export async function checkOwnership(table: string, recordId: string, profileId: string): Promise<boolean> {
  if (table === 'practice_articles') {
    try {
      const res = await pool.query(
        'SELECT profile_id FROM practice_articles WHERE id = $1',
        [recordId]
      );
      if (res.rows.length === 0) return false;
      return res.rows[0].profile_id === profileId;
    } catch (err) {
      console.error('[Auth Middleware] checkOwnership error:', err);
      return false;
    }
  }
  return false;
}
