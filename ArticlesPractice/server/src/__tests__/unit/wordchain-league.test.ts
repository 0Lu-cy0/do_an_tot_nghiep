/**
 * Test ĐỢT 3 Nối Từ — League tuần (WORDCHAIN-APPLY-DESIGN
 * mục 10): hàm thuần vnWeekWindow + service getWeeklyLeague.
 *
 * DB giả MÔ PHỎNG ĐÚNG ngữ nghĩa SQL của service (CTE
 * eligible B4b → tổng RP tuần theo cửa sổ ended_at → ROW_NUMBER
 * theo weeklyRp DESC, matchesPlayed DESC, created_at ASC,
 * id ASC) trên dữ liệu thô — cùng khuôn DB giả có trạng thái
 * của wordchain-daily.test.ts. Các ca khoá:
 *  - vnWeekWindow: biên tuần VN (thứ Tư 28/10/2026 → tuần
 *    bắt đầu 26/10; cửa sổ UTC đúng 7 ngày; offset −1;
 *    đúng mốc thứ Hai 00:00 VN; Chủ nhật vẫn thuộc tuần đó).
 *  - getWeeklyLeague: tổng RP tuần + số trận đúng; khách
 *    chưa claim và email kiểm thử BỊ LOẠI khỏi entries,
 *    người gọi bị lọc → me = null; lastWeek gắn đúng cho
 *    từng dòng + me; week=previous lùi đúng một tuần;
 *    weekParam rác → 422 VALIDATION_ERROR.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';
import { vnWeekWindow, getWeeklyLeague } from '../../services/wordchainLeague';
import {
  LEADERBOARD_EXCLUDED_EMAILS,
  LEADERBOARD_EXCLUDED_PROFILE_IDS,
} from '../../routes/wordchain/leaderboardExclusions';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ═══════════════════════════════════════════════════════════

describe('vnWeekWindow — biên tuần VN (thứ Hai 00:00 giờ VN)', () => {
  it('thứ Tư 2026-10-28 → startKey 2026-10-26, endKey Chủ nhật 2026-11-01, cửa sổ UTC đúng 7 ngày', () => {
    const w = vnWeekWindow(0, new Date('2026-10-28T05:00:00.000Z')); // 12:00 VN thứ Tư
    expect(w.startKey).toBe('2026-10-26');
    expect(w.endKey).toBe('2026-11-01');
    // Thứ Hai 00:00 VN = Chủ nhật 17:00 UTC ngày trước.
    expect(w.startUtc.toISOString()).toBe('2026-10-25T17:00:00.000Z');
    expect(w.endUtc.toISOString()).toBe('2026-11-01T17:00:00.000Z');
    expect(w.endUtc.getTime() - w.startUtc.getTime()).toBe(7 * 86_400_000);
  });

  it('offset −1 → tuần trước: 2026-10-19 → 2026-10-25', () => {
    const w = vnWeekWindow(-1, new Date('2026-10-28T05:00:00.000Z'));
    expect(w.startKey).toBe('2026-10-19');
    expect(w.endKey).toBe('2026-10-25');
    expect(w.startUtc.toISOString()).toBe('2026-10-18T17:00:00.000Z');
  });

  it('đúng mốc thứ Hai 00:00 VN (17:00 UTC Chủ nhật) → thuộc tuần MỚI bắt đầu ngày đó', () => {
    const w = vnWeekWindow(0, new Date('2026-10-25T17:00:00.000Z'));
    expect(w.startKey).toBe('2026-10-26');
    // Một giây trước mốc đó vẫn là tuần cũ (Chủ nhật 25/10 VN).
    const before = vnWeekWindow(0, new Date('2026-10-25T16:59:59.000Z'));
    expect(before.startKey).toBe('2026-10-19');
    expect(before.endKey).toBe('2026-10-25');
  });

  it('Chủ nhật VN vẫn thuộc tuần bắt đầu thứ Hai trước đó; khuya Chủ nhật UTC đã sang thứ Hai VN thì sang tuần mới', () => {
    const sunday = vnWeekWindow(0, new Date('2026-11-01T10:00:00.000Z')); // 17:00 VN Chủ nhật 01/11
    expect(sunday.startKey).toBe('2026-10-26');
    expect(sunday.endKey).toBe('2026-11-01');
    const mondayVn = vnWeekWindow(0, new Date('2026-11-01T20:00:00.000Z')); // 03:00 VN thứ Hai 02/11
    expect(mondayVn.startKey).toBe('2026-11-02');
  });
});

// ═══════════════════════════════════════════════════════════
// DB giả: hồ sơ + dòng rp_delta của phiên solo_rank

interface FakeProfile {
  id: string;
  display_name: string;
  avatar: string;
  created_at: string; // ISO — thứ tự thâm niên của tie-break
  is_guest: boolean;
  claimed_at: string | null;
  account_id: string | null;
  email: string | null;
}

interface FakeRankedPlay {
  profile_id: string;
  rp_delta: number;
  ended_at: string; // ISO UTC
  mode: string;
}

let profiles: FakeProfile[];
let plays: FakeRankedPlay[];

/**
 * Mô phỏng rankedWindowSql của service: $1 = caller id hoặc
 * mảng id (nhận biết qua mệnh đề ANY trong SQL), $2/$3 =
 * danh sách loại trừ B4b do service truyền, $4/$5 = cửa sổ.
 */
function makeFakeQuery() {
  return async (sqlRaw: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    if (!/word_chain_session_players/i.test(sql)) {
      throw new Error(`SQL không ngờ trong test league: ${sql.slice(0, 100)}`);
    }
    const excludedEmails = new Set((params[1] as string[]).map(e => e.toLowerCase()));
    const excludedIds = new Set(params[2] as string[]);
    const startMs = Date.parse(params[3]);
    const endMs = Date.parse(params[4]);

    const eligible = profiles.filter(
      p =>
        !((p.is_guest && p.claimed_at === null) || p.account_id === null) &&
        !(p.email !== null && excludedEmails.has(p.email.toLowerCase())) &&
        !excludedIds.has(p.id),
    );
    const eligibleById = new Map(eligible.map(p => [p.id, p]));

    const agg = new Map<string, { weekly_rp: number; matches_played: number }>();
    for (const play of plays) {
      if (play.mode !== 'solo_rank') continue;
      if (!eligibleById.has(play.profile_id)) continue;
      const t = Date.parse(play.ended_at);
      if (t < startMs || t >= endMs) continue;
      const a = agg.get(play.profile_id) ?? { weekly_rp: 0, matches_played: 0 };
      a.weekly_rp += play.rp_delta;
      a.matches_played += 1;
      agg.set(play.profile_id, a);
    }

    const ranked = [...agg.entries()]
      .map(([id, a]) => ({ id, ...a, profile: eligibleById.get(id)! }))
      .sort(
        (x, y) =>
          y.weekly_rp - x.weekly_rp ||
          y.matches_played - x.matches_played ||
          x.profile.created_at.localeCompare(y.profile.created_at) ||
          x.id.localeCompare(y.id),
      )
      .map((r, i) => ({
        id: r.id,
        display_name: r.profile.display_name,
        avatar: r.profile.avatar,
        weekly_rp: r.weekly_rp,
        matches_played: r.matches_played,
        rn: i + 1,
        total_players: agg.size,
      }));

    if (/ANY\(\$1/i.test(sql)) {
      const wanted = new Set(params[0] as string[]);
      return { rows: ranked.filter(r => wanted.has(r.id)) };
    }
    const caller = params[0] as string;
    return { rows: ranked.filter(r => r.rn <= 50 || r.id === caller) };
  };
}

function profile(id: string, over: Partial<FakeProfile> = {}): FakeProfile {
  return {
    id,
    display_name: `Tên ${id}`,
    avatar: '🦊',
    created_at: '2026-10-01T00:00:00.000Z',
    is_guest: false,
    claimed_at: null,
    account_id: `acc-${id}`,
    email: `${id}@example.com`,
    ...over,
  };
}

/** ended_at trong tuần hiện tại (26/10–01/11 VN) và tuần trước (19–25/10 VN). */
const IN_CURRENT = '2026-10-27T10:00:00.000Z'; // thứ Ba VN tuần này
const IN_CURRENT_2 = '2026-10-28T02:00:00.000Z';
const IN_LAST = '2026-10-21T10:00:00.000Z'; // tuần trước
const IN_LAST_2 = '2026-10-22T10:00:00.000Z';

function seedLeagueScenario(): void {
  profiles = [
    profile('alice', { created_at: '2026-10-01T00:00:00.000Z' }),
    profile('bob', { created_at: '2026-10-02T00:00:00.000Z' }),
    profile('carol', { created_at: '2026-10-03T00:00:00.000Z' }),
    // Khách chưa claim (is_guest + claimed_at NULL) — B4b loại.
    profile('guest1', { is_guest: true, claimed_at: null, account_id: 'acc-guest1' }),
    // Email kiểm thử trong danh sách loại trừ thật — B4b loại.
    profile('tester1', { email: LEADERBOARD_EXCLUDED_EMAILS[0] }),
    // Profile id kiểm thử trong danh sách loại trừ thật — B4b loại.
    profile(LEADERBOARD_EXCLUDED_PROFILE_IDS[0], {}),
  ];
  plays = [
    // Tuần này: alice 30+15 = 45 RP / 2 trận; bob 30 / 1 trận;
    // carol −5 / 1 trận (RP tuần âm hiển thị nguyên).
    { profile_id: 'alice', rp_delta: 30, ended_at: IN_CURRENT, mode: 'solo_rank' },
    { profile_id: 'alice', rp_delta: 15, ended_at: IN_CURRENT_2, mode: 'solo_rank' },
    { profile_id: 'bob', rp_delta: 30, ended_at: IN_CURRENT, mode: 'solo_rank' },
    { profile_id: 'carol', rp_delta: -5, ended_at: IN_CURRENT, mode: 'solo_rank' },
    // Bị lọc nhưng RP cao nhất — không được lọt entries/totalPlayers.
    { profile_id: 'guest1', rp_delta: 999, ended_at: IN_CURRENT, mode: 'solo_rank' },
    { profile_id: 'tester1', rp_delta: 888, ended_at: IN_CURRENT, mode: 'solo_rank' },
    { profile_id: LEADERBOARD_EXCLUDED_PROFILE_IDS[0], rp_delta: 777, ended_at: IN_CURRENT, mode: 'solo_rank' },
    // Mode khác solo_rank không tính league.
    { profile_id: 'alice', rp_delta: 50, ended_at: IN_CURRENT, mode: 'custom_room' },
    // Tuần trước: bob 90 RP / 2 trận (hạng 1 tuần trước), alice 10 / 1 trận; carol không đấu.
    { profile_id: 'bob', rp_delta: 45, ended_at: IN_LAST, mode: 'solo_rank' },
    { profile_id: 'bob', rp_delta: 45, ended_at: IN_LAST_2, mode: 'solo_rank' },
    { profile_id: 'alice', rp_delta: 10, ended_at: IN_LAST, mode: 'solo_rank' },
  ];
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  profiles = [];
  plays = [];
  vi.mocked(pool.query).mockImplementation(makeFakeQuery() as any);
});

describe('getWeeklyLeague — tổng hợp + lọc B4b + lastWeek', () => {
  it('tuần hiện tại: RP tuần/matches đúng, thứ tự đúng, totalPlayers chỉ đếm tập đã lọc', async () => {
    seedLeagueScenario();
    const res = await getWeeklyLeague('alice', 'current');
    expect(res.status).toBe(200);
    expect(res.body.week.which).toBe('current');
    // startKey/endKey theo cửa sổ tuần chứa NGÀY CHẠY TEST thật —
    // đối chiếu qua chính vnWeekWindow để test không phụ thuộc
    // ngày chạy (ngữ nghĩa cửa sổ đã khoá ở describe trên).
    const w = vnWeekWindow(0, new Date());
    expect(res.body.week.startKey).toBe(w.startKey);
    expect(res.body.week.endKey).toBe(w.endKey);

    // Dữ liệu giả neo theo tuần 26/10/2026 — chỉ khẳng định chi
    // tiết khi tuần chạy test trùng tuần đó; các ca dưới dùng
    // week=previous/khoá 422 không phụ thuộc ngày chạy.
    if (w.startKey === '2026-10-26') {
      expect(res.body.totalPlayers).toBe(3); // guest/tester/id-test bị loại dù RP cao nhất
      expect(res.body.entries.map((e: any) => e.id)).toEqual(['alice', 'bob', 'carol']);
      expect(res.body.entries[0]).toMatchObject({ rank: 1, weeklyRp: 45, matchesPlayed: 2 });
      expect(res.body.entries[1]).toMatchObject({ rank: 2, weeklyRp: 30, matchesPlayed: 1 });
      expect(res.body.entries[2]).toMatchObject({ rank: 3, weeklyRp: -5, matchesPlayed: 1 });
    }
  });

  it('chi tiết tuần 26/10/2026 (chạy khi now nằm trong tuần đó): lastWeek gắn đúng từng dòng + me', async () => {
    seedLeagueScenario();
    // Ép "now" vào đúng tuần dữ liệu bằng tham số now của service.
    const res = await getWeeklyLeague('alice', 'current', new Date('2026-10-28T05:00:00.000Z'));
    expect(res.status).toBe(200);
    expect(res.body.week).toEqual({ which: 'current', startKey: '2026-10-26', endKey: '2026-11-01' });
    expect(res.body.totalPlayers).toBe(3);
    expect(res.body.entries.map((e: any) => e.id)).toEqual(['alice', 'bob', 'carol']);

    const [alice, bob, carol] = res.body.entries;
    // Tuần trước: bob hạng 1 (90 RP/2 trận), alice hạng 2 (10/1), carol không đấu → null.
    expect(alice.lastWeek).toEqual({ rank: 2, weeklyRp: 10, matchesPlayed: 1 });
    expect(bob.lastWeek).toEqual({ rank: 1, weeklyRp: 90, matchesPlayed: 2 });
    expect(carol.lastWeek).toBeNull();

    expect(res.body.me).toEqual({
      rank: 1,
      weeklyRp: 45,
      matchesPlayed: 2,
      lastWeek: { rank: 2, weeklyRp: 10, matchesPlayed: 1 },
    });
  });

  it('người gọi BỊ LỌC (khách chưa claim / email test) → me = null và không có trong entries', async () => {
    seedLeagueScenario();
    const now = new Date('2026-10-28T05:00:00.000Z');
    const guest = await getWeeklyLeague('guest1', 'current', now);
    expect(guest.status).toBe(200);
    expect(guest.body.me).toBeNull();
    expect(guest.body.entries.some((e: any) => e.id === 'guest1')).toBe(false);

    const tester = await getWeeklyLeague('tester1', 'current', now);
    expect(tester.body.me).toBeNull();
    expect(tester.body.entries.some((e: any) => e.id === 'tester1')).toBe(false);
  });

  it('người gọi hợp lệ nhưng tuần này chưa đấu ranked → me = null, entries vẫn trả', async () => {
    seedLeagueScenario();
    profiles.push(profile('dave', { created_at: '2026-10-04T00:00:00.000Z' }));
    const res = await getWeeklyLeague('dave', 'current', new Date('2026-10-28T05:00:00.000Z'));
    expect(res.status).toBe(200);
    expect(res.body.me).toBeNull();
    expect(res.body.entries).toHaveLength(3);
  });

  it("week='previous': cửa sổ lùi một tuần, số liệu là của tuần trước, lastWeek lùi tiếp một tuần nữa", async () => {
    seedLeagueScenario();
    const res = await getWeeklyLeague('bob', 'previous', new Date('2026-10-28T05:00:00.000Z'));
    expect(res.status).toBe(200);
    expect(res.body.week).toEqual({ which: 'previous', startKey: '2026-10-19', endKey: '2026-10-25' });
    expect(res.body.entries.map((e: any) => e.id)).toEqual(['bob', 'alice']);
    expect(res.body.me).toMatchObject({ rank: 1, weeklyRp: 90, matchesPlayed: 2 });
    // Tuần trước nữa (12–18/10) không ai đấu → lastWeek null.
    expect(res.body.me.lastWeek).toBeNull();
    expect(res.body.entries[0].lastWeek).toBeNull();
  });

  it('weekParam mặc định (undefined) = current; giá trị rác → 422 VALIDATION_ERROR', async () => {
    seedLeagueScenario();
    const now = new Date('2026-10-28T05:00:00.000Z');
    const def = await getWeeklyLeague('alice', undefined, now);
    expect(def.status).toBe(200);
    expect(def.body.week.which).toBe('current');

    for (const bad of ['last', 'CURRENT', '0', 42]) {
      const res = await getWeeklyLeague('alice', bad as any, now);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});
