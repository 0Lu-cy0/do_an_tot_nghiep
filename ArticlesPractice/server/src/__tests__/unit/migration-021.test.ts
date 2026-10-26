/**
 * PM-01 — migration 021 (article_attempts.punctuation_mode):
 *
 *  1. Runner (runMigrations) có đăng ký 021 và chạy nó SAU 020,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại — runner chạy toàn
 *     bộ migration mỗi lần server khởi động) không lỗi.
 *  3. Nội dung SQL của 021 có chốt idempotent: DO block kiểm tra
 *     bảng tồn tại + ADD COLUMN IF NOT EXISTS (cùng mẫu 018 đã chạy
 *     ổn trên production), cột BOOLEAN NOT NULL DEFAULT false để
 *     dòng cũ/client cũ đều mang nghĩa "tắt".
 *
 * Tầng kiểm chứng này là mock pool như toàn bộ suite server; tính
 * idempotent trên PostgreSQL thật nằm ở chính cấu trúc SQL ở mục 3
 * (và được kiểm chứng tay trên PG scratch khi thi công).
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

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  } as never);
});

describe('migration 021 — punctuation_mode (PM-01)', () => {
  it('runner phát hành SQL của 021 (chứa punctuation_mode) sau SQL của 020', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx020 = queries.findIndex((q) => q.includes('job_idempotency_keys'));
    const idx021 = queries.findIndex((q) => q.includes('punctuation_mode'));

    expect(idx020).toBeGreaterThanOrEqual(0);
    expect(idx021).toBeGreaterThan(idx020);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();

    const queries = issuedQueries();
    // Đếm theo câu lệnh ĐẶC TRƯNG của 021 (ADD COLUMN ... trên
    // article_attempts): từ migration 032 (2026-10-26), bảng
    // article_progress cũng có cột punctuation_mode nên từ khoá
    // trần "punctuation_mode" không còn nhận diện duy nhất 021.
    // Kỳ vọng giữ nguyên: SQL của 021 phát hành đúng 1 lần/boot.
    expect(
      queries.filter((q) => q.includes('ADD COLUMN IF NOT EXISTS punctuation_mode'))
    ).toHaveLength(2);
  });

  it('SQL 021 có chốt idempotent IF NOT EXISTS + DO block, cột BOOLEAN NOT NULL DEFAULT false', async () => {
    await runMigrations();

    const sql021 = issuedQueries().find((q) => q.includes('punctuation_mode'))!;
    expect(sql021).toContain('ADD COLUMN IF NOT EXISTS punctuation_mode BOOLEAN NOT NULL DEFAULT false');
    expect(sql021).toContain("tablename = 'article_attempts'");
  });
});
