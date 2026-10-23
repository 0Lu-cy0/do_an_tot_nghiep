/**
 * Test hợp đồng SIẾT QUYỀN KHÁCH (mức chặt) cho Word Chain API —
 * POST /users, GET /users/:id, GET /leaderboard (base: /api/wordchain).
 *
 * Hợp đồng được kiểm chứng:
 * - POST /users: không có JWT TÀI KHOẢN → 401 UNAUTHENTICATED TRƯỚC mọi
 *   validate (kể cả body chứa id khách tự sinh + tên/avatar hợp lệ —
 *   nhánh tạo hồ sơ khách đã xoá). Có token tài khoản → resolve hồ sơ
 *   liên kết (hoặc tạo mới cho tài khoản legacy), response token: null.
 * - GET /users/:id: đi qua authenticateProfile; chỉ đọc được hồ sơ của
 *   chính mình (id khác → 403 FORBIDDEN).
 * - GET /leaderboard: không đăng nhập → 401; đăng nhập → 200 và hạng cá
 *   nhân (me) lấy từ hồ sơ server resolve (req.profileId), KHÔNG tin
 *   tham số ?userId= do client tự khai.
 *
 * Harness theo mẫu auth-routes.test.ts: pool bị mock, bên dưới là DB giả
 * có trạng thái định tuyến theo nội dung SQL. Khác biệt: thay vì trích
 * handler cuối, invokeRoute chạy TOÀN BỘ chuỗi của route (middleware nào
 * route file thật sự mount — hiện là authenticateProfile — thì chạy
 * đúng middleware đó), nên test phản ánh hành vi end-to-end của route.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Hằng số hợp đồng ─────────────────────────────────────────

const UNAUTH_BODY = {
  error: {
    code: 'UNAUTHENTICATED',
    message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản',
  },
};

const ACC_A = 'acc-gate-a';
const ACC_B = 'acc-gate-b';
const ACC_LEGACY = 'acc-gate-legacy';
const ACC_LOW = 'acc-gate-low';
const ACC_REVOKED = 'acc-gate-revoked';

// ─── DB giả có trạng thái (Word Chain) ────────────────────────

interface WcProfile {
  id: string;
  display_name: string;
  avatar: string;
  rp: number;
  wins: number;
  best_streak: number;
  total_words: number;
  account_id: string | null;
}

interface FakeState {
  accounts: Map<string, number>;
  accountDetails: Map<string, { display_name: string; avatar: string }>;
  profiles: WcProfile[];
  calls: { sql: string; params: any[] }[];
  resolveProfileId?: string;
}

function profileRow(p: WcProfile): Record<string, unknown> {
  return { ...p };
}

function freshState(): FakeState {
  return {
    accounts: new Map([
      [ACC_A, 0],
      [ACC_B, 0],
      [ACC_LEGACY, 0],
      [ACC_LOW, 0],
    ]),
    accountDetails: new Map([
      [ACC_A, { display_name: 'Người Chơi A', avatar: '🦊' }],
      [ACC_B, { display_name: 'Người Chơi B', avatar: '🐼' }],
      [ACC_LEGACY, { display_name: 'Tài Khoản Legacy', avatar: '👤' }],
      [ACC_LOW, { display_name: 'Người Hạng Thấp', avatar: '🐰' }],
    ]),
    profiles: [
      { id: 'prof-a', display_name: 'Người Chơi A', avatar: '🦊', rp: 100, wins: 3, best_streak: 2, total_words: 40, account_id: ACC_A },
      { id: 'prof-b', display_name: 'Người Chơi B', avatar: '🐼', rp: 200, wins: 5, best_streak: 4, total_words: 80, account_id: ACC_B },
      // Hồ sơ khách lịch sử: còn trong DB nhưng không đường API nào resolve nữa
      { id: 'prof-guest', display_name: 'Khách Cũ', avatar: '👤', rp: 50, wins: 1, best_streak: 1, total_words: 10, account_id: null },
    ],
    calls: [],
  };
}

function installFakeDb(state: FakeState): void {
  const fakeQuery = (async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    state.calls.push({ sql, params });

    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return { rows: [] };

    if (/token_version/i.test(sql)) {
      const version = state.accounts.get(params[0]);
      return { rows: version === undefined ? [] : [{ token_version: version }] };
    }
    // Lịch sử đấu của GET /users/:id — fixture không có trận nào
    if (/word_chain_session_players/i.test(sql)) return { rows: [] };

    if (/INSERT INTO profiles/i.test(sql)) {
      const created: WcProfile = {
        id: params[0],
        display_name: params[1],
        avatar: params[2],
        rp: 0,
        wins: 0,
        best_streak: 0,
        total_words: 0,
        account_id: params[3] ?? null,
      };
      state.profiles.push(created);
      return { rows: [profileRow(created)] };
    }
    if (/UPDATE accounts/i.test(sql)) {
      const target = state.accountDetails.get(params[2]);
      if (!target) return { rows: [] };
      target.display_name = params[0];
      target.avatar = params[1];
      return { rows: [{ id: params[2], ...target }] };
    }
    if (/UPDATE profiles/i.test(sql)) {
      const target = state.profiles.find((p) => p.id === params[2]);
      if (!target) return { rows: [] };
      target.display_name = params[0];
      target.avatar = params[1];
      return { rows: [profileRow(target)] };
    }
    // Leaderboard có hạng (L1+L2): ROW_NUMBER trên thứ tự toàn cục
    // rp DESC, wins DESC, created_at ASC, id ASC — trả Top 20 + dòng người gọi.
    if (/ROW_NUMBER\(\) OVER/i.test(sql)) {
      const sorted = [...state.profiles].sort(
        (a, b) =>
          b.rp - a.rp ||
          b.wins - a.wins ||
          String((a as any).created_at ?? '').localeCompare(String((b as any).created_at ?? '')) ||
          a.id.localeCompare(b.id)
      );
      return {
        rows: sorted
          .map((p, i) => ({ ...profileRow(p), rn: String(i + 1) }) as Record<string, any>)
          .filter((r) => parseInt(r.rn, 10) <= 20 || r.id === params[0]),
      };
    }
    // Top 20 leaderboard
    if (/ORDER BY rp DESC/i.test(sql)) {
      const sorted = [...state.profiles].sort((a, b) => b.rp - a.rp || b.wins - a.wins);
      return { rows: sorted.slice(0, 20).map(profileRow) };
    }
    // Hạng cá nhân (COUNT theo cùng khoá sắp xếp rp DESC, wins DESC)
    if (/COUNT\(\*\)/i.test(sql)) {
      const target = state.profiles.find((p) => p.id === params[0]);
      if (!target) return { rows: [] };
      const rank =
        state.profiles.filter(
          (o) => o.rp > target.rp || (o.rp === target.rp && o.wins > target.wins)
        ).length + 1;
      return { rows: [{ display_name: target.display_name, rp: target.rp, rank: String(rank) }] };
    }
    if (/FROM profiles WHERE account_id/i.test(sql)) {
      const found = state.resolveProfileId
        ? state.profiles.find((p) => p.id === state.resolveProfileId)
        : state.profiles.find((p) => p.account_id === params[0]);
      return { rows: found ? [profileRow(found)] : [] };
    }
    if (/FROM profiles WHERE id/i.test(sql)) {
      const found = state.profiles.find((p) => p.id === params[0]);
      return { rows: found ? [profileRow(found)] : [] };
    }
    return { rows: [] };
  }) as any;

  vi.mocked(pool.query).mockImplementation(fakeQuery);
  vi.mocked(pool.connect).mockResolvedValue({
    query: fakeQuery,
    release: vi.fn(),
  } as any);
}

// ─── Tiện ích req/res + chạy route ────────────────────────────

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

/** Chạy toàn bộ chuỗi handler của route theo đúng thứ tự mount. */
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
    if (!advanced) return; // middleware đã trả response (401/403) hoặc handler đã xong
  }
}

function accountCookie(accountId: string, tv: number = 0): string {
  return signToken({ accountId, email: `${accountId}@example.com`, tv });
}

function guestToken(profileId: string): string {
  return signToken({ profileId, isGuest: true });
}

// ─── Nạp router ───────────────────────────────────────────────

let usersRouter: any;
let leaderboardRouter: any;

beforeAll(async () => {
  usersRouter = (await import('../../routes/wordchain/users.route')).default;
  leaderboardRouter = (await import('../../routes/wordchain/leaderboard.route')).default;
});

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
});

// ═══════════════════════════════════════════════════════════════
// POST /api/wordchain/users
// ═══════════════════════════════════════════════════════════════

describe('Gating: POST /api/wordchain/users', () => {
  it('không token + body hợp lệ (id khách tự sinh) → 401 đúng hợp đồng, không ghi hồ sơ nào', async () => {
    const state = freshState();
    installFakeDb(state);
    const profileCountBefore = state.profiles.length;

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({
        body: { id: 'guest-client-id-123', displayName: 'Khách Mới', avatar: '🐱' },
      }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
    expect(state.profiles).toHaveLength(profileCountBefore);
    const writes = state.calls.filter((c) => /INSERT INTO profiles|UPDATE profiles/i.test(c.sql));
    expect(writes).toHaveLength(0);
  });

  it('không token + body KHÔNG hợp lệ → vẫn 401 (kiểm tra tài khoản chạy TRƯỚC validate, không phải 422)', async () => {
    installFakeDb(freshState());

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({ body: { id: 'guest-x', displayName: 'X', avatar: '🚀' } }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('kèm JWT khách (cookie) + body.id khách → 401, không tạo hồ sơ khách mới', async () => {
    const state = freshState();
    installFakeDb(state);
    const profileCountBefore = state.profiles.length;

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({
        cookies: { auth_token: guestToken('prof-guest') },
        body: { id: 'guest-client-id-999', displayName: 'Khách Nữa', avatar: '🐱' },
      }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
    expect(state.profiles).toHaveLength(profileCountBefore);
  });

  it('kèm JWT khách qua Authorization Bearer → 401', async () => {
    installFakeDb(freshState());

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({
        headers: { authorization: `Bearer ${guestToken('prof-guest')}` },
        body: { displayName: 'Khách Nữa', avatar: '🐱' },
      }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('token tài khoản hợp lệ → 200, resolve đúng hồ sơ liên kết, cập nhật tên/avatar, token: null', async () => {
    const state = freshState();
    installFakeDb(state);

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({
        cookies: { auth_token: accountCookie(ACC_A) },
        body: { displayName: 'Tên Mới A', avatar: '🐼' },
      }),
      res
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.id).toBe('prof-a');
    expect(body.displayName).toBe('Tên Mới A');
    expect(body.avatar).toBe('🐼');
    expect(body.token).toBeNull();
    // State thật sự được cập nhật ở hồ sơ liên kết
    const updated = state.profiles.find((p) => p.id === 'prof-a');
    expect(updated?.display_name).toBe('Tên Mới A');
    expect(updated?.avatar).toBe('🐼');

    // Write-through: accounts tương ứng cũng đổi cả tên và avatar.
    expect(state.accountDetails.get(ACC_A)).toEqual({
      display_name: 'Tên Mới A',
      avatar: '🐼',
    });

    // Hai UPDATE nằm trong cùng một transaction, profile trước accounts.
    const sqls = state.calls.map((c) => c.sql);
    const beginIndex = sqls.indexOf('BEGIN');
    const profileUpdateIndex = sqls.findIndex((sql) => /UPDATE profiles/i.test(sql));
    const accountUpdateIndex = sqls.findIndex((sql) => /UPDATE accounts/i.test(sql));
    const commitIndex = sqls.indexOf('COMMIT');
    expect(beginIndex).toBeGreaterThanOrEqual(0);
    expect(profileUpdateIndex).toBeGreaterThan(beginIndex);
    expect(accountUpdateIndex).toBeGreaterThan(profileUpdateIndex);
    expect(commitIndex).toBeGreaterThan(accountUpdateIndex);
  });

  it('token tài khoản hợp lệ → đổi avatar trong game cũng ghi xuyên sang accounts', async () => {
    const state = freshState();
    installFakeDb(state);

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({
        cookies: { auth_token: accountCookie(ACC_A) },
        body: { displayName: 'Người Chơi A', avatar: '🐶' },
      }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).avatar).toBe('🐶');
    expect(state.profiles.find((p) => p.id === 'prof-a')?.avatar).toBe('🐶');
    expect(state.accountDetails.get(ACC_A)?.avatar).toBe('🐶');
    expect(state.accountDetails.get(ACC_A)?.display_name).toBe('Người Chơi A');
  });

  it('hồ sơ được resolve nhưng account_id NULL → chỉ ghi profiles, không ghi accounts và không lỗi', async () => {
    const state = freshState();
    state.resolveProfileId = 'prof-guest';
    installFakeDb(state);

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({
        cookies: { auth_token: accountCookie(ACC_A) },
        body: { displayName: 'Khách Đổi Tên', avatar: '🐱' },
      }),
      res
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.id).toBe('prof-guest');
    expect(body.displayName).toBe('Khách Đổi Tên');
    expect(body.avatar).toBe('🐱');
    expect(state.profiles.find((p) => p.id === 'prof-guest')?.display_name).toBe('Khách Đổi Tên');
    expect(state.accountDetails.get(ACC_A)).toEqual({
      display_name: 'Người Chơi A',
      avatar: '🦊',
    });
    expect(state.calls.filter((c) => /UPDATE accounts/i.test(c.sql))).toHaveLength(0);
  });

  it('token tài khoản có tv lệch (DB đã thu hồi phiên) → 401 đúng hợp đồng và không ghi gì', async () => {
    const state = freshState();
    state.accounts.set(ACC_REVOKED, 3);
    state.profiles.push({
      id: 'prof-revoked',
      display_name: 'Người Dùng Cũ',
      avatar: '🦊',
      rp: 75,
      wins: 2,
      best_streak: 1,
      total_words: 12,
      account_id: ACC_REVOKED,
    });
    installFakeDb(state);
    const profileCountBefore = state.profiles.length;

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({
        cookies: { auth_token: accountCookie(ACC_REVOKED, 1) },
        body: { displayName: 'Tên Bị Thu Hồi', avatar: '🐼' },
      }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
    expect(state.profiles).toHaveLength(profileCountBefore);
    const revokedProfile = state.profiles.find((p) => p.id === 'prof-revoked');
    expect(revokedProfile?.display_name).toBe('Người Dùng Cũ');
    expect(revokedProfile?.avatar).toBe('🦊');
    const writes = state.calls.filter((c) => /INSERT INTO profiles|UPDATE profiles/i.test(c.sql));
    expect(writes).toHaveLength(0);
  });

  it('tài khoản legacy chưa có hồ sơ liên kết → tạo hồ sơ LIÊN KẾT (account_id đúng), token: null', async () => {
    const state = freshState();
    installFakeDb(state);

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'post',
      '/',
      makeReq({
        cookies: { auth_token: accountCookie(ACC_LEGACY) },
        body: { displayName: 'Legacy User', avatar: '🐶' },
      }),
      res
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.token).toBeNull();
    expect(body.displayName).toBe('Legacy User');

    const insert = state.calls.find((c) => /INSERT INTO profiles/i.test(c.sql));
    expect(insert).toBeDefined();
    expect(insert!.params[3]).toBe(ACC_LEGACY);
    const created = state.profiles.find((p) => p.account_id === ACC_LEGACY);
    expect(created).toBeDefined();
    expect(body.id).toBe(created!.id);
  });
});

// ═══════════════════════════════════════════════════════════════
// GET /api/wordchain/users/:id
// ═══════════════════════════════════════════════════════════════

describe('Gating: GET /api/wordchain/users/:id', () => {
  it('không token → 401 đúng hợp đồng và handler không chạy (không truy vấn lịch sử đấu)', async () => {
    const state = freshState();
    installFakeDb(state);

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'get',
      '/:id',
      makeReq({ params: { id: 'prof-a' } }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
    const historyQueries = state.calls.filter((c) => /word_chain_session_players/i.test(c.sql));
    expect(historyQueries).toHaveLength(0);
  });

  it('chỉ header X-Guest-Id (hồ sơ tồn tại) → 401', async () => {
    installFakeDb(freshState());

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'get',
      '/:id',
      makeReq({ params: { id: 'prof-guest' }, headers: { 'x-guest-id': 'prof-guest' } }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('đăng nhập tài khoản A nhưng đọc hồ sơ của B → 403 FORBIDDEN (own-only)', async () => {
    installFakeDb(freshState());

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'get',
      '/:id',
      makeReq({
        params: { id: 'prof-b' },
        cookies: { auth_token: accountCookie(ACC_A) },
      }),
      res
    );

    expect(statusOf(res)).toBe(403);
    expect(bodyOf(res)).toMatchObject({ error: { code: 'FORBIDDEN' } });
  });

  it('đăng nhập tài khoản A đọc hồ sơ của chính mình → 200 kèm matchHistory', async () => {
    installFakeDb(freshState());

    const res = makeRes();
    await invokeRoute(
      usersRouter,
      'get',
      '/:id',
      makeReq({
        params: { id: 'prof-a' },
        cookies: { auth_token: accountCookie(ACC_A) },
      }),
      res
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.id).toBe('prof-a');
    expect(body.displayName).toBe('Người Chơi A');
    expect(body.wins).toBe(3);
    expect(body.totalWords).toBe(40);
    expect(Array.isArray(body.matchHistory)).toBe(true);
    expect(body.matchHistory).toHaveLength(0);
  });
});

// ═══════════════════════════════════════════════════════════════
// GET /api/wordchain/leaderboard
// ═══════════════════════════════════════════════════════════════

describe('Gating: GET /api/wordchain/leaderboard', () => {
  /** 22 hồ sơ RP cao + hồ sơ phiên RP thấp (hạng 23) cho ca hạng cá nhân. */
  function leaderboardState(): FakeState {
    const state = freshState();
    state.profiles = []; // quần thể riêng: chỉ 22 hồ sơ top + hồ sơ phiên
    for (let i = 0; i < 22; i++) {
      state.profiles.push({
        id: `prof-top-${i}`,
        display_name: `Top ${i + 1}`,
        avatar: '🐱',
        rp: 1000 - i * 10,
        wins: 10,
        best_streak: 5,
        total_words: 100,
        account_id: null,
      });
    }
    state.profiles.push({
      id: 'prof-low',
      display_name: 'Người Hạng Thấp',
      avatar: '🐰',
      rp: 10,
      wins: 0,
      best_streak: 0,
      total_words: 3,
      account_id: ACC_LOW,
    });
    return state;
  }

  it('không token → 401 đúng hợp đồng', async () => {
    installFakeDb(freshState());

    const res = makeRes();
    await invokeRoute(leaderboardRouter, 'get', '/', makeReq(), res);

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('có token tài khoản → 200, top 20 sắp xếp RP giảm dần, me là hạng của chính phiên', async () => {
    installFakeDb(leaderboardState());

    const res = makeRes();
    await invokeRoute(
      leaderboardRouter,
      'get',
      '/',
      makeReq({ cookies: { auth_token: accountCookie(ACC_LOW) } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(Array.isArray(body.top)).toBe(true);
    expect(body.top).toHaveLength(20);
    expect(body.top[0].rp).toBe(1000);
    expect(body.top[0].rp).toBeGreaterThan(body.top[19].rp);
    expect(body.me).not.toBeNull();
    expect(body.me.displayName).toBe('Người Hạng Thấp');
    expect(body.me.rank).toBe(23);
    expect(body.me.rp).toBe(10);
  });

  it('có token nhưng ?userId= trỏ tới người khác → me vẫn là của phiên, KHÔNG tin query', async () => {
    installFakeDb(leaderboardState());

    const res = makeRes();
    await invokeRoute(
      leaderboardRouter,
      'get',
      '/',
      makeReq({
        cookies: { auth_token: accountCookie(ACC_LOW) },
        query: { userId: 'prof-top-0' },
      }),
      res
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.me).not.toBeNull();
    expect(body.me.displayName).toBe('Người Hạng Thấp');
    expect(body.me.rank).toBe(23);
  });
});
