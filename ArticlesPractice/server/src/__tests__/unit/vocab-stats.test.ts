/**
 * Test GET /api/vocab/stats (Đợt 3 — khối thống kê thói quen học ở
 * trang Học từ) + hàm thuần buildStatsPayload:
 *
 * - Không JWT → 401 UNAUTHENTICATED, không truy vấn dữ liệu.
 * - Có JWT → 200 { todayMs, totalMs, totalDays, week[7] }: week luôn
 *   đủ 7 ngày kết thúc hôm nay (Asia/Saigon), ngày thiếu lấp 0;
 *   totalDays chỉ đếm ngày có thời lượng > 0.
 * - Số liệu lấy từ duration_ms cộng dồn của vocab_session_items
 *   (migration 023) gộp theo study_date của phiên — DB giả ở đây chỉ
 *   cần trả đúng dòng tổng hợp của truy vấn GROUP BY.
 *
 * Harness theo mẫu vocab-routes.test.ts: mock pool + invokeRoute chạy
 * authenticateProfile thật với JWT thật.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { buildStatsPayload, saigonToday } from '../../services/vocabSessions';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

const ACC = 'acc-vocab-stats';
const PROF = 'prof-vocab-stats';

const UNAUTH_BODY = {
  error: {
    code: 'UNAUTHENTICATED',
    message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản',
  },
};

function shiftDate(dateStr: string, deltaDays: number): string {
  const ms = new Date(`${dateStr}T00:00:00Z`).getTime() + deltaDays * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

// Dòng tổng hợp GROUP BY study_date mà DB giả trả cho service.
let aggregateRows: Array<{ study_date: string; ms: string }> = [];

function createFakeQuery() {
  return async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    if (/token_version/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ token_version: 0 }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ id: PROF }] : [] };
    }
    if (/FROM vocab_study_sessions/i.test(sql) && /SUM\(i\.duration_ms\)/i.test(sql)) {
      return { rows: aggregateRows };
    }
    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
    params: {},
    query: {},
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

async function invokeRoute(
  router: any,
  method: string,
  path: string,
  req: Request,
  res: Response
): Promise<void> {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method]
  );
  if (!layer) throw new Error(`Không tìm thấy route ${method.toUpperCase()} ${path}`);
  for (const entry of layer.route.stack) {
    let advanced = false;
    await entry.handle(req, res, () => {
      advanced = true;
    });
    if (!advanced) return;
  }
}

let vocabRouter: any;

beforeAll(async () => {
  vocabRouter = (await import('../../routes/vocab.route')).default;
});

beforeEach(() => {
  aggregateRows = [];
  const fakeQuery = createFakeQuery();
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
});

describe('buildStatsPayload (thuần)', () => {
  it('không có dữ liệu → mọi số 0, week đủ 7 ngày kết thúc hôm nay', () => {
    const today = '2026-10-24';
    const payload = buildStatsPayload([], today);
    expect(payload).toEqual({
      todayMs: 0,
      totalMs: 0,
      totalDays: 0,
      week: [
        { date: '2026-10-18', ms: 0 },
        { date: '2026-10-19', ms: 0 },
        { date: '2026-10-20', ms: 0 },
        { date: '2026-10-21', ms: 0 },
        { date: '2026-10-22', ms: 0 },
        { date: '2026-10-23', ms: 0 },
        { date: '2026-10-24', ms: 0 },
      ],
    });
  });

  it('gộp đúng theo ngày; ngày 0 ms không tính vào totalDays; ngày ngoài tuần vẫn tính tổng', () => {
    const payload = buildStatsPayload(
      [
        { study_date: '2026-10-24', ms: 60000 },
        { study_date: '2026-10-22', ms: 30000 },
        { study_date: '2026-10-22', ms: 5000 },
        { study_date: '2026-10-20', ms: 0 },
        { study_date: '2026-09-01', ms: 120000 },
      ],
      '2026-10-24'
    );
    expect(payload.todayMs).toBe(60000);
    expect(payload.totalMs).toBe(215000);
    expect(payload.totalDays).toBe(3);
    expect(payload.week).toHaveLength(7);
    expect(payload.week[6]).toEqual({ date: '2026-10-24', ms: 60000 });
    expect(payload.week[4]).toEqual({ date: '2026-10-22', ms: 35000 });
    expect(payload.week[2]).toEqual({ date: '2026-10-20', ms: 0 });
  });
});

describe('GET /api/vocab/stats', () => {
  it('không đăng nhập → 401', async () => {
    const res = makeRes();
    await invokeRoute(vocabRouter, 'get', '/stats', makeReq(), res);
    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('đăng nhập → 200 với số liệu gộp theo ngày học (Saigon)', async () => {
    const today = saigonToday();
    aggregateRows = [
      { study_date: shiftDate(today, -2), ms: '45000' },
      { study_date: today, ms: '90000' },
    ];
    const res = makeRes();
    await invokeRoute(
      vocabRouter,
      'get',
      '/stats',
      makeReq({
        cookies: { auth_token: signToken({ accountId: ACC, email: 'stats@example.com', tv: 0 }) },
      }),
      res
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.todayMs).toBe(90000);
    expect(body.totalMs).toBe(135000);
    expect(body.totalDays).toBe(2);
    expect(body.week).toHaveLength(7);
    expect(body.week[6]).toEqual({ date: today, ms: 90000 });
    expect(body.week[4]).toEqual({ date: shiftDate(today, -2), ms: 45000 });
  });
});
