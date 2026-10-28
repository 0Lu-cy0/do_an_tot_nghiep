/**
 * Test ĐỢT 2 Nối Từ — Daily Chain + thách đấu (Worker B:
 * migration 043 ở mức hợp đồng service, services/wordchainDaily,
 * phần daily của saveMatchResult, validateMode 'daily_chain').
 * Thiết kế: WORDCHAIN-APPLY-DESIGN mục 5c/5d + hợp đồng lưu
 * trận mục 5.7.
 *
 * Hạ tầng theo mẫu wordchain-matches-save.test.ts: pool bị mock
 * bằng DB giả có trạng thái, định tuyến theo nội dung SQL.
 * Module game/dailySeed (Worker A) bị mock bằng seed tất định:
 * hôm nay cố định 2026-10-28 (đúng DAILY_EPOCH → Ngày 1), từ mở
 * đầu theo cấp cố định để khẳng định startWord lấy từ seed
 * SERVER chứ không từ client.
 *
 * Các ca khoá:
 *  - streak: dãy liên tiếp / đứt dãy / hôm nay chưa chơi nhưng
 *    hôm qua có → current còn sống / longest / trùng ngày.
 *  - createChallenge: chưa chơi → 422 NO_DAILY_ATTEMPT; ngày
 *    tương lai → 422; level/ngày rác → 422; hợp lệ → 201 và
 *    startWord khớp seed server.
 *  - getChallenge: ẩn wordChain của người khác khi viewer chưa
 *    chơi thử thách, hiện đủ sau khi viewer đã chơi.
 *  - saveMatchResult: có daily → ghi daily_attempts (+
 *    challenge_attempts khi có challengeId) + metadata phiên
 *    trong cùng transaction; không daily → hành vi cũ nguyên vẹn.
 *  - validateMode nhận 'daily_chain'.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';
import {
  computeStreak,
  getStreak,
  getDailyOverview,
  getMyDailyHistory,
  getDailyDayDetail,
  createChallenge,
  getChallenge,
  getChallengePublic,
} from '../../services/wordchainDaily';
import { saveMatchResult } from '../../services/wordchainMatches';
import { validateMode } from '../../routes/wordchain/validation';
import { getDailySeed, vnDateKey, dailyDayNumber } from '../../game/dailySeed';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

vi.mock('../../game/dailySeed', () => ({
  getDailySeed: vi.fn(),
  vnDateKey: vi.fn(),
  dailyDayNumber: vi.fn(),
}));

// ─── Seed tất định của Worker A (bản mock) ─────────────────

const TODAY = '2026-10-28';
const SEED_BY_LEVEL: Record<string, string> = {
  A1: 'apple',
  A2: 'banana',
  B1: 'bridge',
  B2: 'harbor',
  C1: 'lantern',
};

// ─── DB giả có trạng thái ──────────────────────────────────

interface FakeProfile {
  id: string;
  display_name: string;
  avatar: string;
  rp: number;
  wins: number;
  best_streak: number;
  total_words: number;
}

interface DailyAttemptRow {
  id: string;
  profile_id: string;
  match_id: string;
  date_key: string;
  level: string;
  start_word: string;
  chain_length: number;
  total_words: number;
  rare_connections: number;
  lifelines_used: number;
  best_streak: number;
  duration_ms: number;
  word_chain: string[];
  created_at: string;
}

interface ChallengeRow {
  id: string;
  creator_profile_id: string;
  date_key: string;
  level: string;
  start_word: string;
  created_at: string;
}

interface ChallengeAttemptRow {
  id: string;
  profile_id: string;
  match_id: string;
  challenge_id: string;
  chain_length: number;
  total_words: number;
  rare_connections: number;
  lifelines_used: number;
  best_streak: number;
  duration_ms: number;
  word_chain: string[];
  created_at: string;
}

interface FakeState {
  profiles: Map<string, FakeProfile>;
  dailyAttempts: DailyAttemptRow[];
  challenges: ChallengeRow[];
  challengeAttempts: ChallengeAttemptRow[];
  sessions: Set<string>;
  wcSessionMetadata: Map<string, string | null>;
  // Đợt 3 (mục 9): fetchStreak chuyển qua settleDailyFreezes —
  // DB giả phải biết hai bảng freeze thì đường settle chính
  // (không phải đường lui) mới chạy được trong test này.
  freezeState: Map<string, { freezes_available: number; total_granted: number; total_used: number; run_start_key: string | null; last_grant_streak: number }>;
  freezeUses: Array<{ profile_id: string; date_key: string }>;
}

let state: FakeState;
let attemptSeq = 0;

function makeFakeQuery(st: FakeState) {
  return async (sqlRaw: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };

    // ── Đợt 3: settle freeze (wordchainFreeze) ──
    if (/FROM word_chain_daily_freeze_state/i.test(sql)) {
      const row = st.freezeState.get(params[0]);
      return { rows: row ? [row] : [] };
    }
    if (/INSERT INTO word_chain_daily_freeze_state/i.test(sql)) {
      st.freezeState.set(params[0], {
        freezes_available: params[1],
        total_granted: params[2],
        total_used: params[3],
        run_start_key: params[4],
        last_grant_streak: params[5],
      });
      return { rows: [] };
    }
    if (/FROM word_chain_daily_freeze_uses/i.test(sql)) {
      const dates = st.freezeUses.filter(u => u.profile_id === params[0]).map(u => u.date_key).sort();
      return { rows: dates.map(d => ({ date_key: d })) };
    }
    if (/INSERT INTO word_chain_daily_freeze_uses/i.test(sql)) {
      if (!st.freezeUses.some(u => u.profile_id === params[1] && u.date_key === params[2])) {
        st.freezeUses.push({ profile_id: params[1], date_key: params[2] });
      }
      return { rows: [] };
    }

    // ── saveMatchResult: kiểm tra người chơi tồn tại ──
    if (/SELECT id FROM profiles WHERE id = ANY/i.test(sql)) {
      const ids = params[0] as string[];
      return { rows: ids.filter(id => st.profiles.has(id)).map(id => ({ id })) };
    }

    if (/INSERT INTO game_sessions/i.test(sql)) {
      if (st.sessions.has(params[0])) return { rows: [] }; // ON CONFLICT DO NOTHING
      st.sessions.add(params[0]);
      return { rows: [{ id: params[0] }] };
    }

    if (/INSERT INTO word_chain_sessions/i.test(sql)) {
      st.wcSessionMetadata.set(params[0], params[4] ?? null);
      return { rows: [] };
    }

    if (/SELECT rp, wins, best_streak, total_words FROM profiles/i.test(sql)) {
      const p = st.profiles.get(params[0]);
      return {
        rows: p
          ? [{ rp: p.rp, wins: p.wins, best_streak: p.best_streak, total_words: p.total_words }]
          : [],
      };
    }

    if (/UPDATE profiles SET rp/i.test(sql)) {
      const [rp, wins, bestStreak, totalWords, id] = params;
      const p = st.profiles.get(id);
      if (p) {
        p.rp = rp;
        p.wins = wins;
        p.best_streak = bestStreak;
        p.total_words = totalWords;
      }
      return { rows: [] };
    }

    if (/INSERT INTO game_session_players/i.test(sql)) return { rows: [] };
    if (/INSERT INTO word_chain_session_players/i.test(sql)) return { rows: [] };

    // ── saveMatchResult: ghi Daily trong transaction ──
    if (/INSERT INTO word_chain_daily_attempts/i.test(sql)) {
      st.dailyAttempts.push({
        id: params[0],
        profile_id: params[1],
        match_id: params[2],
        date_key: params[3],
        level: params[4],
        start_word: params[5],
        chain_length: params[6],
        total_words: params[7],
        rare_connections: params[8],
        lifelines_used: params[9],
        best_streak: params[10],
        duration_ms: params[11],
        word_chain: JSON.parse(params[12]),
        created_at: '2026-10-28T05:00:00.000Z',
      });
      return { rows: [] };
    }

    if (/INSERT INTO word_chain_challenge_attempts/i.test(sql)) {
      st.challengeAttempts.push({
        id: params[0],
        profile_id: params[1],
        match_id: params[2],
        challenge_id: params[3],
        chain_length: params[4],
        total_words: params[5],
        rare_connections: params[6],
        lifelines_used: params[7],
        best_streak: params[8],
        duration_ms: params[9],
        word_chain: JSON.parse(params[10]),
        created_at: '2026-10-28T05:00:00.000Z',
      });
      return { rows: [] };
    }

    // ── wordchainDaily: streak (DISTINCT ngày) ──
    if (/SELECT DISTINCT date_key/i.test(sql)) {
      const dates = [
        ...new Set(st.dailyAttempts.filter(a => a.profile_id === params[0]).map(a => a.date_key)),
      ].sort();
      return { rows: dates.map(d => ({ date_key: d })) };
    }

    // ── wordchainDaily: lịch sử GROUP BY (ngày, cấp) ──
    if (/FROM word_chain_daily_attempts/i.test(sql) && /GROUP BY date_key, level/i.test(sql)) {
      const groups = new Map<string, { date_key: string; level: string; attempts: number; best: number }>();
      for (const a of st.dailyAttempts.filter(x => x.profile_id === params[0])) {
        const key = `${a.date_key}|${a.level}`;
        const g = groups.get(key) ?? { date_key: a.date_key, level: a.level, attempts: 0, best: 0 };
        g.attempts++;
        g.best = Math.max(g.best, a.chain_length);
        groups.set(key, g);
      }
      const rows = [...groups.values()]
        .sort((x, y) => (x.date_key === y.date_key ? x.level.localeCompare(y.level) : y.date_key.localeCompare(x.date_key)))
        .slice(0, 30)
        .map(g => ({ date_key: g.date_key, level: g.level, attempts: g.attempts, best_chain_length: g.best }));
      return { rows };
    }

    // ── wordchainDaily: lượt theo (profile, ngày, cấp) ──
    if (/FROM word_chain_daily_attempts/i.test(sql) && /level = \$3/i.test(sql)) {
      const rows = st.dailyAttempts
        .filter(a => a.profile_id === params[0] && a.date_key === params[1] && a.level === params[2])
        .sort((x, y) => y.chain_length - x.chain_length || x.created_at.localeCompare(y.created_at));
      return { rows };
    }

    // ── wordchainDaily: lượt theo (profile, ngày) — overview/detail ──
    if (/FROM word_chain_daily_attempts/i.test(sql)) {
      let rows = st.dailyAttempts.filter(a => a.profile_id === params[0] && a.date_key === params[1]);
      if (/chain_length DESC/i.test(sql)) {
        rows = [...rows].sort(
          (x, y) =>
            x.level.localeCompare(y.level) ||
            y.chain_length - x.chain_length ||
            x.created_at.localeCompare(y.created_at),
        );
      } else {
        rows = [...rows].sort(
          (x, y) => x.level.localeCompare(y.level) || y.created_at.localeCompare(x.created_at),
        );
      }
      return { rows };
    }

    // ── wordchainDaily: tạo thử thách ──
    if (/INSERT INTO word_chain_challenges/i.test(sql)) {
      const row: ChallengeRow = {
        id: params[0],
        creator_profile_id: params[1],
        date_key: params[2],
        level: params[3],
        start_word: params[4],
        created_at: '2026-10-28T05:00:00.000Z',
      };
      st.challenges.push(row);
      return { rows: [{ id: row.id, date_key: row.date_key, level: row.level, start_word: row.start_word }] };
    }

    // ── wordchainDaily: đọc thử thách (đầy đủ — có start_word) ──
    if (/FROM word_chain_challenges/i.test(sql) && /start_word/i.test(sql)) {
      const c = st.challenges.find(x => x.id === params[0]);
      if (!c) return { rows: [] };
      const creator = st.profiles.get(c.creator_profile_id);
      return {
        rows: [
          {
            id: c.id,
            date_key: c.date_key,
            level: c.level,
            start_word: c.start_word,
            creator_profile_id: c.creator_profile_id,
            creator_display_name: creator?.display_name,
            creator_avatar: creator?.avatar,
          },
        ],
      };
    }

    // ── wordchainDaily: bản công khai thử thách ──
    if (/FROM word_chain_challenges/i.test(sql)) {
      const c = st.challenges.find(x => x.id === params[0]);
      if (!c) return { rows: [] };
      const creator = st.profiles.get(c.creator_profile_id);
      return {
        rows: [
          {
            id: c.id,
            date_key: c.date_key,
            level: c.level,
            creator_display_name: creator?.display_name,
            creator_avatar: creator?.avatar,
          },
        ],
      };
    }

    // ── wordchainDaily: lượt thử thách kèm hồ sơ ──
    if (/FROM word_chain_challenge_attempts/i.test(sql)) {
      const rows = st.challengeAttempts
        .filter(a => a.challenge_id === params[0])
        .sort((x, y) => y.chain_length - x.chain_length || x.created_at.localeCompare(y.created_at))
        .map(a => {
          const p = st.profiles.get(a.profile_id);
          return { ...a, display_name: p?.display_name, avatar: p?.avatar };
        });
      return { rows };
    }

    // ── saveMatchResult: ghi nhận từ vựng bị động sau COMMIT ──
    if (/SELECT word FROM word_definitions WHERE word = ANY/i.test(sql)) return { rows: [] };
    if (/INSERT INTO user_vocabularies/i.test(sql)) return { rows: [] };

    throw new Error(`SQL không ngờ trong test wordchain-daily: ${sql.slice(0, 100)}`);
  };
}

function installFakeDb(): void {
  const fakeQuery = makeFakeQuery(state);
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockResolvedValue({
    query: fakeQuery,
    release: vi.fn(),
  } as any);
}

function seedProfile(id: string, over: Partial<FakeProfile> = {}): void {
  state.profiles.set(id, {
    id,
    display_name: `Tên ${id}`,
    avatar: '🦊',
    rp: 0,
    wins: 0,
    best_streak: 0,
    total_words: 0,
    ...over,
  });
}

function seedDailyAttempt(profileId: string, dateKey: string, level: string, over: Partial<DailyAttemptRow> = {}): DailyAttemptRow {
  attemptSeq++;
  const row: DailyAttemptRow = {
    id: `att-${attemptSeq}`,
    profile_id: profileId,
    match_id: `m-att-${attemptSeq}`,
    date_key: dateKey,
    level,
    start_word: SEED_BY_LEVEL[level],
    chain_length: 5,
    total_words: 6,
    rare_connections: 0,
    lifelines_used: 0,
    best_streak: 3,
    duration_ms: 60_000,
    word_chain: [SEED_BY_LEVEL[level], 'elephant'],
    created_at: `2026-10-28T0${attemptSeq}:00:00.000Z`,
    ...over,
  };
  state.dailyAttempts.push(row);
  return row;
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  state = {
    profiles: new Map(),
    dailyAttempts: [],
    challenges: [],
    challengeAttempts: [],
    sessions: new Set(),
    wcSessionMetadata: new Map(),
    freezeState: new Map(),
    freezeUses: [],
  };
  attemptSeq = 0;
  installFakeDb();

  vi.mocked(vnDateKey as any).mockImplementation(() => TODAY);
  vi.mocked(dailyDayNumber as any).mockImplementation(
    (key: string) =>
      Math.round((Date.parse(`${key}T00:00:00.000Z`) - Date.parse(`${TODAY}T00:00:00.000Z`)) / 86_400_000) + 1,
  );
  vi.mocked(getDailySeed as any).mockImplementation((level: string) => SEED_BY_LEVEL[level] ?? null);
});

// ═══════════════════════════════════════════════════════════

describe('computeStreak — logic thuần', () => {
  it('dãy liên tiếp kết thúc hôm nay → current = độ dài dãy', () => {
    expect(computeStreak(['2026-10-26', '2026-10-27', '2026-10-28'], TODAY)).toEqual({
      current: 3,
      longest: 3,
      playedToday: true,
    });
  });

  it('đứt dãy: current chỉ tính đoạn cuối, longest là đoạn dài nhất', () => {
    const s = computeStreak(['2026-10-20', '2026-10-21', '2026-10-22', '2026-10-28'], TODAY);
    expect(s.current).toBe(1);
    expect(s.longest).toBe(3);
    expect(s.playedToday).toBe(true);
  });

  it('hôm nay chưa chơi nhưng hôm qua có → current còn sống', () => {
    const s = computeStreak(['2026-10-26', '2026-10-27'], TODAY);
    expect(s.current).toBe(2);
    expect(s.longest).toBe(2);
    expect(s.playedToday).toBe(false);
  });

  it('hôm nay chưa chơi và hôm qua cũng không → current = 0', () => {
    const s = computeStreak(['2026-10-25'], TODAY);
    expect(s.current).toBe(0);
    expect(s.longest).toBe(1);
  });

  it('nhiều lượt cùng ngày không nhân đôi streak; không có lượt → 0/0', () => {
    expect(computeStreak(['2026-10-27', '2026-10-27', '2026-10-28'], TODAY).current).toBe(2);
    expect(computeStreak([], TODAY)).toEqual({ current: 0, longest: 0, playedToday: false });
  });
});

describe('getStreak / getDailyOverview / history / day detail', () => {
  it('getStreak đọc từ daily_attempts và khớp computeStreak', async () => {
    seedProfile('p1');
    seedDailyAttempt('p1', '2026-10-26', 'A1');
    seedDailyAttempt('p1', '2026-10-27', 'B1');
    // hôm nay (28) chưa chơi — streak kết thúc hôm qua vẫn sống
    const res = await getStreak('p1');
    expect(res.status).toBe(200);
    // Đợt 3 (mục 9): payload streak CỘNG status + freeze cạnh 3
    // field cũ (fetchStreak qua settle) — ca này không ngày
    // vắng nào cần freeze nên status 'alive', túi rỗng.
    expect(res.body).toEqual({
      current: 2,
      longest: 2,
      playedToday: false,
      status: 'alive',
      freeze: { available: 0, totalGranted: 0, totalUsed: 0, lastUsedDateKey: null },
    });
  });

  it('getDailyOverview: seed từng cấp từ server + myBest đúng cấp đã chơi hôm nay', async () => {
    seedProfile('p1');
    seedDailyAttempt('p1', TODAY, 'B1', { chain_length: 9, total_words: 10 });
    seedDailyAttempt('p1', TODAY, 'B1', { chain_length: 14, total_words: 15, rare_connections: 2, lifelines_used: 1 });

    const res = await getDailyOverview('p1');
    expect(res.status).toBe(200);
    expect(res.body.dateKey).toBe(TODAY);
    expect(res.body.dayNumber).toBe(1);
    expect(res.body.poolReady).toBe(true);
    expect(res.body.streak.playedToday).toBe(true);

    const b1 = res.body.levels.find((l: any) => l.level === 'B1');
    expect(b1.startWord).toBe('bridge'); // seed server của B1
    expect(b1.myBest).toEqual({
      chainLength: 14,
      totalWords: 15,
      rareConnections: 2,
      lifelinesUsed: 1,
      attempts: 2,
    });
    const a1 = res.body.levels.find((l: any) => l.level === 'A1');
    expect(a1.startWord).toBe('apple');
    expect(a1.myBest).toBeNull();
    expect(res.body.levels.map((l: any) => l.level)).toEqual(['A1', 'A2', 'B1', 'B2', 'C1']);
  });

  it('getMyDailyHistory: nhóm (ngày, cấp) gần nhất + streak', async () => {
    seedProfile('p1');
    seedDailyAttempt('p1', '2026-10-27', 'A1', { chain_length: 4 });
    seedDailyAttempt('p1', '2026-10-27', 'A1', { chain_length: 8 });
    seedDailyAttempt('p1', TODAY, 'B1', { chain_length: 6 });

    const res = await getMyDailyHistory('p1');
    expect(res.status).toBe(200);
    // Đợt 3 (mục 9): streak cộng status + freeze như getStreak.
    expect(res.body.streak).toEqual({
      current: 2,
      longest: 2,
      playedToday: true,
      status: 'active',
      freeze: { available: 0, totalGranted: 0, totalUsed: 0, lastUsedDateKey: null },
    });
    expect(res.body.days).toEqual([
      { dateKey: TODAY, level: 'B1', attempts: 1, bestChainLength: 6 },
      { dateKey: '2026-10-27', level: 'A1', attempts: 2, bestChainLength: 8 },
    ]);
  });

  it('getDailyDayDetail: chuỗi đầy đủ của chính mình + 422 khi dateKey rác', async () => {
    seedProfile('p1');
    seedDailyAttempt('p1', '2026-10-27', 'A1', {
      chain_length: 2,
      word_chain: ['apple', 'elephant', 'tiger'],
    });

    const res = await getDailyDayDetail('p1', '2026-10-27');
    expect(res.status).toBe(200);
    expect(res.body.dayNumber).toBe(0); // 27/10 = ngày 0 theo epoch 28/10 (+1) → -1+1 = 0
    const a1 = res.body.levels.find((l: any) => l.level === 'A1');
    expect(a1.attempts).toHaveLength(1);
    expect(a1.attempts[0].wordChain).toEqual(['apple', 'elephant', 'tiger']);

    const bad = await getDailyDayDetail('p1', '2026-13-01');
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('createChallenge', () => {
  it('chưa chơi Daily ở (ngày, cấp) → 422 NO_DAILY_ATTEMPT, không tạo thử thách', async () => {
    seedProfile('p1');
    const res = await createChallenge('p1', TODAY, 'B1');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('NO_DAILY_ATTEMPT');
    expect(state.challenges).toHaveLength(0);
  });

  it('ngày tương lai → 422 kể cả khi level hợp lệ', async () => {
    seedProfile('p1');
    seedDailyAttempt('p1', TODAY, 'B1');
    const res = await createChallenge('p1', '2026-10-29', 'B1');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(state.challenges).toHaveLength(0);
  });

  it('level ngoài A1..C1 hoặc dateKey sai định dạng → 422', async () => {
    seedProfile('p1');
    seedDailyAttempt('p1', TODAY, 'B1');
    expect((await createChallenge('p1', TODAY, 'C2')).status).toBe(422);
    expect((await createChallenge('p1', '28/10/2026', 'B1')).status).toBe(422);
    expect(state.challenges).toHaveLength(0);
  });

  it('hợp lệ → 201, startWord khớp seed SERVER (client không khai seed)', async () => {
    seedProfile('p1');
    seedDailyAttempt('p1', TODAY, 'B1', { chain_length: 14 });

    const res = await createChallenge('p1', TODAY, 'B1');
    expect(res.status).toBe(201);
    expect(res.body.startWord).toBe(SEED_BY_LEVEL.B1);
    expect(res.body.dateKey).toBe(TODAY);
    expect(res.body.dayNumber).toBe(1);
    expect(res.body.level).toBe('B1');
    expect(res.body.path).toBe(`/word-chain/challenge/${res.body.id}`);
    expect(state.challenges).toHaveLength(1);
    expect(state.challenges[0].start_word).toBe(SEED_BY_LEVEL.B1);
    expect(state.challenges[0].creator_profile_id).toBe('p1');
  });
});

describe('getChallenge — quy tắc không-spoiler', () => {
  function seedChallengeScenario(): void {
    seedProfile('creator1', { display_name: 'Người Thách', avatar: '🦊' });
    seedProfile('other1', { display_name: 'Đối Thủ', avatar: '🐼' });
    seedProfile('viewer1', { display_name: 'Khán Giả', avatar: '🐰' });
    // Lượt Daily gốc của người tạo (nền của creatorDailyBest)
    seedDailyAttempt('creator1', TODAY, 'B1', { chain_length: 10, total_words: 11 });
    state.challenges.push({
      id: 'ch-1',
      creator_profile_id: 'creator1',
      date_key: TODAY,
      level: 'B1',
      start_word: 'bridge',
      created_at: '2026-10-28T04:00:00.000Z',
    });
    state.challengeAttempts.push(
      {
        id: 'ca-1', profile_id: 'creator1', match_id: 'm-ca-1', challenge_id: 'ch-1',
        chain_length: 10, total_words: 11, rare_connections: 1, lifelines_used: 0,
        best_streak: 4, duration_ms: 90_000,
        word_chain: ['bridge', 'elephant', 'tiger'], created_at: '2026-10-28T04:30:00.000Z',
      },
      {
        id: 'ca-2', profile_id: 'other1', match_id: 'm-ca-2', challenge_id: 'ch-1',
        chain_length: 14, total_words: 15, rare_connections: 2, lifelines_used: 1,
        best_streak: 6, duration_ms: 80_000,
        word_chain: ['bridge', 'garden', 'nest'], created_at: '2026-10-28T04:45:00.000Z',
      },
    );
  }

  it('viewer chưa chơi: ẩn wordChain của MỌI lượt, vẫn thấy số liệu + creatorDailyBest', async () => {
    seedChallengeScenario();
    const res = await getChallenge('ch-1', 'viewer1');
    expect(res.status).toBe(200);
    expect(res.body.viewerHasPlayed).toBe(false);
    expect(res.body.creator).toEqual({ id: 'creator1', displayName: 'Người Thách', avatar: '🦊' });
    expect(res.body.creatorDailyBest.chainLength).toBe(10);
    // Bảng xếp chain_length giảm dần: other1 (14) trước creator1 (10)
    expect(res.body.attempts.map((a: any) => a.profileId)).toEqual(['other1', 'creator1']);
    for (const a of res.body.attempts) {
      expect(a).not.toHaveProperty('wordChain');
      expect(a.chainLength).toBeGreaterThan(0);
    }
  });

  it('viewer đã chơi thử thách: thấy wordChain của mọi lượt (gồm của người khác)', async () => {
    seedChallengeScenario();
    const res = await getChallenge('ch-1', 'other1');
    expect(res.status).toBe(200);
    expect(res.body.viewerHasPlayed).toBe(true);
    const mine = res.body.attempts.find((a: any) => a.profileId === 'other1');
    const theirs = res.body.attempts.find((a: any) => a.profileId === 'creator1');
    expect(mine.wordChain).toEqual(['bridge', 'garden', 'nest']);
    expect(theirs.wordChain).toEqual(['bridge', 'elephant', 'tiger']);
  });

  it('thử thách không tồn tại → 404 CHALLENGE_NOT_FOUND (cả bản public)', async () => {
    seedProfile('viewer1');
    const res = await getChallenge('khong-co', 'viewer1');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('CHALLENGE_NOT_FOUND');
    const pub = await getChallengePublic('khong-co');
    expect(pub.status).toBe(404);
  });

  it('bản public: chỉ lời mời tối thiểu — không lượt chơi, không chuỗi, không id người tạo, không startWord', async () => {
    seedChallengeScenario();
    const res = await getChallengePublic('ch-1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: 'ch-1',
      dateKey: TODAY,
      dayNumber: 1,
      level: 'B1',
      creator: { displayName: 'Người Thách', avatar: '🦊' },
    });
  });
});

describe('saveMatchResult — ghi Daily (hợp đồng lưu trận mục 5.7)', () => {
  function dailyParticipant(over: Record<string, unknown> = {}) {
    return {
      participantId: 'part-daily-1',
      userId: 'p-daily',
      isBot: false,
      placement: 1,
      wordsCount: 3,
      streak: 2,
      rareConnections: 1,
      lifelinesUsed: 1,
      ...over,
    };
  }

  function dailyPayload(matchId: string, daily: Record<string, unknown> | undefined, participants?: any[]) {
    return {
      matchId,
      mode: 'daily_chain',
      roomCode: null,
      wordChain: ['bridge', 'elephant', 'tiger', 'rabbit'],
      startedAt: '2026-10-28T04:00:00.000Z',
      endedAt: '2026-10-28T04:02:00.000Z',
      participants: participants ?? [dailyParticipant()],
      ...(daily ? { daily } : {}),
    };
  }

  it('có daily, không challengeId → ghi đúng 1 dòng daily_attempts + metadata phiên; RP không đổi', async () => {
    seedProfile('p-daily', { rp: 50 });
    const res = await saveMatchResult(
      dailyPayload('m-daily-1', {
        dateKey: TODAY, level: 'B1', startWord: 'bridge', challengeId: null, durationMs: 123_456,
      }),
    );
    expect(res.status).toBe(201);

    expect(state.dailyAttempts).toHaveLength(1);
    const row = state.dailyAttempts[0];
    expect(row).toMatchObject({
      profile_id: 'p-daily',
      match_id: 'm-daily-1',
      date_key: TODAY,
      level: 'B1',
      start_word: 'bridge',
      chain_length: 3, // wordsCount của participant duy nhất
      total_words: 4, // độ dài chuỗi đầy đủ gồm từ mở đầu
      rare_connections: 1,
      lifelines_used: 1, // trường cộng thêm chỉ daily mang
      best_streak: 2,
      duration_ms: 123_456,
    });
    expect(row.word_chain).toEqual(['bridge', 'elephant', 'tiger', 'rabbit']);
    expect(state.challengeAttempts).toHaveLength(0);

    const metadata = JSON.parse(state.wcSessionMetadata.get('m-daily-1')!);
    expect(metadata).toEqual({ dailyDateKey: TODAY, challengeId: null, startWord: 'bridge' });

    // Daily KHÔNG tính RP: hồ sơ giữ nguyên 50 RP.
    expect(state.profiles.get('p-daily')!.rp).toBe(50);
  });

  it('có daily + challengeId → ghi đủ CẢ daily_attempts và challenge_attempts', async () => {
    seedProfile('p-daily', { rp: 0 });
    const res = await saveMatchResult(
      dailyPayload('m-daily-2', {
        dateKey: TODAY, level: 'B1', startWord: 'bridge', challengeId: 'ch-1', durationMs: 60_000,
      }),
    );
    expect(res.status).toBe(201);
    expect(state.dailyAttempts).toHaveLength(1);
    expect(state.challengeAttempts).toHaveLength(1);
    expect(state.challengeAttempts[0]).toMatchObject({
      profile_id: 'p-daily',
      match_id: 'm-daily-2',
      challenge_id: 'ch-1',
      chain_length: 3,
      total_words: 4,
      lifelines_used: 1,
    });
  });

  it('không khối daily → hành vi cũ nguyên vẹn: không dòng daily nào, metadata NULL', async () => {
    seedProfile('u-old', { rp: 100 });
    const bot = (placement: number) => ({
      participantId: `p-bot-${placement}`,
      userId: `bot-${placement}`,
      isBot: true,
      placement,
      wordsCount: 5,
      streak: 2,
    });
    const res = await saveMatchResult({
      matchId: 'm-old-1',
      mode: 'solo_rank',
      roomCode: null,
      wordChain: ['apple', 'elephant'],
      startedAt: '2026-10-28T04:00:00.000Z',
      endedAt: '2026-10-28T04:02:00.000Z',
      participants: [
        { participantId: 'p-u-old', userId: 'u-old', isBot: false, placement: 1, wordsCount: 7, streak: 3 },
        bot(2), bot(3), bot(4), bot(5),
      ],
    });
    expect(res.status).toBe(201);
    expect(state.dailyAttempts).toHaveLength(0);
    expect(state.challengeAttempts).toHaveLength(0);
    expect(state.wcSessionMetadata.get('m-old-1')).toBeNull();
    expect(state.profiles.get('u-old')!.rp).toBe(130); // RP ranked vẫn cộng như cũ
  });

  it('ván daily_chain có 2 participants → 422, không ghi gì (ván Daily đúng 1 người thật)', async () => {
    seedProfile('p-daily');
    seedProfile('p-second');
    const res = await saveMatchResult(
      dailyPayload(
        'm-daily-bad',
        { dateKey: TODAY, level: 'B1', startWord: 'bridge', challengeId: null, durationMs: 1 },
        [dailyParticipant(), dailyParticipant({ participantId: 'part-2', userId: 'p-second' })],
      ),
    );
    expect(res.status).toBe(422);
    expect(state.dailyAttempts).toHaveLength(0);
    expect(state.sessions.size).toBe(0);
  });

  it('khối daily rác (level ngoài A1..C1) → 422, không ghi gì', async () => {
    seedProfile('p-daily');
    const res = await saveMatchResult(
      dailyPayload('m-daily-bad2', {
        dateKey: TODAY, level: 'C2', startWord: 'bridge', challengeId: null, durationMs: 1,
      }),
    );
    expect(res.status).toBe(422);
    expect(state.dailyAttempts).toHaveLength(0);
    expect(state.sessions.size).toBe(0);
  });

  it('trùng matchId daily → 409 idempotent, daily_attempts không nhân đôi', async () => {
    seedProfile('p-daily');
    const payload = dailyPayload('m-daily-dup', {
      dateKey: TODAY, level: 'B1', startWord: 'bridge', challengeId: null, durationMs: 5_000,
    });
    expect((await saveMatchResult(payload)).status).toBe(201);
    expect((await saveMatchResult(payload)).status).toBe(409);
    expect(state.dailyAttempts).toHaveLength(1);
  });
});

describe('validateMode', () => {
  it("nhận 'daily_chain' (Đợt 2) và vẫn nhận 3 mode cũ, loại mode lạ", () => {
    expect(validateMode('daily_chain').valid).toBe(true);
    expect(validateMode('solo_rank').valid).toBe(true);
    expect(validateMode('custom_room').valid).toBe(true);
    expect(validateMode('vocab_practice').valid).toBe(true);
    expect(validateMode('daily').valid).toBe(false);
  });
});
