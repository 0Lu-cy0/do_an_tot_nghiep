/**
 * Test endpoints streak (routes/streak.route.ts + services/
 * streak.ts tầng DB) — harness noi theo mẫu test route hiện
 * hành: pool bị mock bằng DB giả có trạng thái định tuyến
 * theo nội dung SQL; handler trích từ router stack (bỏ qua
 * middleware), requireAuth kiểm riêng như một middleware với
 * JWT thật (signToken).
 *
 * Khoá các hợp đồng: guest/không token → 401; GET trả đúng
 * shape mục 4 của thiết kế + repairJustApplied; backfill từ
 * article_attempts + game_sessions chạy đúng một lần và
 * idempotent; timezone validate IANA; celebrate chỉ nâng
 * last_milestone khi mốc hợp lệ và ≤ streak; luồng khôi
 * phục hiện repairJustApplied cho tới khi repair-seen.
 *
 * Ngày tháng fixture tính TƯƠNG ĐỐI theo "hôm nay" thật qua
 * chính helper bucket của service (practiceDayKey /
 * practiceDayStartInstant với tz mặc định Asia/Ho_Chi_Minh)
 * nên test không phụ thuộc ngày chạy.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { requireAuth } from '../../middleware/authMiddleware';
import { COOKIE_NAME } from '../../auth/cookieConfig';
import streakRouter from '../../routes/streak.route';
import {
  practiceDayKey,
  practiceDayStartInstant,
  addDaysToKey,
  recordStreakActivity,
  recordStreakActivityForProfile,
} from '../../services/streak';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── DB giả ───────────────────────────────────────────────

const TZ = 'Asia/Ho_Chi_Minh';
const ACC = 'acc-streak-1';
const PROF = 'prof-streak-1';

interface FakeDb {
  accounts: Map<string, { token_version: number }>;
  profiles: Map<string, { id: string; account_id: string | null }>;
  userStreaks: Map<string, any>;
  activities: Array<{ user_id: string; kind: string; ref_id: string | null; occurred_at: Date }>;
  repairs: Array<{ user_id: string; break_day: string; restored_streak: number; used_at: Date }>;
  attempts: Array<{ id: string; profile_id: string; completed_at: Date; created_at: Date }>;
  gameSessions: Array<{ id: string; ended_at: Date; players: string[] }>;
}

function createFakeDb(): FakeDb {
  return {
    accounts: new Map([[ACC, { token_version: 0 }]]),
    profiles: new Map([[PROF, { id: PROF, account_id: ACC }]]),
    userStreaks: new Map(),
    activities: [],
    repairs: [],
    attempts: [],
    gameSessions: [],
  };
}

let db: FakeDb;

function defaultStreakRow() {
  return {
    timezone: TZ,
    freeze_cap: 2,
    last_milestone: 0,
    repair_unseen_streak: null as number | null,
    backfilled_at: null as Date | null,
  };
}

function pushActivity(userId: string, kind: string, refId: string | null, occurredAt: Date) {
  const dupe = db.activities.some(
    (a) => a.user_id === userId && a.kind === kind && refId !== null && a.ref_id === refId
  );
  if (!dupe) db.activities.push({ user_id: userId, kind, ref_id: refId, occurred_at: occurredAt });
}

async function fakeQuery(sql: string, params: any[] = []): Promise<{ rows: any[] }> {
  const s = sql.replace(/\s+/g, ' ');
  if (s.startsWith('BEGIN') || s.startsWith('COMMIT') || s.startsWith('ROLLBACK')) {
    return { rows: [] };
  }
  if (s.includes('SELECT token_version FROM accounts')) {
    const acc = db.accounts.get(params[0]);
    return { rows: acc ? [{ token_version: acc.token_version }] : [] };
  }
  if (s.includes('SELECT account_id FROM profiles')) {
    const p = db.profiles.get(params[0]);
    return { rows: p ? [{ account_id: p.account_id }] : [] };
  }
  if (s.includes('INSERT INTO user_streaks (user_id) VALUES')) {
    if (!db.userStreaks.has(params[0])) db.userStreaks.set(params[0], defaultStreakRow());
    return { rows: [] };
  }
  if (s.includes('INSERT INTO user_streaks (user_id, timezone)')) {
    const row = db.userStreaks.get(params[0]) ?? defaultStreakRow();
    row.timezone = params[1];
    db.userStreaks.set(params[0], row);
    return { rows: [] };
  }
  if (s.includes('FROM user_streaks WHERE user_id')) {
    const row = db.userStreaks.get(params[0]);
    return { rows: row ? [row] : [] };
  }
  if (s.includes('UPDATE user_streaks SET backfilled_at')) {
    db.userStreaks.get(params[0]).backfilled_at = new Date();
    return { rows: [] };
  }
  if (s.includes('UPDATE user_streaks SET freeze_cap')) {
    db.userStreaks.get(params[0]).freeze_cap = params[1];
    return { rows: [] };
  }
  if (s.includes('UPDATE user_streaks SET last_milestone')) {
    db.userStreaks.get(params[0]).last_milestone = params[1];
    return { rows: [] };
  }
  if (s.includes('UPDATE user_streaks SET repair_unseen_streak = $2')) {
    db.userStreaks.get(params[0]).repair_unseen_streak = params[1];
    return { rows: [] };
  }
  if (s.includes('UPDATE user_streaks SET repair_unseen_streak = NULL')) {
    db.userStreaks.get(params[0]).repair_unseen_streak = null;
    return { rows: [] };
  }
  if (s.includes('UPDATE user_streaks SET updated_at')) {
    return { rows: [] };
  }
  if (s.includes('INSERT INTO streak_activity') && s.includes('article_attempts')) {
    for (const a of db.attempts) {
      const prof = db.profiles.get(a.profile_id);
      if (prof?.account_id === params[0]) {
        pushActivity(params[0], 'practice', a.id, a.completed_at);
      }
    }
    return { rows: [] };
  }
  if (s.includes('INSERT INTO streak_activity') && s.includes('game_sessions')) {
    for (const g of db.gameSessions) {
      for (const playerId of g.players) {
        const prof = db.profiles.get(playerId);
        if (prof?.account_id === params[0]) {
          pushActivity(params[0], 'wordchain', `${g.id}:${playerId}`, g.ended_at);
        }
      }
    }
    return { rows: [] };
  }
  if (s.includes('INSERT INTO streak_activity')) {
    pushActivity(params[0], params[1], params[2], new Date(params[3]));
    return { rows: [] };
  }
  if (s.includes('SELECT occurred_at FROM streak_activity')) {
    const rows = db.activities
      .filter((a) => a.user_id === params[0])
      .sort((a, b) => a.occurred_at.getTime() - b.occurred_at.getTime())
      .map((a) => ({ occurred_at: a.occurred_at }));
    return { rows };
  }
  if (s.includes('FROM streak_repairs')) {
    const rows = db.repairs
      .filter((r) => r.user_id === params[0])
      .map((r) => ({ break_day: r.break_day, restored_streak: r.restored_streak, used_at: r.used_at }));
    return { rows };
  }
  if (s.includes('INSERT INTO streak_repairs')) {
    db.repairs.push({
      user_id: params[0],
      break_day: params[1],
      restored_streak: params[2],
      used_at: new Date(),
    });
    return { rows: [] };
  }
  throw new Error(`FakeDb: SQL chưa được mô phỏng: ${s.slice(0, 120)}`);
}

beforeEach(() => {
  db = createFakeDb();
  (pool.query as any).mockReset();
  (pool.query as any).mockImplementation(fakeQuery);
  (pool.connect as any).mockReset();
  (pool.connect as any).mockImplementation(async () => ({
    query: fakeQuery,
    release: vi.fn(),
  }));
});

// ─── Harness gọi handler ──────────────────────────────────

function handlerFor(path: string, method: string): (req: any, res: any) => Promise<void> {
  const layer = (streakRouter as any).stack.find(
    (l: any) => l.route?.path === path && l.route?.methods?.[method]
  );
  if (!layer) throw new Error(`Không thấy route ${method} ${path}`);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle;
}

function fakeRes() {
  const res: any = {
    statusCode: 200,
    body: undefined as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res as Response & { statusCode: number; body: any };
}

function fakeReq(accountId: string | undefined, body: any = {}): Request {
  return { accountId, body, cookies: {} } as unknown as Request;
}

/** Instant nằm trong ngày luyện cách hôm nay `offset` ngày (offset âm = quá khứ). */
function instantOnPracticeDay(offset: number): Date {
  const todayKey = practiceDayKey(new Date(), TZ);
  const key = addDaysToKey(todayKey, offset);
  return new Date(practiceDayStartInstant(key, TZ).getTime() + 2 * 3600000);
}

function addAttempt(offset: number, idSuffix: string) {
  const at = instantOnPracticeDay(offset);
  db.attempts.push({ id: `attempt-${idSuffix}`, profile_id: PROF, completed_at: at, created_at: at });
}

// ─── requireAuth ──────────────────────────────────────────

describe('requireAuth — cổng đăng nhập của /api/streak', () => {
  async function runMiddleware(cookies: Record<string, string>) {
    const req = { cookies } as unknown as Request;
    const res = fakeRes();
    const next = vi.fn();
    await requireAuth(req, res as Response, next);
    return { req, res, next };
  }

  it('không có cookie → 401', async () => {
    const { res, next } = await runMiddleware({});
    expect((res as any).statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('token khách → 401 (khách không có streak)', async () => {
    const token = signToken({ isGuest: true, profileId: 'guest-prof' });
    const { res, next } = await runMiddleware({ [COOKIE_NAME]: token });
    expect((res as any).statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('token tài khoản hợp lệ → qua, gắn accountId', async () => {
    const token = signToken({ accountId: ACC, email: 'a@example.com', tv: 0 });
    const { req, next } = await runMiddleware({ [COOKIE_NAME]: token });
    expect(next).toHaveBeenCalledTimes(1);
    expect((req as any).accountId).toBe(ACC);
  });
});

// ─── GET /api/streak ──────────────────────────────────────

describe('GET /api/streak', () => {
  const getStreak = handlerFor('/', 'get');

  it('tài khoản mới: mọi số 0, đúng shape hợp đồng, tạo dòng user_streaks + chốt backfill', async () => {
    const res = fakeRes();
    await getStreak(fakeReq(ACC), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.currentStreak).toBe(0);
    expect(res.body.longestStreak).toBe(0);
    expect(res.body.totalDays).toBe(0);
    expect(res.body.dailyTarget).toBe(2);
    expect(res.body.timezone).toBe(TZ);
    expect(res.body.week).toHaveLength(7);
    expect(res.body.repair).toBeNull();
    expect(res.body.repairJustApplied).toBeNull();
    expect(res.body.freezeCap).toBe(2);
    expect(db.userStreaks.get(ACC)?.backfilled_at).not.toBeNull();
  });

  it('backfill practice + wordchain: chuỗi 3 ngày, chạy lại không nhân đôi', async () => {
    addAttempt(-3, 'a');
    addAttempt(-2, 'b');
    const ended = instantOnPracticeDay(-1);
    db.gameSessions.push({ id: 'match-1', ended_at: ended, players: [PROF] });

    const res1 = fakeRes();
    await getStreak(fakeReq(ACC), res1);
    expect(res1.body.currentStreak).toBe(3);
    expect(res1.body.totalDays).toBe(3);
    const activityCount = db.activities.length;
    expect(activityCount).toBe(3);

    const res2 = fakeRes();
    await getStreak(fakeReq(ACC), res2);
    expect(res2.body.currentStreak).toBe(3);
    expect(db.activities.length).toBe(activityCount); // idempotent
  });

  it('luồng khôi phục: GET ghi repair, repairJustApplied còn tới khi repair-seen', async () => {
    // Chuỗi: −6, −5 học (streak 2); −4, −3 đốt 2 freeze (streak 4);
    // −2 trống hết freeze → đứt; −1 quay lại 2 lượt → khôi phục 5.
    addAttempt(-6, 'a');
    addAttempt(-5, 'b');
    addAttempt(-1, 'c');
    addAttempt(-1, 'd');

    const res1 = fakeRes();
    await getStreak(fakeReq(ACC), res1);
    expect(res1.body.currentStreak).toBe(5);
    expect(res1.body.repair).toBeNull();
    expect(res1.body.repairJustApplied).toEqual({ restoredStreak: 5 });
    expect(db.repairs).toHaveLength(1);
    expect(db.repairs[0].restored_streak).toBe(5);

    const res2 = fakeRes();
    await getStreak(fakeReq(ACC), res2);
    expect(res2.body.repairJustApplied).toEqual({ restoredStreak: 5 }); // chưa ack thì còn

    const seen = handlerFor('/repair-seen', 'post');
    const resSeen = fakeRes();
    await seen(fakeReq(ACC), resSeen);
    expect(resSeen.statusCode).toBe(200);
    expect(resSeen.body).toEqual({ ok: true });

    const res3 = fakeRes();
    await getStreak(fakeReq(ACC), res3);
    expect(res3.body.repairJustApplied).toBeNull();
    expect(res3.body.currentStreak).toBe(5);
    expect(db.repairs).toHaveLength(1); // không ghi repair lần hai
  });
});

// ─── POST /api/streak/timezone ────────────────────────────

describe('POST /api/streak/timezone', () => {
  const postTimezone = handlerFor('/timezone', 'post');

  it('múi giờ IANA hợp lệ → lưu và trả lại', async () => {
    const res = fakeRes();
    await postTimezone(fakeReq(ACC, { timezone: 'America/New_York' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ timezone: 'America/New_York' });
    expect(db.userStreaks.get(ACC)?.timezone).toBe('America/New_York');
  });

  it('múi giờ không tồn tại → 422', async () => {
    const res = fakeRes();
    await postTimezone(fakeReq(ACC, { timezone: 'Mars/Olympus_Mons' }), res);
    expect(res.statusCode).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('thiếu/không phải chuỗi → 422', async () => {
    const res = fakeRes();
    await postTimezone(fakeReq(ACC, { timezone: 7 }), res);
    expect(res.statusCode).toBe(422);
  });
});

// ─── POST /api/streak/celebrate ───────────────────────────

describe('POST /api/streak/celebrate', () => {
  const postCelebrate = handlerFor('/celebrate', 'post');
  const getStreak = handlerFor('/', 'get');

  it('mốc đạt được → nâng last_milestone, pendingMilestone hết; mốc chưa đạt/không phải mốc → giữ nguyên', async () => {
    addAttempt(-3, 'a');
    addAttempt(-2, 'b');
    addAttempt(-1, 'c'); // streak 3 → pendingMilestone 3

    const before = fakeRes();
    await getStreak(fakeReq(ACC), before);
    expect(before.body.pendingMilestone).toBe(3);

    const res = fakeRes();
    await postCelebrate(fakeReq(ACC, { milestone: 3 }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.lastMilestone).toBe(3);
    expect(res.body.pendingMilestone).toBeNull();
    expect(db.userStreaks.get(ACC)?.last_milestone).toBe(3);

    const tooHigh = fakeRes();
    await postCelebrate(fakeReq(ACC, { milestone: 7 }), tooHigh);
    expect(tooHigh.body.lastMilestone).toBe(3); // streak mới 3, mốc 7 chưa đạt

    const notMilestone = fakeRes();
    await postCelebrate(fakeReq(ACC, { milestone: 2 }), notMilestone);
    expect(notMilestone.body.lastMilestone).toBe(3); // 2 không phải cột mốc
  });

  it('milestone không phải số nguyên dương → 422', async () => {
    const res = fakeRes();
    await postCelebrate(fakeReq(ACC, { milestone: 'ba' }), res);
    expect(res.statusCode).toBe(422);
  });
});

// ─── Điểm móc ghi hoạt động ───────────────────────────────

describe('recordStreakActivity / recordStreakActivityForProfile', () => {
  it('ghi một đơn vị; ghi trùng ref bị chống trùng nuốt mất', async () => {
    await recordStreakActivity(ACC, 'practice', 'attempt-x');
    await recordStreakActivity(ACC, 'practice', 'attempt-x');
    expect(db.activities).toHaveLength(1);
    expect(db.activities[0]).toMatchObject({ user_id: ACC, kind: 'practice', ref_id: 'attempt-x' });
  });

  it('theo profile: có account thì ghi, profile khách (account_id null) thì bỏ qua', async () => {
    db.profiles.set('prof-guest', { id: 'prof-guest', account_id: null });
    await recordStreakActivityForProfile(PROF, 'wordchain', 'm1:p1');
    await recordStreakActivityForProfile('prof-guest', 'wordchain', 'm1:p2');
    expect(db.activities).toHaveLength(1);
    expect(db.activities[0].user_id).toBe(ACC);
  });

  it('DB lỗi khi ghi → nuốt lỗi, không ném ra ngoài', async () => {
    (pool.query as any).mockRejectedValueOnce(new Error('db down'));
    await expect(recordStreakActivity(ACC, 'vocab', 'sess-1')).resolves.toBeUndefined();
  });
});
