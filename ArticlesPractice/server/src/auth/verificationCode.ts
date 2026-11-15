/**
 * Mã xác thực email 6 số — đợt XÁC THỰC EMAIL + AUTH-01 (15/11/2026).
 *
 * Khuôn theo resetToken.ts (token đặt lại mật khẩu, migration 005)
 * nhưng khác ở bản chất bí mật: mã 6 số có entropy thấp (10^6 khả
 * năng) nên lớp bảo vệ không nằm ở độ dài mã mà ở bộ ba chốt:
 *  - code_hash = SHA-256(`code:accountId`) — hash trói vào tài
 *    khoản, không tra chéo được giữa các tài khoản, DB lộ cũng
 *    không dùng thẳng được mã;
 *  - hạn sống 10 phút + dùng một lần (used_at, khuôn 005);
 *  - bộ đếm `attempts`: sai quá 5 lần thì mã bị VÔ HIỆU — phải
 *    xin mã mới (kèm cooldown 60 giây + trần 5 mã/ngày ở tầng
 *    route resend). 10^6 khả năng với tối đa 5 lần thử/mã là đủ
 *    cho quy mô này (điểm AUTH-04 của báo cáo bảo mật 2026-10-28:
 *    "đếm lỗi theo tài khoản" — cột attempts chính là lớp đó).
 *
 * Mã thô chỉ tồn tại trong bộ nhớ của tiến trình cấp mã và trong
 * email gửi đi — KHÔNG log mã thô ở production (emailService chỉ
 * in ở chế độ dev sau vá OPS-02).
 */

import crypto from 'crypto';
import { pool } from '../db';

export const VERIFICATION_CODE_TTL_MINUTES = 10;
export const VERIFICATION_CODE_MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SECONDS = 60;
export const RESEND_DAILY_LIMIT = 5;

/** Sinh mã 6 chữ số (đệm 0 ở đầu) bằng nguồn ngẫu nhiên mật mã. */
export function generateVerificationCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Hash của mã, trói vào tài khoản sở hữu mã. */
export function hashVerificationCode(code: string, accountId: string): string {
  return crypto.createHash('sha256').update(`${code}:${accountId}`).digest('hex');
}

interface CodeRow {
  id: string;
  code_hash: string;
  expires_at: Date | string;
  attempts: number;
  used_at: Date | string | null;
  created_at: Date | string;
}

/** Dòng mã MỚI NHẤT của tài khoản — mã đang xét hiệu lực duy nhất. */
async function getLatestCodeRow(accountId: string): Promise<CodeRow | null> {
  const result = await pool.query(
    `SELECT id, code_hash, expires_at, attempts, used_at, created_at
     FROM email_verification_codes
     WHERE account_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [accountId]
  );
  return (result.rows[0] as CodeRow | undefined) ?? null;
}

/**
 * Cấp mã mới cho tài khoản: huỷ MỌI mã chưa dùng trước đó (tại một
 * thời điểm chỉ một mã sống — cùng kỷ luật token reset ở
 * forgot-password) rồi chèn mã mới, tất cả trong MỘT transaction.
 * Trả mã thô để nơi gọi gửi qua email; không nơi nào được log mã
 * thô ở production.
 */
export async function issueVerificationCode(accountId: string): Promise<string> {
  const code = generateVerificationCode();
  const codeHash = hashVerificationCode(code, accountId);
  const expiresAt = new Date(Date.now() + VERIFICATION_CODE_TTL_MINUTES * 60 * 1000);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `UPDATE email_verification_codes
       SET used_at = now()
       WHERE account_id = $1 AND used_at IS NULL`,
      [accountId]
    );

    await client.query(
      `INSERT INTO email_verification_codes (account_id, code_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [accountId, codeHash, expiresAt]
    );

    await client.query('COMMIT');
  } catch (txErr) {
    try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
    throw txErr;
  } finally {
    client.release();
  }

  return code;
}

export type VerifyCodeFailure =
  | 'CODE_NOT_FOUND'
  | 'CODE_EXPIRED'
  | 'CODE_TOO_MANY_ATTEMPTS'
  | 'CODE_INVALID';

export type VerifyCodeResult = { ok: true } | { ok: false; code: VerifyCodeFailure };

/**
 * Kiểm mã người dùng nhập cho tài khoản:
 *  - không có mã sống (chưa cấp / đã dùng / đã bị huỷ khi cấp mã
 *    mới hơn) → CODE_NOT_FOUND;
 *  - mã mới nhất đã hết hạn 10 phút → CODE_EXPIRED;
 *  - mã đã chạm trần 5 lần thử sai → CODE_TOO_MANY_ATTEMPTS (kể
 *    cả khi lần này nhập ĐÚNG — mã đã vô hiệu, phải xin mã mới);
 *  - sai mã → tăng attempts bằng UPDATE nguyên tử; lần tăng chạm
 *    trần thì trả CODE_TOO_MANY_ATTEMPTS, chưa chạm thì
 *    CODE_INVALID;
 *  - đúng mã → trong MỘT transaction: chốt used_at cho mã và đặt
 *    accounts.email_verified_at = now().
 */
export async function verifyVerificationCode(
  accountId: string,
  code: string
): Promise<VerifyCodeResult> {
  const row = await getLatestCodeRow(accountId);
  if (!row || row.used_at !== null) {
    return { ok: false, code: 'CODE_NOT_FOUND' };
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return { ok: false, code: 'CODE_EXPIRED' };
  }
  if (row.attempts >= VERIFICATION_CODE_MAX_ATTEMPTS) {
    return { ok: false, code: 'CODE_TOO_MANY_ATTEMPTS' };
  }

  if (hashVerificationCode(code, accountId) !== row.code_hash) {
    const bumped = await pool.query(
      `UPDATE email_verification_codes
       SET attempts = attempts + 1
       WHERE id = $1
       RETURNING attempts`,
      [row.id]
    );
    const attempts = (bumped.rows[0]?.attempts as number | undefined) ?? row.attempts + 1;
    return {
      ok: false,
      code: attempts >= VERIFICATION_CODE_MAX_ATTEMPTS ? 'CODE_TOO_MANY_ATTEMPTS' : 'CODE_INVALID',
    };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Claim nguyên tử như token reset: chỉ request đầu tiên chốt
    // được used_at; request song song với cùng mã đúng nhận 0 row.
    const claim = await client.query(
      `UPDATE email_verification_codes
       SET used_at = now()
       WHERE id = $1 AND used_at IS NULL
       RETURNING id`,
      [row.id]
    );
    if (claim.rows.length === 0) {
      await client.query('ROLLBACK');
      return { ok: false, code: 'CODE_NOT_FOUND' };
    }

    await client.query(
      'UPDATE accounts SET email_verified_at = now() WHERE id = $1',
      [accountId]
    );

    await client.query('COMMIT');
  } catch (txErr) {
    try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
    throw txErr;
  } finally {
    client.release();
  }

  return { ok: true };
}

/**
 * Số giây cooldown còn lại trước khi được cấp mã mới (0 = cấp
 * được ngay). Dựa trên mã gần nhất của tài khoản — kể cả mã do
 * /register cấp — nên ngay sau đăng ký, gửi lại cũng phải chờ đủ
 * 60 giây như đồng hồ đếm ngược phía FE.
 */
export async function getResendCooldownSeconds(accountId: string): Promise<number> {
  const row = await getLatestCodeRow(accountId);
  if (!row) return 0;
  const elapsedMs = Date.now() - new Date(row.created_at).getTime();
  const remaining = RESEND_COOLDOWN_SECONDS - Math.floor(elapsedMs / 1000);
  return remaining > 0 ? remaining : 0;
}

/**
 * Số mã đã cấp cho tài khoản trong NGÀY HÔM NAY theo giờ Việt Nam
 * (Asia/Ho_Chi_Minh) — nguồn cho trần RESEND_DAILY_LIMIT, cùng
 * tiền lệ ngày VN của các bộ đếm trần khác (031/038/045).
 */
export async function countVerificationCodesToday(accountId: string): Promise<number> {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS count
     FROM email_verification_codes
     WHERE account_id = $1
       AND (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
           = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`,
    [accountId]
  );
  return Number(result.rows[0]?.count ?? 0);
}
