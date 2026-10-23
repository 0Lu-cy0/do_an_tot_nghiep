/**
 * Test TÍCH HỢP cho saveMatchResult (services/wordchainMatches) —
 * điểm yếu kiểm chứng từ điều tra Đội 17: trước đây KHÔNG test tự
 * động nào chạy hàm này thật (mọi test game đều mock onGameEnd),
 * nên đường ghi RP chỉ được kiểm bằng log production.
 *
 * Hạ tầng theo mẫu sẵn có của server (auth-routes.test.ts): pool bị
 * mock bằng DB giả có trạng thái, định tuyến theo nội dung SQL —
 * chạy được transaction BEGIN/COMMIT, ON CONFLICT DO NOTHING của
 * game_sessions và vòng UPDATE profiles thật của hàm.
 *
 * Các ca khoá:
 *  (a) solo_rank ghi RP + wins/best_streak/total_words đúng placement.
 *  (b) custom_room / vocab_practice: lưu lịch sử nhưng RP không đổi,
 *      rp_before/rp_delta/rp_after ghi NULL.
 *  (c) trùng matchId → 409, không cộng RP trùng.
 *  (d) hạng 4/5 ở 0 RP (ván ≥2 người thật, bảng chuẩn) → delta ghi 0,
 *      RP không âm (sàn 0).
 *  (e) ván đúng 1 người thật dùng bảng NHẸ TAY (quyết định user
 *      2026-10-24): hạng 4 → delta 0 THEO BẢNG (RP nguyên vẹn),
 *      hạng 5 với RP sẵn có → trừ đúng -5; và preview withRpPreview
 *      khớp từng số với bản ghi DB.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';
import { saveMatchResult } from '../../services/wordchainMatches';
import { withRpPreview } from '../../routes/wordchain/rank-system';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── DB giả có trạng thái ──────────────────────────────────────

interface FakeProfile {
  id: string;
  rp: number;
  wins: number;
  best_streak: number;
  total_words: number;
}

interface WcPlayerRow {
  session_id: string;
  profile_id: string;
  rp_before: number | null;
  rp_delta: number | null;
  rp_after: number | null;
  words_count: number;
  is_bot: boolean;
}

interface FakeState {
  profiles: Map<string, FakeProfile>;
  sessions: Set<string>;
  wcPlayers: WcPlayerRow[];
}

const KNOWN_WORDS = new Set(['apple']);

let state: FakeState;

function makeFakeQuery(st: FakeState) {
  return async (sqlRaw: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };

    // WC-06: kiểm tra người chơi thật tồn tại trước transaction
    if (/SELECT id FROM profiles WHERE id = ANY/i.test(sql)) {
      const ids = params[0] as string[];
      return { rows: ids.filter(id => st.profiles.has(id)).map(id => ({ id })) };
    }

    if (/INSERT INTO game_sessions/i.test(sql)) {
      if (st.sessions.has(params[0])) return { rows: [] }; // ON CONFLICT DO NOTHING
      st.sessions.add(params[0]);
      return { rows: [{ id: params[0] }] };
    }

    if (/INSERT INTO word_chain_sessions/i.test(sql)) return { rows: [] };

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

    if (/INSERT INTO word_chain_session_players/i.test(sql)) {
      st.wcPlayers.push({
        session_id: params[0],
        profile_id: params[1],
        rp_before: params[2],
        rp_delta: params[3],
        rp_after: params[4],
        words_count: params[5],
        is_bot: params[6],
      });
      return { rows: [] };
    }

    // Ghi nhận từ vựng bị động sau COMMIT (best-effort)
    if (/SELECT word FROM word_definitions WHERE word = ANY/i.test(sql)) {
      const words = params[0] as string[];
      return { rows: words.filter(w => KNOWN_WORDS.has(w)).map(w => ({ word: w })) };
    }
    if (/INSERT INTO user_vocabularies/i.test(sql)) return { rows: [] };

    return { rows: [] };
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
  state.profiles.set(id, { id, rp: 0, wins: 0, best_streak: 0, total_words: 0, ...over });
}

// ─── Payload ───────────────────────────────────────────────────

function bot(placement: number) {
  return {
    participantId: `p-bot-${placement}`,
    userId: `bot-${placement}`,
    isBot: true,
    placement,
    wordsCount: 5,
    streak: 2,
  };
}

function human(userId: string, placement: number, wordsCount = 7, streak = 3) {
  return {
    participantId: `p-${userId}`,
    userId,
    isBot: false,
    placement,
    wordsCount,
    streak,
  };
}

function makePayload(matchId: string, mode: string, participants: any[]) {
  return {
    matchId,
    mode,
    roomCode: null,
    wordChain: ['apple', 'elephant', 'tiger'],
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    participants,
  };
}

function wcRowOf(sessionId: string, profileId: string): WcPlayerRow | undefined {
  return state.wcPlayers.find(r => r.session_id === sessionId && r.profile_id === profileId);
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  state = { profiles: new Map(), sessions: new Set(), wcPlayers: [] };
  installFakeDb();
});

describe('saveMatchResult — tích hợp với DB giả có trạng thái', () => {
  it('(a) solo_rank: ghi RP + wins/best_streak/total_words đúng theo placement', async () => {
    seedProfile('u1', { rp: 100, wins: 2, best_streak: 3, total_words: 40 });

    const res = await saveMatchResult(makePayload('m-a1', 'solo_rank', [
      bot(1),
      human('u1', 2, 7, 4), // hạng 2 → +15 RP, streak 4 > 3
      bot(3),
      bot(4),
      bot(5),
    ]));
    expect(res.status).toBe(201);

    const u1 = state.profiles.get('u1')!;
    expect(u1.rp).toBe(115);
    expect(u1.wins).toBe(2); // hạng 2 không phải thắng
    expect(u1.best_streak).toBe(4);
    expect(u1.total_words).toBe(47);

    const row = wcRowOf('m-a1', 'u1')!;
    expect(row.rp_before).toBe(100);
    expect(row.rp_delta).toBe(15);
    expect(row.rp_after).toBe(115);
    expect(row.words_count).toBe(7);

    // Ván thắng: wins +1 và +30 RP.
    const res2 = await saveMatchResult(makePayload('m-a2', 'solo_rank', [
      human('u1', 1, 9, 5),
      bot(2),
      bot(3),
      bot(4),
      bot(5),
    ]));
    expect(res2.status).toBe(201);
    expect(state.profiles.get('u1')!.rp).toBe(145);
    expect(state.profiles.get('u1')!.wins).toBe(3);
  });

  it('(b) custom_room và vocab_practice: lưu lịch sử, RP không đổi, delta ghi NULL', async () => {
    seedProfile('u2', { rp: 80, wins: 5, best_streak: 6, total_words: 100 });

    for (const [matchId, mode] of [['m-b1', 'custom_room'], ['m-b2', 'vocab_practice']] as const) {
      const res = await saveMatchResult(makePayload(matchId, mode, [
        human('u2', 1, 10, 6),
        bot(2),
        bot(3),
        bot(4),
        bot(5),
      ]));
      expect(res.status).toBe(201);

      const row = wcRowOf(matchId, 'u2')!;
      expect(row).toBeDefined(); // lịch sử vẫn được lưu
      expect(row.rp_before).toBeNull();
      expect(row.rp_delta).toBeNull();
      expect(row.rp_after).toBeNull();
    }

    const u2 = state.profiles.get('u2')!;
    expect(u2.rp).toBe(80);
    expect(u2.wins).toBe(5);
    expect(u2.total_words).toBe(100);
  });

  it('(c) trùng matchId → 409 và RP chỉ cộng một lần', async () => {
    seedProfile('u3', { rp: 0 });
    const payload = makePayload('m-c1', 'solo_rank', [
      human('u3', 1, 5, 2),
      bot(2),
      bot(3),
      bot(4),
      bot(5),
    ]);

    const first = await saveMatchResult(payload);
    expect(first.status).toBe(201);
    expect(state.profiles.get('u3')!.rp).toBe(30);

    const second = await saveMatchResult(payload);
    expect(second.status).toBe(409);
    expect(state.profiles.get('u3')!.rp).toBe(30); // không cộng trùng
    expect(state.wcPlayers.filter(r => r.session_id === 'm-c1')).toHaveLength(1);
  });

  it('(d) hạng 4/5 ở 0 RP (ván 2 người thật — bảng chuẩn): delta ghi 0, RP không âm', async () => {
    seedProfile('u4', { rp: 0 });
    seedProfile('u5', { rp: 0 });

    const res = await saveMatchResult(makePayload('m-d1', 'solo_rank', [
      bot(1),
      bot(2),
      bot(3),
      human('u4', 4, 4, 1), // bảng chuẩn: nominal -5 → sàn chặn thành 0
      human('u5', 5, 2, 0), // bảng chuẩn: nominal -15 → sàn chặn thành 0
    ]));
    expect(res.status).toBe(201);

    expect(wcRowOf('m-d1', 'u4')!.rp_delta).toBe(0);
    expect(wcRowOf('m-d1', 'u4')!.rp_after).toBe(0);
    expect(wcRowOf('m-d1', 'u5')!.rp_delta).toBe(0);
    expect(wcRowOf('m-d1', 'u5')!.rp_after).toBe(0);
    expect(state.profiles.get('u4')!.rp).toBe(0);
    expect(state.profiles.get('u5')!.rp).toBe(0);
  });

  it('(e) ván 1 người thật — bảng nhẹ tay: hạng 4 delta 0 theo bảng, hạng 5 trừ -5, preview khớp thực ghi', async () => {
    seedProfile('u6', { rp: 50 });

    // Hạng 4: bảng chuẩn sẽ trừ -5 (RP còn 45); bảng nhẹ tay giữ nguyên 50.
    const parts4 = [bot(1), bot(2), bot(3), human('u6', 4, 6, 2), bot(5)];
    const preview4 = withRpPreview(
      parts4.map(p => ({ userId: p.userId, isBot: p.isBot, placement: p.placement })),
      'solo_rank',
      new Map([['u6', 50]])
    ).find(r => r.userId === 'u6')!;

    const res4 = await saveMatchResult(makePayload('m-e1', 'solo_rank', parts4));
    expect(res4.status).toBe(201);
    const row4 = wcRowOf('m-e1', 'u6')!;
    expect(row4.rp_delta).toBe(0);
    expect(state.profiles.get('u6')!.rp).toBe(50);
    expect(preview4.rpDelta).toBe(row4.rp_delta);
    expect(preview4.rpDeltaNominal).toBe(0); // 0 THEO BẢNG — không phải do sàn

    // Hạng 5: bảng chuẩn trừ -15 (còn 35); bảng nhẹ tay trừ đúng -5 (còn 45).
    const parts5 = [bot(1), bot(2), bot(3), bot(4), human('u6', 5, 3, 1)];
    const preview5 = withRpPreview(
      parts5.map(p => ({ userId: p.userId, isBot: p.isBot, placement: p.placement })),
      'solo_rank',
      new Map([['u6', 50]])
    ).find(r => r.userId === 'u6')!;

    const res5 = await saveMatchResult(makePayload('m-e2', 'solo_rank', parts5));
    expect(res5.status).toBe(201);
    const row5 = wcRowOf('m-e2', 'u6')!;
    expect(row5.rp_delta).toBe(-5);
    expect(row5.rp_after).toBe(45);
    expect(state.profiles.get('u6')!.rp).toBe(45);
    expect(preview5.rpDelta).toBe(row5.rp_delta);
    expect(preview5.rpDeltaNominal).toBe(-5);
  });
});
