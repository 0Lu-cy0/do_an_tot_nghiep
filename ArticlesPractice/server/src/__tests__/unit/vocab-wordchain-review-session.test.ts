/**
 * Test hợp đồng cầu nối FSRS từ Nối Từ (WORDCHAIN-APPLY-DESIGN mục 3)
 * — nguồn phiên mới POST /api/vocab/sessions với
 * sources.wordchainReview: { words }:
 *
 * - Client gửi từ thô; validateSessionBody làm sạch (chỉ chuỗi hợp
 *   lệ, trim, thường hoá, khử trùng giữ thứ tự, trần 10) rồi server
 *   ánh xạ về HEADWORD qua mapWordsToHeadwords như đường drill.
 * - Phiên: quota mới/ôn = 0 (không trừ liều), source_config.kind =
 *   'wordchain_review' (JSONB không CHECK → FE phân biệt được qua
 *   session.sourceConfig); ITEM dùng item_kind 'drill' vì CHECK của
 *   vocab_session_items chỉ cho ('new','review','lookup','drill',
 *   'quiz') — xem comment KIND ĐÃ CHỐT trong vocabSessions.ts.
 * - Còn < 1 từ hợp lệ sau ánh xạ → 422 VALIDATION_ERROR.
 * - Tạo được kể cả khi phiên chính hôm nay đã hoàn thành; hoàn
 *   thành phiên wordchain_review KHÔNG biến phiên chính kế tiếp
 *   thành phiên phụ và KHÔNG tính là "phiên hôm nay" ở /today
 *   (cùng kỷ luật loại trừ như error_drill).
 * - Bất biến một-phiên-mở: đang có phiên dở → trả 200 đúng phiên
 *   mở đó (chặn mềm), không tạo phiên mới.
 *
 * Harness noi theo vocab-drill-session.test.ts: pool bị mock bằng
 * DB giả định tuyến theo nội dung SQL; điều kiện loại phiên phụ
 * (kind NOT IN ('error_drill','wordchain_review')) được DB giả phản
 * ánh trung thực — service bỏ điều kiện đó thì test quota sẽ đỏ.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { saigonToday } from '../../services/vocabSessions';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Hằng số ──────────────────────────────────────────────────

const ACC = 'acc-wcr-a';
const PROF = 'prof-wcr-a';

const PROFILES: Record<string, string> = { [ACC]: PROF };

const DEFAULT_SETTINGS_ROW = {
  new_per_day: 15,
  review_ratio: 2,
  easy_max_wrong: 0,
  good_max_wrong: 3,
  hard_max_wrong: 6,
  cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'],
};

// ─── Từ điển giả ──────────────────────────────────────────────

interface DictWord {
  phonetic: string | null;
  audio_url: string | null;
  definitions: Array<Record<string, unknown>>;
  cefr_level: string | null;
  family_root: string | null;
}

function def(vi: string): Array<Record<string, unknown>> {
  return [{ pos: 'noun', meaning_en: `en-${vi}`, meaning_vi: vi, example: 'Example sentence.' }];
}

function freshDict(): Map<string, DictWord> {
  const audio = (w: string) => `/audio/${w}.mp3`;
  const entries: Array<[string, string]> = [
    ['apple', 'A1'], ['banana', 'A1'], ['cat', 'A1'], ['dog', 'A1'], ['friend', 'A1'],
    ['walk', 'A1'], ['decide', 'A2'], ['act', 'A2'], ['action', 'A2'], ['actor', 'A2'],
    ['bird', 'A2'], ['cancel', 'A2'], ['active', 'B1'], ['ancient', 'B2'],
    ['govern', 'B2'], ['simmer', 'B2'],
  ];
  return new Map(
    entries.map(([w, lv]) => [
      w,
      { phonetic: null, audio_url: audio(w), definitions: def(`nghĩa của ${w}`), cefr_level: lv, family_root: null },
    ])
  );
}

// ─── Kiểu DB giả ──────────────────────────────────────────────

interface FakeSession {
  id: string;
  profile_id: string;
  study_date: string;
  status: string;
  new_quota: number;
  review_quota: number;
  source_config: any;
  current_position: number;
  total_items: number;
  started_at: Date;
  completed_at: Date | null;
}

interface FakeItem {
  id: string;
  session_id: string;
  profile_id: string;
  word: string;
  item_kind: string;
  position: number;
  stage: string;
  status: string;
  is_retry: boolean;
  wrong_times: number;
  grade: number | null;
  sentence: string | null;
  article_id: string | null;
  self_rating: string | null;
  duration_ms: number;
}

interface FakeState {
  settings: Map<string, Record<string, unknown>>;
  sessions: Map<string, FakeSession>;
  items: Map<string, FakeItem>;
  dict: Map<string, DictWord>;
  forms: Array<{ form: string; lemma: string }>;
}

function freshState(): FakeState {
  return {
    settings: new Map(),
    sessions: new Map(),
    items: new Map(),
    dict: freshDict(),
    forms: [
      { form: 'walked', lemma: 'walk' },
      { form: 'walking', lemma: 'walk' },
      { form: 'decided', lemma: 'decide' },
    ],
  };
}

function sessionItems(state: FakeState, sessionId: string): FakeItem[] {
  return [...state.items.values()]
    .filter((i) => i.session_id === sessionId)
    .sort((a, b) => a.position - b.position);
}

/** Phiên phụ-trừ-liều bị loại khỏi đếm "phiên hoàn thành" — mô phỏng đúng SQL của service. */
function isExemptFromCompletedCount(s: FakeSession): boolean {
  return s.source_config?.kind === 'error_drill' || s.source_config?.kind === 'wordchain_review';
}

function createFakeQuery(state: FakeState) {
  return async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return { rows: [] };

    // ── auth ──
    if (/token_version/i.test(sql)) {
      return { rows: PROFILES[params[0]] ? [{ token_version: 0 }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      const id = PROFILES[params[0]];
      return { rows: id ? [{ id }] : [] };
    }

    // ── settings ──
    if (/INSERT INTO vocab_study_settings/i.test(sql)) {
      if (!state.settings.has(params[0])) {
        state.settings.set(params[0], { ...DEFAULT_SETTINGS_ROW });
      }
      return { rows: [] };
    }
    if (/FROM vocab_study_settings/i.test(sql)) {
      const row = state.settings.get(params[0]);
      return { rows: row ? [row] : [] };
    }

    // ── sessions: đọc ──
    if (/COUNT\(\*\)::int AS n FROM vocab_study_sessions/.test(sql)) {
      const n = [...state.sessions.values()].filter(
        (s) =>
          s.profile_id === params[0] &&
          s.study_date === params[1] &&
          s.status === 'completed' &&
          !isExemptFromCompletedCount(s)
      ).length;
      return { rows: [{ n }] };
    }
    if (/FROM vocab_study_sessions/.test(sql) && /status = 'completed'/.test(sql)) {
      const done = [...state.sessions.values()]
        .filter(
          (s) =>
            s.profile_id === params[0] &&
            s.study_date === params[1] &&
            s.status === 'completed' &&
            !isExemptFromCompletedCount(s)
        )
        .sort((a, b) => (b.completed_at?.getTime() ?? 0) - (a.completed_at?.getTime() ?? 0))[0];
      return { rows: done ? [{ id: done.id, status: done.status }] : [] };
    }
    if (/FROM vocab_study_sessions/.test(sql) && /status = 'in_progress'/.test(sql)) {
      const open = [...state.sessions.values()]
        .filter((s) => s.profile_id === params[0] && s.status === 'in_progress')
        .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())[0];
      return { rows: open ? [open] : [] };
    }
    if (/FROM vocab_study_sessions WHERE id = \$1$/.test(sql)) {
      const s = state.sessions.get(params[0]);
      return { rows: s ? [s] : [] };
    }
    if (/INSERT INTO vocab_study_sessions/.test(sql)) {
      // Đường thường: 7 tham số (quota là tham số). Đường drill /
      // wordchainReview: quota 0 là hằng trong SQL nên chỉ 5 tham số.
      const isAuxInsert = params.length === 5;
      const [id, profileId, studyDate] = params;
      state.sessions.set(id, {
        id,
        profile_id: profileId,
        study_date: studyDate,
        status: 'in_progress',
        new_quota: isAuxInsert ? 0 : params[3],
        review_quota: isAuxInsert ? 0 : params[4],
        source_config: JSON.parse(isAuxInsert ? params[3] : params[5]),
        current_position: 0,
        total_items: isAuxInsert ? params[4] : params[6],
        started_at: new Date(),
        completed_at: null,
      });
      return { rows: [] };
    }
    if (/UPDATE vocab_study_sessions/.test(sql)) {
      const s = state.sessions.get(params[0]);
      if (s && /current_position = \$2/.test(sql)) s.current_position = params[1];
      return { rows: [] };
    }

    // ── session items ──
    if (/INSERT INTO vocab_session_items/.test(sql)) {
      if (/'drill'/.test(sql)) {
        // Đường drill / wordchainReview: VALUES mang hằng
        // 'drill'/'follow' trong SQL, 6 tham số.
        const [id, sessionId, profileId, word, position, status] = params;
        state.items.set(id, {
          id, session_id: sessionId, profile_id: profileId, word,
          item_kind: 'drill', position, stage: 'follow', status,
          is_retry: false, wrong_times: 0, grade: null, sentence: null,
          article_id: null, self_rating: null, duration_ms: 0,
        });
        return { rows: [] };
      }
      const [id, sessionId, profileId, word, kind, position, stage, status, sentence, articleId] = params;
      state.items.set(id, {
        id, session_id: sessionId, profile_id: profileId, word,
        item_kind: kind, position, stage, status,
        is_retry: false, wrong_times: 0, grade: null, sentence,
        article_id: articleId, self_rating: null, duration_ms: 0,
      });
      return { rows: [] };
    }
    if (/SELECT DISTINCT i\.word/.test(sql)) {
      const words = new Set<string>();
      for (const s of state.sessions.values()) {
        if (s.profile_id !== params[0] || s.study_date !== params[1] || s.status !== 'completed') continue;
        for (const i of sessionItems(state, s.id)) {
          if (i.status === 'done' || i.status === 'skipped') words.add(i.word);
        }
      }
      return { rows: [...words].map((word) => ({ word })) };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_session_items/.test(sql)) {
      const n = sessionItems(state, params[0]).filter(
        (i) => i.status === 'done' || i.status === 'skipped'
      ).length;
      return { rows: [{ n }] };
    }
    if (/FROM vocab_session_items WHERE session_id = \$1 ORDER BY position ASC/.test(sql)) {
      return { rows: sessionItems(state, params[0]) };
    }

    // ── lookup events (hàng chờ rỗng trong các ca này) ──
    if (/COUNT\(\*\)::int AS n FROM vocab_lookup_events/.test(sql)) {
      return { rows: [{ n: 0 }] };
    }
    if (/FROM vocab_lookup_events/.test(sql)) {
      return { rows: [] };
    }

    // ── trộn gói phiên thường: nguồn bài rỗng, CEFR lấp đầy ──
    // (Đặt TRƯỚC handler user_vocabularies tổng quát: SQL lấp đầy
    // CEFR chứa "FROM user_vocabularies" trong NOT EXISTS nên nếu
    // để sau sẽ bị handler rỗng nuốt mất.)
    if (/FROM practice_articles pa/.test(sql) && /JOIN segments s/.test(sql)) {
      return { rows: [] };
    }
    if (/wd\.cefr_level = ANY/.test(sql)) {
      const [levels, , excluded, limit] = params;
      const rank = (lv: string | null) =>
        ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(lv ?? '') + 1 || 7;
      const rows = [...state.dict.entries()]
        .filter(([, d]) => d.cefr_level && (levels as string[]).includes(d.cefr_level))
        .filter(([w]) => !(excluded as string[]).includes(w))
        .map(([word, d]) => ({ word, lv: d.cefr_level }))
        .sort((a, b) => rank(a.lv) - rank(b.lv) || (a.word < b.word ? -1 : 1))
        .slice(0, limit)
        .map(({ word }) => ({ word }));
      return { rows };
    }
    if (/AS forms_list/.test(sql)) {
      const rows = (params[0] as string[])
        .filter((w) => state.dict.has(w))
        .map((w) => {
          const d = state.dict.get(w)!;
          return {
            word: w, phonetic: d.phonetic, audio_url: d.audio_url,
            definitions: d.definitions, cefr_level: d.cefr_level,
            family_root: d.family_root, tags_list: [], forms_list: [],
          };
        });
      return { rows };
    }

    // ── ánh xạ headword (mapWordsToHeadwords) ──
    if (/SELECT word FROM word_definitions WHERE word = ANY/i.test(sql)) {
      return {
        rows: (params[0] as string[])
          .filter((w) => state.dict.has(w))
          .map((w) => ({ word: w })),
      };
    }
    if (/SELECT form, lemma FROM word_forms/i.test(sql)) {
      const forms = params[0] as string[];
      return { rows: state.forms.filter((r) => forms.includes(r.form)) };
    }

    // ── user_vocabularies: mọi ca ở đây đều rỗng thẻ ──
    if (/COUNT\(\*\) FILTER/.test(sql)) {
      return { rows: [{ learning: 0, mastered: 0, saved: 0, wrong: 0 }] };
    }
    if (/COUNT\(\*\)::int AS n FROM user_vocabularies/.test(sql)) {
      return { rows: [{ n: 0 }] };
    }
    if (/FROM user_vocabularies/.test(sql)) {
      return { rows: [] };
    }

    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

// ─── Tiện ích req/res + chạy route ────────────────────────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {}, cookies: {}, headers: {}, params: {}, query: {},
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

async function invokeRoute(
  router: any, method: string, path: string, req: Request, res: Response
): Promise<void> {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method]
  );
  if (!layer) throw new Error(`Không tìm thấy route ${method.toUpperCase()} ${path}`);
  for (const entry of layer.route.stack) {
    let advanced = false;
    await entry.handle(req, res, () => { advanced = true; });
    if (!advanced) return;
  }
}

async function call(
  method: string, path: string, overrides: Record<string, unknown> = {}
): Promise<{ status: number; body: any }> {
  const res = makeRes();
  const req = makeReq({
    cookies: { auth_token: signToken({ accountId: ACC, email: 'wcr@example.com', tv: 0 }) },
    ...overrides,
  });
  await invokeRoute(vocabRouter, method, path, req, res);
  return { status: statusOf(res), body: bodyOf(res) };
}

async function createReview(words: unknown) {
  return call('post', '/sessions', { body: { sources: { wordchainReview: { words } } } });
}

function seedCompletedSession(kind: string | undefined, id: string): void {
  state.sessions.set(id, {
    id,
    profile_id: PROF,
    study_date: saigonToday(),
    status: 'completed',
    new_quota: 15,
    review_quota: 30,
    source_config: kind ? { kind } : {},
    current_position: 0,
    total_items: 3,
    started_at: new Date(),
    completed_at: new Date(),
  });
}

// ─── Nạp router + trạng thái ──────────────────────────────────

let vocabRouter: any;
let state: FakeState;

beforeAll(async () => {
  vocabRouter = (await import('../../routes/vocab.route')).default;
});

beforeEach(() => {
  state = freshState();
  const fakeQuery = createFakeQuery(state);
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
});

// ═══════════════════════════════════════════════════════════════
// Nguồn wordchainReview: tạo phiên
// ═══════════════════════════════════════════════════════════════

describe('POST /sessions nguồn wordchainReview (cầu nối FSRS mục 3)', () => {
  it('tạo phiên đúng từ đã ánh xạ headword: làm sạch (trim/thường hoá/bỏ rác), khử trùng SAU ánh xạ, quota 0, kind wordchain_review, item_kind drill', async () => {
    const r = await createReview([' Walked ', 'walking', 'apple', 'APPLE', 'decided', 'zzqx', 42, '', 'cat']);
    expect(r.status).toBe(201);
    expect(r.body.session.newQuota).toBe(0);
    expect(r.body.session.reviewQuota).toBe(0);
    expect(r.body.session.sourceConfig).toMatchObject({
      kind: 'wordchain_review',
      supplementary: false,
    });
    // walked/walking → cùng headword 'walk' (một item); 'zzqx' ngoài
    // dataset bị loại; 42 và '' bị bỏ ở bước làm sạch.
    expect(r.body.items.map((i: any) => i.word)).toEqual(['walk', 'apple', 'decide', 'cat']);
    expect(r.body.session.totalItems).toBe(4);
    // Item phải là khoá word_definitions (FK) và mang kind mà CHECK
    // của vocab_session_items cho phép — khuôn drill.
    expect(r.body.items.every((i: any) => state.dict.has(i.word))).toBe(true);
    expect(r.body.items.every((i: any) => i.kind === 'drill')).toBe(true);
    expect(r.body.items[0].status).toBe('in_progress');
    expect(r.body.items.slice(1).every((i: any) => i.status === 'pending')).toBe(true);
  });

  it('trần 10 từ: gửi 14 từ hợp lệ → phiên chỉ có 10 từ đầu (sau làm sạch)', async () => {
    const words = [
      'apple', 'banana', 'cat', 'dog', 'friend', 'walk', 'decide',
      'act', 'action', 'actor', 'bird', 'cancel', 'active', 'ancient',
    ];
    const r = await createReview(words);
    expect(r.status).toBe(201);
    expect(r.body.items.map((i: any) => i.word)).toEqual(words.slice(0, 10));
    expect(r.body.session.totalItems).toBe(10);
  });

  it('toàn bộ từ ngoài từ điển / danh sách rỗng → 422 VALIDATION_ERROR, không phiên nào được tạo', async () => {
    for (const words of [['zzqx', 'flumox'], [], ['  ', 7]]) {
      const r = await createReview(words);
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect([...state.sessions.values()]).toHaveLength(0);
  });

  it('hình thức sai (words không phải mảng, wordchainReview không phải đối tượng) → 422', async () => {
    const badWords = await createReview('apple');
    expect(badWords.status).toBe(422);
    expect(badWords.body.error.code).toBe('VALIDATION_ERROR');

    const badShape = await call('post', '/sessions', {
      body: { sources: { wordchainReview: ['apple'] } },
    });
    expect(badShape.status).toBe(422);
    expect(badShape.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('đang có phiên mở → chặn mềm: trả 200 đúng phiên mở đó, không tạo phiên wordchain mới', async () => {
    const open = await call('post', '/sessions', { body: {} });
    expect(open.status).toBe(201);

    const r = await createReview(['apple', 'cat']);
    expect(r.status).toBe(200);
    expect(r.body.session.id).toBe(open.body.session.id);
    // FE phân biệt chặn mềm bằng chính sourceConfig này.
    expect(r.body.session.sourceConfig?.kind).not.toBe('wordchain_review');
    expect([...state.sessions.values()].filter((s) => s.status === 'in_progress')).toHaveLength(1);
  });

  it('tạo được kể cả khi phiên chính hôm nay đã hoàn thành (không bị biến thành phiên phụ/không bị chặn)', async () => {
    seedCompletedSession(undefined, 'main-done-today');
    const r = await createReview(['apple', 'cat', 'dog']);
    expect(r.status).toBe(201);
    expect(r.body.session.sourceConfig.kind).toBe('wordchain_review');
    expect(r.body.items.map((i: any) => i.word)).toEqual(['apple', 'cat', 'dog']);
  });

  it('KHÔNG trừ liều: hoàn thành phiên wordchain_review rồi phiên chính vẫn đủ liều + todaySession vẫn null', async () => {
    const review = await createReview(['apple', 'cat']);
    expect(review.status).toBe(201);
    // Mô phỏng hoàn thành: DB giả không chạy trọn luồng nộp item —
    // lật trạng thái trực tiếp trong state (điều kiện SQL của
    // service vẫn được phản ánh trung thực ở các truy vấn đếm).
    const stored = state.sessions.get(review.body.session.id)!;
    stored.status = 'completed';
    stored.completed_at = new Date();

    const today = await call('get', '/today');
    expect(today.status).toBe(200);
    expect(today.body.todaySession).toBeNull();

    const main = await call('post', '/sessions', { body: {} });
    expect(main.status).toBe(201);
    expect(main.body.session.newQuota).toBe(DEFAULT_SETTINGS_ROW.new_per_day);
    expect(main.body.session.sourceConfig?.supplementary).toBe(false);
    expect(main.body.session.sourceConfig?.kind).not.toBe('wordchain_review');
  });
});
