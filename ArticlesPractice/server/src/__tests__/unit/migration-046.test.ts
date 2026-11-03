/**
 * Migration 046 (nguồn chạy lại của job URL — jobs.source_url /
 * jobs.title / jobs.resume_attempts; đợt sửa OOM tạo bài qua URL,
 * 2026-11-03):
 *
 *  1. Runner (runMigrations) có đăng ký 046 và chạy nó SAU 045,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại) không lỗi.
 *  3. Nội dung SQL có đủ 3 cột với ADD COLUMN IF NOT EXISTS;
 *     migration KHÔNG chứa lệnh sửa dữ liệu (UPDATE/DELETE/
 *     INSERT) — chỉ thêm cột.
 *
 * Khuôn theo migration-037.test.ts (mock pool); idempotent trên
 * PostgreSQL thật được kiểm chứng riêng ở vòng mở cổng.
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

function sql046(): string {
  return issuedQueries().find((q) => q.includes('resume_attempts'))!;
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

describe('migration 046 — nguồn chạy lại của job URL', () => {
  it('runner phát hành SQL của 046 sau SQL của 045', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx045 = queries.findIndex((q) => q.includes('typing_diagnosis_force_usage'));
    const idx046 = queries.findIndex((q) => q.includes('resume_attempts'));

    expect(idx045).toBeGreaterThanOrEqual(0);
    expect(idx046).toBeGreaterThan(idx045);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();
  });

  it('SQL thêm đúng 3 cột kèm IF NOT EXISTS và không sửa dữ liệu', async () => {
    await runMigrations();

    const sql = sql046();
    expect(sql).toBeDefined();
    expect(sql).toMatch(/ALTER TABLE jobs ADD COLUMN IF NOT EXISTS source_url TEXT/i);
    expect(sql).toMatch(/ALTER TABLE jobs ADD COLUMN IF NOT EXISTS title TEXT/i);
    expect(sql).toMatch(/ALTER TABLE jobs ADD COLUMN IF NOT EXISTS resume_attempts INT NOT NULL DEFAULT 0/i);
    // Chỉ thêm cột — không đụng dữ liệu hiện hữu.
    expect(sql).not.toMatch(/\bUPDATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\b/i);
    expect(sql).not.toMatch(/\bINSERT\b/i);
  });
});
