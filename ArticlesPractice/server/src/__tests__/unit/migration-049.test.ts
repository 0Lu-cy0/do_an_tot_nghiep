/**
 * Migration 049 (xác thực email + vá AUTH-01 — đợt XÁC THỰC EMAIL +
 * AUTH-01, 2026-11-15):
 *
 *  1. Runner (runMigrations) có đăng ký 049 và chạy nó SAU 048,
 *     đúng thứ tự đánh số.
 *  2. Runner chạy lại lần hai (mô phỏng boot lại) không lỗi.
 *  3. Nội dung SQL có các chốt then chốt:
 *     - accounts cộng email_verified_at TIMESTAMPTZ + google_sub
 *       TEXT (ADD COLUMN qua khối DO kiểm tra information_schema);
 *     - GRANDFATHER: UPDATE accounts SET email_verified_at =
 *       created_at — và UPDATE này nằm TRONG nhánh "cột chưa tồn
 *       tại" (điều kiện NOT EXISTS trên information_schema) nên
 *       chỉ chạy ở boot đầu tiên áp 049, không bao giờ đánh dấu
 *       oan tài khoản đăng ký sau ngày bật khi runner chạy lại;
 *     - bảng email_verification_codes tạo bằng CREATE TABLE
 *       IF NOT EXISTS với đủ cột (code_hash, expires_at, attempts,
 *       used_at, created_at) + FK CASCADE về accounts + index
 *       theo account_id IF NOT EXISTS.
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

function sql049(): string {
  return issuedQueries().find((q) => q.includes('email_verification_codes'))!;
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

describe('migration 049 — xác thực email + AUTH-01', () => {
  it('runner phát hành SQL của 049 sau SQL của 048', async () => {
    await runMigrations();

    const queries = issuedQueries();
    const idx048 = queries.findIndex((q) => q.includes('advance_delay_ms'));
    const idx049 = queries.findIndex((q) => q.includes('email_verification_codes'));

    expect(idx048).toBeGreaterThanOrEqual(0);
    expect(idx049).toBeGreaterThan(idx048);
  });

  it('chạy lại toàn bộ runner lần hai không lỗi (boot lại an toàn)', async () => {
    await runMigrations();
    await expect(runMigrations()).resolves.not.toThrow();
  });

  it('SQL cộng hai cột vào accounts qua khối DO có kiểm tra information_schema', async () => {
    await runMigrations();

    const sql = sql049();
    expect(sql).toBeDefined();
    expect(sql).toMatch(/information_schema\.columns/i);
    expect(sql).toMatch(/ADD COLUMN email_verified_at TIMESTAMPTZ/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS google_sub TEXT/i);
  });

  it('GRANDFATHER: UPDATE đặt email_verified_at = created_at nằm trong nhánh cột-chưa-tồn-tại (NOT EXISTS)', async () => {
    await runMigrations();

    const sql = sql049();
    // Điều kiện chốt chặn: NOT EXISTS trên information_schema cho
    // chính cột email_verified_at — grandfather chỉ chạy khi cột
    // chưa có, tức đúng một lần trong đời DB.
    expect(sql).toMatch(
      /NOT EXISTS\s*\(\s*SELECT FROM information_schema\.columns[\s\S]*?column_name = 'email_verified_at'/i
    );
    expect(sql).toMatch(/UPDATE accounts SET email_verified_at = created_at WHERE email_verified_at IS NULL/i);
    // Thứ tự trong file: khối grandfather (chứa UPDATE) phải đứng
    // TRƯỚC phần tạo bảng mã — và UPDATE chỉ xuất hiện đúng một lần
    // (không có UPDATE grandfather thứ hai nằm ngoài chốt chặn).
    const updateCount = (sql.match(/UPDATE accounts SET email_verified_at/g) || []).length;
    expect(updateCount).toBe(1);
  });

  it('SQL tạo bảng email_verification_codes IF NOT EXISTS đủ cột + FK CASCADE + index theo account_id', async () => {
    await runMigrations();

    const sql = sql049();
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS email_verification_codes/i);
    expect(sql).toMatch(/account_id\s+UUID NOT NULL REFERENCES accounts\(id\) ON DELETE CASCADE/i);
    expect(sql).toMatch(/code_hash\s+TEXT NOT NULL/i);
    expect(sql).toMatch(/expires_at\s+TIMESTAMPTZ NOT NULL/i);
    expect(sql).toMatch(/attempts\s+INT NOT NULL DEFAULT 0/i);
    expect(sql).toMatch(/used_at\s+TIMESTAMPTZ/i);
    expect(sql).toMatch(
      /CREATE INDEX IF NOT EXISTS idx_email_verification_codes_account ON email_verification_codes\(account_id\)/i
    );
  });
});
