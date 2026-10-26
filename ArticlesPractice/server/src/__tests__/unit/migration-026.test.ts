/**
 * TT-04 — migration 026 (hồ sơ độ khó của bài + cấp tự khai báo):
 *
 *  1. Runner (runMigrations) có đăng ký 026 và chạy nó SAU 025,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại — runner chạy toàn
 *     bộ migration mỗi lần server khởi động) không lỗi.
 *  3. Nội dung SQL có các chốt idempotent then chốt: CREATE TABLE
 *     IF NOT EXISTS article_difficulty (PK + FK practice_articles
 *     ON DELETE CASCADE, CHECK cấp A1..C2, distribution JSONB);
 *     khối ALTER vocab_study_settings bọc trong DO block có kiểm
 *     tra bảng tồn tại, ADD COLUMN IF NOT EXISTS current_level và
 *     CHECK chỉ cộng khi constraint chưa tồn tại.
 *
 * Khuôn theo migration-025.test.ts (mock pool); idempotent trên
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

function sql026(): string {
  return issuedQueries().find((q) => q.includes('article_difficulty'))!;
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

describe('migration 026 — article_difficulty + vocab_study_settings.current_level (TT-04)', () => {
  it('runner phát hành SQL của 026 sau SQL của 025', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx025 = queries.findIndex((q) => q.includes('typing_error_diagnoses'));
    const idx026 = queries.findIndex((q) => q.includes('article_difficulty'));

    expect(idx025).toBeGreaterThanOrEqual(0);
    expect(idx026).toBeGreaterThan(idx025);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();

    const queries = issuedQueries();
    expect(queries.filter((q) => q.includes('article_difficulty'))).toHaveLength(2);
  });

  it('tạo article_difficulty IF NOT EXISTS với PK/FK cascade, CHECK cấp và JSONB distribution', async () => {
    await runMigrations();

    const sql = sql026();
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS article_difficulty');
    expect(sql).toContain('REFERENCES practice_articles(id) ON DELETE CASCADE');
    expect(sql).toContain("level IN ('A1','A2','B1','B2','C1','C2')");
    expect(sql).toContain('distribution');
    expect(sql).toContain('JSONB');
    expect(sql).toContain('algo_version');
    expect(sql).toContain('tagged_suggested_count');
  });

  it('current_level: DO block có chốt tồn tại + ADD COLUMN IF NOT EXISTS + CHECK có điều kiện', async () => {
    await runMigrations();

    const sql = sql026();
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS current_level');
    expect(sql).toContain("tablename = 'vocab_study_settings'");
    expect(sql).toContain('vocab_study_settings_current_level_check');
    expect(sql).toContain("current_level IN ('A1','A2','B1','B2','C1','C2')");
  });
});
