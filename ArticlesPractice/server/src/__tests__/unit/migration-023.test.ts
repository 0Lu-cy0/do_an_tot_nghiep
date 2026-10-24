/**
 * TT-01 Đợt 2 (bổ sung) — migration 023 (self_rating + duration_ms
 * trên vocab_session_items):
 *
 *  1. Runner (runMigrations) có đăng ký 023 và chạy nó SAU 022,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại — runner chạy toàn
 *     bộ migration mỗi lần server khởi động) không lỗi.
 *  3. Nội dung SQL của 023 có các chốt idempotent then chốt: DO
 *     block kiểm tra bảng vocab_session_items tồn tại +
 *     ADD COLUMN IF NOT EXISTS cho cả hai cột, duration_ms mang
 *     NOT NULL DEFAULT 0 (dòng cũ nhận 0 = chưa có dữ liệu).
 *
 * Tầng kiểm chứng này là mock pool như toàn bộ suite server; tính
 * idempotent trên PostgreSQL thật được kiểm chứng riêng trên PG
 * scratch (chạy file SQL 2 lần liên tiếp, đối chiếu schema/dữ liệu).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

import { runMigrations } from '../../db/migrate';

function issuedQueries(): string[] {
  return vi.mocked(pool.query).mock.calls.map((c) => String(c[0]));
}

function sql023(): string {
  return issuedQueries().find((q) => q.includes('self_rating'))!;
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  } as never);
});

describe('migration 023 — vocab_session_items self_rating + duration_ms (TT-01)', () => {
  it('runner phát hành SQL của 023 sau SQL của 022', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx022 = queries.findIndex((q) => q.includes('vocab_study_settings'));
    const idx023 = queries.findIndex((q) => q.includes('self_rating'));

    expect(idx022).toBeGreaterThanOrEqual(0);
    expect(idx023).toBeGreaterThan(idx022);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();

    const queries = issuedQueries();
    expect(queries.filter((q) => q.includes('self_rating'))).toHaveLength(2);
  });

  it('thêm self_rating + duration_ms bằng DO block + ADD COLUMN IF NOT EXISTS, duration_ms NOT NULL DEFAULT 0', async () => {
    await runMigrations();

    const sql = sql023();
    expect(sql).toContain("tablename = 'vocab_session_items'");
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS self_rating VARCHAR(16)');
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS duration_ms INT NOT NULL DEFAULT 0/);
  });
});
