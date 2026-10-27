/**
 * Auth Routes — /api/auth/*
 * Spec: SPEC_AUTH_MODULE.md Section 7
 *
 * POST /register       — Create account + profile + set JWT cookie
 * POST /login          — Authenticate + set JWT cookie
 * POST /google         — Sign in / sign up with a Google ID token
 * GET  /me             — Get current session info
 * PATCH /me            — Update own display name and/or avatar (account + linked profile)
 * POST /logout         — Clear JWT cookie
 * POST /forgot-password — Request password reset email
 * POST /reset-password  — Reset password with token
 * POST /change-password — Change password (requires auth)
 */

import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { pool } from '../db';
import { hashPassword, verifyPassword, dummyHash } from '../auth/passwordHasher';
import { signToken } from '../auth/jwt';
import { bumpTokenVersion } from '../auth/tokenVersion';
import { setAuthCookie, clearAuthCookie } from '../auth/cookieConfig';
import { generateResetToken, hashToken, getTokenExpiry } from '../auth/resetToken';
import { validateEmail, validatePassword, validateDisplayName } from '../auth/validators';
import { sendResetPasswordEmail } from '../auth/emailService';
import { requireAuth } from '../middleware/authMiddleware';
import { EMOJI_WHITELIST } from './wordchain/validation';
import { resolveGuestProfile, claimGuestIntoAccount } from '../services/guestIdentity';
import { clearGuestCookie } from '../auth/guestCookie';
import { generateUniqueRandomDisplayName } from '../auth/randomDisplayName';
import { isGoogleAuthConfigured, verifyGoogleIdToken } from '../auth/googleAuth';

/**
 * Sinh tên hiển thị ngẫu nhiên cho tài khoản mới (đợt Đăng nhập
 * Google + Tên ngẫu nhiên 2026-10-27): client KHÔNG còn gửi tên
 * khi đăng ký — mọi tài khoản mới đều mang tên server sinh
 * (auth/randomDisplayName.ts). Kiểm tra trùng bằng một SELECT
 * nhẹ trên pool, NGOÀI transaction tạo tài khoản: tên không có
 * ràng buộc duy nhất nên trùng tên không phải lỗi cứng, checker
 * này chỉ giảm khả năng trùng.
 */
async function generateAccountDisplayName(): Promise<string> {
  return generateUniqueRandomDisplayName(async (name: string) => {
    const result = await pool.query('SELECT 1 FROM accounts WHERE display_name = $1', [name]);
    return result.rows.length > 0;
  });
}

/**
 * Tự nhận dữ liệu khách khi đăng ký/đăng nhập thành công (đợt
 * Trải nghiệm khách 2026-10-26, checkpoint mục 4): nếu request
 * mang cookie guest_token còn hiệu lực, chuyển bài free + tiến
 * trình + lượt luyện của hồ sơ khách về profile của tài khoản
 * rồi xoá cookie khách.
 *
 * BEST-EFFORT TUYỆT ĐỐI: lỗi claim chỉ được log — KHÔNG bao giờ
 * làm hỏng đăng ký/đăng nhập đã thành công. Endpoint tường minh
 * POST /api/guest/claim là đường dự phòng cho ca hook này lỗi.
 */
async function claimGuestBestEffort(
  req: Request,
  res: Response,
  accountProfileId: string,
  context: string
): Promise<void> {
  try {
    const guestProfileId = await resolveGuestProfile(req);
    if (!guestProfileId) return;
    if (guestProfileId === accountProfileId) return;
    const { articlesMoved } = await claimGuestIntoAccount(guestProfileId, accountProfileId);
    clearGuestCookie(res);
    console.log(`[Auth] Đã tự nhận ${articlesMoved} bài khách về tài khoản (${context})`);
  } catch (err) {
    console.error(`[Auth] Tự nhận dữ liệu khách thất bại (${context}) — bỏ qua:`, (err as Error).message);
  }
}

const router = Router();

// ─── Rate Limiters (NFR-06) ─────────────────────────────────

const authLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Quá nhiều yêu cầu, vui lòng thử lại sau',
    },
  },
});

const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Quá nhiều yêu cầu đặt lại mật khẩu, vui lòng thử lại sau 1 giờ',
    },
  },
});

// ─── POST /register (FR-01, AC-01, AC-02) ───────────────────

router.post('/register', authLimiter, async (req: Request, res: Response) => {
  try {
    // Tên ngẫu nhiên (2026-10-27): displayName từ client bị BỎ QUA
    // HOÀN TOÀN — kể cả khi client cũ vẫn gửi kèm. Tên của tài
    // khoản mới do server sinh bên dưới; đổi tên vẫn ở Cài đặt.
    const { email, password } = req.body;

    // Validate inputs
    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: emailCheck.error } });
      return;
    }
    const passwordCheck = validatePassword(password);
    if (!passwordCheck.valid) {
      // P2-14 (G8): lỗi mật khẩu không đạt chính sách thống nhất
      // 422 + WEAK_PASSWORD ở MỌI endpoint (register trước đây
      // trả VALIDATION_ERROR trong khi reset/change trả
      // WEAK_PASSWORD cho cùng một kiểm tra validatePassword).
      // FE map cả hai code như nhau (giữ message của server) nên
      // đổi code ở đây không đổi trải nghiệm hiển thị.
      res.status(422).json({ error: { code: 'WEAK_PASSWORD', message: passwordCheck.error } });
      return;
    }

    // Tên hiển thị ngẫu nhiên do server sinh (giảm trùng bằng
    // checker trên pool, ngoài transaction — xem helper ở đầu file).
    const displayName = await generateAccountDisplayName();

    // Hash password (SR-01: argon2id, never store plaintext)
    const passwordHash = await hashPassword(password);

    // B-09: tạo account + profile trong MỘT transaction trên cùng client.
    // Trước đây 3 query rời trên pool: lỗi ở bước tạo profile để lại tài
    // khoản mồ côi (đăng ký lại 409 nhưng login không dùng được practice),
    // và 2 request đồng thời cùng email có thể trả 500 thay vì 409.
    const client = await pool.connect();
    let account: { id: string; email: string; display_name: string; avatar: string; token_version: number };
    let accountProfileId: string | undefined;
    try {
      await client.query('BEGIN');

      // Check if email already exists (trong transaction)
      const existing = await client.query('SELECT id FROM accounts WHERE email = $1', [email.trim()]);
      if (existing.rows.length > 0) {
        await client.query('ROLLBACK');
        res.status(409).json({
          error: { code: 'EMAIL_ALREADY_EXISTS', message: 'Email này đã được đăng ký' },
        });
        return;
      }

      // Create account (avatar mặc định '👤' — cùng avatar mặc định của
      // profile liên kết bên dưới; trước đây cột này để NULL khiến /me
      // trả avatar: null vĩnh viễn)
      const accountResult = await client.query(
        `INSERT INTO accounts (email, password_hash, display_name, avatar)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, display_name, avatar, created_at, token_version`,
        [email.trim(), passwordHash, displayName, '👤']
      );
      account = accountResult.rows[0];

      // Create linked profile (account_id set, guest_id NULL, rp=0).
      // RETURNING id để hook tự nhận dữ liệu khách bên dưới biết
      // profile đích (trước đây id do DB sinh và không được đọc lại).
      const profileResult = await client.query(
        `INSERT INTO profiles (id, display_name, avatar, rp, account_id)
         VALUES (gen_random_uuid()::text, $1, $2, 0, $3)
         RETURNING id`,
        [displayName, '👤', account.id]
      );
      accountProfileId = profileResult.rows[0]?.id;

      await client.query('COMMIT');
    } catch (txErr) {
      try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
      // Hai request đồng thời cùng email: một cái thua ở UNIQUE constraint
      // của CITEXT — đó là 409, không phải lỗi máy chủ.
      if ((txErr as { code?: string })?.code === '23505') {
        res.status(409).json({
          error: { code: 'EMAIL_ALREADY_EXISTS', message: 'Email này đã được đăng ký' },
        });
        return;
      }
      throw txErr;
    } finally {
      client.release();
    }

    // Sign JWT and set cookie — nhúng token version hiện tại (migration
    // 016) để requireAuth đối chiếu thu hồi phiên về sau.
    const token = signToken({ accountId: account.id, email: account.email, tv: account.token_version });
    setAuthCookie(res, token);

    // Tự nhận dữ liệu khách (bài free) về tài khoản mới — best-effort.
    if (accountProfileId) {
      await claimGuestBestEffort(req, res, accountProfileId, 'register');
    }

    console.log(`[Auth] New account registered: ${account.email} (${account.id})`);

    res.status(201).json({
      id: account.id,
      email: account.email,
      displayName: account.display_name,
      avatar: account.avatar,
    });
  } catch (err) {
    console.error('[Auth] Register error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi tạo tài khoản' } });
  }
});

// ─── POST /login (FR-02, AC-03) ─────────────────────────────

router.post('/login', authLimiter, async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    // Basic validation
    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: emailCheck.error } });
      return;
    }
    if (typeof password !== 'string' || password.length === 0) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Mật khẩu không được để trống' } });
      return;
    }

    // Lookup account by email (case-insensitive via CITEXT)
    const result = await pool.query(
      'SELECT id, email, password_hash, display_name, avatar, token_version FROM accounts WHERE email = $1',
      [email.trim()]
    );

    if (result.rows.length === 0) {
      // AC-03: Don't reveal whether email exists — run dummy hash for timing
      await dummyHash();
      res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Email hoặc mật khẩu không đúng' },
      });
      return;
    }

    const account = result.rows[0];

    // Tài khoản tạo qua Google chưa có mật khẩu (password_hash NULL,
    // migration 041): chặn TRƯỚC verifyPassword (không verify trên
    // hash null) và nói rõ đường đi thay thế thay vì INVALID_CREDENTIALS
    // gây hiểu nhầm là sai mật khẩu.
    if (account.password_hash === null || account.password_hash === undefined) {
      res.status(401).json({
        error: {
          code: 'GOOGLE_ACCOUNT_NO_PASSWORD',
          message: 'Tài khoản này được tạo qua Google và chưa có mật khẩu — hãy đăng nhập bằng Google, hoặc đặt mật khẩu qua "Quên mật khẩu".',
        },
      });
      return;
    }

    // Verify password
    const valid = await verifyPassword(password, account.password_hash);
    if (!valid) {
      res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Email hoặc mật khẩu không đúng' },
      });
      return;
    }

    // Sign JWT and set cookie — kèm token version hiện tại (migration 016)
    const token = signToken({ accountId: account.id, email: account.email, tv: account.token_version });
    setAuthCookie(res, token);

    // Tự nhận dữ liệu khách (bài free) về tài khoản — best-effort:
    // chỉ tra profile khi request thật sự mang cookie khách, để
    // đường đăng nhập thường không thêm truy vấn nào.
    if (req.cookies?.guest_token) {
      try {
        const profileResult = await pool.query(
          'SELECT id FROM profiles WHERE account_id = $1',
          [account.id]
        );
        if (profileResult.rows.length > 0) {
          await claimGuestBestEffort(req, res, profileResult.rows[0].id, 'login');
        }
      } catch (err) {
        console.error('[Auth] Tra profile cho tự nhận khách thất bại — bỏ qua:', (err as Error).message);
      }
    }

    console.log(`[Auth] Login successful: ${account.email}`);

    res.json({
      id: account.id,
      email: account.email,
      displayName: account.display_name,
      avatar: account.avatar,
    });
  } catch (err) {
    console.error('[Auth] Login error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi đăng nhập' } });
  }
});

// ─── POST /google — Đăng nhập / đăng ký bằng Google ─────────
// Body: { idToken } từ Google Identity Services phía FE.
// Email đã xác thực của Google là khoá liên kết DUY NHẤT (thiết
// kế mục 2): email đã có tài khoản → đăng nhập vào đúng tài
// khoản đó; chưa có → tạo tài khoản mới với password_hash NULL
// (migration 041) + tên ngẫu nhiên như /register.

router.post('/google', authLimiter, async (req: Request, res: Response) => {
  try {
    if (!isGoogleAuthConfigured()) {
      res.status(503).json({
        error: { code: 'GOOGLE_AUTH_NOT_CONFIGURED', message: 'Đăng nhập bằng Google chưa được cấu hình trên máy chủ' },
      });
      return;
    }

    const { idToken } = req.body ?? {};
    if (typeof idToken !== 'string' || idToken.length === 0) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Thiếu mã đăng nhập Google' },
      });
      return;
    }

    const identity = await verifyGoogleIdToken(idToken);
    if (!identity) {
      // Một thông báo chung cho mọi lý do (hết hạn / sai aud / sai
      // chữ ký / email chưa xác thực) — chi tiết chỉ ở log server.
      res.status(401).json({
        error: { code: 'INVALID_GOOGLE_TOKEN', message: 'Phiên đăng nhập Google không hợp lệ hoặc đã hết hạn' },
      });
      return;
    }

    const email = identity.email.trim();

    // Tra tài khoản theo email (CITEXT: không phân biệt hoa thường)
    const existing = await pool.query(
      'SELECT id, email, display_name, avatar, token_version FROM accounts WHERE email = $1',
      [email]
    );

    if (existing.rows.length > 0) {
      // ── Đã có tài khoản → đăng nhập (tự liên kết theo email) ──
      const account = existing.rows[0];
      const token = signToken({ accountId: account.id, email: account.email, tv: account.token_version });
      setAuthCookie(res, token);

      // Gộp dữ liệu khách GIỐNG HỆT nhánh /login: chỉ tra profile
      // khi request thật sự mang cookie khách.
      if (req.cookies?.guest_token) {
        try {
          const profileResult = await pool.query(
            'SELECT id FROM profiles WHERE account_id = $1',
            [account.id]
          );
          if (profileResult.rows.length > 0) {
            await claimGuestBestEffort(req, res, profileResult.rows[0].id, 'google-login');
          }
        } catch (err) {
          console.error('[Auth] Tra profile cho tự nhận khách thất bại (google-login) — bỏ qua:', (err as Error).message);
        }
      }

      console.log(`[Auth] Google login successful: ${account.email}`);

      res.json({
        id: account.id,
        email: account.email,
        displayName: account.display_name,
        avatar: account.avatar,
      });
      return;
    }

    // ── Chưa có → tạo tài khoản + profile trong MỘT transaction ──
    // (cùng khuôn B-09 của /register; password_hash = NULL)
    const displayName = await generateAccountDisplayName();

    const client = await pool.connect();
    let account: { id: string; email: string; display_name: string; avatar: string; token_version: number };
    let accountProfileId: string | undefined;
    try {
      await client.query('BEGIN');

      const accountResult = await client.query(
        `INSERT INTO accounts (email, password_hash, display_name, avatar)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, display_name, avatar, created_at, token_version`,
        [email, null, displayName, '👤']
      );
      account = accountResult.rows[0];

      const profileResult = await client.query(
        `INSERT INTO profiles (id, display_name, avatar, rp, account_id)
         VALUES (gen_random_uuid()::text, $1, $2, 0, $3)
         RETURNING id`,
        [displayName, '👤', account.id]
      );
      accountProfileId = profileResult.rows[0]?.id;

      await client.query('COMMIT');
    } catch (txErr) {
      try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
      // Hai request Google đồng thời cùng email mới: một cái thua ở
      // UNIQUE của CITEXT — coi như email đã tồn tại, client đăng
      // nhập lại sẽ vào nhánh có tài khoản.
      if ((txErr as { code?: string })?.code === '23505') {
        res.status(409).json({
          error: { code: 'EMAIL_ALREADY_EXISTS', message: 'Email này đã được đăng ký' },
        });
        return;
      }
      throw txErr;
    } finally {
      client.release();
    }

    const token = signToken({ accountId: account.id, email: account.email, tv: account.token_version });
    setAuthCookie(res, token);

    if (accountProfileId) {
      await claimGuestBestEffort(req, res, accountProfileId, 'google-register');
    }

    console.log(`[Auth] New account registered via Google: ${account.email} (${account.id})`);

    res.status(201).json({
      id: account.id,
      email: account.email,
      displayName: account.display_name,
      avatar: account.avatar,
    });
  } catch (err) {
    console.error('[Auth] Google auth error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi đăng nhập bằng Google' } });
  }
});

// ─── GET /me (FR-03, AC-04) ─────────────────────────────────

router.get('/me', requireAuth, async (req: Request, res: Response) => {
  try {
    const result = await pool.query(
      'SELECT id, email, display_name, avatar FROM accounts WHERE id = $1',
      [req.accountId]
    );

    if (result.rows.length === 0) {
      res.status(401).json({
        error: { code: 'UNAUTHENTICATED', message: 'Tài khoản không tồn tại' },
      });
      return;
    }

    const account = result.rows[0];
    res.json({
      id: account.id,
      email: account.email,
      displayName: account.display_name,
      avatar: account.avatar,
    });
  } catch (err) {
    console.error('[Auth] /me error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi lấy thông tin phiên' } });
  }
});

// ─── PATCH /me — Sửa hồ sơ tài khoản ────────────────────────
// Body JSON chứa displayName và/hoặc avatar (ít nhất một trường).
// Cập nhật trong MỘT transaction lên cả accounts và profile liên kết
// (account_id) để tên/avatar tài khoản và hồ sơ game không lệch nhau —
// trước đây accounts.display_name/avatar không có đường ghi nào cả.

router.patch('/me', requireAuth, async (req: Request, res: Response) => {
  try {
    const { displayName, avatar } = req.body ?? {};

    const hasDisplayName = displayName !== undefined;
    const hasAvatar = avatar !== undefined;

    if (!hasDisplayName && !hasAvatar) {
      res.status(422).json({
        error: { code: 'VALIDATION_ERROR', message: 'Cần cung cấp displayName hoặc avatar để cập nhật' },
      });
      return;
    }

    let trimmedName: string | undefined;
    if (hasDisplayName) {
      const nameCheck = validateDisplayName(displayName);
      if (!nameCheck.valid) {
        res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: nameCheck.error } });
        return;
      }
      trimmedName = (displayName as string).trim();
    }

    if (hasAvatar && (typeof avatar !== 'string' || !EMOJI_WHITELIST.has(avatar))) {
      res.status(422).json({
        error: { code: 'VALIDATION_ERROR', message: 'Avatar không nằm trong danh sách cho phép' },
      });
      return;
    }

    // Chỉ build các cột được gửi lên — trường không gửi giữ nguyên giá trị cũ.
    const accountSets: string[] = ['updated_at = now()'];
    const profileSets: string[] = [];
    const params: unknown[] = [];
    if (hasDisplayName) {
      params.push(trimmedName);
      accountSets.push(`display_name = $${params.length}`);
      profileSets.push(`display_name = $${params.length}`);
    }
    if (hasAvatar) {
      params.push(avatar);
      accountSets.push(`avatar = $${params.length}`);
      profileSets.push(`avatar = $${params.length}`);
    }
    params.push(req.accountId);
    const accountIdParam = params.length;

    const client = await pool.connect();
    let updated: { id: string; email: string; display_name: string; avatar: string | null };
    try {
      await client.query('BEGIN');

      const updateResult = await client.query(
        `UPDATE accounts SET ${accountSets.join(', ')}
         WHERE id = $${accountIdParam}
         RETURNING id, email, display_name, avatar`,
        params
      );

      if (updateResult.rows.length === 0) {
        await client.query('ROLLBACK');
        res.status(401).json({
          error: { code: 'UNAUTHENTICATED', message: 'Tài khoản không tồn tại' },
        });
        return;
      }
      updated = updateResult.rows[0];

      // Đồng bộ hồ sơ game liên kết (nếu có) — không có profile thì bỏ qua.
      await client.query(
        `UPDATE profiles SET ${profileSets.join(', ')}
         WHERE account_id = $${accountIdParam}`,
        params
      );

      await client.query('COMMIT');
    } catch (txErr) {
      try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
      throw txErr;
    } finally {
      client.release();
    }

    res.json({
      id: updated.id,
      email: updated.email,
      displayName: updated.display_name,
      avatar: updated.avatar,
    });
  } catch (err) {
    console.error('[Auth] PATCH /me error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi cập nhật hồ sơ' } });
  }
});

// ─── POST /logout (FR-04) ───────────────────────────────────

router.post('/logout', (_req: Request, res: Response) => {
  clearAuthCookie(res);
  res.json({ message: 'Đăng xuất thành công' });
});

// ─── POST /forgot-password (FR-06, AC-06, NFR-05, SR-04) ───

router.post('/forgot-password', forgotPasswordLimiter, async (req: Request, res: Response) => {
  const GENERIC_MESSAGE = 'Nếu email của bạn đã được đăng ký, chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu.';

  try {
    const { email } = req.body;

    // Only validate format — don't reveal email existence through validation error
    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: emailCheck.error } });
      return;
    }

    // Lookup email (case-insensitive via CITEXT)
    const result = await pool.query(
      'SELECT id, email FROM accounts WHERE email = $1',
      [email.trim()]
    );

    if (result.rows.length > 0) {
      // ── Email EXISTS: generate token, store hash, send email ──
      const account = result.rows[0];
      const { raw, hashed } = generateResetToken();
      const expiresAt = getTokenExpiry();

      // Huỷ mọi token reset chưa dùng của account này trước khi cấp token
      // mới — tại một thời điểm chỉ MỘT link reset còn sống (trước đây các
      // token cũ vẫn dùng được song song tới hết 30 phút).
      // Hai thao tác chạy trong MỘT transaction: nếu là hai query rời trên
      // pool, hai request forgot-password đồng thời cho cùng account có thể
      // xen kẽ (cả hai cùng huỷ rồi cùng insert) và để lại hai token sống.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        await client.query(
          `UPDATE password_reset_tokens
           SET used_at = now()
           WHERE account_id = $1 AND used_at IS NULL`,
          [account.id]
        );

        await client.query(
          `INSERT INTO password_reset_tokens (account_id, token_hash, expires_at)
           VALUES ($1, $2, $3)`,
          [account.id, hashed, expiresAt]
        );

        await client.query('COMMIT');
      } catch (txErr) {
        try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
        throw txErr;
      } finally {
        client.release();
      }

      // Send email (async, errors logged server-side per SR-04)
      await sendResetPasswordEmail(account.email, raw);

      console.log(`[Auth] Reset token created for ${account.email}`);
    } else {
      // ── Email DOES NOT EXIST: dummy delay to match timing (NFR-05) ──
      await dummyHash();
      console.log(`[Auth] Forgot-password for non-existent email: ${email.trim()}`);
    }

    // Both branches return the EXACT same response (AC-06)
    res.json({ message: GENERIC_MESSAGE });
  } catch (err) {
    console.error('[Auth] Forgot-password error:', (err as Error).message);
    // Still return generic success to avoid leaking info
    res.json({ message: GENERIC_MESSAGE });
  }
});

// ─── POST /reset-password (FR-07, AC-07, AC-08) ─────────────

router.post('/reset-password', authLimiter, async (req: Request, res: Response) => {
  try {
    const { token, newPassword } = req.body;

    if (typeof token !== 'string' || token.length === 0) {
      res.status(400).json({
        error: { code: 'INVALID_OR_EXPIRED_TOKEN', message: 'Token không hợp lệ hoặc đã hết hạn' },
      });
      return;
    }

    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.valid) {
      res.status(422).json({ error: { code: 'WEAK_PASSWORD', message: passwordCheck.error } });
      return;
    }

    // B-09: "claim" token bằng MỘT câu UPDATE nguyên tử trong transaction.
    // Cơ chế SELECT → kiểm tra used_at → UPDATE cũ cho phép 2 request song
    // song dùng cùng một token đều qua được kiểm tra. Nay điều kiện
    // used_at IS NULL + chưa hết hạn (AC-07/AC-08) nằm ngay trong WHERE
    // của UPDATE ... RETURNING: chỉ request đầu tiên lấy được row, các
    // request sau nhận 0 row → 400. Đổi mật khẩu nằm cùng transaction
    // với việc claim nên không có trạng thái nửa vời.
    const tokenHash = hashToken(token);
    const newHash = await hashPassword(newPassword);

    const client = await pool.connect();
    let accountId: string;
    try {
      await client.query('BEGIN');

      const claim = await client.query(
        `UPDATE password_reset_tokens
         SET used_at = now()
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING account_id`,
        [tokenHash]
      );

      if (claim.rows.length === 0) {
        await client.query('ROLLBACK');
        res.status(400).json({
          error: { code: 'INVALID_OR_EXPIRED_TOKEN', message: 'Token không hợp lệ hoặc đã hết hạn' },
        });
        return;
      }

      accountId = claim.rows[0].account_id;

      await client.query(
        'UPDATE accounts SET password_hash = $1, updated_at = now() WHERE id = $2',
        [newHash, accountId]
      );

      // Thu hồi phiên (migration 016): đặt lại mật khẩu phải cắt MỌI phiên
      // đã cấp trước đó ở mọi thiết bị — tăng token_version nguyên tử
      // trong cùng transaction với claim token + đổi mật khẩu.
      await bumpTokenVersion(accountId, client);

      await client.query('COMMIT');
    } catch (txErr) {
      try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
      throw txErr;
    } finally {
      client.release();
    }

    console.log(`[Auth] Password reset successful for account ${accountId}`);

    res.json({ message: 'Mật khẩu đã được đặt lại thành công' });
  } catch (err) {
    console.error('[Auth] Reset-password error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi đặt lại mật khẩu' } });
  }
});

// ─── POST /change-password (FR-05, AC-05) ───────────────────

router.post('/change-password', authLimiter, requireAuth, async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
      res.status(422).json({
        error: { code: 'VALIDATION_ERROR', message: 'Mật khẩu hiện tại không được để trống' },
      });
      return;
    }

    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.valid) {
      res.status(422).json({ error: { code: 'WEAK_PASSWORD', message: passwordCheck.error } });
      return;
    }

    // Get current password hash
    const result = await pool.query(
      'SELECT password_hash FROM accounts WHERE id = $1',
      [req.accountId]
    );

    if (result.rows.length === 0) {
      res.status(401).json({
        error: { code: 'UNAUTHENTICATED', message: 'Tài khoản không tồn tại' },
      });
      return;
    }

    // Tài khoản Google chưa có mật khẩu (password_hash NULL,
    // migration 041): không có "mật khẩu hiện tại" để verify —
    // trả hướng dẫn đặt mật khẩu lần đầu qua Quên mật khẩu (luồng
    // reset ghi password_hash như thường) thay vì verify trên null.
    if (result.rows[0].password_hash === null || result.rows[0].password_hash === undefined) {
      res.status(400).json({
        error: {
          code: 'NO_PASSWORD_SET',
          message: 'Tài khoản này chưa có mật khẩu — hãy đặt mật khẩu qua "Quên mật khẩu" để có thể đăng nhập và đổi mật khẩu bằng mật khẩu.',
        },
      });
      return;
    }

    // Verify current password (AC-05)
    const valid = await verifyPassword(currentPassword, result.rows[0].password_hash);
    if (!valid) {
      res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Mật khẩu hiện tại không đúng' },
      });
      return;
    }

    // Hash new password and update
    const newHash = await hashPassword(newPassword);
    await pool.query(
      'UPDATE accounts SET password_hash = $1, updated_at = now() WHERE id = $2',
      [newHash, req.accountId]
    );

    // Thu hồi phiên (migration 016): tăng token_version để cắt mọi phiên
    // đã cấp trước đó ở các thiết bị khác, rồi cấp lại cookie tươi (mang
    // tv mới) cho CHÍNH phiên đang đổi mật khẩu — người dùng hợp lệ không
    // bị đăng xuất oan, trong khi token cũ ở nơi khác đều bị requireAuth
    // và authenticateProfile từ chối.
    const newTokenVersion = await bumpTokenVersion(req.accountId as string);
    setAuthCookie(res, signToken({
      accountId: req.accountId,
      email: req.accountEmail,
      tv: newTokenVersion,
    }));

    console.log(`[Auth] Password changed for account ${req.accountId}`);

    res.json({ message: 'Đổi mật khẩu thành công' });
  } catch (err) {
    console.error('[Auth] Change-password error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi đổi mật khẩu' } });
  }
});

export default router;
