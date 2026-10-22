import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// db/index.ts đọc env ngay khi import và tạo Pool ở cấp module, nên mỗi ca
// phải reset module rồi import lại để env mới có hiệu lực.
const ORIGINAL_PG_SSL = process.env.PG_SSL;

async function loadPoolOptions() {
  vi.resetModules();
  const { pool } = await import('../../db/index');
  const options = (pool as unknown as { options: { ssl?: unknown } }).options;
  await pool.end();
  return options;
}

describe('db pool — PG_SSL', () => {
  beforeEach(() => {
    delete process.env.PG_SSL;
  });

  afterEach(() => {
    if (ORIGINAL_PG_SSL === undefined) delete process.env.PG_SSL;
    else process.env.PG_SSL = ORIGINAL_PG_SSL;
    vi.resetModules();
  });

  it('không đặt PG_SSL → ssl undefined (giữ hành vi cũ)', async () => {
    const options = await loadPoolOptions();
    expect(options.ssl).toBeUndefined();
  });

  it("PG_SSL='false' → ssl undefined", async () => {
    process.env.PG_SSL = 'false';
    const options = await loadPoolOptions();
    expect(options.ssl).toBeUndefined();
  });

  it("PG_SSL='true' → ssl { rejectUnauthorized: false } (Neon)", async () => {
    process.env.PG_SSL = 'true';
    const options = await loadPoolOptions();
    expect(options.ssl).toEqual({ rejectUnauthorized: false });
  });
});
