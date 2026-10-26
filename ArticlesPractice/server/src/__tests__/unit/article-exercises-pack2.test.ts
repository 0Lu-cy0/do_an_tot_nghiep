/**
 * Test gói bài tập 2 phía server (Mixed + lưu kết quả + thống kê):
 *  1. Generator luật phía server (articleExerciseRules) — bất
 *     biến từng dạng giữ đúng như bản FE.
 *  2. buildMixedSlots — dàn đều + loại câu đã dùng.
 *  3. generateMixedExerciseSet — phân bổ đủ 4 dạng (AI mock
 *     "thông minh" trả lời theo khe thật nên luôn qua validate),
 *     trần ngày → 'limit' không gọi LLM, AI hỏng → 'unavailable'
 *     + bù luật + KHÔNG đếm, bài quá ngắn → 422.
 *  4. exerciseResults — validate thuần (khớp tổng, đơn dạng,
 *     khoá lạ), save (INSERT đúng / 422 không ghi), aggregate
 *     thống kê cộng breakdown đúng.
 * KHÔNG gọi API thật, KHÔNG chạm DB thật (mock ../../db).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pool } from '../../db';
import {
  buildMixedSlots,
  generateMixedExerciseSet,
  _setExerciseChatClientFactory,
  type ExerciseSegmentInput,
} from '../../services/articleExercises';
import {
  generateRuleFillBlank,
  generateRuleOrderLines,
  generateRuleSpotError,
  generateRuleWordOrder,
} from '../../services/articleExerciseRules';
import {
  getExerciseStats,
  saveExerciseResult,
  validateExerciseResultPayload,
} from '../../services/exerciseResults';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

/** PRNG tất định cho test generator luật (cùng thuật toán mulberry32 của FE). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEGMENTS: ExerciseSegmentInput[] = [
  { text: 'The morning train arrives at the busy station early', translation: 'x' },
  { text: 'She keeps the small notebook on the wooden table', translation: 'x' },
  { text: 'The children play games in the garden every afternoon', translation: 'x' },
  { text: 'He reads the newspaper slowly in the quiet room', translation: 'x' },
  { text: 'The teacher writes the lesson on the green board', translation: 'x' },
  { text: 'Birds sing sweetly in the tall trees at dawn', translation: 'x' },
  { text: 'The farmer grows vegetables in the wide open field', translation: 'x' },
  { text: 'She drinks the hot coffee slowly in the morning', translation: 'x' },
  { text: 'The students open the heavy books on the desk', translation: 'x' },
  { text: 'He walks the old dog around the quiet park', translation: 'x' },
];

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  _setExerciseChatClientFactory(null);
  vi.restoreAllMocks();
});

// ─── 1. Generator luật phía server ─────────────────────────────

describe('articleExerciseRules — bất biến như bản FE', () => {
  it('word-order: shuffled là hoán vị khác thứ tự gốc', () => {
    const qs = generateRuleWordOrder(SEGMENTS, 2, mulberry32(7));
    expect(qs).toHaveLength(2);
    for (const q of qs) {
      expect([...q.shuffled].sort()).toEqual([...q.tokens].sort());
      expect(q.shuffled).not.toEqual(q.tokens);
    }
  });

  it('order-lines: cửa sổ câu liên tiếp, thứ tự hiển thị khác gốc', () => {
    const qs = generateRuleOrderLines(SEGMENTS, 1, mulberry32(7));
    expect(qs).toHaveLength(1);
    const q = qs[0];
    expect(q.correctOrder.length).toBeGreaterThanOrEqual(4);
    q.correctOrder.forEach((v, i) => {
      if (i > 0) expect(v).toBe(q.correctOrder[i - 1] + 1);
    });
    expect(q.lines.map((l) => l.sentenceIndex)).not.toEqual(q.correctOrder);
    expect([...q.lines.map((l) => l.sentenceIndex)].sort((a, b) => a - b)).toEqual(q.correctOrder);
  });

  it('fill-blank luật: đáp án là từ thật trong câu, 4 lựa chọn khác nhau', () => {
    const qs = generateRuleFillBlank(SEGMENTS, 2, mulberry32(7));
    expect(qs).toHaveLength(2);
    for (const q of qs) {
      expect(q.sentence.toLowerCase()).toContain(q.answer.toLowerCase());
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options.map((o) => o.toLowerCase())).size).toBe(4);
      expect(q.options.filter((o) => o === q.answer)).toHaveLength(1);
    }
  });

  it('spot-error luật: khác gốc đúng 1 token, từ đúng là token gốc', () => {
    const qs = generateRuleSpotError(SEGMENTS, 2, mulberry32(7));
    expect(qs).toHaveLength(2);
    for (const q of qs) {
      const original = q.sentence.split(/\s+/);
      expect(q.tokens).toHaveLength(original.length);
      const diffs = original.filter((t, i) => t !== q.tokens[i]);
      expect(diffs).toHaveLength(1);
      expect(q.correctWord).toBe(original[q.errorIndex]);
      expect(q.wrongWord).toBe(q.tokens[q.errorIndex]);
    }
  });
});

// ─── 2. buildMixedSlots ────────────────────────────────────────

describe('buildMixedSlots', () => {
  it('dàn đều và loại các câu đã dùng', () => {
    const slots = buildMixedSlots(SEGMENTS, 2, new Set([0, 1, 2, 3, 4]));
    expect(slots).toHaveLength(2);
    for (const s of slots) expect(s.segmentIndex).toBeGreaterThanOrEqual(5);
  });

  it('count 0 hoặc cạn câu đạt chuẩn → rỗng', () => {
    expect(buildMixedSlots(SEGMENTS, 0, new Set())).toEqual([]);
    expect(buildMixedSlots(SEGMENTS, 2, new Set(SEGMENTS.map((_, i) => i)))).toEqual([]);
  });
});

// ─── 3. generateMixedExerciseSet ───────────────────────────────

/** Mock LLM "thông minh": đọc khe trong user prompt và trả câu
 *  hỏi luôn qua được validate (như gói 1 đã kiểm chứng). */
function smartClient(): any {
  const swap: Record<string, string> = {
    the: 'a', a: 'the', an: 'a', is: 'are', are: 'is', in: 'on', on: 'in', at: 'on',
  };
  return {
    chat: {
      completions: {
        create: vi.fn(async (args: any) => {
          const system = String(args.messages[0].content);
          const slots = JSON.parse(String(args.messages[1].content)) as Array<{
            slot: number;
            sentence: string;
          }>;
          const isSpot = system.includes('spot-the-error');
          const questions = slots.map((s) => {
            const tokens = s.sentence.split(/\s+/);
            if (isSpot) {
              const idx = tokens.findIndex(
                (t) => swap[t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').toLowerCase()] !== undefined
              );
              const core = tokens[idx].replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
              const modified = [...tokens];
              modified[idx] = tokens[idx].replace(core, swap[core.toLowerCase()]);
              return { slot: s.slot, modifiedSentence: modified.join(' '), correctWord: core };
            }
            const target =
              tokens
                .slice(1)
                .map((t) => t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
                .find((w) => w.length >= 4) ?? 'word';
            return { slot: s.slot, targetWord: target, distractors: ['zebra', 'planet', 'window'] };
          });
          return { choices: [{ message: { content: JSON.stringify({ questions }) } }] };
        }),
      },
    },
  };
}

function installMixedPool(opts: { usedToday?: number; segments?: ExerciseSegmentInput[] } = {}): string[] {
  const calls: string[] = [];
  vi.mocked(pool.query).mockImplementation(async (sql: unknown) => {
    const s = String(sql);
    calls.push(s);
    if (s.includes('FROM segments')) {
      return { rows: (opts.segments ?? SEGMENTS).map((t) => ({ text: t.text, translation: t.translation })) } as never;
    }
    if (s.includes('FROM exercise_ai_usage')) {
      return { rows: (opts.usedToday ?? 0) > 0 ? [{ sets_generated: opts.usedToday }] : [] } as never;
    }
    if (s.includes('INSERT INTO exercise_ai_usage')) return { rows: [] } as never;
    throw new Error(`unexpected query: ${s}`);
  });
  return calls;
}

describe('generateMixedExerciseSet', () => {
  it('đủ nội dung + AI tốt → 5 câu đủ 4 dạng, câu AI mang source ai, đếm trần mixed 1 lần', async () => {
    const calls = installMixedPool({ usedToday: 1 });
    _setExerciseChatClientFactory(() => smartClient());
    const out = await generateMixedExerciseSet('profile-1', 'article-1');
    expect(out.status).toBe(200);
    expect(out.body.source).toBe('ai');
    expect(out.body.usedToday).toBe(2);
    const qs = out.body.questions as any[];
    expect(qs).toHaveLength(5);
    expect(new Set(qs.map((q) => q.kind))).toEqual(
      new Set(['word-order', 'order-lines', 'fill-blank', 'spot-error'])
    );
    for (const q of qs) {
      if (q.kind === 'word-order' || q.kind === 'order-lines') expect(q.source).toBe('rule');
      else expect(q.source).toBe('ai');
    }
    const inserts = calls.filter((c) => c.includes('INSERT INTO exercise_ai_usage'));
    expect(inserts).toHaveLength(1);
  });

  it('hết trần mixed → source limit, KHÔNG gọi LLM, mọi câu là luật, không đếm', async () => {
    const calls = installMixedPool({ usedToday: 5 });
    const client = smartClient();
    _setExerciseChatClientFactory(() => client);
    const out = await generateMixedExerciseSet('profile-1', 'article-1');
    expect(out.status).toBe(200);
    expect(out.body.source).toBe('limit');
    expect(client.chat.completions.create).not.toHaveBeenCalled();
    expect(out.body.questions).toHaveLength(5);
    for (const q of out.body.questions as any[]) expect(q.source).toBe('rule');
    expect(calls.some((c) => c.includes('INSERT INTO exercise_ai_usage'))).toBe(false);
  });

  it('AI hỏng → source unavailable, khe AI bù bằng luật, KHÔNG đếm', async () => {
    const calls = installMixedPool({ usedToday: 0 });
    _setExerciseChatClientFactory(() => ({
      chat: { completions: { create: vi.fn(async () => { throw new Error('quota'); }) } },
    }));
    const out = await generateMixedExerciseSet('profile-1', 'article-1');
    expect(out.status).toBe(200);
    expect(out.body.source).toBe('unavailable');
    expect(out.body.questions).toHaveLength(5);
    for (const q of out.body.questions as any[]) expect(q.source).toBe('rule');
    expect(calls.some((c) => c.includes('INSERT INTO exercise_ai_usage'))).toBe(false);
  });

  it('bài quá ngắn (tổng câu sinh được < 3) → 422 EXERCISE_NOT_ENOUGH_CONTENT', async () => {
    installMixedPool({
      segments: [
        { text: 'Cats sleep well', translation: 'x' },
        { text: 'Dogs bark loudly', translation: 'x' },
      ],
    });
    const out = await generateMixedExerciseSet('profile-1', 'article-1');
    expect(out.status).toBe(422);
    expect(out.body.error.code).toBe('EXERCISE_NOT_ENOUGH_CONTENT');
  });
});

// ─── 4. exerciseResults — validate / save / stats ──────────────

describe('validateExerciseResultPayload', () => {
  it('hợp lệ: phiên đơn dạng và phiên mixed', () => {
    expect(
      validateExerciseResultPayload({
        kind: 'fill-blank',
        total: 5,
        correct: 4,
        breakdown: { 'fill-blank': { total: 5, correct: 4 } },
      }).ok
    ).toBe(true);
    expect(
      validateExerciseResultPayload({
        kind: 'mixed',
        total: 5,
        correct: 3,
        breakdown: {
          'word-order': { total: 1, correct: 1 },
          'fill-blank': { total: 2, correct: 1 },
          'spot-error': { total: 2, correct: 1 },
        },
      }).ok
    ).toBe(true);
  });

  it('rớt: kind lạ / total ngoài 1..10 / correct lớn hơn total', () => {
    const base = { total: 5, correct: 3, breakdown: { 'fill-blank': { total: 5, correct: 3 } } };
    expect(validateExerciseResultPayload({ ...base, kind: 'essay' }).ok).toBe(false);
    expect(validateExerciseResultPayload({ ...base, kind: 'fill-blank', total: 0, correct: 0 }).ok).toBe(false);
    expect(validateExerciseResultPayload({ ...base, kind: 'fill-blank', total: 11 }).ok).toBe(false);
    expect(
      validateExerciseResultPayload({
        kind: 'fill-blank',
        total: 5,
        correct: 6,
        breakdown: { 'fill-blank': { total: 5, correct: 6 } },
      }).ok
    ).toBe(false);
  });

  it('rớt: breakdown lệch tổng / chứa khoá lạ / đơn dạng sai dạng / rỗng', () => {
    expect(
      validateExerciseResultPayload({
        kind: 'mixed',
        total: 5,
        correct: 3,
        breakdown: { 'fill-blank': { total: 4, correct: 3 } },
      }).ok
    ).toBe(false);
    expect(
      validateExerciseResultPayload({
        kind: 'mixed',
        total: 5,
        correct: 3,
        breakdown: { mixed: { total: 5, correct: 3 } },
      }).ok
    ).toBe(false);
    expect(
      validateExerciseResultPayload({
        kind: 'word-order',
        total: 5,
        correct: 3,
        breakdown: { 'fill-blank': { total: 5, correct: 3 } },
      }).ok
    ).toBe(false);
    expect(
      validateExerciseResultPayload({ kind: 'mixed', total: 5, correct: 3, breakdown: {} }).ok
    ).toBe(false);
  });
});

describe('saveExerciseResult + getExerciseStats', () => {
  it('save hợp lệ → 201 + INSERT đúng bảng; payload sai → 422 không ghi', async () => {
    const calls: string[] = [];
    vi.mocked(pool.query).mockImplementation(async (sql: unknown) => {
      calls.push(String(sql));
      return { rows: [] } as never;
    });
    const ok = await saveExerciseResult('profile-1', 'article-1', {
      kind: 'mixed',
      total: 5,
      correct: 3,
      breakdown: { 'fill-blank': { total: 3, correct: 2 }, 'spot-error': { total: 2, correct: 1 } },
    });
    expect(ok.status).toBe(201);
    expect(typeof ok.body.id).toBe('string');
    expect(calls.some((c) => c.includes('INSERT INTO exercise_sessions'))).toBe(true);

    const bad = await saveExerciseResult('profile-1', 'article-1', {
      kind: 'mixed',
      total: 5,
      correct: 3,
      breakdown: { 'fill-blank': { total: 2, correct: 2 } },
    });
    expect(bad.status).toBe(422);
    expect(calls.filter((c) => c.includes('INSERT INTO exercise_sessions'))).toHaveLength(1);
  });

  it('stats: cộng breakdown qua các phiên (câu mixed vào dạng gốc), accuracy làm tròn 2 số lẻ', async () => {
    vi.mocked(pool.query).mockImplementation(async (sql: unknown) => {
      const s = String(sql);
      if (s.includes('jsonb_each')) {
        return {
          rows: [
            { kind: 'fill-blank', total: '8', correct: '6' },
            { kind: 'word-order', total: '5', correct: '3' },
          ],
        } as never;
      }
      return { rows: [{ sessions: '3', questions: '13', correct: '9' }] } as never;
    });
    const stats = await getExerciseStats('profile-1');
    expect(stats.sessions).toBe(3);
    expect(stats.totalQuestions).toBe(13);
    expect(stats.correctAnswers).toBe(9);
    expect(stats.accuracy).toBe(69.23);
    expect(stats.byKind['fill-blank']).toEqual({ total: 8, correct: 6 });
    expect(stats.byKind['word-order']).toEqual({ total: 5, correct: 3 });
  });

  it('stats: chưa có phiên → 0 và byKind rỗng', async () => {
    vi.mocked(pool.query).mockImplementation(async (sql: unknown) => {
      const s = String(sql);
      if (s.includes('jsonb_each')) return { rows: [] } as never;
      return { rows: [{ sessions: '0', questions: '0', correct: '0' }] } as never;
    });
    const stats = await getExerciseStats('profile-1');
    expect(stats.sessions).toBe(0);
    expect(stats.accuracy).toBe(0);
    expect(stats.byKind).toEqual({});
  });
});
