import { pool } from './index';

// ─── Khoá idempotency cho tạo job (P2-14, migration 020) ────
// Hợp đồng: POST /api/practice/upload + /upload-url nhận header
// `Idempotency-Key` tuỳ chọn. Khoá theo (account_id, key):
//   - middleware idempotentReplay tra findIdempotentJob() trước
//     khi tạo: trúng → trả lại job_id gốc (202), không tạo mới.
//   - handler, sau khi createJob thành công, gọi
//     claimIdempotentJob() để ghi khoá. Hai request đồng thời
//     cùng khoá có thể cùng lọt qua bước tra — INSERT ... ON
//     CONFLICT DO NOTHING phân xử: bên thua nhận job_id của bên
//     thắng và phải tự dọn job thừa vừa tạo (xem practice.route).
// Thời hạn khoá: 24 giờ (DEFAULT của cột expires_at). Dọn lười:
// mỗi lần tra/claim đều xoá trước các dòng ĐÃ hết hạn của đúng
// cặp (account_id, key) đó — đủ cho đúng hợp đồng, không cần
// job nền quét bảng.
//
// Suy giảm mềm (cùng tiền lệ jobs.ts / dictionary lookupCache):
// server vẫn boot khi runMigrations lỗi, nên DB thiếu bảng 020
// là trạng thái có thể gặp thật. Khi đó (42P01) các hàm ở đây
// thoái hoá về "không có idempotency" thay vì làm hỏng luồng
// tạo bài: find → null, claim → coi như claim thành công.

const UNDEFINED_TABLE = '42P01';
let missingTableWarned = false;

function isMissingTableError(err: unknown): boolean {
  return (err as { code?: string })?.code === UNDEFINED_TABLE;
}

function warnMissingTableOnce(): void {
  if (missingTableWarned) return;
  missingTableWarned = true;
  console.warn(
    '[Idempotency] DB chưa có bảng job_idempotency_keys (migration 020) — ' +
    'tạo job tạm chạy KHÔNG có chống trùng theo Idempotency-Key. Hãy khởi động lại server để migration tự áp.'
  );
}

/** Xoá dòng đã hết hạn của đúng cặp khoá (dọn lười khi tra cứu). */
async function deleteExpiredKey(accountId: string, key: string): Promise<void> {
  await pool.query(
    `DELETE FROM job_idempotency_keys
     WHERE account_id = $1 AND idempotency_key = $2 AND expires_at <= now()`,
    [accountId, key],
  );
}

/**
 * Tra job_id đã ghi cho (accountId, key). Trả null khi chưa có
 * khoá, khoá đã hết hạn, hoặc DB chưa có bảng 020 (suy giảm mềm).
 */
export async function findIdempotentJob(accountId: string, key: string): Promise<string | null> {
  try {
    await deleteExpiredKey(accountId, key);
    const result = await pool.query(
      `SELECT job_id FROM job_idempotency_keys
       WHERE account_id = $1 AND idempotency_key = $2`,
      [accountId, key],
    );
    if (result.rows.length === 0) return null;
    return result.rows[0].job_id as string;
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    warnMissingTableOnce();
    return null;
  }
}

export type ClaimResult =
  | { claimed: true }
  | { claimed: false; existingJobId: string };

/**
 * Ghi khoá (accountId, key) → jobId sau khi job đã tạo. Nguyên
 * tử bằng INSERT ... ON CONFLICT DO NOTHING: nếu một request
 * đồng thời khác đã claim trước, trả claimed:false kèm job_id
 * của bên thắng để handler dọn job thừa và trả job_id gốc.
 * DB chưa có bảng 020 → claimed:true (suy giảm mềm như find).
 */
export async function claimIdempotentJob(
  accountId: string,
  key: string,
  jobId: string,
): Promise<ClaimResult> {
  try {
    await deleteExpiredKey(accountId, key);
    const inserted = await pool.query(
      `INSERT INTO job_idempotency_keys (account_id, idempotency_key, job_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (account_id, idempotency_key) DO NOTHING
       RETURNING job_id`,
      [accountId, key, jobId],
    );
    if (inserted.rows.length > 0) return { claimed: true };

    const existing = await pool.query(
      `SELECT job_id FROM job_idempotency_keys
       WHERE account_id = $1 AND idempotency_key = $2`,
      [accountId, key],
    );
    if (existing.rows.length > 0) {
      return { claimed: false, existingJobId: existing.rows[0].job_id as string };
    }
    // Hàng vừa xung đột đã hết hạn/bị dọn giữa hai câu lệnh —
    // coi như claim thành công với job của chính request này.
    return { claimed: true };
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    warnMissingTableOnce();
    return { claimed: true };
  }
}
