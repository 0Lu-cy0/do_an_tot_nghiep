/**
 * Token version — lõi của cơ chế thu hồi phiên (session revocation)
 * Migration: 016_token_version.sql
 *
 * Mỗi tài khoản có một số nguyên `accounts.token_version`. Khi ký JWT
 * tài khoản, server nhúng phiên bản hiện tại vào claim `tv`; requireAuth
 * đối chiếu `tv` với giá trị trong DB sau mỗi request. Đổi/đặt lại mật
 * khẩu gọi bumpTokenVersion() để tăng phiên bản — mọi JWT đã cấp trước
 * đó (ở mọi thiết bị, kể cả token bị lộ) lập tức bị requireAuth từ chối
 * 401 dù chưa hết hạn 7 ngày.
 *
 * Token KHÁCH (guest) không dùng cơ chế này: guest JWT không có
 * accountId và không đi qua requireAuth.
 */

import { pool } from '../db';

/**
 * Bộ thực thi SQL tối thiểu — nhận `pool` mặc định, hoặc một client đang
 * trong transaction (PoolClient của pg có cùng chữ ký query) khi nơi gọi
 * cần việc tăng version diễn ra NGUYÊN TỬ cùng thay đổi khác, ví dụ
 * reset-password claim token + UPDATE password_hash trong một transaction.
 */
interface SqlExecutor {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

/**
 * Đọc token_version hiện tại của tài khoản.
 * Ném lỗi nếu tài khoản không tồn tại — nơi gọi (login/register/requireAuth)
 * luôn làm việc với tài khoản có thật, nên im lặng trả 0 sẽ che giấu lỗi.
 */
export async function getTokenVersion(
  accountId: string,
  executor: SqlExecutor = pool,
): Promise<number> {
  const result = await executor.query(
    'SELECT token_version FROM accounts WHERE id = $1',
    [accountId],
  );
  if (result.rows.length === 0) {
    throw new Error(`[Auth] Không tìm thấy tài khoản ${accountId} khi đọc token_version`);
  }
  return result.rows[0].token_version as number;
}

/**
 * Tăng token_version của tài khoản lên 1 — hành động THU HỒI mọi JWT tài
 * khoản đã cấp trước thời điểm này. Trả về phiên bản MỚI để nơi gọi (ví dụ
 * change-password) ký lại token tươi cho chính phiên đang thực hiện, nếu
 * muốn người dùng vừa đổi mật khẩu không bị đăng xuất oan.
 * Ném lỗi nếu tài khoản không tồn tại.
 */
export async function bumpTokenVersion(
  accountId: string,
  executor: SqlExecutor = pool,
): Promise<number> {
  const result = await executor.query(
    `UPDATE accounts
     SET token_version = token_version + 1
     WHERE id = $1
     RETURNING token_version`,
    [accountId],
  );
  if (result.rows.length === 0) {
    throw new Error(`[Auth] Không tìm thấy tài khoản ${accountId} khi tăng token_version`);
  }
  return result.rows[0].token_version as number;
}
