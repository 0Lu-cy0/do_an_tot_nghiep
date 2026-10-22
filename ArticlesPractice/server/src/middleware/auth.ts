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
 * Middleware to resolve the current active profile from an ACCOUNT JWT
 * (cookie or Authorization Bearer). Saves req.profileId on request object.
 * Prevents IDOR by resolving user identities on the server.
 *
 * Chính sách (mức chặt): luyện tập, tạo bài và Word Chain đều yêu cầu tài
 * khoản. Khách ẩn danh KHÔNG còn được xác thực ở tầng API này — nhánh JWT
 * khách và nhánh X-Guest-Id trần đã bị xoá (đóng nợ F3: trước đây chỉ cần
 * biết một profile id bất kỳ là đọc/ghi được dữ liệu của hồ sơ đó). Hồ sơ
 * khách lịch sử vẫn tồn tại trong DB (bảng xếp hạng, lịch sử đấu) nhưng
 * không còn đường API nào resolve chúng nữa.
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

  // Account JWT — resolve profile via account_id
  if (token) {
    try {
      const payload = verifyToken(token);

      if (payload.accountId) {
        // Thu hồi phiên (migration 016): đối chiếu claim `tv` với
        // accounts.token_version — cùng phép kiểm tra như requireAuth,
        // nếu thiếu bước này token tài khoản đã bị thu hồi vẫn resolve
        // được profile qua middleware này. Fail-closed: version lệch
        // hoặc không đọc được version → coi token như không hợp lệ
        // (KHÔNG resolve profile tài khoản) và rơi xuống 401 bên dưới.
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
      // Invalid token — fall through to the 401 below
    }
  }

  // Unauthenticated: tính năng yêu cầu tài khoản
  res.status(401).json({
    error: {
      code: 'UNAUTHENTICATED',
      message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản',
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
