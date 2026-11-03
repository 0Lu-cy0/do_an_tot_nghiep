/**
 * Guard chk_wcs_mode ở migration 008 + 043 (đợt sửa migration
 * 046 không áp được lên production, 2026-11-03):
 *
 *  Gốc rễ: runner chạy toàn bộ migration nối tiếp mỗi boot,
 *  không có try/catch từng migration. Migration 008 mỗi boot
 *  ADD lại chk_wcs_mode với tập mode cũ (thiếu 'daily_chain'
 *  của 043) → dữ liệu production có sẵn dòng 'daily_chain'
 *  nên câu ADD ném check_violation → chuỗi chết tại 008 →
 *  mọi migration sau (gồm 046) không bao giờ được áp.
 *
 *  1. SQL 008: chk_wcs_mode dùng tập mode đầy đủ khớp 043
 *     (có 'daily_chain') và câu ADD nằm TRONG khối DO/EXCEPTION
 *     WHEN check_violation → RAISE NOTICE.
 *  2. SQL 043: câu ADD chk_wcs_mode cũng nằm trong khối guard
 *     tương tự.
 *  3. Runner vẫn đăng ký đủ chuỗi tới 046 (SQL 046 phát hành
 *     sau SQL 008 và SQL 043).
 *
 * Khuôn theo migration-046.test.ts (mock pool); hành vi guard
 * trên PostgreSQL thật được kiểm chứng riêng ở vòng mở cổng.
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

// Chuỗi phân biệt duy nhất của từng file migration trong chuỗi.
function sql008(queries: string[]): string {
  return queries.find((q) => q.includes('chk_profiles_rp'))!;
}

function sql043(queries: string[]): string {
  return queries.find((q) => q.includes('word_chain_daily_attempts'))!;
}

const FULL_MODE_SET =
  /ADD CONSTRAINT chk_wcs_mode\s+CHECK \(mode IN \('solo_rank', 'custom_room', 'vocab_practice', 'daily_chain'\)\)/i;

// Câu ADD phải nằm giữa DO $$ mở gần nhất phía trước và
// EXCEPTION WHEN check_violation phía sau — tức thật sự được
// khối guard bao bọc, không chỉ là các chuỗi rời rạc cùng file.
function expectAddGuarded(sql: string): void {
  const idxAdd = sql.search(/ADD CONSTRAINT chk_wcs_mode/i);
  const idxDo = sql.lastIndexOf('DO $$', idxAdd);
  const idxException = sql.search(/EXCEPTION\s+WHEN\s+check_violation\s+THEN/i);
  // Tìm RAISE NOTICE từ sau EXCEPTION (comment đầu file cũng có
  // thể nhắc chữ này — occurrence phải thuộc về nhánh xử lý lỗi).
  const idxNotice = sql.indexOf('RAISE NOTICE', idxException);

  expect(idxAdd).toBeGreaterThanOrEqual(0);
  expect(idxDo).toBeGreaterThanOrEqual(0);
  expect(idxDo).toBeLessThan(idxAdd);
  expect(idxException).toBeGreaterThan(idxAdd);
  expect(idxNotice).toBeGreaterThan(idxException);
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

describe('guard chk_wcs_mode — migration 008 + 043', () => {
  it('008 dùng tập mode đầy đủ (có daily_chain) cho chk_wcs_mode', async () => {
    await runMigrations();

    const sql = sql008(issuedQueries());
    expect(sql).toBeDefined();
    expect(sql).toMatch(FULL_MODE_SET);
  });

  it('008 bọc câu ADD chk_wcs_mode trong DO/EXCEPTION check_violation', async () => {
    await runMigrations();

    expectAddGuarded(sql008(issuedQueries()));
  });

  it('043 bọc câu ADD chk_wcs_mode trong DO/EXCEPTION check_violation', async () => {
    await runMigrations();

    const sql = sql043(issuedQueries());
    expect(sql).toBeDefined();
    expect(sql).toMatch(FULL_MODE_SET);
    expectAddGuarded(sql);
  });

  it('runner vẫn đăng ký đủ chuỗi tới 046 (046 chạy sau 008 và 043)', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx008 = queries.findIndex((q) => q.includes('chk_profiles_rp'));
    const idx043 = queries.findIndex((q) => q.includes('word_chain_daily_attempts'));
    const idx046 = queries.findIndex((q) => q.includes('resume_attempts'));

    expect(idx008).toBeGreaterThanOrEqual(0);
    expect(idx043).toBeGreaterThan(idx008);
    expect(idx046).toBeGreaterThan(idx043);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();
  });
});
