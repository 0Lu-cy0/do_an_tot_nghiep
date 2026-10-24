/**
 * TT-02 đợt 1 — migration 025 (tiền đề dữ liệu + cache chẩn đoán):
 *
 *  1. Runner (runMigrations) có đăng ký 025 và chạy nó SAU 024,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại — runner chạy toàn
 *     bộ migration mỗi lần server khởi động) không lỗi.
 *  3. Nội dung SQL của 025 có các chốt idempotent then chốt:
 *     CREATE TABLE/INDEX IF NOT EXISTS cho attempt_word_errors
 *     (UNIQUE (attempt_id, word), FK về article_attempts/profiles
 *     ON DELETE CASCADE, CHECK số đếm >= 1) và
 *     typing_error_diagnoses (UNIQUE (profile_id, window_days,
 *     period_end), status chỉ 'ready'/'failed' — 'insufficient'
 *     không lưu); khối nới CHECK item_kind thêm 'drill' có điều
 *     kiện NOT LIKE '%drill%' để lần chạy sau là no-op.
 *
 * Tầng kiểm chứng này là mock pool như toàn bộ suite server; tính
 * idempotent trên PostgreSQL thật được kiểm chứng riêng trên PG
 * scratch (chạy runner thật 2 lần liên tiếp, đối chiếu schema).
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

function sql025(): string {
  return issuedQueries().find((q) => q.includes('attempt_word_errors'))!;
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

describe('migration 025 — attempt_word_errors + typing_error_diagnoses + item_kind drill (TT-02)', () => {
  it('runner phát hành SQL của 025 sau SQL của 024', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx024 = queries.findIndex((q) => q.includes('word_tags'));
    const idx025 = queries.findIndex((q) => q.includes('attempt_word_errors'));

    expect(idx024).toBeGreaterThanOrEqual(0);
    expect(idx025).toBeGreaterThan(idx024);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();

    const queries = issuedQueries();
    expect(queries.filter((q) => q.includes('attempt_word_errors'))).toHaveLength(2);
  });

  it('tạo attempt_word_errors IF NOT EXISTS với UNIQUE (attempt_id, word), FK cascade và CHECK >= 1', async () => {
    await runMigrations();

    const sql = sql025();
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS attempt_word_errors');
    // article_attempts.id là TEXT trên schema hiệu lực (007 thắng
    // IF NOT EXISTS trước 011) — attempt_id TEXT mới dựng được FK
    expect(sql).toContain('attempt_id      TEXT NOT NULL REFERENCES article_attempts(id) ON DELETE CASCADE');
    expect(sql).toContain('REFERENCES profiles(id) ON DELETE CASCADE');
    expect(sql).toContain('UNIQUE (attempt_id, word)');
    expect(sql).toContain('CHECK (error_positions >= 1)');
    expect(sql).toContain('CHECK (occurrences >= 1)');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_attempt_word_errors_profile_time');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_attempt_word_errors_profile_word');
  });

  it('tạo typing_error_diagnoses IF NOT EXISTS với UNIQUE (profile_id, window_days, period_end); status không gồm insufficient', async () => {
    await runMigrations();

    const sql = sql025();
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS typing_error_diagnoses');
    expect(sql).toContain('UNIQUE (profile_id, window_days, period_end)');
    expect(sql).toContain("CHECK (status IN ('ready', 'failed'))");
    expect(sql).toContain("CHECK (source IN ('ai', 'rules'))");
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_typing_diagnoses_profile_time');
  });

  it("khối nới CHECK item_kind thêm 'drill' có điều kiện chưa-chứa-drill (idempotent)", async () => {
    await runMigrations();

    const sql = sql025();
    expect(sql).toContain('vocab_session_items');
    expect(sql).toContain('item_kind');
    expect(sql).toMatch(/NOT LIKE '%''drill''%'/);
    expect(sql).toContain("''new'', ''review'', ''lookup'', ''drill''");
  });
});
