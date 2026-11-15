/**
 * ĐỢT 3 — RÀ SOÁT UI/UX (P6): GET /stats/summary cộng
 * `dailyActivity` — phút luyện của 7 ngày gần nhất (gồm hôm
 * nay) theo LỊCH VIỆT NAM, cho ô "Hoạt động 7 ngày" của
 * StatsPage (trước đợt này client không có nguồn trục thời
 * gian — Specs Phần 1 mục 8.6).
 *
 * Mẫu mock theo practice-stats-url-errors.test.ts: pool giả
 * theo nội dung SQL, handler lấy từ router.stack (bỏ qua
 * middleware — danh tính gán thẳng). DB giả KHÔNG mô phỏng
 * GROUP BY của PostgreSQL: nó trả sẵn các dòng đã gộp theo
 * ngày; phần "gộp đúng ngày" được khoá bằng khẳng định trên
 * CHÍNH câu SQL gửi xuống pool (GROUP BY trên ngày lịch VN
 * qua AT TIME ZONE 'Asia/Ho_Chi_Minh' + cửa sổ [start, end)
 * đúng 7 ngày VN).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { pool } from '../../db';
import { vnDateKey } from '../../game/dailySeed';

// ─── Mock DB pool ────────────────────────────────────────────
vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Mock các module nặng quanh route (như file test stats cũ) ──
vi.mock('groq-sdk', () => ({
  default: vi.fn().mockImplementation(() => ({})),
}));
vi.mock('../../pipeline/runner', () => ({
  runPipelineAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/urlRunner', () => ({
  runUrlPipeline: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/uploader', () => ({
  ensureBucket: vi.fn().mockResolvedValue(undefined),
  uploadFile: vi.fn().mockResolvedValue('https://storage.test/job/full_audio.mp3'),
  deleteArticleFiles: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/downloader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../pipeline/downloader')>();
  return { ...actual, fetchUrlMetadata: vi.fn() };
});

// ─── Fixture + DB giả ────────────────────────────────────────

const ACCOUNT_ID = 'acc-daily-1';
const PROFILE_ID = 'profile-daily-1';
const DAY_MS = 86_400_000;

interface FakeDb {
  /** Dòng ĐÃ GỘP theo ngày (như GROUP BY của PG trả) cho truy vấn chuỗi ngày. */
  dailyRows: Array<{ day: string; total_seconds: string }>;
  calls: { sql: string; params: any[] }[];
}

function installFakeDb(fake: FakeDb): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    fake.calls.push({ sql, params });

    // Truy vấn chuỗi ngày của P6: có AT TIME ZONE 'Asia/Ho_Chi_Minh'.
    if (/AT TIME ZONE/i.test(sql) && /FROM article_attempts/i.test(sql)) {
      return { rows: fake.dailyRows };
    }
    // Truy vấn tổng hợp chính (P0-1).
    if (/FROM article_attempts/i.test(sql) && /COUNT\(\*\)/i.test(sql)) {
      return {
        rows: [
          {
            total_attempts: '9',
            articles_practiced: '3',
            average_accuracy: 90,
            average_wpm: 40,
            total_duration_seconds: '3600',
            total_words: '900',
            correct_words: '810',
            wrong_words: '90',
            last_practiced_at: new Date(),
          },
        ],
      };
    }
    return { rows: [] };
  }) as any);
}

// ─── Tiện ích (mẫu practice-stats-url-errors.test.ts) ────────

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

type Handler = (req: Request, res: Response) => Promise<void> | void;

async function runSummary(fake: FakeDb) {
  installFakeDb(fake);
  const practiceRoute = await import('../../routes/practice.route');
  const layer = (practiceRoute.default as any).stack.find(
    (s: any) => s.route?.path === '/stats/summary' && s.route?.methods?.get,
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) throw new Error('Không tìm thấy handler GET /stats/summary');
  const req = {
    profileId: PROFILE_ID,
    accountId: ACCOUNT_ID,
    cookies: {},
    headers: {},
  } as unknown as Request;
  const res = makeRes();
  await handler(req, res);
  return res;
}

/** Khoá ngày VN của (hôm nay − n ngày) — cùng cách route dựng mảng. */
function dateKeyDaysAgo(n: number): string {
  const todayUtcMs = Date.parse(`${vnDateKey(new Date())}T00:00:00.000Z`);
  return new Date(todayUtcMs - n * DAY_MS).toISOString().slice(0, 10);
}

function expectedDateKeys(): string[] {
  return Array.from({ length: 7 }, (_, i) => dateKeyDaysAgo(6 - i));
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════
// dailyActivity (Đợt 3 — P6)
// ════════════════════════════════════════════════════════════

describe('GET /stats/summary — dailyActivity (Đợt 3, P6)', () => {
  it('không có hoạt động nào trong 7 ngày → mảng đủ 7 phần tử toàn 0, tăng dần, cuối là hôm nay (lịch VN)', async () => {
    const fake: FakeDb = { dailyRows: [], calls: [] };
    const res = await runSummary(fake);

    const body = bodyOf(res);
    expect(body.totalAttempts).toBe(9);
    expect(body.dailyActivity).toHaveLength(7);
    expect(body.dailyActivity.map((d: any) => d.date)).toEqual(expectedDateKeys());
    expect(body.dailyActivity.map((d: any) => d.minutes)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(body.dailyActivity[6].date).toBe(vnDateKey(new Date()));
  });

  it('nhiều ngày có hoạt động → phút ánh xạ đúng ngày, làm tròn từ tổng giây, ngày vắng lấp 0', async () => {
    const fake: FakeDb = {
      dailyRows: [
        { day: dateKeyDaysAgo(5), total_seconds: '29' }, // 29s → 0 phút
        { day: dateKeyDaysAgo(2), total_seconds: '610' }, // 610s → 10 phút
        { day: dateKeyDaysAgo(1), total_seconds: '90' }, // 90s → 2 phút (làm tròn)
        { day: dateKeyDaysAgo(0), total_seconds: '1500' }, // 1500s → 25 phút
      ],
      calls: [],
    };
    const res = await runSummary(fake);

    const body = bodyOf(res);
    expect(body.dailyActivity.map((d: any) => d.date)).toEqual(expectedDateKeys());
    // Vị trí theo ngày tăng dần: [−6, −5, −4, −3, −2, −1, hôm nay]
    // → chỉ −5 (29s→0), −2 (610s→10), −1 (90s→2), hôm nay (1500s→25)
    // có phút; các ngày vắng lấp 0.
    expect(body.dailyActivity.map((d: any) => d.minutes)).toEqual([0, 0, 0, 0, 10, 2, 25]);
  });

  it('truy vấn ngày: gộp theo ngày lịch VN (AT TIME ZONE + GROUP BY), cùng phạm vi tài khoản, cửa sổ đúng 7 ngày VN', async () => {
    const fake: FakeDb = { dailyRows: [], calls: [] };
    await runSummary(fake);

    const dailyCall = fake.calls.find((c) => /AT TIME ZONE/i.test(c.sql));
    expect(dailyCall).toBeDefined();
    // Gộp đúng ngày ngay trong SQL theo lịch VN.
    expect(dailyCall!.sql).toMatch(/AT TIME ZONE 'Asia\/Ho_Chi_Minh'/);
    expect(dailyCall!.sql).toMatch(/GROUP BY/i);
    expect(dailyCall!.sql).toMatch(/SUM\(duration_seconds\)/i);
    // Cùng phạm vi tài khoản như tổng hợp chính.
    expect(dailyCall!.sql).toMatch(/account_id = \$1/);
    expect(dailyCall!.params[0]).toBe(ACCOUNT_ID);
    // Cửa sổ [start, end): đúng 7 ngày; start = 00:00 VN của
    // ngày (hôm nay − 6) = 17:00 UTC của ngày lịch trước đó.
    const start = dailyCall!.params[1] as Date;
    const end = dailyCall!.params[2] as Date;
    expect(end.getTime() - start.getTime()).toBe(7 * DAY_MS);
    const expectedStartMs =
      Date.parse(`${dateKeyDaysAgo(6)}T00:00:00.000Z`) - 7 * 3_600_000;
    expect(start.getTime()).toBe(expectedStartMs);
  });
});
