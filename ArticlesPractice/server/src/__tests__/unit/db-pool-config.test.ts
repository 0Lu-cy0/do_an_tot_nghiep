import { describe, it, expect, vi, afterEach } from 'vitest';

// Đợt tối ưu hiệu năng 2026-10-26 (PERF-AUDIT mục 1.5): db/index.ts
// chốt tường minh cấu hình pool thay vì để mặc định thư viện — đặc
// biệt idleTimeoutMillis 60s (mặc định node-postgres chỉ 10s, làm
// request thưa phải mở lại kết nối TCP+TLS tới Neon liên tục).
// Khuôn theo db-ssl.test.ts: pool tạo ở cấp module nên phải reset
// module rồi import lại, đọc ngược cấu hình qua pool.options.
async function loadPoolOptions() {
  vi.resetModules();
  const { pool } = await import('../../db/index');
  const options = (pool as unknown as { options: Record<string, unknown> }).options;
  await pool.end();
  return options;
}

describe('db pool — cấu hình tinh chỉnh hiệu năng', () => {
  afterEach(() => {
    vi.resetModules();
  });

  it('chốt max=10, idle 60s, connection timeout 10s, keepAlive', async () => {
    const options = await loadPoolOptions();
    expect(options.max).toBe(10);
    expect(options.idleTimeoutMillis).toBe(60_000);
    expect(options.connectionTimeoutMillis).toBe(10_000);
    expect(options.keepAlive).toBe(true);
  });

  it('giữ nguyên statement_timeout 10 giây như trước', async () => {
    const options = await loadPoolOptions();
    expect(options.statement_timeout).toBe(10_000);
  });
});
