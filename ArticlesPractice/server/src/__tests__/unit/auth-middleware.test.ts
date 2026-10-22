/**
 * Test tầng middleware cho authenticateProfile — HỢP ĐỒNG MỨC CHẶT.
 *
 * Chính sách mới (đợt siết quyền khách): authenticateProfile CHỈ còn tin
 * JWT TÀI KHOẢN (cookie auth_token hoặc Authorization Bearer) và đối
 * chiếu token version (migration 016) theo kiểu fail-closed. Hai đường
 * khách cũ đã bị xoá khỏi middleware:
 * - JWT khách (payload profileId + isGuest) → 401.
 * - Header X-Guest-Id trần trỏ tới hồ sơ tồn tại → 401 (đóng nợ F3).
 * Mọi từ chối đều trả 401 { error: { code: 'UNAUTHENTICATED',
 * message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản' } }.
 *
 * Harness theo mẫu auth-routes.test.ts: pool bị mock bằng vi.mock, bên
 * dưới là DB giả có trạng thái định tuyến theo nội dung SQL (accounts
 * token_version + profiles theo account_id). jwt chạy thật (HS256) nên
 * token test ký bằng signToken của chính codebase.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Request, Response, NextFunction } from 'express';
import { authenticateProfile } from '../../middleware/auth';
import { signToken } from '../../auth/jwt';
import { pool } from '../../db';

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

const ACC_ID = 'acc-mw-1';
const PROFILE_ID = 'profile-mw-1';

// ─── DB giả có trạng thái ─────────────────────────────────────

interface FakeState {
  /** accountId → token_version hiện tại trong DB. */
  accounts: Map<string, number>;
  /** accountId → profileId của hồ sơ liên kết. */
  profileByAccount: Map<string, string>;
  /** Các profile id tồn tại (cho ca X-Guest-Id trỏ tới hồ sơ thật). */
  profileIds: Set<string>;
}

function freshState(): FakeState {
  return {
    accounts: new Map([[ACC_ID, 0]]),
    profileByAccount: new Map([[ACC_ID, PROFILE_ID]]),
    profileIds: new Set([PROFILE_ID, 'guest_123', 'guest_456']),
  };
}

function installFakeDb(state: FakeState): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/token_version/i.test(sql)) {
      const version = state.accounts.get(params[0]);
      return { rows: version === undefined ? [] : [{ token_version: version }] };
    }
    if (/FROM profiles WHERE account_id/i.test(sql)) {
      const pid = state.profileByAccount.get(params[0]);
      return { rows: pid ? [{ id: pid }] : [] };
    }
    if (/FROM profiles WHERE id/i.test(sql)) {
      return { rows: state.profileIds.has(params[0]) ? [{ id: params[0] }] : [] };
    }
    return { rows: [] };
  }) as any);
}

// ─── Tiện ích req/res ─────────────────────────────────────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    cookies: {},
    headers: {},
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

async function invoke(req: Request) {
  const res = makeRes();
  const next = vi.fn() as unknown as NextFunction;
  await authenticateProfile(req, res, next);
  return { res, next };
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  installFakeDb(freshState());
});

// ═══════════════════════════════════════════════════════════════
// Đường khách cũ — nay đều bị từ chối 401 theo hợp đồng
// ═══════════════════════════════════════════════════════════════

describe('authenticateProfile — hợp đồng mức chặt (khách bị từ chối)', () => {
  it('JWT khách qua cookie (hồ sơ tồn tại) → 401 UNAUTHENTICATED đúng hợp đồng', async () => {
    const token = signToken({ profileId: 'guest_123', isGuest: true });
    const req = makeReq({ cookies: { auth_token: token } });

    const { res, next } = await invoke(req);

    expect(next).not.toHaveBeenCalled();
    expect((req as any).profileId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('JWT khách qua Authorization Bearer → 401 UNAUTHENTICATED đúng hợp đồng', async () => {
    const token = signToken({ profileId: 'guest_456', isGuest: true });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });

    const { res, next } = await invoke(req);

    expect(next).not.toHaveBeenCalled();
    expect((req as any).profileId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('header X-Guest-Id trỏ tới hồ sơ tồn tại → 401 (không còn đường khách trần)', async () => {
    const req = makeReq({ headers: { 'x-guest-id': 'guest_123' } });

    const { res, next } = await invoke(req);

    expect(next).not.toHaveBeenCalled();
    expect((req as any).profileId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('không token, không header → 401 đúng hợp đồng', async () => {
    const { res, next } = await invoke(makeReq());

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('token rác (chữ ký sai) → 401, không resolve hồ sơ nào', async () => {
    const req = makeReq({ cookies: { auth_token: 'invalid-token-123' } });

    const { res, next } = await invoke(req);

    expect(next).not.toHaveBeenCalled();
    expect((req as any).profileId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });
});

// ═══════════════════════════════════════════════════════════════
// JWT tài khoản — đường duy nhất còn hiệu lực
// ═══════════════════════════════════════════════════════════════

describe('authenticateProfile — JWT tài khoản', () => {
  it('JWT tài khoản hợp lệ qua cookie → next() và gắn profileId + accountId', async () => {
    const token = signToken({ accountId: ACC_ID, email: 'mw@example.com', tv: 0 });
    const req = makeReq({ cookies: { auth_token: token } });

    const { res, next } = await invoke(req);

    expect(next).toHaveBeenCalledTimes(1);
    expect((req as any).profileId).toBe(PROFILE_ID);
    expect((req as any).accountId).toBe(ACC_ID);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('JWT tài khoản hợp lệ qua Authorization Bearer → next() và gắn profileId', async () => {
    const token = signToken({ accountId: ACC_ID, email: 'mw@example.com', tv: 0 });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });

    const { next } = await invoke(req);

    expect(next).toHaveBeenCalledTimes(1);
    expect((req as any).profileId).toBe(PROFILE_ID);
  });

  it('JWT tài khoản bị thu hồi (tv trong token lệch token_version trong DB) → 401 fail-closed', async () => {
    const state = freshState();
    state.accounts.set(ACC_ID, 3); // mật khẩu đã đổi 3 lần kể từ khi token được ký
    installFakeDb(state);

    const token = signToken({ accountId: ACC_ID, email: 'mw@example.com', tv: 0 });
    const req = makeReq({ cookies: { auth_token: token } });

    const { res, next } = await invoke(req);

    expect(next).not.toHaveBeenCalled();
    expect((req as any).profileId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('JWT tài khoản hợp lệ nhưng tài khoản chưa có hồ sơ liên kết → 401 (không resolve được hồ sơ)', async () => {
    const state = freshState();
    state.accounts.set('acc-no-profile', 0); // có tài khoản + version, không có profile
    installFakeDb(state);

    const token = signToken({ accountId: 'acc-no-profile', email: 'np@example.com', tv: 0 });
    const req = makeReq({ cookies: { auth_token: token } });

    const { res, next } = await invoke(req);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('JWT tài khoản không còn tồn tại trong DB (đọc version ném lỗi) → 401 fail-closed', async () => {
    const token = signToken({ accountId: 'acc-da-xoa', email: 'gone@example.com', tv: 0 });
    const req = makeReq({ cookies: { auth_token: token } });

    const { res, next } = await invoke(req);

    expect(next).not.toHaveBeenCalled();
    expect((req as any).profileId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });
});
