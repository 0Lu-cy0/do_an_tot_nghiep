/**
 * Migration 036 (index word_forms (lemma, form) — đợt tối ưu hiệu
 * năng PERF-AUDIT-2026-10-26):
 *
 *  1. Runner (runMigrations) có đăng ký 036 và chạy nó SAU 035,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại) không lỗi.
 *  3. Nội dung SQL có chốt idempotent then chốt: CREATE INDEX
 *     IF NOT EXISTS idx_word_forms_lemma trên (lemma, form);
 *     migration KHÔNG chứa lệnh sửa dữ liệu (UPDATE/DELETE/
 *     INSERT) — chỉ thêm index.
 *
 * Khuôn theo migration-028.test.ts (mock pool); idempotent trên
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

function sql036(): string {
  return issuedQueries().find((q) => q.includes('idx_word_forms_lemma'))!;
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

describe('migration 036 — index word_forms (lemma, form)', () => {
  it('runner phát hành SQL của 036 sau SQL của 035', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx035 = queries.findIndex((q) => q.includes('is_guest'));
    const idx036 = queries.findIndex((q) => q.includes('idx_word_forms_lemma'));

    expect(idx035).toBeGreaterThanOrEqual(0);
    expect(idx036).toBeGreaterThan(idx035);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();
  });

  it('SQL tạo index đúng tên/cột kèm IF NOT EXISTS và không sửa dữ liệu', async () => {
    await runMigrations();

    const sql = sql036();
    expect(sql).toBeDefined();
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS idx_word_forms_lemma\s+ON word_forms\s*\(\s*lemma\s*,\s*form\s*\)/i);
    // Chỉ thêm index — không đụng dữ liệu hay cấu trúc bảng.
    expect(sql).not.toMatch(/\bUPDATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\b/i);
    expect(sql).not.toMatch(/\bINSERT\b/i);
    expect(sql).not.toMatch(/\bALTER TABLE\b/i);
    expect(sql).not.toMatch(/\bDROP\b/i);
  });
});
