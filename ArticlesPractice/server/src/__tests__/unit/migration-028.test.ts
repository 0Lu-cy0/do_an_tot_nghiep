/**
 * CEFR GĐ1 — migration 028 (word_definitions.cefr_basis):
 *
 *  1. Runner (runMigrations) có đăng ký 028 và chạy nó SAU 027,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại) không lỗi.
 *  3. Nội dung SQL có các chốt idempotent then chốt: DO block kiểm
 *     tra bảng word_definitions tồn tại, ADD COLUMN IF NOT EXISTS
 *     cefr_basis, CHECK tập giá trị basis chỉ cộng khi constraint
 *     chưa tồn tại; migration KHÔNG chứa UPDATE dữ liệu (không
 *     backfill, không đổi cấp/cờ trong migration).
 *
 * Khuôn theo migration-026.test.ts (mock pool); idempotent trên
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

function sql028(): string {
  return issuedQueries().find((q) => q.includes('cefr_basis'))!;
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

describe('migration 028 — word_definitions.cefr_basis (CEFR GĐ1)', () => {
  it('runner phát hành SQL của 028 sau SQL của 027', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx027 = queries.findIndex((q) => q.includes('article_quizzes'));
    const idx028 = queries.findIndex((q) => q.includes('cefr_basis'));

    expect(idx027).toBeGreaterThanOrEqual(0);
    expect(idx028).toBeGreaterThan(idx027);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();

    const queries = issuedQueries();
    expect(queries.filter((q) => q.includes('cefr_basis'))).toHaveLength(2);
  });

  it('cefr_basis: DO block có chốt tồn tại + ADD COLUMN IF NOT EXISTS + CHECK đủ 8 giá trị', async () => {
    await runMigrations();

    const sql = sql028();
    expect(sql).toContain("tablename = 'word_definitions'");
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS cefr_basis');
    expect(sql).toContain('word_definitions_cefr_basis_check');
    for (const v of ['frame', 'evidence', 'efllex', 'family_inflection',
                     'family_derivation', 'freq_default', 'llm_suggested',
                     'unknown']) {
      expect(sql).toContain(`'${v}'`);
    }
  });

  it('migration thuần cộng cột: không UPDATE/INSERT dữ liệu nào', async () => {
    await runMigrations();

    const sql = sql028();
    // Bỏ phần comment rollback ở cuối file trước khi kiểm.
    const active = sql.split('/* Rollback')[0];
    expect(active).not.toMatch(/\bUPDATE\s+word_definitions\b/i);
    expect(active).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(active).not.toMatch(/\bDELETE\s+FROM\b/i);
  });
});
