import { Request, Response, NextFunction } from 'express';
import { pool } from '../db';
import { verifyToken } from '../auth/jwt';
import { getTokenVersion } from '../auth/tokenVersion';
import { COOKIE_NAME } from '../auth/cookieConfig';
import { resolveGuestProfile } from '../services/guestIdentity';

declare global {
  namespace Express {
    interface Request {
      profileId?: string;
      /**
       * Cờ danh tính practice (đợt Trải nghiệm khách 2026-10-26):
       * true khi resolvePracticeIdentity resolve req.profileId từ
       * danh tính KHÁCH ẩn danh (cookie guest_token) thay vì tài
       * khoản. Nơi tiêu thụ duy nhất là cổng 1 bài free trong
       * practice.route — các handler còn lại chỉ dựa vào
       * profileId như cũ.
       */
      isGuestIdentity?: boolean;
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
/**
 * Resolve profile từ JWT tài khoản (cookie hoặc Bearer) — dùng chung
 * cho authenticateProfile (bắt buộc) và optionalAuthenticateProfile
 * (tuỳ chọn). Trả true khi resolve được và đã gắn req.profileId /
 * req.accountId / req.accountEmail; false trong mọi trường hợp còn
 * lại (không token, token sai, token đã bị thu hồi, không có hồ sơ).
 * Fail-closed tuyệt đối ở phép đối chiếu token_version (migration
 * 016) — giữ nguyên như authenticateProfile trước đây.
 */
async function resolveAccountProfile(req: Request): Promise<boolean> {
  // Extract token from cookie or Authorization header
  let token = req.cookies?.[COOKIE_NAME];
  if (!token && req.headers.authorization) {
    const parts = req.headers.authorization.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      token = parts[1];
    }
  }

  if (!token) return false;

  try {
    const payload = verifyToken(token);

    if (!payload.accountId) return false;

    // Thu hồi phiên (migration 016): đối chiếu claim `tv` với
    // accounts.token_version — cùng phép kiểm tra như requireAuth,
    // nếu thiếu bước này token tài khoản đã bị thu hồi vẫn resolve
    // được profile qua middleware này. Fail-closed: version lệch
    // hoặc không đọc được version → coi token như không hợp lệ.
    let versionOk = false;
    try {
      const currentVersion = await getTokenVersion(payload.accountId);
      const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 0;
      versionOk = tokenVersion === currentVersion;
    } catch {
      versionOk = false;
    }

    if (!versionOk) return false;

    req.accountId = payload.accountId;
    req.accountEmail = payload.email;
    const result = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [payload.accountId]);
    if (result.rows.length > 0) {
      req.profileId = result.rows[0].id;
      return true;
    }
    return false;
  } catch (err) {
    // Invalid token — coi như chưa xác thực
    return false;
  }
}

export async function authenticateProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (await resolveAccountProfile(req)) {
    return next();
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
 * Biến thể TUỲ CHỌN của authenticateProfile — CHỈ dùng cho các đường
 * ĐỌC dữ liệu chung được duyệt mở cho khách (đợt Từ điển mở, 2026-10-26:
 * GET /api/wordchain/words/lookup + /search). Có JWT tài khoản hợp lệ
 * thì resolve profile như thường (rate limit gắn danh tính thật);
 * không có/không hợp lệ thì đi tiếp KHÔNG gắn profile — handler tự
 * quyết định phần việc dành cho khách (rate limit theo IP). TUYỆT ĐỐI
 * không dùng middleware này cho đường ghi hay dữ liệu cá nhân.
 */
export async function optionalAuthenticateProfile(req: Request, _res: Response, next: NextFunction): Promise<void> {
  await resolveAccountProfile(req);
  next();
}

/**
 * Middleware danh tính PRACTICE — đợt Trải nghiệm khách
 * (2026-10-26, checkpoint mục 3). Dùng cho ĐÚNG các đường của
 * bài free trong practice.route.ts (danh sách/đọc bài, job,
 * url-info, upload, upload-url, progress, attempts) và
 * GET /api/audio/*: bài free lưu phía server nên khách phải đọc/
 * nghe/luyện được bài của chính mình, còn mọi tính năng tài
 * khoản vẫn giữ authenticateProfile nguyên trạng.
 *
 * Thứ tự resolve:
 *  1. Phiên TÀI KHOẢN (resolveAccountProfile — fail-closed như
 *     authenticateProfile) → req.isGuestIdentity = false.
 *  2. Danh tính KHÁCH ẩn danh (resolveGuestProfile — cookie
 *     guest_token, chỉ hồ sơ is_guest chưa claimed) → gắn
 *     req.profileId + req.isGuestIdentity = true.
 *  3. Cả hai đều không có → 401 UNAUTHENTICATED, cùng shape với
 *     authenticateProfile.
 */
export async function resolvePracticeIdentity(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (await resolveAccountProfile(req)) {
    req.isGuestIdentity = false;
    return next();
  }

  const guestProfileId = await resolveGuestProfile(req);
  if (guestProfileId) {
    req.profileId = guestProfileId;
    req.isGuestIdentity = true;
    return next();
  }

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
