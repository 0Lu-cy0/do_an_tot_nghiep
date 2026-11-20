/**
 * Migration 051 (siết vòng làm lại Học từ — đợt GÕ NGHIÊM KHẮC +
 * SIẾT VÒNG LÀM LẠI, 2026-11-21; thiết kế
 * research_notes/vocab-strict-typing/2026-11-21-design.md mục 5):
 *
 *  1. Runner (runMigrations) có đăng ký 051 và chạy nó SAU 050,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại) không lỗi.
 *  3. Nội dung SQL có các chốt then chốt:
 *     - vocab_session_items cộng wrong_total_all INT NOT NULL
 *       DEFAULT 0 (tổng sai chưa lọc — căn cứ ứng viên vòng làm
 *       lại), retry_round INT NOT NULL DEFAULT 0 (vòng làm lại
 *       hiện tại, trần 3) và retry_passed BOOLEAN nullable
 *       (qua sạch khi spell vòng làm lại nộp 0 sai);
 *     - cả ba cột qua khối DO kiểm tra bảng tồn tại + ADD COLUMN
 *       IF NOT EXISTS — idempotent tuyệt đối như 023/048.
 *
 * Khuôn theo migration-049.test.ts (mock pool); idempotent trên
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

function sql051(): string {
  return issuedQueries().find((q) => q.includes('wrong_total_all'))!;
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

describe('migration 051 — siết vòng làm lại Học từ', () => {
  it('runner phát hành SQL của 051 sau SQL của 050', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx050 = queries.findIndex((q) => q.includes('streak_activity'));
    const idx051 = queries.findIndex((q) => q.includes('wrong_total_all'));

    expect(idx050).toBeGreaterThanOrEqual(0);
    expect(idx051).toBeGreaterThan(idx050);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();
  });

  it('SQL cộng ba cột vào vocab_session_items qua khối DO + ADD COLUMN IF NOT EXISTS', async () => {
    await runMigrations();

    const sql = sql051();
    expect(sql).toBeDefined();
    expect(sql).toMatch(/pg_tables/i);
    expect(sql).toMatch(/tablename = 'vocab_session_items'/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS wrong_total_all INT NOT NULL DEFAULT 0/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS retry_round INT NOT NULL DEFAULT 0/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS retry_passed BOOLEAN/i);
  });
});
