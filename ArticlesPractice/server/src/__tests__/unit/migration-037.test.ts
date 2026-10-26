/**
 * Migration 037 (index word_definitions (word varchar_pattern_ops)
 * — đợt FETCH-INFO-OPT, 2026-10-26):
 *
 *  1. Runner (runMigrations) có đăng ký 037 và chạy nó SAU 036,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại) không lỗi.
 *  3. Nội dung SQL có chốt idempotent then chốt: CREATE INDEX
 *     IF NOT EXISTS idx_word_definitions_word_pattern trên
 *     (word varchar_pattern_ops); migration KHÔNG chứa lệnh sửa
 *     dữ liệu (UPDATE/DELETE/INSERT) — chỉ thêm index.
 *
 * Khuôn theo migration-036.test.ts (mock pool); idempotent trên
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

function sql037(): string {
  return issuedQueries().find((q) => q.includes('idx_word_definitions_word_pattern'))!;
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

describe('migration 037 — index word_definitions (word varchar_pattern_ops)', () => {
  it('runner phát hành SQL của 037 sau SQL của 036', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx036 = queries.findIndex((q) => q.includes('idx_word_forms_lemma'));
    const idx037 = queries.findIndex((q) => q.includes('idx_word_definitions_word_pattern'));

    expect(idx036).toBeGreaterThanOrEqual(0);
    expect(idx037).toBeGreaterThan(idx036);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();
  });

  it('SQL tạo index đúng tên/cột kèm IF NOT EXISTS và không sửa dữ liệu', async () => {
    await runMigrations();

    const sql = sql037();
    expect(sql).toBeDefined();
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS idx_word_definitions_word_pattern\s+ON word_definitions\s*\(\s*word\s+varchar_pattern_ops\s*\)/i);
    // Chỉ thêm index — không đụng dữ liệu.
    expect(sql).not.toMatch(/\bUPDATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\b/i);
    expect(sql).not.toMatch(/\bINSERT\b/i);
  });
});
