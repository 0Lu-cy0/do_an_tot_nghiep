/**
 * Test gói bài tập nhẹ phía server (services/articleExercises.ts):
 *  1. Chọn khe bằng luật — câu 5–40 từ, dàn đều, theo thứ tự bài.
 *  2. Validate Điền từ — chốt cơ học: từ khoét có thật trong câu,
 *     không ở đầu câu, ≥4 ký tự; 3 nhiễu từ đơn khác nhau, không
 *     trùng đáp án; đáp án/options do server chốt.
 *  3. Validate Tìm từ sai — câu biến đổi khác gốc đúng 1 token,
 *     correctWord đối chiếu chéo với token gốc, đổi dấu câu thuần
 *     bị loại.
 *  4. Đường AI mock (seam _setExerciseChatClientFactory): happy,
 *     gọi lại sau validate rớt, hỏng hẳn → null.
 *  5. Service + DB giả: trần ngày → source 'limit' không gọi LLM;
 *     sinh thành công → đếm usage; bài quá ngắn → 422.
 * KHÔNG gọi API thật, KHÔNG chạm DB thật (mock ../../db).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pool } from '../../db';
import {
  buildExerciseSlots,
  generateExerciseQuestions,
  generateExerciseSet,
  validateFillBlankQuestions,
  validateSpotErrorQuestions,
  _setExerciseChatClientFactory,
  type ExerciseSegmentInput,
} from '../../services/articleExercises';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

const SEGMENTS: ExerciseSegmentInput[] = [
  { text: 'She let the soup simmer gently for an hour today', translation: 'Cô ấy để nồi súp sôi liu riu nhẹ nhàng trong một giờ hôm nay' },
  { text: 'The river flows gradually into the valley below', translation: 'Dòng sông chảy dần dần vào thung lũng bên dưới' },
  { text: 'Children learn vocabulary gradually through stories every day', translation: 'Trẻ em học từ vựng dần dần qua những câu chuyện mỗi ngày' },
  { text: 'The ancient castle stood silently above the small village near the river', translation: 'Lâu đài cổ đứng lặng lẽ trên ngôi làng nhỏ gần dòng sông' },
  { text: 'Farmers harvest wheat slowly during autumn season', translation: 'Nông dân thu hoạch lúa mì chậm rãi vào mùa thu' },
  { text: 'She practiced piano diligently before the concert yesterday', translation: 'Cô ấy luyện piano chăm chỉ trước buổi hòa nhạc hôm qua' },
];

const SLOTS = buildExerciseSlots(SEGMENTS);

function mockExerciseClient(replies: Array<string | Error>): any {
  let i = 0;
  return {
    chat: {
      completions: {
        create: vi.fn(async () => {
          const r = replies[Math.min(i, replies.length - 1)];
          i += 1;
          if (r instanceof Error) throw r;
          return { choices: [{ message: { content: r } }] };
        }),
      },
    },
  };
}

const GOOD_FILL_BLANK = JSON.stringify({
  questions: [
    { slot: 0, targetWord: 'simmer', distractors: ['bubble', 'boil', 'steam'] },
    { slot: 1, targetWord: 'gradually', distractors: ['quickly', 'softly', 'brightly'] },
    { slot: 2, targetWord: 'vocabulary', distractors: ['grammar', 'homework', 'spelling'] },
    { slot: 3, targetWord: 'silently', distractors: ['loudly', 'proudly', 'brightly'] },
    { slot: 4, targetWord: 'slowly', distractors: ['quickly', 'gently', 'softly'] },
  ],
});

const GOOD_SPOT_ERROR = JSON.stringify({
  questions: [
    { slot: 0, modifiedSentence: 'She let the soup simmer gentle for an hour today', correctWord: 'gently' },
    { slot: 1, modifiedSentence: 'The river flow gradually into the valley below', correctWord: 'flows' },
    { slot: 2, modifiedSentence: 'Children learn vocabulary gradually across stories every day', correctWord: 'through' },
    { slot: 3, modifiedSentence: 'The ancient castle stand silently above the small village near the river', correctWord: 'stood' },
    { slot: 4, modifiedSentence: 'Farmers harvest wheat slowly on autumn season', correctWord: 'during' },
  ],
});

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  _setExerciseChatClientFactory(null);
  vi.restoreAllMocks();
});

// ─── 1. Chọn khe ───────────────────────────────────────────────

describe('buildExerciseSlots', () => {
  it('chọn tối đa 5 câu đạt chuẩn, dàn đều và giữ thứ tự bài', () => {
    expect(SLOTS).toHaveLength(5);
    expect(SLOTS.map((s) => s.segmentIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(SLOTS.map((s) => s.slot)).toEqual([0, 1, 2, 3, 4]);
  });

  it('loại câu quá ngắn (<5 từ) và quá dài (>40 từ)', () => {
    const segs: ExerciseSegmentInput[] = [
      { text: 'Too short here', translation: 'x' },
      { text: Array.from({ length: 41 }, (_, i) => `word${i}`).join(' '), translation: 'x' },
      { text: 'This sentence is long enough to be a slot', translation: 'x' },
    ];
    const slots = buildExerciseSlots(segs);
    expect(slots).toHaveLength(1);
    expect(slots[0].segmentIndex).toBe(2);
  });
});

// ─── 2. Validate Điền từ ───────────────────────────────────────

describe('validateFillBlankQuestions', () => {
  it('happy path: đáp án là từ trong câu, options chứa đáp án đúng 1 lần', () => {
    const { questions, dropped } = validateFillBlankQuestions(SLOTS, JSON.parse(GOOD_FILL_BLANK).questions);
    expect(dropped).toEqual([]);
    expect(questions).toHaveLength(5);
    const q0 = questions[0];
    expect(q0.answer).toBe('simmer');
    expect(q0.before).toBe('She let the soup');
    expect(q0.after).toBe('gently for an hour today');
    expect(q0.options).toHaveLength(4);
    expect(q0.options.filter((o) => o === 'simmer')).toHaveLength(1);
    expect(new Set(q0.options.map((o) => o.toLowerCase())).size).toBe(4);
  });

  it('rớt: từ khoét không có trong câu / ở đầu câu / quá ngắn', () => {
    const bad = [
      { slot: 0, targetWord: 'microwave', distractors: ['bubble', 'boil', 'steam'] },
      { slot: 1, targetWord: 'The', distractors: ['quickly', 'softly', 'brightly'] },
      { slot: 2, targetWord: 'learn', distractors: ['grammar', 'homework', 'spelling'] },
      { slot: 3, targetWord: 'ancient', distractors: ['loudly', 'proudly', 'brightly'] },
      { slot: 4, targetWord: 'slowly', distractors: ['quickly', 'gently', 'softly'] },
    ];
    // slot 2: "window" không có trong câu → rớt "not a word".
    bad[2] = { slot: 2, targetWord: 'window', distractors: ['grammar', 'homework', 'spelling'] };
    const { questions, dropped } = validateFillBlankQuestions(SLOTS, bad);
    expect(questions.map((q) => q.sentenceIndex)).toEqual([3, 4]);
    expect(dropped.join(' ')).toContain('not a word in the sentence');
    expect(dropped.join(' ')).toContain('first word');
  });

  it('rớt: nhiễu trùng nhau / trùng đáp án / chứa khoảng trắng / thiếu câu', () => {
    const bad = [
      { slot: 0, targetWord: 'simmer', distractors: ['boil', 'boil', 'steam'] },
      { slot: 1, targetWord: 'gradually', distractors: ['gradually', 'softly', 'brightly'] },
      { slot: 2, targetWord: 'vocabulary', distractors: ['word list', 'homework', 'spelling'] },
      { slot: 3, targetWord: 'silently', distractors: ['loudly', 'proudly'] },
      // slot 4 thiếu hẳn
    ];
    const { questions, dropped } = validateFillBlankQuestions(SLOTS, bad);
    expect(questions).toHaveLength(0);
    expect(dropped.length).toBe(5);
  });
});

// ─── 3. Validate Tìm từ sai ────────────────────────────────────

describe('validateSpotErrorQuestions', () => {
  it('happy path: khác đúng 1 token, đáp án là token gốc', () => {
    const { questions, dropped } = validateSpotErrorQuestions(SLOTS, JSON.parse(GOOD_SPOT_ERROR).questions);
    expect(dropped).toEqual([]);
    expect(questions).toHaveLength(5);
    const q0 = questions[0];
    expect(q0.errorIndex).toBe(5);
    expect(q0.wrongWord).toBe('gentle');
    expect(q0.correctWord).toBe('gently');
    expect(q0.sentence).toBe(SEGMENTS[0].text);
  });

  it('rớt: đổi 2 từ / không đổi từ nào / lệch số từ / correctWord khai sai', () => {
    const bad = [
      { slot: 0, modifiedSentence: 'She let the soup simmer gentle for an hour tomorrow', correctWord: 'gently' },
      { slot: 1, modifiedSentence: 'The river flows gradually into the valley below', correctWord: 'flows' },
      { slot: 2, modifiedSentence: 'Children learn vocabulary gradually through the stories every day', correctWord: 'through' },
      { slot: 3, modifiedSentence: 'The ancient castle stand silently above the small village near the river', correctWord: 'silently' },
      { slot: 4, modifiedSentence: 'Farmers harvest wheat slowly on autumn season', correctWord: 'during' },
    ];
    const { questions, dropped } = validateSpotErrorQuestions(SLOTS, bad);
    expect(questions.map((q) => q.sentenceIndex)).toEqual([4]);
    expect(dropped.join(' ')).toContain('exactly one word');
    expect(dropped.join(' ')).toContain('same number of words');
    expect(dropped.join(' ')).toContain('does not match');
  });

  it('chấp nhận alias "sentence" cho modifiedSentence (model trôi tên trường như production)', () => {
    const aliased = JSON.parse(GOOD_SPOT_ERROR).questions.map((q: any, i: number) =>
      i === 0 ? q : { slot: q.slot, sentence: q.modifiedSentence, correctWord: q.correctWord }
    );
    const { questions, dropped } = validateSpotErrorQuestions(SLOTS, aliased);
    expect(dropped).toEqual([]);
    expect(questions).toHaveLength(5);
  });

  it('rớt: chỉ đổi dấu câu quanh từ', () => {
    const bad = [
      { slot: 0, modifiedSentence: 'She let the soup simmer gently for an hour today!', correctWord: 'today' },
      ...JSON.parse(GOOD_SPOT_ERROR).questions.slice(1),
    ];
    const { questions, dropped } = validateSpotErrorQuestions(SLOTS, bad);
    expect(questions).toHaveLength(4);
    expect(dropped.join(' ')).toContain('not only in punctuation');
  });
});

// ─── 4. Đường AI mock ──────────────────────────────────────────

describe('generateExerciseQuestions — đường AI mock', () => {
  it('happy: 1 lời gọi, đủ 5 câu hợp lệ cho cả hai dạng', async () => {
    const client = mockExerciseClient([GOOD_FILL_BLANK]);
    _setExerciseChatClientFactory(() => client);
    const set = await generateExerciseQuestions('fill-blank', SLOTS);
    expect(set).not.toBeNull();
    expect(set!.questions).toHaveLength(5);
    expect(set!.llmCalls).toBe(1);
    expect(set!.promptVersion).toBe('exercises-v1');
    // Nhiệt độ đa dạng theo thiết kế — chốt không khoá 0.
    const params = client.chat.completions.create.mock.calls[0][0];
    expect(params.temperature).toBe(0.7);

    const client2 = mockExerciseClient([GOOD_SPOT_ERROR]);
    _setExerciseChatClientFactory(() => client2);
    const set2 = await generateExerciseQuestions('spot-error', SLOTS);
    expect(set2!.questions).toHaveLength(5);
  });

  it('lần đầu sai cấu trúc → gọi lại có nhắc lỗi → thành công', async () => {
    const badFirst = JSON.stringify({ questions: [{ slot: 0, targetWord: 'nope', distractors: ['a', 'b', 'c'] }] });
    const client = mockExerciseClient([badFirst, GOOD_FILL_BLANK]);
    _setExerciseChatClientFactory(() => client);
    const set = await generateExerciseQuestions('fill-blank', SLOTS);
    expect(set).not.toBeNull();
    expect(set!.llmCalls).toBe(2);
    const secondCall = client.chat.completions.create.mock.calls[1][0];
    expect(secondCall.messages[0].content).toContain('failed validation');
  });

  it('hỏng hẳn (rác 2 lần / lỗi quota) → null để FE rơi về luật', async () => {
    _setExerciseChatClientFactory(() => mockExerciseClient(['Tôi không hiểu.', 'Xin lỗi.']));
    expect(await generateExerciseQuestions('fill-blank', SLOTS)).toBeNull();

    _setExerciseChatClientFactory(() => mockExerciseClient([new Error('quota')]));
    expect(await generateExerciseQuestions('spot-error', SLOTS)).toBeNull();
  });
});

// ─── 5. Service với DB giả ─────────────────────────────────────

function installPool(opts: { segments?: ExerciseSegmentInput[]; usedToday?: number } = {}) {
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

describe('generateExerciseSet — service', () => {
  it('hết trần ngày → source limit, KHÔNG gọi LLM, KHÔNG đếm thêm', async () => {
    const calls = installPool({ usedToday: 5 });
    const client = mockExerciseClient([GOOD_FILL_BLANK]);
    _setExerciseChatClientFactory(() => client);
    const out = await generateExerciseSet('profile-1', 'article-1', 'fill-blank');
    expect(out.status).toBe(200);
    expect(out.body.source).toBe('limit');
    expect(out.body.questions).toBeNull();
    expect(client.chat.completions.create).not.toHaveBeenCalled();
    expect(calls.some((c) => c.includes('INSERT INTO exercise_ai_usage'))).toBe(false);
  });

  it('sinh thành công → source ai + đếm usage đúng 1 lần', async () => {
    const calls = installPool({ usedToday: 2 });
    _setExerciseChatClientFactory(() => mockExerciseClient([GOOD_SPOT_ERROR]));
    const out = await generateExerciseSet('profile-1', 'article-1', 'spot-error');
    expect(out.status).toBe(200);
    expect(out.body.source).toBe('ai');
    expect(out.body.usedToday).toBe(3);
    expect(out.body.questions).toHaveLength(5);
    expect(calls.filter((c) => c.includes('INSERT INTO exercise_ai_usage'))).toHaveLength(1);
  });

  it('AI hỏng → source unavailable, không đếm usage', async () => {
    const calls = installPool({ usedToday: 0 });
    _setExerciseChatClientFactory(() => mockExerciseClient([new Error('quota')]));
    const out = await generateExerciseSet('profile-1', 'article-1', 'fill-blank');
    expect(out.status).toBe(200);
    expect(out.body.source).toBe('unavailable');
    expect(calls.some((c) => c.includes('INSERT INTO exercise_ai_usage'))).toBe(false);
  });

  it('bài quá ngắn (<3 câu đạt chuẩn) → 422 EXERCISE_NOT_ENOUGH_CONTENT', async () => {
    installPool({ segments: [{ text: 'Only one short sentence here now', translation: 'x' }] });
    const out = await generateExerciseSet('profile-1', 'article-1', 'fill-blank');
    expect(out.status).toBe(422);
    expect(out.body.error.code).toBe('EXERCISE_NOT_ENOUGH_CONTENT');
  });
});
