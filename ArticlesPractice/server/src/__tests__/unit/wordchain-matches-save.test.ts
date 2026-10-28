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
 *  (f) Pha 3 — thưởng nối chữ hiếm (user chốt 2026-10-24): ván ≥2
 *      người thật cộng +2 RP/lần sau trần +6 vào ĐÚNG tổng ghi DB,
 *      preview khớp ghi thật; bot mang số lần hiếm vẫn không có dòng
 *      RP nào (bot không nhận thưởng).
 *  (g) ván 1 người thật có nối hiếm → thưởng 0, bảng nhẹ tay nguyên.
 *  (h) custom_room / vocab_practice mang rareConnections → RP vẫn
 *      NULL (nối hiếm ở đó chỉ huy hiệu).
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
  // Đợt 3: metadata ghi vào word_chain_sessions (theo session_id)
  // để khoá khối ranked → { levelCap } của mục 10.5.
  wcSessionMetadata: Map<string, string | null>;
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

function bot(placement: number, rareConnections?: number) {
  return {
    participantId: `p-bot-${placement}`,
    userId: `bot-${placement}`,
    isBot: true,
    placement,
    wordsCount: 5,
    streak: 2,
    ...(rareConnections !== undefined ? { rareConnections } : {}),
  };
}

function human(userId: string, placement: number, wordsCount = 7, streak = 3, rareConnections?: number) {
  return {
    participantId: `p-${userId}`,
    userId,
    isBot: false,
    placement,
    wordsCount,
    streak,
    ...(rareConnections !== undefined ? { rareConnections } : {}),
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
  state = { profiles: new Map(), sessions: new Set(), wcPlayers: [], wcSessionMetadata: new Map() };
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

  it('(f) Pha 3 — ván ≥2 người thật: thưởng nối hiếm cộng vào tổng ghi DB, preview khớp ghi thật, bot không nhận thưởng', async () => {
    seedProfile('u1', { rp: 100 });
    seedProfile('u2', { rp: 100 });

    // u1 hạng 2 với 3 lần nối hiếm → +15 (hạng) + 6 (trần thưởng) = +21.
    // u2 hạng 1 với 1 lần → +30 + 2 = +32. Bot hạng 3 "có" 5 lần nối
    // hiếm — bot không có RP nên không được ghi dòng nào, không thưởng.
    const parts = [
      human('u2', 1, 9, 4, 1),
      human('u1', 2, 8, 3, 3),
      bot(3, 5),
      bot(4),
      bot(5),
    ];
    const preview = withRpPreview(
      parts.map(p => ({ userId: p.userId, isBot: p.isBot, placement: p.placement, rareConnections: (p as any).rareConnections })),
      'solo_rank',
      new Map([['u1', 100], ['u2', 100]])
    );

    const res = await saveMatchResult(makePayload('m-f1', 'solo_rank', parts));
    expect(res.status).toBe(201);

    const row1 = wcRowOf('m-f1', 'u1')!;
    expect(row1.rp_delta).toBe(21);
    expect(row1.rp_after).toBe(121);
    expect(state.profiles.get('u1')!.rp).toBe(121);

    const row2 = wcRowOf('m-f1', 'u2')!;
    expect(row2.rp_delta).toBe(32);
    expect(row2.rp_after).toBe(132);
    expect(state.profiles.get('u2')!.rp).toBe(132);

    // Preview (đường match:end) khớp TỪNG SỐ với bản ghi DB.
    for (const uid of ['u1', 'u2'] as const) {
      const pv = preview.find(r => r.userId === uid)!;
      const row = wcRowOf('m-f1', uid)!;
      expect(pv.rpDelta).toBe(row.rp_delta);
      expect(pv.rpAfter).toBe(row.rp_after);
      expect(pv.rpBefore).toBe(row.rp_before);
    }
    expect(preview.find(r => r.userId === 'u1')!.rareConnectionRpBonus).toBe(6);
    expect(preview.find(r => r.userId === 'u2')!.rareConnectionRpBonus).toBe(2);

    // Chỉ 2 dòng người chơi được ghi (2 người thật) — bot không có
    // dòng RP và preview của bot cũng null cả hai trường hiếm.
    expect(state.wcPlayers.filter(r => r.session_id === 'm-f1')).toHaveLength(2);
    const botPreview = preview.find(r => r.userId === 'bot-3')!;
    expect(botPreview.rareConnections).toBeNull();
    expect(botPreview.rareConnectionRpBonus).toBeNull();
  });

  it('(f2) Pha 3 — trần thưởng ở đường GHI THẬT: 10 lần nối hiếm vẫn chỉ +6', async () => {
    seedProfile('u1', { rp: 100 });
    seedProfile('u2', { rp: 100 });

    const res = await saveMatchResult(makePayload('m-f2', 'solo_rank', [
      human('u1', 3, 12, 3, 10), // hạng 3: +5 hạng + 6 trần = +11
      human('u2', 1, 9, 4, 0),
      bot(2), bot(4), bot(5),
    ]));
    expect(res.status).toBe(201);
    expect(wcRowOf('m-f2', 'u1')!.rp_delta).toBe(11);
    expect(wcRowOf('m-f2', 'u1')!.rp_after).toBe(111);
    expect(state.profiles.get('u1')!.rp).toBe(111);
  });

  it('(f3) Pha 3 — thưởng hiếm gặp SÀN 0: RP 3 hạng 5 với 3 lần hiếm ghi delta THỰC +3, khớp preview', async () => {
    seedProfile('u1', { rp: 3 });
    seedProfile('u2', { rp: 100 });

    const parts = [
      human('u2', 1, 9, 4, 0),
      bot(2), bot(3), bot(4),
      human('u1', 5, 6, 2, 3), // nominal -15 bị sàn kẹp về 0, thưởng +6 → after 6
    ];
    const preview = withRpPreview(
      parts.map(p => ({ userId: p.userId, isBot: p.isBot, placement: p.placement, rareConnections: (p as any).rareConnections })),
      'solo_rank',
      new Map([['u1', 3], ['u2', 100]])
    ).find(r => r.userId === 'u1')!;

    const res = await saveMatchResult(makePayload('m-f3', 'solo_rank', parts));
    expect(res.status).toBe(201);
    const row = wcRowOf('m-f3', 'u1')!;
    expect(row.rp_delta).toBe(3);
    expect(row.rp_after).toBe(6);
    expect(state.profiles.get('u1')!.rp).toBe(6);
    expect(preview.rpDelta).toBe(row.rp_delta);
    expect(preview.rpAfter).toBe(row.rp_after);
    expect(preview.rpDeltaNominal).toBe(-15);
    expect(preview.rareConnectionRpBonus).toBe(6);
  });

  it('(g) Pha 3 — ván 1 người thật có nối hiếm: thưởng 0, bảng nhẹ tay nguyên trạng, preview khớp', async () => {
    seedProfile('u6', { rp: 50 });

    const parts = [bot(1), bot(2), bot(3), bot(4), human('u6', 5, 6, 2, 4)];
    const preview = withRpPreview(
      parts.map(p => ({ userId: p.userId, isBot: p.isBot, placement: p.placement, rareConnections: (p as any).rareConnections })),
      'solo_rank',
      new Map([['u6', 50]])
    ).find(r => r.userId === 'u6')!;
    expect(preview.rareConnections).toBe(4);
    expect(preview.rareConnectionRpBonus).toBe(0);

    const res = await saveMatchResult(makePayload('m-g1', 'solo_rank', parts));
    expect(res.status).toBe(201);
    const row = wcRowOf('m-g1', 'u6')!;
    expect(row.rp_delta).toBe(-5); // bảng nhẹ tay hạng 5, KHÔNG cộng thưởng
    expect(row.rp_after).toBe(45);
    expect(state.profiles.get('u6')!.rp).toBe(45);
    expect(preview.rpDelta).toBe(row.rp_delta);
  });

  it('(h) Pha 3 — custom_room / vocab_practice mang rareConnections: RP vẫn NULL, nối hiếm chỉ huy hiệu', async () => {
    seedProfile('u7', { rp: 80 });

    for (const mode of ['custom_room', 'vocab_practice'] as const) {
      const res = await saveMatchResult(makePayload(`m-h-${mode}`, mode, [
        human('u7', 1, 9, 4, 3),
        bot(2), bot(3), bot(4), bot(5),
      ]));
      expect(res.status).toBe(201);
      const row = wcRowOf(`m-h-${mode}`, 'u7')!;
      expect(row.rp_before).toBeNull();
      expect(row.rp_delta).toBeNull();
      expect(row.rp_after).toBeNull();
      expect(state.profiles.get('u7')!.rp).toBe(80);
    }
  });

  it('(h2) validate: rareConnections vượt wordsCount → 422, không ghi gì', async () => {
    seedProfile('u8', { rp: 10 });

    const res = await saveMatchResult(makePayload('m-h2', 'solo_rank', [
      human('u8', 1, 2, 1, 3), // 3 lần hiếm > 2 từ đã nối — dữ liệu rác
      bot(2), bot(3), bot(4), bot(5),
    ]));
    expect(res.status).toBe(422);
    expect(state.profiles.get('u8')!.rp).toBe(10);
    expect(state.wcPlayers).toHaveLength(0);
  });

  it('(i) ván 1 người thật từ RP 100 — quét đủ 5 hạng theo bảng nhẹ tay: +30/+15/+5/0/−5, preview khớp ghi thật từng hạng', async () => {
    // Ca này khoá đúng kịch bản kiểm chứng live của mục hậu-audit 6:
    // gieo sẵn RP 100 cho tài khoản kiểm thử rồi chơi ván solo_rank chỉ
    // có 1 người thật. Các ca (a)/(e) trước đây mới chạm hạng 1/2/4/5;
    // ở đây quét ĐỦ 5 hạng từ cùng mốc 100 và đối chiếu cả dòng ghi DB
    // lẫn preview match:end ở từng hạng (gồm hạng 3: +5).
    const expected: Record<number, { delta: number; after: number }> = {
      1: { delta: 30, after: 130 },
      2: { delta: 15, after: 115 },
      3: { delta: 5, after: 105 },
      4: { delta: 0, after: 100 }, // 0 THEO BẢNG nhẹ tay — không phải do sàn
      5: { delta: -5, after: 95 },
    };

    for (const placement of [1, 2, 3, 4, 5]) {
      seedProfile('u9', { rp: 100 });
      const parts = [1, 2, 3, 4, 5].map(pl =>
        pl === placement ? human('u9', pl, 6, 2) : bot(pl));
      const matchId = `m-i${placement}`;

      const preview = withRpPreview(
        parts.map(p => ({ userId: p.userId, isBot: p.isBot, placement: p.placement })),
        'solo_rank',
        new Map([['u9', 100]])
      ).find(r => r.userId === 'u9')!;

      const res = await saveMatchResult(makePayload(matchId, 'solo_rank', parts));
      expect(res.status).toBe(201);

      const row = wcRowOf(matchId, 'u9')!;
      expect(row.rp_before).toBe(100);
      expect(row.rp_delta).toBe(expected[placement].delta);
      expect(row.rp_after).toBe(expected[placement].after);
      expect(state.profiles.get('u9')!.rp).toBe(expected[placement].after);

      expect(preview.rpDelta).toBe(row.rp_delta);
      expect(preview.rpAfter).toBe(row.rp_after);
      expect(preview.rpDeltaNominal).toBe(expected[placement].delta);
    }
  });

  // ─── Đợt 3 (mục 10.5): khối ranked ghi dữ kiện bracket ────
  // Chỉ GHI metadata { levelCap } cho solo_rank; validate nhẹ
  // nên levelCap rác/thiếu → metadata NULL và trận VẪN lưu 201
  // (không 422 cả trận vì dữ kiện phụ). RP không đổi một dòng.

  it('(j) solo_rank có ranked.levelCap hợp lệ → metadata { levelCap }, RP ghi như cũ', async () => {
    seedProfile('u10', { rp: 100 });

    const payload: any = makePayload('m-j1', 'solo_rank', [
      human('u10', 1, 7, 3),
      bot(2), bot(3), bot(4), bot(5),
    ]);
    payload.ranked = { levelCap: 'B1' };
    const res = await saveMatchResult(payload);
    expect(res.status).toBe(201);
    expect(JSON.parse(state.wcSessionMetadata.get('m-j1')!)).toEqual({ levelCap: 'B1' });
    expect(state.profiles.get('u10')!.rp).toBe(130); // hạng 1 → +30 như cũ
    expect(wcRowOf('m-j1', 'u10')!.rp_delta).toBe(30);
  });

  it('(j2) solo_rank ranked.levelCap RÁC (C2 / số / khối lạ) → metadata NULL, trận vẫn lưu 201', async () => {
    seedProfile('u11', { rp: 0 });

    for (const [matchId, ranked] of [
      ['m-j2a', { levelCap: 'C2' }],
      ['m-j2b', { levelCap: 42 }],
      ['m-j2c', 'B1'],
      ['m-j2d', {}],
    ] as const) {
      const payload: any = makePayload(matchId, 'solo_rank', [
        human('u11', 2, 5, 2),
        bot(1), bot(3), bot(4), bot(5),
      ]);
      payload.ranked = ranked;
      const res = await saveMatchResult(payload);
      expect(res.status).toBe(201);
      expect(state.wcSessionMetadata.get(matchId)).toBeNull();
    }
  });

  it('(j3) ranked mang sang mode khác (custom_room) → bị bỏ qua, metadata NULL', async () => {
    seedProfile('u12', { rp: 10 });

    const payload: any = makePayload('m-j3', 'custom_room', [
      human('u12', 1, 5, 2),
      bot(2), bot(3), bot(4), bot(5),
    ]);
    payload.ranked = { levelCap: 'A2' };
    const res = await saveMatchResult(payload);
    expect(res.status).toBe(201);
    expect(state.wcSessionMetadata.get('m-j3')).toBeNull();
  });
});
