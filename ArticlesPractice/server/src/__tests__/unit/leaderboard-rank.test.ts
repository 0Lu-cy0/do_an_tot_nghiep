/**
 * Test khoá hành vi hạng BXH Nối Từ (L1 + L2) — GET /api/wordchain/leaderboard.
 *
 * Lỗi gốc (bằng chứng live):
 * - L1: hạng cá nhân tính bằng COUNT(rp/wins hơn mình) + 1, còn hạng trên
 *   bảng là vị trí trong Top 20 — hai ngữ nghĩa lệch nhau khi hoà điểm:
 *   người chơi 0 RP/0 thắng đứng ngoài Top 20 vẫn nhận me.rank = 1.
 * - L2: ORDER BY của Top 20 thiếu tie-break xác định → thứ tự/lọt bảng
 *   không ổn định khi hoà tuyệt đối.
 *
 * Hợp đồng sau sửa: MỘT thứ tự toàn cục rp DESC, wins DESC,
 * created_at ASC, id ASC; top lẫn me.rank đều là ROW_NUMBER trên thứ tự đó.
 *
 * B4b (lọc hiển thị): bộ lọc chạy TRƯỚC ROW_NUMBER — hồ sơ khách chưa claim
 * ((is_guest AND claimed_at IS NULL) HOẶC account_id IS NULL), tài khoản
 * kiểm thử theo email (không phân biệt hoa thường) và hồ sơ kiểm thử theo
 * id (danh sách ở leaderboardExclusions.ts) đều bị loại khỏi tập xếp hạng;
 * người gọi bị lọc → me = null. Harness giả lập bộ lọc bằng cách ĐỌC chính
 * SQL + params của route (có mệnh đề is_guest/claimed_at/account_id IS NULL
 * không, placeholder $n của ANY/ALL nào) chứ không thuộc lòng đáp án: route
 * gỡ/sửa một nhánh lọc là giả lập mất nhánh đó và test đỏ.
 *
 * Harness theo mẫu gating.test.ts (mock pool + invokeRoute chạy toàn bộ
 * chuỗi middleware thật). Khác biệt cốt lõi: DB giả PARSE các khoá ORDER BY
 * từ chính mệnh đề OVER(...) trong SQL của route rồi mới sắp xếp — nếu
 * route bị gỡ tie-break, thứ tự giả lập lập tức mất tính xác định theo
 * spec (fixture được chèn xáo trộn để thứ tự chèn không bao giờ trùng
 * thứ tự kỳ vọng ở các điểm hoà) và test đỏ, thay vì giả lập thuộc lòng
 * đáp án đúng.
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

const ACC_ME = 'acc-lb-me';

interface LbProfile {
  id: string;
  display_name: string;
  avatar: string;
  rp: number;
  wins: number;
  best_streak: number;
  total_words: number;
  account_id: string | null;
  is_guest: boolean;
  claimed_at: string | null;
  created_at: string;
}

interface FakeState {
  accounts: Map<string, number>;
  /** account_id → email tài khoản (cho bộ lọc theo email của B4b). */
  accountEmails: Map<string, string>;
  profiles: LbProfile[];
}

function mk(
  id: string,
  rp: number,
  wins: number,
  createdAt: string,
  // Mặc định là một tài khoản thường: hồ sơ KHÔNG gắn tài khoản
  // (account_id NULL) thuộc nhóm khách chưa claim và bị B4b lọc, nên
  // fixture "người dùng thật" phải có account_id. Fixture khách truyền
  // null tường minh.
  accountId: string | null = `acc-${id}`,
  opts: { is_guest?: boolean; claimed_at?: string | null } = {}
): LbProfile {
  return {
    id,
    display_name: `Tên ${id}`,
    avatar: '🦊',
    rp,
    wins,
    best_streak: 0,
    total_words: 0,
    account_id: accountId,
    is_guest: opts.is_guest ?? false,
    claimed_at: opts.claimed_at ?? null,
    created_at: createdAt,
  };
}

function day(d: number): string {
  return `2026-01-${String(d).padStart(2, '0')}T00:00:00.000Z`;
}

/** Parse khoá sắp xếp từ mệnh đề OVER (ORDER BY ...) trong SQL thật. */
function parseWindowOrder(sql: string): Array<{ col: string; desc: boolean }> {
  const m = sql.match(/ROW_NUMBER\(\)\s+OVER\s*\(\s*ORDER BY\s+([^)]+)\)/i);
  if (!m) {
    throw new Error('SQL leaderboard không có ROW_NUMBER() OVER (ORDER BY ...) — route đã rời khỏi hợp đồng ranked');
  }
  return m[1].split(',').map((part) => {
    const t = part.trim().split(/\s+/);
    return { col: t[0].toLowerCase(), desc: (t[1] ?? 'ASC').toUpperCase() === 'DESC' };
  });
}

function compareByKeys(a: LbProfile, b: LbProfile, keys: Array<{ col: string; desc: boolean }>): number {
  for (const { col, desc } of keys) {
    const va = (a as any)[col];
    const vb = (b as any)[col];
    let cmp: number;
    if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
    else cmp = String(va ?? '').localeCompare(String(vb ?? ''));
    if (cmp !== 0) return desc ? -cmp : cmp;
  }
  return 0;
}

function installFakeDb(state: FakeState): void {
  const fakeQuery = vi.fn(async (sqlRaw: any, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return { rows: [] };

    if (/token_version/i.test(sql)) {
      const version = state.accounts.get(params[0]);
      return { rows: version === undefined ? [] : [{ token_version: version }] };
    }

    if (/ROW_NUMBER\(\) OVER/i.test(sql)) {
      const keys = parseWindowOrder(sql);
      // ── Giả lập bộ lọc B4b từ CHÍNH SQL + params của route ──
      // (1) Khách chưa claim: chỉ áp khi SQL còn đủ cả hai nhánh
      // is_guest/claimed_at và account_id IS NULL.
      const guestFilter =
        /is_guest/i.test(sql) && /claimed_at/i.test(sql) && /account_id IS NULL/i.test(sql);
      // (2) Email: placeholder $n trong `LOWER(...email...) = ANY($n...)`.
      const emailParam = sql.match(/LOWER\([^)]*email[^)]*\)\s*=\s*ANY\(\$(\d+)/i);
      const excludedEmails: string[] | null =
        emailParam && Array.isArray(params[Number(emailParam[1]) - 1])
          ? (params[Number(emailParam[1]) - 1] as string[]).map((e) => e.toLowerCase())
          : null;
      // (3) Profile id: placeholder $n trong `id <> ALL($n...)`.
      const idParam = sql.match(/<>\s*ALL\(\$(\d+)/i);
      const excludedIds: string[] | null =
        idParam && Array.isArray(params[Number(idParam[1]) - 1])
          ? (params[Number(idParam[1]) - 1] as string[])
          : null;

      const eligible = state.profiles.filter((p) => {
        if (guestFilter && ((p.is_guest && p.claimed_at === null) || p.account_id === null)) {
          return false;
        }
        if (excludedEmails && p.account_id !== null) {
          const email = state.accountEmails.get(p.account_id);
          if (email !== undefined && excludedEmails.includes(email.toLowerCase())) return false;
        }
        if (excludedIds && excludedIds.includes(p.id)) return false;
        return true;
      });

      const sorted = [...eligible].sort((a, b) => compareByKeys(a, b, keys));
      return {
        rows: sorted
          .map((p, i) => ({ ...p, rn: String(i + 1) }))
          .filter((r) => parseInt(r.rn, 10) <= 20 || r.id === params[0]),
      };
    }

    // Công thức hạng COUNT cũ (gốc của L1) xuất hiện lại → hỏng to tiếng.
    if (/COUNT\(\*\)/i.test(sql) && /profiles/i.test(sql)) {
      throw new Error('Route quay lại công thức COUNT cho hạng cá nhân — L1 tái phát');
    }

    if (/FROM profiles WHERE account_id/i.test(sql)) {
      const found = state.profiles.find((p) => p.account_id === params[0]);
      return { rows: found ? [{ id: found.id }] : [] };
    }

    return { rows: [] };
  }) as any;

  vi.mocked(pool.query).mockImplementation(fakeQuery);
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
}

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return { body: {}, cookies: {}, headers: {}, params: {}, query: {}, ...overrides } as unknown as Request;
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

async function invokeRoute(router: any, req: Request, res: Response): Promise<void> {
  const layer = router.stack.find((s: any) => s.route?.path === '/' && s.route?.methods?.get);
  if (!layer) throw new Error('Không tìm thấy route GET /');
  for (const entry of layer.route.stack) {
    let advanced = false;
    await entry.handle(req, res, () => {
      advanced = true;
    });
    if (!advanced) return;
  }
}

function accountCookie(accountId: string): string {
  return signToken({ accountId, email: `${accountId}@example.com`, tv: 0 });
}

async function callLeaderboard(router: any): Promise<any> {
  const res = makeRes();
  await invokeRoute(router, makeReq({ cookies: { auth_token: accountCookie(ACC_ME) } }), res);
  expect(statusOf(res)).toBe(200);
  return bodyOf(res);
}

function stateWith(
  profiles: LbProfile[],
  accountEmails: Map<string, string> = new Map()
): FakeState {
  return { accounts: new Map([[ACC_ME, 0]]), accountEmails, profiles };
}

let leaderboardRouter: any;

beforeAll(async () => {
  leaderboardRouter = (await import('../../routes/wordchain/leaderboard.route')).default;
});

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
});

describe('Leaderboard rank (L1+L2): một thứ tự toàn cục cho bảng và hạng cá nhân', () => {
  it('(a) hoà tuyệt đối: thứ tự xác định theo created_at ASC rồi id ASC, ổn định giữa hai lần gọi, lọt bảng xác định ở biên 20', async () => {
    // 25 hồ sơ hoà tuyệt đối (rp=100, wins=5), phân định thuần bằng
    // (created_at ASC, id ASC). Ba bẫy để truy vấn thiếu tie-break lộ mặt:
    // - id và ngày tạo KHÔNG đơn điệu theo nhau (ngày 2 mang id 'tie-99',
    //   ngày 24 mang id 'tie-02') → thiếu created_at là thứ tự sai ngay.
    // - tie-07/tie-08 trùng ngày tạo → thiếu id ASC là cặp này đảo nhau.
    // - chèn NGƯỢC thứ tự kỳ vọng → sort ổn định theo thứ tự chèn cũng sai.
    const idForDay = (k: number): string =>
      k === 2 ? 'tie-99' : k === 24 ? 'tie-02' : `tie-${String(k).padStart(2, '0')}`;
    const profiles: LbProfile[] = [];
    for (let k = 25; k >= 1; k--) {
      const created = k === 8 ? day(7) : day(k);
      profiles.push(mk(idForDay(k), 100, 5, created, k === 22 ? ACC_ME : `acc-tie-${k}`));
    }
    installFakeDb(stateWith(profiles));

    const first = await callLeaderboard(leaderboardRouter);
    const second = await callLeaderboard(leaderboardRouter);

    // Kỳ vọng suy từ SPEC (ngày tăng dần; ngày 7: tie-07 trước tie-08 theo id)
    const expectedTopIds = Array.from({ length: 20 }, (_, i) => idForDay(i + 1));
    expect(first.top.map((t: any) => t.id)).toEqual(expectedTopIds);
    expect(first.top[0].id).toBe('tie-01');
    expect(first.top[1].id).toBe('tie-99');
    expect(first.top.map((t: any) => t.rank)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    // Ổn định giữa hai lần gọi liên tiếp
    expect(second.top).toEqual(first.top);
    // Người gọi (ngày 22) đứng thứ 22 trong đúng thứ tự đó
    expect(first.me).not.toBeNull();
    expect(first.me.rank).toBe(22);
    expect(second.me.rank).toBe(22);
  });

  it('(b) ca L1 gốc: người chơi 0 điểm đứng sau 24 người hoà 0 điểm → me.rank = 25, KHÔNG phải 1', async () => {
    const profiles: LbProfile[] = [];
    for (let k = 1; k <= 24; k++) {
      profiles.push(mk(`zero-${String(k).padStart(2, '0')}`, 0, 0, day(k)));
    }
    // Người gọi tạo hồ sơ muộn nhất → cuối hàng trong thứ tự toàn cục.
    profiles.push(mk('zero-mine', 0, 0, day(25), ACC_ME));
    installFakeDb(stateWith(profiles));

    const body = await callLeaderboard(leaderboardRouter);

    expect(body.top).toHaveLength(20);
    expect(body.top[0].id).toBe('zero-01');
    expect(body.top.some((t: any) => t.id === 'zero-mine')).toBe(false);
    expect(body.me).not.toBeNull();
    expect(body.me.rank).toBe(25);
    expect(body.me.rp).toBe(0);
  });

  it('(c) người trong Top 20: me.rank khớp đúng vị trí của chính mình trên bảng', async () => {
    const profiles: LbProfile[] = [
      mk('c-b', 300, 2, day(1)),
      mk('c-a', 300, 2, day(2)),
      mk('c-mine', 300, 2, day(3), ACC_ME),
      mk('c-d', 200, 9, day(1)),
      mk('c-e', 150, 9, day(1)),
      mk('c-f', 100, 9, day(1)),
      mk('c-g', 50, 9, day(1)),
    ];
    installFakeDb(stateWith(profiles));

    const body = await callLeaderboard(leaderboardRouter);

    // Ba hồ sơ hoà rp+wins ở đầu → created_at phân định: b(1), a(2), mine(3)
    expect(body.top[2].id).toBe('c-mine');
    expect(body.top[2].rank).toBe(3);
    expect(body.me).not.toBeNull();
    expect(body.me.rank).toBe(3);
    expect(body.me.rank).toBe(body.top[2].rank);
    expect(body.me.displayName).toBe('Tên c-mine');
  });

  it('(d) không hoà: thứ tự RP cao xuống thấp như cũ, me.rank không đổi so với công thức trước', async () => {
    const profiles: LbProfile[] = [
      mk('d-500', 500, 0, day(5)),
      mk('d-400', 400, 1, day(4)),
      mk('d-300', 300, 2, day(3)),
      mk('d-mine', 200, 3, day(2), ACC_ME),
      mk('d-100', 100, 4, day(1)),
      mk('d-050', 50, 5, day(1)),
    ];
    installFakeDb(stateWith(profiles));

    const body = await callLeaderboard(leaderboardRouter);

    expect(body.top.map((t: any) => t.id)).toEqual([
      'd-500',
      'd-400',
      'd-300',
      'd-mine',
      'd-100',
      'd-050',
    ]);
    expect(body.me.rank).toBe(4);
  });

  it('(e) hoà rp: wins DESC phân định TRƯỚC created_at (đúng thứ tự khoá đã chốt)', async () => {
    const profiles: LbProfile[] = [
      mk('e-x', 100, 5, day(1)), // tạo sớm nhất nhưng ít thắng nhất
      mk('e-y', 100, 9, day(3)), // tạo muộn nhất nhưng nhiều thắng nhất
      mk('e-z', 100, 7, day(2)),
      mk('e-mine', 100, 5, day(4), ACC_ME), // hoà rp+wins với e-x, tạo sau → sau e-x
    ];
    installFakeDb(stateWith(profiles));

    const body = await callLeaderboard(leaderboardRouter);

    expect(body.top.map((t: any) => t.id)).toEqual(['e-y', 'e-z', 'e-x', 'e-mine']);
    expect(body.me.rank).toBe(4);
  });
});

describe('Leaderboard B4b: lọc hiển thị khách chưa claim + tài khoản/hồ sơ kiểm thử', () => {
  it('(f) khách chưa claim — cả is_guest=true lẫn khách lịch sử account_id NULL — không lên bảng và không tính vào hạng của người gọi', async () => {
    const profiles: LbProfile[] = [
      // RP cao nhất nhưng là khách đợt trải nghiệm khách, chưa claim.
      mk('f-guest-new', 999, 99, day(1), null, { is_guest: true, claimed_at: null }),
      // Khách LỊCH SỬ trước migration 035: is_guest=false, account_id NULL.
      mk('f-guest-hist', 900, 90, day(1), null, { is_guest: false, claimed_at: null }),
      mk('f-real-1', 100, 5, day(2), 'acc-f-real-1'),
      // Khách ĐÃ claim: claimed_at đã set và hồ sơ gắn tài khoản → ở lại bảng.
      mk('f-claimed', 75, 4, day(3), 'acc-f-claimed', {
        is_guest: true,
        claimed_at: '2026-02-01T00:00:00.000Z',
      }),
      mk('f-mine', 50, 3, day(4), ACC_ME),
    ];
    installFakeDb(stateWith(profiles));

    const body = await callLeaderboard(leaderboardRouter);

    expect(body.top.map((t: any) => t.id)).toEqual(['f-real-1', 'f-claimed', 'f-mine']);
    expect(body.top.map((t: any) => t.rank)).toEqual([1, 2, 3]);
    // Không có hai khách chưa claim ở phía trước, hạng của tôi là 3 — không phải 5.
    expect(body.me).not.toBeNull();
    expect(body.me.rank).toBe(3);
  });

  it('(g) tài khoản kiểm thử theo email (không phân biệt hoa thường) và hồ sơ kiểm thử theo id bị loại', async () => {
    const profiles: LbProfile[] = [
      // Email trong danh sách loại trừ, viết hoa/thường lẫn lộn.
      mk('g-by-email', 999, 99, day(1), 'acc-g-test'),
      // Profile id nằm trong LEADERBOARD_EXCLUDED_PROFILE_IDS dù email bình thường.
      mk('60c564b8-6ba4-4a07-81cb-c45b55fd9690', 950, 95, day(1), 'acc-g-normal'),
      mk('g-real-1', 100, 5, day(2), 'acc-g-real-1'),
      mk('g-mine', 50, 3, day(3), ACC_ME),
    ];
    installFakeDb(
      stateWith(
        profiles,
        new Map([
          ['acc-g-test', 'Browser-Demo-2310@Example.COM'],
          ['acc-g-normal', 'nguoi-that@example.com'],
          ['acc-g-real-1', 'real-one@example.com'],
        ])
      )
    );

    const body = await callLeaderboard(leaderboardRouter);

    expect(body.top.map((t: any) => t.id)).toEqual(['g-real-1', 'g-mine']);
    expect(body.me).not.toBeNull();
    expect(body.me.rank).toBe(2);
  });

  it('(h) chính người gọi thuộc tập bị lọc (email kiểm thử) → me = null và không chiếm chỗ trên bảng', async () => {
    const profiles: LbProfile[] = [
      mk('h-mine', 999, 99, day(1), ACC_ME),
      mk('h-real-1', 10, 1, day(2), 'acc-h-real-1'),
    ];
    installFakeDb(
      stateWith(profiles, new Map([[ACC_ME, 'tw2-2610@example.com']]))
    );

    const body = await callLeaderboard(leaderboardRouter);

    expect(body.top.map((t: any) => t.id)).toEqual(['h-real-1']);
    expect(body.top[0].rank).toBe(1);
    expect(body.me).toBeNull();
  });

  it('(i) danh sách loại trừ khoá đúng nội dung đã chốt trong checkpoint', async () => {
    const {
      LEADERBOARD_EXCLUDED_EMAILS,
      LEADERBOARD_EXCLUDED_PROFILE_IDS,
    } = await import('../../routes/wordchain/leaderboardExclusions');

    expect(LEADERBOARD_EXCLUDED_EMAILS).toHaveLength(14);
    expect(LEADERBOARD_EXCLUDED_EMAILS.every((e) => e.endsWith('@example.com'))).toBe(true);
    expect(LEADERBOARD_EXCLUDED_EMAILS).toContain('browser-demo-2310@example.com');
    expect(LEADERBOARD_EXCLUDED_EMAILS).toContain('dot2-p2-2710@example.com');
    // Đợt 4: tài khoản kiểm chứng Đợt 3 + reality-check Đợt 4.
    expect(LEADERBOARD_EXCLUDED_EMAILS).toContain('dot3-verify-2710@example.com');
    expect(LEADERBOARD_EXCLUDED_EMAILS).toContain('dot4-check-2710@example.com');
    expect(LEADERBOARD_EXCLUDED_PROFILE_IDS).toHaveLength(48);
    expect(LEADERBOARD_EXCLUDED_PROFILE_IDS).toContain(
      '60c564b8-6ba4-4a07-81cb-c45b55fd9690'
    );
    expect(LEADERBOARD_EXCLUDED_PROFILE_IDS).toContain(
      '8d232d6b-f99a-4005-a9e5-8806a987a32c'
    );
    // Lượt 2: fixture kiểm chứng nổi lên sau khi lượt 1 live.
    expect(LEADERBOARD_EXCLUDED_PROFILE_IDS).toContain(
      'bda8f317-3d4e-415e-867e-9997fc320526'
    );
  });
});
