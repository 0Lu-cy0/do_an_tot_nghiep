/**
 * Auth Routes — /api/auth/*
 * Spec: SPEC_AUTH_MODULE.md Section 7
 *
 * POST /register       — Create account + profile + set JWT cookie
 * POST /login          — Authenticate + set JWT cookie
 * GET  /me             — Get current session info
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
import { setAuthCookie, clearAuthCookie } from '../auth/cookieConfig';
import { generateResetToken, hashToken, getTokenExpiry } from '../auth/resetToken';
import { validateEmail, validatePassword, validateDisplayName } from '../auth/validators';
import { sendResetPasswordEmail } from '../auth/emailService';
import { requireAuth } from '../middleware/authMiddleware';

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
    const { email, password, displayName } = req.body;

    // Validate inputs
    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: emailCheck.error } });
      return;
    }
    const passwordCheck = validatePassword(password);
    if (!passwordCheck.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: passwordCheck.error } });
      return;
    }
    const nameCheck = validateDisplayName(displayName);
    if (!nameCheck.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: nameCheck.error } });
      return;
    }

    // Hash password (SR-01: argon2id, never store plaintext)
    const passwordHash = await hashPassword(password);

    // B-09: tạo account + profile trong MỘT transaction trên cùng client.
    // Trước đây 3 query rời trên pool: lỗi ở bước tạo profile để lại tài
    // khoản mồ côi (đăng ký lại 409 nhưng login không dùng được practice),
    // và 2 request đồng thời cùng email có thể trả 500 thay vì 409.
    const client = await pool.connect();
    let account: { id: string; email: string; display_name: string };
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

      // Create account
      const accountResult = await client.query(
        `INSERT INTO accounts (email, password_hash, display_name)
         VALUES ($1, $2, $3)
         RETURNING id, email, display_name, avatar, created_at`,
        [email.trim(), passwordHash, displayName.trim()]
      );
      account = accountResult.rows[0];

      // Create linked profile (account_id set, guest_id NULL, rp=0)
      await client.query(
        `INSERT INTO profiles (id, display_name, avatar, rp, account_id)
         VALUES (gen_random_uuid()::text, $1, $2, 0, $3)`,
        [displayName.trim(), '👤', account.id]
      );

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

    // Sign JWT and set cookie
    const token = signToken({ accountId: account.id, email: account.email });
    setAuthCookie(res, token);

    console.log(`[Auth] New account registered: ${account.email} (${account.id})`);

    res.status(201).json({
      id: account.id,
      email: account.email,
      displayName: account.display_name,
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
      'SELECT id, email, password_hash, display_name, avatar FROM accounts WHERE email = $1',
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

    // Verify password
    const valid = await verifyPassword(password, account.password_hash);
    if (!valid) {
      res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Email hoặc mật khẩu không đúng' },
      });
      return;
    }

    // Sign JWT and set cookie
    const token = signToken({ accountId: account.id, email: account.email });
    setAuthCookie(res, token);

    console.log(`[Auth] Login successful: ${account.email}`);

    res.json({
      id: account.id,
      email: account.email,
      displayName: account.display_name,
    });
  } catch (err) {
    console.error('[Auth] Login error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi đăng nhập' } });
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

      await pool.query(
        `INSERT INTO password_reset_tokens (account_id, token_hash, expires_at)
         VALUES ($1, $2, $3)`,
        [account.id, hashed, expiresAt]
      );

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

router.post('/change-password', requireAuth, async (req: Request, res: Response) => {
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

    console.log(`[Auth] Password changed for account ${req.accountId}`);

    res.json({ message: 'Đổi mật khẩu thành công' });
  } catch (err) {
    console.error('[Auth] Change-password error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi đổi mật khẩu' } });
  }
});

export default router;
