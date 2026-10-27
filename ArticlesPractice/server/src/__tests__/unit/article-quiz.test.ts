/**
 * TT-03 — Kiểm tra chủ động bằng AI (thiết kế mục 8, cổng đợt 1 + 2):
 *
 *  1. Chọn khe: từ gõ sai hạng 1 thắng; bài toàn từ dễ → khe
 *     nghĩa rỗng, dồn cloze; bài 4 segment → 422 đúng mã.
 *  2. Bộ cơ học: stem thay đúng một từ, options chứa từ đích
 *     đúng một lần, explanation chứa translation thật.
 *  3. Answers: chấm đúng/sai khớp đáp án lưu; trả lời lại → 409;
 *     sai câu focusWord trong dataset → event origin='quiz' +
 *     thẻ source 'quiz'; thẻ đã có → giữ source; từ ngoài
 *     dataset → không event + enqueued: false; mastered → bỏ qua.
 *  4. Prompt mock 3 ca (happy/edge/failure) — không tốn quota.
 *  5. Validate: correctIndex model sai → server chốt lại; nhiễu
 *     trùng gloss → loại; statement lạc đề 0 token chung → rớt.
 *  6. Trần ngày 5 bộ AI — B11 (Đợt 3): hết trần KHÔNG còn 429
 *     QUIZ_DAILY_LIMIT (hành vi cũ đã thay thế), thay bằng 200
 *     bộ cơ học kèm cờ dailyLimitReached; segment fallback
 *     không làm câu hỏi nghĩa và export/quiz xử lý B9 (xem thêm
 *     article-export.test.ts).
 *
 * DB là DB giả có trạng thái (khuôn typing-diagnosis-ai.test.ts);
 * LLM mock bằng seam _setQuizChatClientFactory. KHÔNG gọi API thật.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pool } from '../../db';
import {
  _setQuizChatClientFactory,
  answerQuiz,
  buildMechanicalQuestions,
  buildSlots,
  generateQuiz,
  generateQuizQuestions,
  hasRealTranslation,
  restartQuiz,
  validateAiQuestions,
  type QuizQuestion,
  type QuizSlot,
  type QuizSlotInputs,
} from '../../services/articleQuiz';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Fixture: bài 6 segment ────────────────────────────────────

const SEGMENTS = [
  { text: 'She let the soup simmer gently for an hour today', translation: 'Cô ấy để nồi súp sôi liu riu nhẹ nhàng trong một giờ hôm nay' },
  { text: 'The river flows gradually into the valley below', translation: 'Dòng sông chảy dần dần vào thung lũng bên dưới' },
  { text: 'Children learn vocabulary gradually through stories every day', translation: 'Trẻ em học từ vựng dần dần qua những câu chuyện mỗi ngày' },
  { text: 'The ancient castle stood silently above the small village near the river', translation: 'Lâu đài cổ đứng lặng lẽ trên ngôi làng nhỏ gần dòng sông' },
  { text: 'Farmers harvest wheat slowly during autumn season', translation: 'Nông dân thu hoạch lúa mì chậm rãi vào mùa thu' },
  { text: 'She practiced piano diligently before the concert yesterday', translation: 'Cô ấy luyện piano chăm chỉ trước buổi hòa nhạc hôm qua' },
];

const DEFS: Record<string, { cefrLevel: string | null; cefrSuggested: boolean; gloss: string | null }> = {
  simmer: { cefrLevel: 'B2', cefrSuggested: false, gloss: 'sôi liu riu' },
  gradually: { cefrLevel: 'B1', cefrSuggested: false, gloss: 'dần dần' },
  vocabulary: { cefrLevel: 'B2', cefrSuggested: false, gloss: 'từ vựng' },
  ancient: { cefrLevel: 'B2', cefrSuggested: true, gloss: 'cổ xưa' },
  castle: { cefrLevel: 'A2', cefrSuggested: false, gloss: 'lâu đài' },
  diligently: { cefrLevel: 'C1', cefrSuggested: false, gloss: 'chăm chỉ' },
  soup: { cefrLevel: 'A1', cefrSuggested: false, gloss: 'súp' },
  river: { cefrLevel: 'A1', cefrSuggested: false, gloss: 'sông' },
  children: { cefrLevel: 'A1', cefrSuggested: false, gloss: 'trẻ em' },
  village: { cefrLevel: 'A2', cefrSuggested: false, gloss: 'làng' },
  piano: { cefrLevel: 'A2', cefrSuggested: false, gloss: 'đàn piano' },
};

/** headwordBySurface cho fixture: dạng bề mặt = headword, trừ
 *  các dạng biến hình trong bài (flows→flow không có trong DEFS
 *  nên ngoài dataset theo đúng luật resolve trượt). */
function fixtureInputs(overrides: Partial<QuizSlotInputs> = {}): QuizSlotInputs {
  const surfaces = new Set<string>();
  for (const s of SEGMENTS) {
    for (const w of s.text.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/)) {
      if (w.length >= 4) surfaces.add(w);
    }
  }
  const headwordBySurface = new Map<string, string | null>();
  for (const s of surfaces) headwordBySurface.set(s, (DEFS as any)[s] ? s : null);
  return {
    segments: SEGMENTS,
    wrongHeadwords: new Set(['simmer']),
    lookedUpWords: new Set(['gradually']),
    defs: new Map(Object.entries(DEFS)),
    headwordBySurface,
    ...overrides,
  };
}

const PROMPT_SLOTS: QuizSlot[] = [
  { slot: 0, type: 'meaning', segmentIndex: 0, segmentText: 'She let the soup simmer gently for an hour.', translation: 'Cô ấy để nồi súp sôi liu riu nhẹ nhàng trong một giờ.', focusWord: 'simmer', correctMeaning: 'sôi liu riu' },
  { slot: 1, type: 'cloze', segmentIndex: 1, segmentText: 'The river flows gradually into the valley.', translation: 'Dòng sông chảy dần dần vào thung lũng.', focusWord: 'gradually' },
  { slot: 2, type: 'truefalse', segmentIndex: 3, segmentText: 'The ancient castle stood silently above the village.', translation: 'Lâu đài cổ đứng lặng lẽ trên ngôi làng.', focusWord: null },
];

function mockQuizClient(replies: Array<string | Error>): any {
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

// ─── DB giả ────────────────────────────────────────────────────

interface FakeQuiz {
  id: string;
  profile_id: string;
  article_id: string;
  attempt_id: string | null;
  source: string;
  provider: string | null;
  model: string | null;
  prompt_version: string | null;
  llm_calls: number;
  questions: QuizQuestion[];
  answers: Record<string, number>;
  status: string;
  score: number | null;
  wrong_words: string[];
  created_at: string;
  completed_at: string | null;
}

interface FakeDb {
  quizzes: FakeQuiz[];
  cards: Map<string, { learning_state: string; source: string; encounter_count: number }>;
  events: Array<{ word: string; origin: string; sentence: string | null; consumed: boolean }>;
  dailyCount: number | null;
  nextQuiz: number;
}

const PROFILE = 'profile-tt03';
const ARTICLE = '11111111-1111-1111-1111-111111111111';
const ATTEMPT = 'attempt-tt03-1';

function freshFake(): FakeDb {
  return { quizzes: [], cards: new Map(), events: [], dailyCount: null, nextQuiz: 1 };
}

function installFakeDb(fake: FakeDb): void {
  const handler = async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (/FROM segments/i.test(sql)) {
      return { rows: SEGMENTS.map((s) => ({ text: s.text, translation: s.translation })) };
    }
    if (/FROM article_attempts/i.test(sql)) return { rows: [{ id: ATTEMPT }] };
    if (/FROM attempt_word_errors/i.test(sql)) return { rows: [{ headword: 'simmer' }] };
    if (/SELECT DISTINCT word FROM vocab_lookup_events/i.test(sql)) return { rows: [{ word: 'gradually' }] };
    if (/FROM vocab_lookup_events/i.test(sql) && /SELECT id/i.test(sql)) {
      const ev = fake.events.find((e) => e.word === params[1] && !e.consumed);
      return { rows: ev ? [{ id: `ev-${ev.word}` }] : [] };
    }
    if (/INSERT INTO vocab_lookup_events/i.test(sql)) {
      fake.events.push({ word: params[2], origin: params[7] ?? 'lookup', sentence: params[6], consumed: false });
      return { rows: [] };
    }
    if (/UPDATE vocab_lookup_events/i.test(sql)) {
      const ev = fake.events.find((e) => `ev-${e.word}` === params[0]);
      if (ev) {
        ev.sentence = params[4];
        // CASE: chỉ nâng 'manual' (hoặc NULL) lên 'quiz', giữ 'lookup'.
        if (ev.origin === 'manual') ev.origin = params[5];
      }
      return { rows: [] };
    }
    if (/FROM word_definitions/i.test(sql)) {
      if (/cefr_level = ANY/i.test(sql)) {
        return { rows: Object.entries(DEFS).map(([word, d]) => ({ word, cefr_level: d.cefrLevel })) };
      }
      if (/definitions/i.test(sql)) {
        const words: string[] = params[0];
        return {
          rows: words
            .filter((w) => (DEFS as any)[w])
            .map((w) => ({ word: w, cefr_level: (DEFS as any)[w].cefrLevel, cefr_suggested: (DEFS as any)[w].cefrSuggested, definitions: [{ pos: 'verb', meaning_en: w, meaning_vi: (DEFS as any)[w].gloss }] })),
        };
      }
      if (/word = ANY/i.test(sql)) {
        const words: string[] = params[0];
        return { rows: words.filter((w) => (DEFS as any)[w]).map((w) => ({ word: w })) };
      }
    }
    if (/FROM word_forms/i.test(sql)) return { rows: [] };
    if (/COUNT\(\*\)/i.test(sql) && /FROM article_quizzes/i.test(sql)) {
      return { rows: [{ n: fake.dailyCount ?? fake.quizzes.length }] };
    }
    if (/INSERT INTO article_quizzes/i.test(sql)) {
      const row: FakeQuiz = {
        id: params[0],
        profile_id: params[1],
        article_id: params[2],
        attempt_id: params[3],
        source: params[4],
        provider: params[5],
        model: params[6],
        prompt_version: params[7],
        llm_calls: params[8],
        questions: JSON.parse(params[9]),
        answers: {},
        status: 'active',
        score: null,
        wrong_words: [],
        created_at: new Date().toISOString(),
        completed_at: null,
      };
      fake.quizzes.push(row);
      return { rows: [{ ...row }] };
    }
    if (/FROM article_quizzes/i.test(sql) && /WHERE id = \$1/i.test(sql)) {
      const row = fake.quizzes.find((q) => q.id === params[0] && q.profile_id === params[1] && q.article_id === params[2]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (/UPDATE article_quizzes SET answers = '\{\}'/i.test(sql)) {
      const row = fake.quizzes.find((q) => q.id === params[0]);
      if (row) {
        row.answers = {};
        row.score = null;
        row.completed_at = null;
        row.status = 'active';
      }
      return { rows: row ? [{ ...row }] : [] };
    }
    if (/UPDATE article_quizzes SET answers/i.test(sql)) {
      const row = fake.quizzes.find((q) => q.id === params[0]);
      if (row) {
        row.answers = JSON.parse(params[1]);
        row.wrong_words = JSON.parse(params[2]);
        if (params.length >= 4) {
          row.score = params[3];
          row.status = 'completed';
          row.completed_at = new Date().toISOString();
        }
      }
      return { rows: [] };
    }
    if (/UPDATE article_quizzes SET status = 'completed'/i.test(sql)) {
      const row = fake.quizzes.find((q) => q.id === params[0]);
      if (row) {
        row.status = 'completed';
        row.completed_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (/FROM article_quizzes/i.test(sql)) {
      let rows = fake.quizzes.filter((q) => q.profile_id === params[0] && q.article_id === params[1]);
      if (params.length >= 3) rows = rows.filter((q) => q.status === params[2]);
      rows = [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      return { rows: rows.slice(0, 1).map((r) => ({ ...r })) };
    }
    if (/FROM user_vocabularies/i.test(sql)) {
      const card = fake.cards.get(params[1]);
      return { rows: card ? [{ learning_state: card.learning_state }] : [] };
    }
    if (/INSERT INTO user_vocabularies/i.test(sql)) {
      const existing = fake.cards.get(params[2]);
      if (existing) existing.encounter_count += 1;
      else fake.cards.set(params[2], { learning_state: 'NEW', source: 'quiz', encounter_count: 1 });
      return { rows: [] };
    }
    return { rows: [] };
  };
  vi.mocked(pool.query).mockImplementation(handler as never);
  vi.mocked(pool.connect).mockImplementation((async () => ({
    query: handler,
    release: vi.fn(),
  })) as never);
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  _setQuizChatClientFactory(null);
  vi.restoreAllMocks();
});

// ─── 1. Chọn khe ────────────────────────────────────────────────

describe('buildSlots — chọn khe bằng luật (§3)', () => {
  it('từ gõ sai hạng 1 thắng: simmer là khe nghĩa đầu tiên', () => {
    const slots = buildSlots(fixtureInputs());
    const meaning = slots.filter((s) => s.type === 'meaning');
    expect(meaning.length).toBeGreaterThan(0);
    expect(meaning[0].focusWord).toBe('simmer');
    expect(meaning[0].correctMeaning).toBe('sôi liu riu');
  });

  it('bài toàn từ dễ → khe nghĩa rỗng, dồn cloze (tối đa 4 cloze + 1 truefalse)', () => {
    const easyDefs = new Map(
      Object.entries(DEFS).map(([w, d]) => [w, { ...d, cefrLevel: 'A1', cefrSuggested: false }])
    );
    const slots = buildSlots(fixtureInputs({ wrongHeadwords: new Set(), lookedUpWords: new Set(), defs: easyDefs }));
    expect(slots.filter((s) => s.type === 'meaning')).toHaveLength(0);
    expect(slots.filter((s) => s.type === 'cloze').length).toBeLessThanOrEqual(4);
    expect(slots.length).toBeGreaterThanOrEqual(3);
  });

  it('B9b: segment có bản dịch fallback tiếng Anh không được làm câu hỏi nghĩa', () => {
    // Segment 0 chứa simmer (hạng 1, gloss B2) nhưng "bản dịch"
    // của nó là nguyên văn tiếng Anh đổi hoa thường/khoảng trắng
    // (fallback) → khe nghĩa phải bỏ qua segment này hoàn toàn.
    const segments = SEGMENTS.map((s, i) =>
      i === 0 ? { ...s, translation: `  ${s.text.toUpperCase()}  ` } : s
    );
    const slots = buildSlots(fixtureInputs({ segments }));
    const meaning = slots.filter((s) => s.type === 'meaning');
    expect(meaning.length).toBeGreaterThan(0);
    expect(meaning.every((s) => s.segmentIndex !== 0)).toBe(true);
    expect(meaning.every((s) => s.focusWord !== 'simmer')).toBe(true);
    // Các dạng khác vẫn được dùng segment fallback (chỉ nghĩa bị loại).
    expect(slots.length).toBeGreaterThanOrEqual(3);
  });

  it('B9b: hasRealTranslation — fallback/rỗng là false, dịch thật là true', () => {
    expect(hasRealTranslation({ text: 'Hello world today.', translation: 'hello   world today.' })).toBe(false);
    expect(hasRealTranslation({ text: 'Hello world today.', translation: '' })).toBe(false);
    expect(hasRealTranslation({ text: 'Hello world today.', translation: null })).toBe(false);
    expect(hasRealTranslation({ text: 'Hello world today.', translation: 'Xin chào thế giới hôm nay.' })).toBe(true);
  });

  it('bộ 5 chuẩn: 2 nghĩa + 2 cloze + 1 đúng/sai, segmentIndex theo vị trí bài', () => {
    const slots = buildSlots(fixtureInputs());
    expect(slots).toHaveLength(5);
    expect(slots.filter((s) => s.type === 'meaning')).toHaveLength(2);
    expect(slots.filter((s) => s.type === 'cloze')).toHaveLength(2);
    expect(slots.filter((s) => s.type === 'truefalse')).toHaveLength(1);
    for (const s of slots) {
      expect(SEGMENTS[s.segmentIndex].text).toBe(s.segmentText);
    }
  });
});

// ─── 2. Bộ cơ học ───────────────────────────────────────────────

describe('buildMechanicalQuestions — cloze cơ học (§4.7)', () => {
  it('stem thay đúng một từ, options chứa từ đích đúng một lần, explanation chứa translation thật', () => {
    const questions = buildMechanicalQuestions(fixtureInputs(), new Map());
    expect(questions).not.toBeNull();
    expect(questions!).toHaveLength(5);
    for (const q of questions!) {
      expect(q.type).toBe('cloze');
      expect((q.stem.match(/___/g) ?? []).length).toBe(1);
      expect(q.stem.replace('___', q.focusWord!)).toBe(q.segmentText);
      expect(q.options.filter((o) => o === q.focusWord)).toHaveLength(1);
      expect(q.options[q.correctIndex]).toBe(q.focusWord);
      expect(q.explanation).toContain(q.translation);
    }
  });
});

// ─── 3. Validate AI ─────────────────────────────────────────────

describe('validateAiQuestions — server là trọng tài cuối (§4.6)', () => {
  const validRaw = [
    { slot: 0, stem: 'Trong câu trên, "simmer" nghĩa là gì?', options: ['nấu nhanh', 'sôi liu riu', 'đông lạnh', 'cắt nhỏ'], correctIndex: 0, explanation: 'Vì câu nói về nồi súp.' },
    { slot: 1, stem: 'The river flows WRONG into the valley.', options: ['quickly', 'gradually', 'loudly', 'brightly'], correctIndex: 0, explanation: '' },
    { slot: 2, stem: 'The ancient castle stood silently above the village.', options: ['True', 'False'], correctIndex: 0, explanation: 'Đúng với câu gốc.' },
  ];

  it('correctIndex model sai → server chốt lại theo gloss/từ đích', () => {
    const { questions, dropped } = validateAiQuestions(PROMPT_SLOTS, validRaw);
    expect(dropped).toHaveLength(0);
    expect(questions).toHaveLength(3);
    expect(questions[0].options[questions[0].correctIndex]).toBe('sôi liu riu');
    expect(questions[1].options[questions[1].correctIndex]).toBe('gradually');
    // Stem cloze do server tự dựng, không dùng bản model viết sai.
    expect(questions[1].stem).toBe('The river flows ___ into the valley.');
  });

  it('nhiễu trùng gloss → khe rớt', () => {
    const raw = [{ slot: 0, stem: 'Nghĩa là gì?', options: ['sôi liu riu', 'sôi liu riu', 'đông lạnh', 'cắt nhỏ'], correctIndex: 0, explanation: 'x' }];
    const { questions, dropped } = validateAiQuestions(PROMPT_SLOTS, raw);
    expect(questions).toHaveLength(0);
    expect(dropped.join(' ')).toContain('slot 0');
  });

  it('statement đúng/sai lạc đề (0 token chung) → khe rớt', () => {
    const raw = [{ slot: 2, stem: 'Cats play piano in Paris today.', options: ['True', 'False'], correctIndex: 0, explanation: 'x' }];
    const { questions, dropped } = validateAiQuestions(PROMPT_SLOTS, raw);
    expect(questions).toHaveLength(0);
    expect(dropped.join(' ')).toContain('slot 2');
  });

  it('explanation thiếu → server thay mặc định theo loại', () => {
    const { questions } = validateAiQuestions(PROMPT_SLOTS, validRaw);
    expect(questions[1].explanation).toContain('gradually');
  });
});

// ─── 4. Prompt mock 3 ca ────────────────────────────────────────

describe('generateQuizQuestions — đường AI mock (§4.3)', () => {
  const mechanical: QuizQuestion[] = [
    { type: 'cloze', segmentIndex: 0, segmentText: 'x', translation: 'y', focusWord: 'simmer', stem: 'x ___ y', options: ['simmer', 'a', 'b', 'c'], correctIndex: 0, explanation: 'Câu gốc: x — y' },
  ];
  const goodReply = JSON.stringify({
    questions: [
      { slot: 0, stem: 'Nghĩa là gì?', options: ['nấu nhanh', 'sôi liu riu', 'đông lạnh', 'cắt nhỏ'], correctIndex: 3, explanation: 'Vì nồi súp.' },
      { slot: 1, stem: 'The river flows ___ into the valley.', options: ['quickly', 'gradually', 'loudly', 'brightly'], correctIndex: 3, explanation: 'Từ trong câu gốc.' },
      { slot: 2, stem: 'The ancient castle stood silently above the village.', options: ['True', 'False'], correctIndex: 0, explanation: 'Đúng với câu gốc.' },
    ],
  });

  it('happy: JSON đúng hợp đồng → source ai, llm_calls = 1', async () => {
    _setQuizChatClientFactory(() => mockQuizClient([goodReply]));
    const out = await generateQuizQuestions(PROMPT_SLOTS, () => mechanical);
    expect(out.source).toBe('ai');
    expect(out.llmCalls).toBe(1);
    expect(out.questions).toHaveLength(3);
    expect(out.promptVersion).toBe('quiz-v1');
  });

  it('edge: JSON bọc fences + khe nghĩa thiếu gloss lần 1 → gọi lại sửa đúng, llm_calls = 2', async () => {
    const badFirst = '```json\n' + JSON.stringify({
      questions: [
        { slot: 0, stem: 'Nghĩa là gì?', options: ['nấu nhanh', 'hầm chậm', 'đông lạnh', 'cắt nhỏ'], correctIndex: 1, explanation: 'Sai gloss.' },
        { slot: 1, stem: 'The river flows ___ into the valley.', options: ['quickly', 'gradually', 'loudly', 'brightly'], correctIndex: 1, explanation: 'Từ trong câu gốc.' },
        { slot: 2, stem: 'The ancient castle stood silently above the village.', options: ['True', 'False'], correctIndex: 0, explanation: 'Đúng với câu gốc.' },
      ],
    }) + '\n```';
    _setQuizChatClientFactory(() => mockQuizClient([badFirst, goodReply]));
    const out = await generateQuizQuestions(PROMPT_SLOTS, () => mechanical);
    expect(out.source).toBe('ai');
    expect(out.llmCalls).toBe(2);
    expect(out.questions).toHaveLength(3);
  });

  it('failure: cả 2 lần trả văn bản tự do → bộ cơ học, llm_calls = 2, không ném lỗi', async () => {
    _setQuizChatClientFactory(() => mockQuizClient(['Tôi không hiểu câu hỏi này.', 'Xin lỗi, thử lại sau.']));
    const out = await generateQuizQuestions(PROMPT_SLOTS, () => mechanical);
    expect(out.source).toBe('mechanical');
    expect(out.llmCalls).toBe(2);
    expect(out.questions).toEqual(mechanical);
  });
});

// ─── 5. Sinh + trả lời qua DB giả ───────────────────────────────

describe('generateQuiz / answerQuiz qua DB giả', () => {
  it('AI hỏng → bộ cơ học 201; sinh lại không force → 200 cached, không gọi LLM thêm', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const failing = mockQuizClient([new Error('quota')]);
    _setQuizChatClientFactory(() => failing);
    const first = await generateQuiz(PROFILE, ARTICLE, false);
    expect(first.status).toBe(201);
    expect((first.body.quiz as any).source).toBe('mechanical');
    expect((first.body.quiz as any).questions).toHaveLength(5);
    const callsAfterFirst = failing.chat.completions.create.mock.calls.length;
    expect(callsAfterFirst).toBe(2);
    const second = await generateQuiz(PROFILE, ARTICLE, false);
    expect(second.status).toBe(200);
    expect(second.body.cached).toBe(true);
    expect(failing.chat.completions.create.mock.calls.length).toBe(callsAfterFirst);
  });

  it('bài 4 segment → bộ cơ học không đủ (null) — đường sinh chuyển thành 422 ở tầng service', () => {
    const inputs = fixtureInputs({ segments: SEGMENTS.slice(0, 4) });
    expect(buildSlots(inputs).length).toBeLessThanOrEqual(4);
    expect(buildMechanicalQuestions(inputs, new Map())).toBeNull();
  });

  it('bài 4 segment qua generateQuiz → 422 QUIZ_NOT_ENOUGH_CONTENT', async () => {
    const fake = freshFake();
    // DB giả rút gọn: segments chỉ 4 dòng đầu; các nhánh còn lại
    // dùng chung handler của installFakeDb qua việc ghi đè nhánh
    // segments sau khi cài.
    installFakeDb(fake);
    const baseQuery = vi.mocked(pool.query).getMockImplementation()!;
    vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
      const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
      if (/FROM segments/i.test(sql)) {
        return { rows: SEGMENTS.slice(0, 4).map((s) => ({ text: s.text, translation: s.translation })) };
      }
      return baseQuery(sqlRaw, params);
    }) as never);
    const baseConnect = vi.mocked(pool.connect).getMockImplementation()!;
    vi.mocked(pool.connect).mockImplementation((async () => {
      const client: any = await baseConnect();
      const baseClientQuery = client.query;
      return {
        ...client,
        query: async (sqlRaw: string, params: any[] = []) => {
          const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
          if (/FROM segments/i.test(sql)) {
            return { rows: SEGMENTS.slice(0, 4).map((s) => ({ text: s.text, translation: s.translation })) };
          }
          return baseClientQuery(sqlRaw, params);
        },
      };
    }) as never);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const out = await generateQuiz(PROFILE, ARTICLE, false);
    expect(out.status).toBe(422);
    expect(out.body.error.code).toBe('QUIZ_NOT_ENOUGH_CONTENT');
    // B9b: thông điệp nói thẳng "bài quá ngắn để tạo quiz" để FE
    // hiển thị nguyên văn, thay vì lỗi câm/500 khó hiểu.
    expect(out.body.error.message).toContain('Bài quá ngắn để tạo quiz');
  });

  it('chấm đúng/sai khớp đáp án lưu; trả lời lại → 409', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    const quizId = (gen.body.quiz as any).id as string;
    const stored = fake.quizzes.find((q) => q.id === quizId)!;
    const q0 = stored.questions[0];
    const wrongChoice = (q0.correctIndex + 1) % q0.options.length;
    const ans = await answerQuiz(PROFILE, ARTICLE, quizId, 0, wrongChoice);
    expect(ans.status).toBe(200);
    expect(ans.body.correct).toBe(false);
    expect(ans.body.correctIndex).toBe(q0.correctIndex);
    const again = await answerQuiz(PROFILE, ARTICLE, quizId, 0, q0.correctIndex);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_ANSWERED');
  });

  it('sai câu focusWord trong dataset → event origin=quiz + thẻ source quiz; thẻ đã có → giữ source', async () => {
    const fake = freshFake();
    fake.cards.set('simmer', { learning_state: 'NEW', source: 'lookup', encounter_count: 3 });
    fake.events.push({ word: 'simmer', origin: 'lookup', sentence: 'câu cũ', consumed: false });
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    const quizId = (gen.body.quiz as any).id as string;
    const stored = fake.quizzes.find((q) => q.id === quizId)!;
    // Câu 0 của bộ cơ học là segment 0, từ đích simmer (hạng 1).
    expect(stored.questions[0].focusWord).toBe('simmer');
    const wrongChoice = (stored.questions[0].correctIndex + 1) % 4;
    const ans = await answerQuiz(PROFILE, ARTICLE, quizId, 0, wrongChoice);
    expect(ans.body.enqueued).toBe(true);
    expect(ans.body.enqueueReason).toBe('enqueued');
    // Thẻ đã có giữ source 'lookup', encounter tăng.
    expect(fake.cards.get('simmer')!.source).toBe('lookup');
    expect(fake.cards.get('simmer')!.encounter_count).toBe(4);
    // Event pending cũ được gộp: ngữ cảnh mới, origin GIỮ 'lookup'.
    const ev = fake.events.find((e) => e.word === 'simmer')!;
    expect(ev.origin).toBe('lookup');
    expect(ev.sentence).toBe(stored.questions[0].segmentText);
    expect(stored.wrong_words).toContain('simmer');
  });

  it('sai câu focusWord ngoài dataset → không event + enqueued: false', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    const quizId = (gen.body.quiz as any).id as string;
    const stored = fake.quizzes.find((q) => q.id === quizId)!;
    // Tìm câu có từ đích ngoài dataset (segment 4: 'Farmers' đầu
    // câu bị loại diện tên riêng nên từ đích là 'harvest').
    const idx = stored.questions.findIndex((q) => q.focusWord === 'harvest');
    expect(idx).toBeGreaterThanOrEqual(0);
    const q = stored.questions[idx];
    const ans = await answerQuiz(PROFILE, ARTICLE, quizId, idx, (q.correctIndex + 1) % 4);
    expect(ans.body.enqueued).toBe(false);
    expect(ans.body.enqueueReason).toBe('out_of_dataset');
    expect(fake.events.find((e) => e.word === 'harvest')).toBeUndefined();
    expect(fake.cards.has('harvest')).toBe(false);
  });

  it('từ MASTERED → bỏ qua hoàn toàn (enqueued: false, không event)', async () => {
    const fake = freshFake();
    fake.cards.set('gradually', { learning_state: 'MASTERED', source: 'lookup', encounter_count: 9 });
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    const quizId = (gen.body.quiz as any).id as string;
    const stored = fake.quizzes.find((q) => q.id === quizId)!;
    const idx = stored.questions.findIndex((q) => q.focusWord === 'gradually');
    expect(idx).toBeGreaterThanOrEqual(0);
    const q = stored.questions[idx];
    const ans = await answerQuiz(PROFILE, ARTICLE, quizId, idx, (q.correctIndex + 1) % 4);
    expect(ans.body.enqueued).toBe(false);
    expect(ans.body.enqueueReason).toBe('mastered');
    expect(fake.events.find((e) => e.word === 'gradually')).toBeUndefined();
  });

  it('sai câu đúng/sai (không có từ đích) → enqueueReason no_focus_word', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    // Reply khớp đúng 5 khe của fixture: 0 nghĩa simmer, 1 nghĩa
    // gradually, 2 cloze diligently, 3 cloze harvest, 4 đúng/sai.
    const reply = JSON.stringify({
      questions: [
        { slot: 0, stem: 'Nghĩa là gì?', options: ['nấu nhanh', 'sôi liu riu', 'đông lạnh', 'cắt nhỏ'], correctIndex: 1, explanation: 'Vì nồi súp.' },
        { slot: 1, stem: 'Nghĩa là gì?', options: ['dần dần', 'nhanh chóng', 'ồn ào', 'sáng chói'], correctIndex: 0, explanation: 'Từ trong câu gốc.' },
        { slot: 2, stem: 'She practiced piano ___ before the concert.', options: ['diligently', 'quickly', 'loudly', 'brightly'], correctIndex: 0, explanation: 'Từ trong câu gốc.' },
        { slot: 3, stem: 'Farmers ___ wheat slowly during autumn season.', options: ['harvest', 'plant', 'water', 'paint'], correctIndex: 0, explanation: 'Từ trong câu gốc.' },
        { slot: 4, stem: 'The ancient castle stood above the small village.', options: ['True', 'False'], correctIndex: 0, explanation: 'Đúng với câu gốc.' },
      ],
    });
    _setQuizChatClientFactory(() => mockQuizClient([reply]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    expect(gen.status).toBe(201);
    const quizId = (gen.body.quiz as any).id as string;
    const stored = fake.quizzes.find((q) => q.id === quizId)!;
    expect(stored.questions[4].type).toBe('truefalse');
    const ans = await answerQuiz(PROFILE, ARTICLE, quizId, 4, 1);
    expect(ans.body.correct).toBe(false);
    expect(ans.body.enqueued).toBe(false);
    expect(ans.body.enqueueReason).toBe('no_focus_word');
  });

  it('câu đúng → enqueued false, enqueueReason mặc định no_focus_word (không có ý nghĩa ôn)', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    const quizId = (gen.body.quiz as any).id as string;
    const stored = fake.quizzes.find((q) => q.id === quizId)!;
    const ans = await answerQuiz(PROFILE, ARTICLE, quizId, 0, stored.questions[0].correctIndex);
    expect(ans.body.correct).toBe(true);
    expect(ans.body.enqueued).toBe(false);
    expect(ans.body.enqueueReason).toBe('no_focus_word');
  });

  it('envelope: POST sinh và restart đều bọc { quiz } (sinh cộng cờ cached)', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    expect(gen.body).toHaveProperty('quiz');
    expect(gen.body.cached).toBe(false);
    expect(gen.body.quiz).toHaveProperty('questions');
    const quizId = (gen.body.quiz as any).id as string;
    const restarted = await restartQuiz(PROFILE, ARTICLE, quizId);
    expect(restarted.body).toHaveProperty('quiz');
    expect(restarted.body).not.toHaveProperty('cached');
  });

  it('restart reset answers về active, câu chưa trả lời lại không lộ đáp án', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    const quizId = (gen.body.quiz as any).id as string;
    const stored = fake.quizzes.find((q) => q.id === quizId)!;
    await answerQuiz(PROFILE, ARTICLE, quizId, 0, stored.questions[0].correctIndex);
    const restarted = await restartQuiz(PROFILE, ARTICLE, quizId);
    expect(restarted.status).toBe(200);
    const pub = restarted.body.quiz as any;
    expect(pub.status).toBe('active');
    expect(pub.answeredCount).toBe(0);
    expect(pub.questions[0]).not.toHaveProperty('correctIndex');
    expect(pub.questions[0]).not.toHaveProperty('explanation');
  });

  it('câu chưa trả lời trong public view không chứa correctIndex/explanation', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const gen = await generateQuiz(PROFILE, ARTICLE, false);
    const pub = gen.body.quiz as any;
    for (const q of pub.questions) {
      expect(q).not.toHaveProperty('correctIndex');
      expect(q).not.toHaveProperty('explanation');
    }
  });

  // B11 (Đợt 3, mục 3.4) — THAY THẾ hành vi cũ: trước đợt này ca
  // này kỳ vọng 429 QUIZ_DAILY_LIMIT (hành vi đã kiểm chứng live
  // bằng tài khoản exp-quizcap). Hợp đồng mới: hết trần AI → rơi
  // êm về bộ cơ học có nhãn, KHÔNG 429, KHÔNG gọi LLM.
  it('B11: vượt trần 5 bộ AI/ngày → 200 bộ cơ học có cờ dailyLimitReached, không gọi LLM, không 429', async () => {
    const fake = freshFake();
    fake.dailyCount = 5;
    installFakeDb(fake);
    const client = mockQuizClient([new Error('không được gọi khi đã hết trần')]);
    _setQuizChatClientFactory(() => client);
    const out = await generateQuiz(PROFILE, ARTICLE, false);
    expect(out.status).toBe(200);
    expect(out.body.error).toBeUndefined();
    expect(out.body.dailyLimitReached).toBe(true);
    expect((out.body.quiz as any).source).toBe('mechanical');
    expect((out.body.quiz as any).dailyLimitReached).toBe(true);
    expect((out.body.quiz as any).questions).toHaveLength(5);
    // Bộ cơ học được lưu như bộ thường để chấm/ôn chạy tiếp, và
    // không tốn lời gọi LLM nào.
    expect(fake.quizzes).toHaveLength(1);
    expect(fake.quizzes[0].source).toBe('mechanical');
    expect(client.chat.completions.create.mock.calls.length).toBe(0);
  });

  it('B11: bộ cơ học khi hết trần không khoá các lần sinh sau (vẫn 200 cơ học, không 429)', async () => {
    const fake = freshFake();
    fake.dailyCount = 5;
    installFakeDb(fake);
    _setQuizChatClientFactory(() => mockQuizClient([new Error('quota')]));
    const first = await generateQuiz(PROFILE, ARTICLE, false);
    expect(first.status).toBe(200);
    const second = await generateQuiz(PROFILE, ARTICLE, true);
    expect(second.status).toBe(200);
    expect((second.body.quiz as any).source).toBe('mechanical');
    expect(second.body.dailyLimitReached).toBe(true);
  });
});

// ─── 6. Migration 027 ───────────────────────────────────────────

describe('migration 027 — article_quizzes + origin + item_kind quiz', () => {
  it('runner phát hành SQL của 027 sau SQL của 026', async () => {
    const { runMigrations } = await import('../../db/migrate');
    await runMigrations();
    const queries = vi.mocked(pool.query).mock.calls.map((c) => String(c[0]));
    const idx026 = queries.findIndex((q) => q.includes('article_difficulty'));
    const idx027 = queries.findIndex((q) => q.includes('article_quizzes'));
    expect(idx026).toBeGreaterThanOrEqual(0);
    expect(idx027).toBeGreaterThan(idx026);
    const sql027 = queries[idx027];
    expect(sql027).toContain('uq_article_quizzes_one_active');
    expect(sql027).toContain('vocab_lookup_events_origin_check');
    expect(sql027).toContain("'quiz'");
  });
});
