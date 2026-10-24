/**
 * Lớp thẻ (đợt ÁP BẰNG CHỨNG + LỚP THẺ) — migration 024:
 *
 *  1. Runner (runMigrations) có đăng ký 024 và chạy nó SAU 023,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại — runner chạy toàn
 *     bộ migration mỗi lần server khởi động) không lỗi.
 *  3. Nội dung SQL của 024 có các chốt idempotent then chốt: DO
 *     block kiểm tra word_definitions tồn tại + ADD COLUMN
 *     IF NOT EXISTS cefr_suggested (BOOLEAN NOT NULL DEFAULT false);
 *     CREATE TABLE/INDEX IF NOT EXISTS cho word_tags với khoá chính
 *     (word, tag) và FK word → word_definitions(word) ON DELETE
 *     CASCADE (word_definitions lấy word làm khoá chính — 002 —
 *     nên "definition_id" của thiết kế chính là word).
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

function sql024(): string {
  return issuedQueries().find((q) => q.includes('word_tags'))!;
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

describe('migration 024 — word_tags + cefr_suggested (lớp thẻ)', () => {
  it('runner phát hành SQL của 024 sau SQL của 023', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx023 = queries.findIndex((q) => q.includes('self_rating'));
    const idx024 = queries.findIndex((q) => q.includes('word_tags'));

    expect(idx023).toBeGreaterThanOrEqual(0);
    expect(idx024).toBeGreaterThan(idx023);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();

    const queries = issuedQueries();
    expect(queries.filter((q) => q.includes('word_tags'))).toHaveLength(2);
  });

  it('thêm cefr_suggested bằng DO block + ADD COLUMN IF NOT EXISTS, mặc định false', async () => {
    await runMigrations();

    const sql = sql024();
    expect(sql).toContain("tablename = 'word_definitions'");
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS cefr_suggested BOOLEAN NOT NULL DEFAULT false/);
  });

  it('tạo word_tags IF NOT EXISTS với PK (word, tag), FK về word_definitions(word) và index theo tag', async () => {
    await runMigrations();

    const sql = sql024();
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS word_tags');
    expect(sql).toContain('REFERENCES word_definitions(word) ON DELETE CASCADE');
    expect(sql).toContain('PRIMARY KEY (word, tag)');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_word_tags_tag ON word_tags (tag)');
  });
});
