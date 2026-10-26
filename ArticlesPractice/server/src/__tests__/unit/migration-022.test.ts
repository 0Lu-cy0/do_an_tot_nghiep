/**
 * TT-01/TT-05 Đợt 1 — migration 022 (nền học từ vựng FSRS + ghi vết tra):
 *
 *  1. Runner (runMigrations) có đăng ký 022 và chạy nó SAU 021,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại — runner chạy toàn
 *     bộ migration mỗi lần server khởi động) không lỗi.
 *  3. Nội dung SQL của 022 có các chốt idempotent then chốt: DO block
 *     kiểm tra bảng tồn tại + ADD COLUMN IF NOT EXISTS cho hai bảng mở
 *     rộng, CREATE TABLE/INDEX IF NOT EXISTS cho 4 bảng mới, backfill
 *     source='game' chỉ trên dòng NULL, và hai DEFAULT đã chốt với
 *     user (new_per_day 15, review_ratio 2).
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

function sql022(): string {
  return issuedQueries().find((q) => q.includes('vocab_study_settings'))!;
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

describe('migration 022 — vocab study FSRS + lookup events (TT-01/TT-05)', () => {
  it('runner phát hành SQL của 022 sau SQL của 021', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx021 = queries.findIndex((q) => q.includes('punctuation_mode'));
    const idx022 = queries.findIndex((q) => q.includes('vocab_study_settings'));

    expect(idx021).toBeGreaterThanOrEqual(0);
    expect(idx022).toBeGreaterThan(idx021);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();

    const queries = issuedQueries();
    // Đếm theo dấu riêng của 022 ('fsrs_state' — chỉ SQL của 022
    // chứa): từ TT-04, migration 026 cũng nhắc vocab_study_settings
    // nên chuỗi đó không còn là dấu định danh của riêng 022.
    expect(queries.filter((q) => q.includes('fsrs_state'))).toHaveLength(2);
  });

  it('mở rộng user_vocabularies bằng DO block + ADD COLUMN IF NOT EXISTS, backfill source game chỉ trên dòng NULL', async () => {
    await runMigrations();

    const sql = sql022();
    expect(sql).toContain("tablename = 'user_vocabularies'");
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS fsrs_state');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS due_at');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS wrong_total');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS mastered_at');
    expect(sql).toContain("UPDATE user_vocabularies SET source = 'game' WHERE source IS NULL");
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_user_vocab_due');
  });

  it('mở rộng vocabulary_reviews bằng DO block + ADD COLUMN IF NOT EXISTS', async () => {
    await runMigrations();

    const sql = sql022();
    expect(sql).toContain("tablename = 'vocabulary_reviews'");
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS session_id');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS grade');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS stability_after');
  });

  it('tạo 4 bảng mới bằng CREATE TABLE IF NOT EXISTS, kèm index phiên mở duy nhất', async () => {
    await runMigrations();

    const sql = sql022();
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS vocab_study_sessions');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS vocab_session_items');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS vocab_lookup_events');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS vocab_study_settings');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_vocab_sessions_one_open');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_vocab_lookup_pending');
  });

  it('DEFAULT đã chốt với user: liều 15 từ/ngày, tỉ lệ ôn 2', async () => {
    await runMigrations();

    const sql = sql022();
    expect(sql).toMatch(/new_per_day\s+SMALLINT NOT NULL DEFAULT 15/);
    expect(sql).toMatch(/review_ratio\s+SMALLINT NOT NULL DEFAULT 2/);
  });
});
