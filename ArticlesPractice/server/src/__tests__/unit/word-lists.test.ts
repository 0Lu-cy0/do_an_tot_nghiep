/**
 * Test hợp đồng MY-DICTIONARY (2026-11-04) — phía server:
 *
 * A. /api/word-lists (routes/wordLists.route + services/wordLists):
 *  - CRUD danh sách: validate tên (rỗng/quá 60/không phải chuỗi
 *    → 422 VALIDATION_ERROR), trần 50/profile → 422 LIST_LIMIT,
 *    không-phải-chủ → 404 ở mọi endpoint con.
 *  - Thêm từ: chuẩn hoá + ánh xạ headword (walked → walk) qua
 *    mapWordsToHeadwords; trùng → 200 { added:false }; từ ngoài
 *    từ điển → 422 WORD_NOT_FOUND.
 *  - GET words: phân trang keyset theo word + thẻ rút gọn
 *    (phonetic/glossVi/cefrLevel/audioUrl/audioGain như browse).
 *  - from-filter: resolve bằng ĐÚNG logic lọc browse (rổ chuẩn,
 *    level, q) — DB giả áp cùng điều kiện từ tham số SQL; khử
 *    trùng; { added, matched, total } đếm đúng; level sai → 422.
 *  - Gỡ từ: có → 200; không có → 404.
 *
 * B. Nguồn phiên sources.wordListId (vocabSessions.createSession,
 * khuôn diagnosisPattern):
 *  - Server tự đọc items của danh sách thuộc profile; quota 0;
 *    source_config kind 'word_list' + source/listId/listName.
 *  - Không phải chủ / không tồn tại / rỗng → 422 VALIDATION_ERROR;
 *    kèm diagnosisPattern → 422; wordListId sai định dạng → 422.
 *  - Ưu tiên chọn 20: đến hạn ôn → chưa học (thứ tự thêm) → còn
 *    lại (thứ tự thêm).
 *  - Bất biến một-phiên-mở: có phiên dở → trả 200 phiên đó.
 *  - Phiên word_list hoàn thành KHÔNG tính "phiên hôm nay"
 *    (getToday.todaySession vẫn null) — không trừ liều như drill.
 *
 * Harness: pool bị mock bằng DB giả có trạng thái, định tuyến
 * theo nội dung SQL (noi theo vocab-drill-session.test.ts +
 * dictionary-browse.test.ts); SQL lạ → throw.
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

const ACC = 'acc-wl-a';
const PROF = 'prof-wl-a';
const ACC2 = 'acc-wl-b';
const PROF2 = 'prof-wl-b';
const PROFILES: Record<string, string> = { [ACC]: PROF, [ACC2]: PROF2 };

const LIST_ID = 'aaaaaaaa-1111-4222-8333-444444444444';
const OTHER_LIST_ID = 'bbbbbbbb-1111-4222-8333-444444444444';
const MISSING_LIST_ID = 'cccccccc-1111-4222-8333-444444444444';

const BOOK_AUDIO =
  'https://upload.wikimedia.org/wikipedia/commons/transcoded/3/3d/En-us-book.ogg/En-us-book.ogg.mp3';

const DEFAULT_SETTINGS_ROW = {
  new_per_day: 15,
  review_ratio: 2,
  easy_max_wrong: 0,
  good_max_wrong: 3,
  hard_max_wrong: 6,
  cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'],
  current_level: null,
  fill_review_enabled: false,
};

// ─── Dữ liệu giả ──────────────────────────────────────────────

interface DictWord {
  phonetic: string | null;
  audio_url: string | null;
  definitions: Array<Record<string, unknown>>;
  cefr_level: string | null;
  cefr_suggested: boolean;
  tags: string[];
}

function def(vi: string): Array<Record<string, unknown>> {
  return [{ pos: 'noun', meaning_en: `en-${vi}`, meaning_vi: vi, example: null }];
}

function freshDict(): Map<string, DictWord> {
  const base = {
    phonetic: null as string | null,
    audio_url: null as string | null,
    cefr_suggested: false,
    tags: [] as string[],
  };
  return new Map<string, DictWord>([
    ['apple', { ...base, phonetic: '/ˈæp.əl/', audio_url: '/audio/apple.mp3', definitions: def('quả táo'), cefr_level: 'A1' }],
    ['banana', { ...base, definitions: def('quả chuối'), cefr_level: 'A1' }],
    ['book', { ...base, phonetic: '/bʊk/', audio_url: BOOK_AUDIO, definitions: def('quyển sách'), cefr_level: 'A1' }],
    ['cat', { ...base, definitions: def('con mèo'), cefr_level: 'A1' }],
    ['dog', { ...base, definitions: def('con chó'), cefr_level: 'A1' }],
    ['walk', { ...base, definitions: def('đi bộ'), cefr_level: 'A1' }],
    ['water', { ...base, definitions: def('nước'), cefr_level: 'A1', tags: ['topic:nature'] }],
    ['ancient', { ...base, definitions: def('cổ xưa'), cefr_level: 'B2' }],
    // Từ cấp ƯỚC LƯỢNG: ngoài rổ chuẩn — browse mặc định giấu,
    // from-filter mặc định cũng phải giấu (đúng logic browse).
    ['zebra', { ...base, definitions: def('ngựa vằn'), cefr_level: 'B1', cefr_suggested: true }],
  ]);
}

interface FakeList {
  id: string;
  profile_id: string;
  name: string;
  created_at: Date;
  updated_at: Date;
  tick: number;
}

interface FakeCard {
  learning_state: string;
  due_at: Date | null;
}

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
  lists: Map<string, FakeList>;
  /** listId → (word → thứ tự thêm) */
  items: Map<string, Map<string, number>>;
  dict: Map<string, DictWord>;
  forms: Array<{ form: string; lemma: string }>;
  cards: Map<string, FakeCard>;
  sessions: Map<string, FakeSession>;
  sessionItems: Map<string, FakeItem>;
  settings: Map<string, Record<string, unknown>>;
  tick: number;
}

let state: FakeState;

function freshState(): FakeState {
  return {
    lists: new Map(),
    items: new Map(),
    dict: freshDict(),
    forms: [
      { form: 'walked', lemma: 'walk' },
      { form: 'walking', lemma: 'walk' },
    ],
    cards: new Map(),
    sessions: new Map(),
    sessionItems: new Map(),
    settings: new Map(),
    tick: 0,
  };
}

function seedList(id: string, profileId: string, name: string, words: string[] = []): void {
  const now = new Date();
  state.lists.set(id, {
    id,
    profile_id: profileId,
    name,
    created_at: now,
    updated_at: now,
    tick: ++state.tick,
  });
  const m = new Map<string, number>();
  words.forEach((w, i) => m.set(w, i + 1));
  state.items.set(id, m);
}

function itemsOf(sessionId: string): FakeItem[] {
  return [...state.sessionItems.values()]
    .filter((i) => i.session_id === sessionId)
    .sort((a, b) => a.position - b.position);
}

/** Áp điều kiện lọc browse từ tham số SQL — mô phỏng buildBrowseFilter. */
function applyBrowseFilter(params: any[]): Array<[string, DictWord]> {
  let level: string | null = null;
  let tag: string | null = null;
  let q: string | null = null;
  for (const p of params) {
    if (typeof p !== 'string') continue;
    if (['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(p)) level = p;
    else if (p.endsWith('%')) q = p.slice(0, -1).replace(/\\(.)/g, '$1');
    else if (!p.includes(' ')) tag = p;
  }
  // includeEstimated không có tham số SQL — suy từ sự vắng mặt của
  // điều kiện rổ chuẩn trong SQL là việc của service; DB giả mặc
  // định theo browse chuẩn (không có tag → áp rổ chuẩn). Các ca
  // test from-filter ở đây không dùng includeEstimated.
  return [...state.dict.entries()].filter(([word, d]) => {
    if (!tag && d.cefr_suggested) return false;
    if (level && d.cefr_level !== level) return false;
    if (tag && !d.tags.includes(tag)) return false;
    if (q && !word.startsWith(q)) return false;
    return true;
  });
}

function createFakeQuery(st: FakeState) {
  return async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return { rows: [], rowCount: 0 };

    // ── auth ──
    if (/token_version/i.test(sql)) {
      return { rows: PROFILES[params[0]] ? [{ token_version: 0 }] : [], rowCount: 0 };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      const id = PROFILES[params[0]];
      return { rows: id ? [{ id }] : [], rowCount: 0 };
    }

    // ── settings (ensureSettingsRow) ──
    if (/INSERT INTO vocab_study_settings/i.test(sql)) {
      if (!st.settings.has(params[0])) {
        st.settings.set(params[0], { ...DEFAULT_SETTINGS_ROW });
      }
      return { rows: [], rowCount: 0 };
    }
    if (/FROM vocab_study_settings/i.test(sql)) {
      const row = st.settings.get(params[0]);
      return { rows: row ? [row] : [], rowCount: 0 };
    }

    // ── word_lists ──
    if (/SELECT id, name FROM word_lists/i.test(sql)) {
      const l = st.lists.get(params[0]);
      return {
        rows: l && l.profile_id === params[1] ? [{ id: l.id, name: l.name }] : [],
        rowCount: 0,
      };
    }
    if (/FROM word_lists wl/i.test(sql)) {
      const rows = [...st.lists.values()]
        .filter((l) => l.profile_id === params[0])
        .sort((a, b) => b.tick - a.tick)
        .map((l) => ({
          id: l.id,
          name: l.name,
          created_at: l.created_at,
          updated_at: l.updated_at,
          word_count: st.items.get(l.id)?.size ?? 0,
        }));
      return { rows, rowCount: rows.length };
    }
    if (/SELECT COUNT\(\*\)::int AS n FROM word_lists/i.test(sql)) {
      const n = [...st.lists.values()].filter((l) => l.profile_id === params[0]).length;
      return { rows: [{ n }], rowCount: 1 };
    }
    if (/INSERT INTO word_lists/i.test(sql)) {
      const [id, profileId, name] = params;
      const now = new Date();
      st.lists.set(id, {
        id,
        profile_id: profileId,
        name,
        created_at: now,
        updated_at: now,
        tick: ++st.tick,
      });
      st.items.set(id, new Map());
      return {
        rows: [{ id, name, created_at: now, updated_at: now, word_count: 0 }],
        rowCount: 1,
      };
    }
    if (/UPDATE word_lists SET name/i.test(sql)) {
      const l = st.lists.get(params[1]);
      if (l && l.profile_id === params[2]) {
        l.name = params[0];
        l.updated_at = new Date();
        l.tick = ++st.tick;
        return {
          rows: [{
            id: l.id,
            name: l.name,
            created_at: l.created_at,
            updated_at: l.updated_at,
            word_count: st.items.get(l.id)?.size ?? 0,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }
    if (/UPDATE word_lists SET updated_at/i.test(sql)) {
      const l = st.lists.get(params[0]);
      if (l) {
        l.updated_at = new Date();
        l.tick = ++st.tick;
      }
      return { rows: [], rowCount: l ? 1 : 0 };
    }
    if (/DELETE FROM word_lists/i.test(sql)) {
      const l = st.lists.get(params[0]);
      if (l && l.profile_id === params[1]) {
        st.lists.delete(l.id);
        st.items.delete(l.id);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    // ── word_list_items ──
    if (/SELECT word FROM word_list_items/i.test(sql)) {
      const m = st.items.get(params[0]);
      const words = m
        ? [...m.entries()].sort((a, b) => a[1] - b[1]).map(([w]) => ({ word: w }))
        : [];
      return { rows: words, rowCount: words.length };
    }
    if (/FROM word_list_items wli/i.test(sql)) {
      // Trang thẻ: params = [listId, (cursor)?, limit]
      const limit = params[params.length - 1] as number;
      const cursor = params.length === 3 ? (params[1] as string) : null;
      const m = st.items.get(params[0]);
      const words = m ? [...m.keys()].sort() : [];
      const rows = words
        .filter((w) => (cursor ? w > cursor : true))
        .slice(0, limit)
        .map((w) => {
          const d = st.dict.get(w);
          return {
            word: w,
            phonetic: d?.phonetic ?? null,
            audio_url: d?.audio_url ?? null,
            meaning_vi: d?.definitions?.[0]?.meaning_vi ?? null,
            cefr_level: d?.cefr_level ?? null,
          };
        });
      return { rows, rowCount: rows.length };
    }
    if (/INSERT INTO word_list_items/i.test(sql) && /SELECT \$1, unnest/i.test(sql)) {
      const m = st.items.get(params[0]);
      if (!m) return { rows: [], rowCount: 0 };
      let added = 0;
      for (const w of params[1] as string[]) {
        if (!m.has(w)) {
          m.set(w, (m.size ?? 0) + 1 + added);
          added++;
        }
      }
      return { rows: [], rowCount: added };
    }
    if (/INSERT INTO word_list_items/i.test(sql)) {
      const m = st.items.get(params[0]);
      if (!m || m.has(params[1])) return { rows: [], rowCount: 0 };
      m.set(params[1], m.size + 1);
      return { rows: [{ word: params[1] }], rowCount: 1 };
    }
    if (/SELECT COUNT\(\*\)::int AS n FROM word_list_items/i.test(sql)) {
      return { rows: [{ n: st.items.get(params[0])?.size ?? 0 }], rowCount: 1 };
    }
    if (/DELETE FROM word_list_items/i.test(sql)) {
      const m = st.items.get(params[0]);
      const ok = m?.delete(params[1]) ?? false;
      return { rows: [], rowCount: ok ? 1 : 0 };
    }

    // ── browse resolve (resolveBrowseFilterHeadwords) ──
    if (/SELECT COUNT\(\*\)::int AS n FROM word_definitions wd/i.test(sql)) {
      return { rows: [{ n: applyBrowseFilter(params).length }], rowCount: 1 };
    }
    if (/SELECT wd\.word FROM word_definitions wd/i.test(sql)) {
      const limit = params[params.length - 1] as number;
      const rows = applyBrowseFilter(params.slice(0, -1))
        .map(([w]) => w)
        .sort()
        .slice(0, limit)
        .map((word) => ({ word }));
      return { rows, rowCount: rows.length };
    }

    // ── mapWordsToHeadwords ──
    if (/SELECT word FROM word_definitions WHERE word = ANY/i.test(sql)) {
      return {
        rows: (params[0] as string[]).filter((w) => st.dict.has(w)).map((word) => ({ word })),
        rowCount: 0,
      };
    }
    if (/SELECT form, lemma FROM word_forms/i.test(sql)) {
      return {
        rows: st.forms.filter((r) => (params[0] as string[]).includes(r.form)),
        rowCount: 0,
      };
    }

    // ── vocab sessions ──
    if (/FROM vocab_study_sessions/.test(sql) && /status = 'in_progress'/.test(sql)) {
      const open = [...st.sessions.values()]
        .filter((s) => s.profile_id === params[0] && s.status === 'in_progress')
        .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())[0];
      return { rows: open ? [open] : [], rowCount: 0 };
    }
    if (/FROM vocab_study_sessions/.test(sql) && /status = 'completed'/.test(sql)) {
      // getToday: loại các kind lượt-thêm khỏi "phiên hôm nay" —
      // mô phỏng đúng NOT IN của service (kể cả 'word_list').
      const special = ['error_drill', 'wordchain_review', 'word_list'];
      const done = [...st.sessions.values()]
        .filter(
          (s) =>
            s.profile_id === params[0] &&
            s.study_date === params[1] &&
            s.status === 'completed' &&
            !special.includes(s.source_config?.kind ?? ''),
        )
        .sort((a, b) => (b.completed_at?.getTime() ?? 0) - (a.completed_at?.getTime() ?? 0))[0];
      return { rows: done ? [{ id: done.id, status: done.status }] : [], rowCount: 0 };
    }
    if (/FROM vocab_study_sessions WHERE id = \$1\s*$/.test(sql)) {
      const s = st.sessions.get(params[0]);
      return { rows: s ? [s] : [], rowCount: 0 };
    }
    if (/INSERT INTO vocab_study_sessions/.test(sql)) {
      // Khuôn drill/word-list: quota 0 là hằng trong SQL → 5 tham số.
      const [id, profileId, studyDate, sourceConfig, totalItems] = params;
      st.sessions.set(id, {
        id,
        profile_id: profileId,
        study_date: studyDate,
        status: 'in_progress',
        new_quota: 0,
        review_quota: 0,
        source_config: JSON.parse(sourceConfig),
        current_position: 0,
        total_items: totalItems,
        started_at: new Date(),
        completed_at: null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO vocab_session_items/.test(sql)) {
      const [id, sessionId, profileId, word, position, status] = params;
      st.sessionItems.set(id, {
        id,
        session_id: sessionId,
        profile_id: profileId,
        word,
        item_kind: 'drill',
        position,
        stage: 'follow',
        status,
        is_retry: false,
        wrong_times: 0,
        grade: null,
        sentence: null,
        article_id: null,
        self_rating: null,
        duration_ms: 0,
      });
      return { rows: [], rowCount: 1 };
    }
    if (/FROM vocab_session_items WHERE session_id = \$1 ORDER BY position ASC/.test(sql)) {
      return { rows: itemsOf(params[0]), rowCount: 0 };
    }
    if (/AS forms_list/.test(sql)) {
      const rows = (params[0] as string[])
        .filter((w) => st.dict.has(w))
        .map((w) => {
          const d = st.dict.get(w)!;
          return {
            word: w,
            phonetic: d.phonetic,
            audio_url: d.audio_url,
            definitions: d.definitions,
            cefr_level: d.cefr_level,
            cefr_suggested: d.cefr_suggested,
            family_root: null,
            tags_list: [],
            forms_list: [],
          };
        });
      return { rows, rowCount: rows.length };
    }

    // ── user_vocabularies: trạng thái FSRS của từ trong danh sách ──
    if (
      /SELECT word FROM user_vocabularies/.test(sql) &&
      /due_at IS NOT NULL AND due_at <= now\(\)/.test(sql)
    ) {
      const words = params[1] as string[];
      const now = Date.now();
      const rows = words
        .map((w) => ({ word: w, card: st.cards.get(`${params[0]}|${w}`) }))
        .filter(
          ({ card }) =>
            card && card.due_at && card.due_at.getTime() <= now && card.learning_state !== 'MASTERED',
        )
        .sort((a, b) => a.card!.due_at!.getTime() - b.card!.due_at!.getTime())
        .map(({ word }) => ({ word }));
      return { rows, rowCount: rows.length };
    }
    if (/SELECT word FROM user_vocabularies/.test(sql) && /word = ANY/.test(sql)) {
      const rows = (params[1] as string[])
        .filter((w) => st.cards.has(`${params[0]}|${w}`))
        .map((word) => ({ word }));
      return { rows, rowCount: rows.length };
    }
    if (/COUNT\(\*\)::int AS n FROM user_vocabularies/.test(sql) && /due_at <= now\(\)/.test(sql)) {
      const now = Date.now();
      const n = [...st.cards.entries()].filter(
        ([k, c]) =>
          k.startsWith(`${params[0]}|`) && c.due_at && c.due_at.getTime() <= now &&
          c.learning_state !== 'MASTERED',
      ).length;
      return { rows: [{ n }], rowCount: 1 };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_lookup_events/.test(sql)) {
      return { rows: [{ n: 0 }], rowCount: 1 };
    }
    if (/COUNT\(\*\) FILTER/.test(sql)) {
      return { rows: [{ learning: 0, mastered: 0, saved: 0, wrong: 0 }], rowCount: 1 };
    }

    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

// ─── Tiện ích req/res + chạy route ────────────────────────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
    params: {},
    query: {},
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
  router: any,
  method: string,
  path: string,
  req: Request,
  res: Response,
): Promise<void> {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method],
  );
  if (!layer) throw new Error(`Không tìm thấy route ${method.toUpperCase()} ${path}`);
  for (const entry of layer.route.stack) {
    let advanced = false;
    await entry.handle(req, res, () => {
      advanced = true;
    });
    if (!advanced) return;
  }
}

function authReq(overrides: Record<string, unknown> = {}, account: string = ACC): Request {
  return makeReq({
    cookies: {
      auth_token: signToken({ accountId: account, email: 'wl@example.com', tv: 0 }),
    },
    ...overrides,
  });
}

async function callWl(
  method: string,
  path: string,
  overrides: Record<string, unknown> = {},
  account: string = ACC,
): Promise<{ status: number; body: any }> {
  const res = makeRes();
  await invokeRoute(wordListsRouter, method, path, authReq(overrides, account), res);
  return { status: statusOf(res), body: bodyOf(res) };
}

async function callVocab(
  method: string,
  path: string,
  overrides: Record<string, unknown> = {},
  account: string = ACC,
): Promise<{ status: number; body: any }> {
  const res = makeRes();
  await invokeRoute(vocabRouter, method, path, authReq(overrides, account), res);
  return { status: statusOf(res), body: bodyOf(res) };
}

// ─── Nạp router + trạng thái ──────────────────────────────────

let wordListsRouter: any;
let vocabRouter: any;

beforeAll(async () => {
  wordListsRouter = (await import('../../routes/wordLists.route')).default;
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
// A1. CRUD danh sách
// ═══════════════════════════════════════════════════════════════

describe('CRUD danh sách từ', () => {
  it('tạo danh sách: 201 + DTO, xuất hiện ở GET / với wordCount 0', async () => {
    const r = await callWl('post', '/', { body: { name: '  Từ vựng IELTS  ' } });
    expect(r.status).toBe(201);
    expect(r.body.list.name).toBe('Từ vựng IELTS');
    expect(r.body.list.wordCount).toBe(0);
    expect(typeof r.body.list.id).toBe('string');

    const list = await callWl('get', '/');
    expect(list.status).toBe(200);
    expect(list.body.lists).toHaveLength(1);
    expect(list.body.lists[0].id).toBe(r.body.list.id);
  });

  it('tên rỗng / chỉ khoảng trắng / quá 60 ký tự / không phải chuỗi → 422 VALIDATION_ERROR', async () => {
    for (const bad of ['', '   ', 'x'.repeat(61), 42, null]) {
      const r = await callWl('post', '/', { body: { name: bad } });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('VALIDATION_ERROR');
    }
    const list = await callWl('get', '/');
    expect(list.body.lists).toHaveLength(0);
  });

  it('trần 50 danh sách/profile → 422 LIST_LIMIT (profile khác không bị ảnh hưởng)', async () => {
    for (let i = 0; i < 50; i++) {
      seedList(`list-${i}`, PROF, `Danh sách ${i}`);
    }
    const r = await callWl('post', '/', { body: { name: 'Quá trần' } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('LIST_LIMIT');

    const other = await callWl('post', '/', { body: { name: 'Của B' } }, ACC2);
    expect(other.status).toBe(201);
  });

  it('đổi tên: chủ sở hữu đổi được; profile khác → 404; tên sai → 422', async () => {
    seedList(LIST_ID, PROF, 'Tên cũ');
    const ok = await callWl('patch', '/:id', {
      params: { id: LIST_ID },
      body: { name: 'Tên mới' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.list.name).toBe('Tên mới');

    const cross = await callWl('patch', '/:id', {
      params: { id: LIST_ID },
      body: { name: 'Chiếm tên' },
    }, ACC2);
    expect(cross.status).toBe(404);

    const bad = await callWl('patch', '/:id', {
      params: { id: LIST_ID },
      body: { name: ' ' },
    });
    expect(bad.status).toBe(422);
    expect(state.lists.get(LIST_ID)!.name).toBe('Tên mới');
  });

  it('xoá danh sách: chủ xoá được (items cascade); profile khác → 404; xoá lại → 404', async () => {
    seedList(LIST_ID, PROF, 'Sẽ xoá', ['apple', 'cat']);
    const cross = await callWl('delete', '/:id', { params: { id: LIST_ID } }, ACC2);
    expect(cross.status).toBe(404);
    expect(state.lists.has(LIST_ID)).toBe(true);

    const ok = await callWl('delete', '/:id', { params: { id: LIST_ID } });
    expect(ok.status).toBe(200);
    expect(state.lists.has(LIST_ID)).toBe(false);
    expect(state.items.has(LIST_ID)).toBe(false);

    const again = await callWl('delete', '/:id', { params: { id: LIST_ID } });
    expect(again.status).toBe(404);
  });

  it('chưa đăng nhập → 401', async () => {
    const res = makeRes();
    await invokeRoute(wordListsRouter, 'get', '/', makeReq(), res);
    expect(statusOf(res)).toBe(401);
  });
});

// ═══════════════════════════════════════════════════════════════
// A2. Từ trong danh sách
// ═══════════════════════════════════════════════════════════════

describe('Từ trong danh sách', () => {
  beforeEach(() => {
    seedList(LIST_ID, PROF, 'Danh sách chính');
    seedList(OTHER_LIST_ID, PROF2, 'Danh sách của B');
  });

  it('thêm từ: walked → headword walk (201, added:true); thêm lại → 200 added:false; hoa/thường + khoảng trắng được chuẩn hoá', async () => {
    const r = await callWl('post', '/:id/words', {
      params: { id: LIST_ID },
      body: { word: '  Walked ' },
    });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ added: true, word: 'walk' });

    const dup = await callWl('post', '/:id/words', {
      params: { id: LIST_ID },
      body: { word: 'WALK' },
    });
    expect(dup.status).toBe(200);
    expect(dup.body.added).toBe(false);
    expect(state.items.get(LIST_ID)!.size).toBe(1);
  });

  it('từ ngoài từ điển → 422 WORD_NOT_FOUND; từ rác → 422 WORD_NOT_FOUND', async () => {
    for (const bad of ['zzqx', '12345', '', null]) {
      const r = await callWl('post', '/:id/words', {
        params: { id: LIST_ID },
        body: { word: bad },
      });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('WORD_NOT_FOUND');
    }
  });

  it('thêm vào danh sách của người khác → 404 (không lộ tồn tại)', async () => {
    const r = await callWl('post', '/:id/words', {
      params: { id: OTHER_LIST_ID },
      body: { word: 'apple' },
    });
    expect(r.status).toBe(404);
    expect(state.items.get(OTHER_LIST_ID)!.size).toBe(0);
  });

  it('GET words: keyset theo word tăng dần + thẻ rút gọn kèm audioGain', async () => {
    for (const w of ['dog', 'apple', 'cat', 'book']) {
      const add = await callWl('post', '/:id/words', {
        params: { id: LIST_ID },
        body: { word: w },
      });
      expect(add.status).toBe(201);
    }
    const page1 = await callWl('get', '/:id/words', {
      params: { id: LIST_ID },
      query: { limit: '2' },
    });
    expect(page1.status).toBe(200);
    expect(page1.body.words.map((w: any) => w.word)).toEqual(['apple', 'book']);
    expect(page1.body.nextCursor).toBe('book');
    const book = page1.body.words[1];
    expect(book.phonetic).toBe('/bʊk/');
    expect(book.glossVi).toBe('quyển sách');
    expect(book.cefrLevel).toBe('A1');
    expect(book.audioUrl).toBe(BOOK_AUDIO);
    expect(book.audioGain).toBe(0.64); // khớp audio-gains.json hiện hành (mốc p50)

    const page2 = await callWl('get', '/:id/words', {
      params: { id: LIST_ID },
      query: { limit: '2', cursor: page1.body.nextCursor },
    });
    expect(page2.body.words.map((w: any) => w.word)).toEqual(['cat', 'dog']);
    expect(page2.body.nextCursor).toBeNull();
    // Từ không có audio → audioUrl null, gain 1 (phát nguyên mức).
    const cat = page2.body.words[0];
    expect(cat.audioUrl).toBeNull();
    expect(cat.audioGain).toBe(1);
  });

  it('GET words của người khác → 404', async () => {
    const r = await callWl('get', '/:id/words', { params: { id: OTHER_LIST_ID } });
    expect(r.status).toBe(404);
  });

  it('gỡ từ: có → 200; gỡ lại → 404; danh sách người khác → 404', async () => {
    await callWl('post', '/:id/words', { params: { id: LIST_ID }, body: { word: 'apple' } });
    const ok = await callWl('delete', '/:id/words/:word', {
      params: { id: LIST_ID, word: 'Apple' },
    });
    expect(ok.status).toBe(200);
    expect(state.items.get(LIST_ID)!.size).toBe(0);

    const again = await callWl('delete', '/:id/words/:word', {
      params: { id: LIST_ID, word: 'apple' },
    });
    expect(again.status).toBe(404);

    const cross = await callWl('delete', '/:id/words/:word', {
      params: { id: OTHER_LIST_ID, word: 'apple' },
    });
    expect(cross.status).toBe(404);
  });
});

// ═══════════════════════════════════════════════════════════════
// A3. Thêm cả tập đã lọc (from-filter)
// ═══════════════════════════════════════════════════════════════

describe('POST /:id/words/from-filter', () => {
  beforeEach(() => {
    seedList(LIST_ID, PROF, 'Danh sách chính');
    seedList(OTHER_LIST_ID, PROF2, 'Danh sách của B');
  });

  it('level A1: khớp đúng tập browse (rổ chuẩn — zebra cấp ước lượng bị loại), đếm added/matched/total đúng', async () => {
    const r = await callWl('post', '/:id/words/from-filter', {
      params: { id: LIST_ID },
      body: { level: 'A1' },
    });
    expect(r.status).toBe(200);
    // Dict giả: A1 = apple, banana, book, cat, dog, walk, water = 7.
    expect(r.body).toEqual({ added: 7, matched: 7, total: 7 });
    expect(state.items.get(LIST_ID)!.has('zebra')).toBe(false);
  });

  it('chạy lại cùng bộ lọc → added 0 (khử trùng), matched/total giữ nguyên', async () => {
    await callWl('post', '/:id/words/from-filter', {
      params: { id: LIST_ID },
      body: { level: 'A1' },
    });
    const r = await callWl('post', '/:id/words/from-filter', {
      params: { id: LIST_ID },
      body: { level: 'A1' },
    });
    expect(r.body).toEqual({ added: 0, matched: 7, total: 7 });
  });

  it('q tiền tố: chỉ thêm từ khớp tiền tố trong tập lọc', async () => {
    const r = await callWl('post', '/:id/words/from-filter', {
      params: { id: LIST_ID },
      body: { q: 'wa' },
    });
    expect(r.status).toBe(200);
    expect(r.body.matched).toBe(2); // walk, water
    expect(r.body.added).toBe(2);
    expect([...state.items.get(LIST_ID)!.keys()].sort()).toEqual(['walk', 'water']);
  });

  it('level sai → 422 VALIDATION_ERROR như browse; danh sách người khác → 404', async () => {
    const bad = await callWl('post', '/:id/words/from-filter', {
      params: { id: LIST_ID },
      body: { level: 'X9' },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');

    const cross = await callWl('post', '/:id/words/from-filter', {
      params: { id: OTHER_LIST_ID },
      body: { level: 'A1' },
    });
    expect(cross.status).toBe(404);
  });
});

// ═══════════════════════════════════════════════════════════════
// B. Nguồn phiên wordListId
// ═══════════════════════════════════════════════════════════════

describe('POST /sessions nguồn wordListId (MY-DICTIONARY)', () => {
  it('tạo phiên từ danh sách của mình: quota 0, source_config mang dấu word_list, items theo thứ tự thêm', async () => {
    seedList(LIST_ID, PROF, 'Từ của tôi', ['cat', 'apple', 'dog']);
    const r = await callVocab('post', '/sessions', {
      body: { sources: { wordListId: LIST_ID } },
    });
    expect(r.status).toBe(201);
    expect(r.body.session.newQuota).toBe(0);
    expect(r.body.session.reviewQuota).toBe(0);
    expect(r.body.session.totalItems).toBe(3);
    expect(r.body.session.sourceConfig).toMatchObject({
      kind: 'word_list',
      source: 'word_list',
      listId: LIST_ID,
      listName: 'Từ của tôi',
      supplementary: false,
    });
    expect(r.body.items.map((i: any) => i.word)).toEqual(['cat', 'apple', 'dog']);
    expect(r.body.items.every((i: any) => i.kind === 'drill')).toBe(true);
    expect(r.body.items[0].status).toBe('in_progress');
  });

  it('ưu tiên: đến hạn ôn trước → chưa học theo thứ tự thêm → đã học chưa đến hạn sau cùng', async () => {
    seedList(LIST_ID, PROF, 'Ưu tiên', ['apple', 'banana', 'cat', 'dog', 'walk']);
    const past = new Date(Date.now() - 3600_000);
    const future = new Date(Date.now() + 3600_000);
    // dog: đến hạn ôn; apple: đã học, chưa đến hạn; còn lại chưa học.
    state.cards.set(`${PROF}|dog`, { learning_state: 'LEARNING', due_at: past });
    state.cards.set(`${PROF}|apple`, { learning_state: 'LEARNING', due_at: future });

    const r = await callVocab('post', '/sessions', {
      body: { sources: { wordListId: LIST_ID } },
    });
    expect(r.status).toBe(201);
    expect(r.body.items.map((i: any) => i.word)).toEqual([
      'dog',
      'banana',
      'cat',
      'walk',
      'apple',
    ]);
  });

  it('trần 20 từ: danh sách 25 từ → phiên đúng 20 items', async () => {
    const words: string[] = [];
    for (let i = 0; i < 25; i++) {
      const w = `word${String(i).padStart(2, '0')}`;
      state.dict.set(w, {
        phonetic: null,
        audio_url: null,
        definitions: def(`nghĩa ${w}`),
        cefr_level: 'A1',
        cefr_suggested: false,
        tags: [],
      });
      words.push(w);
    }
    seedList(LIST_ID, PROF, 'Danh sách dài', words);
    const r = await callVocab('post', '/sessions', {
      body: { sources: { wordListId: LIST_ID } },
    });
    expect(r.status).toBe(201);
    expect(r.body.session.totalItems).toBe(20);
    expect(r.body.items).toHaveLength(20);
    expect(r.body.items.map((i: any) => i.word)).toEqual(words.slice(0, 20));
  });

  it('danh sách của profile khác → 422 VALIDATION_ERROR, không tạo phiên', async () => {
    seedList(OTHER_LIST_ID, PROF2, 'Của B', ['apple']);
    const r = await callVocab('post', '/sessions', {
      body: { sources: { wordListId: OTHER_LIST_ID } },
    });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect(state.sessions.size).toBe(0);
  });

  it('danh sách không tồn tại → 422; danh sách rỗng → 422 "Danh sách chưa có từ nào"', async () => {
    const missing = await callVocab('post', '/sessions', {
      body: { sources: { wordListId: MISSING_LIST_ID } },
    });
    expect(missing.status).toBe(422);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');

    seedList(LIST_ID, PROF, 'Rỗng', []);
    const empty = await callVocab('post', '/sessions', {
      body: { sources: { wordListId: LIST_ID } },
    });
    expect(empty.status).toBe(422);
    expect(empty.body.error.message).toContain('chưa có từ');
    expect(state.sessions.size).toBe(0);
  });

  it('wordListId sai định dạng → 422; gửi kèm diagnosisPattern → 422 (loại trừ lẫn nhau)', async () => {
    seedList(LIST_ID, PROF, 'Danh sách', ['apple']);
    const badFormat = await callVocab('post', '/sessions', {
      body: { sources: { wordListId: 'khong-phai-uuid' } },
    });
    expect(badFormat.status).toBe(422);

    const both = await callVocab('post', '/sessions', {
      body: {
        sources: {
          wordListId: LIST_ID,
          diagnosisPattern: { diagnosisId: MISSING_LIST_ID, patternIndex: 0 },
        },
      },
    });
    expect(both.status).toBe(422);
    expect(both.body.error.code).toBe('VALIDATION_ERROR');
    expect(state.sessions.size).toBe(0);
  });

  it('đang có phiên mở → chặn mềm: trả 200 đúng phiên mở đó, không tạo phiên word_list mới', async () => {
    seedList(LIST_ID, PROF, 'Danh sách', ['apple', 'cat']);
    const openId = 'session-open-1';
    state.sessions.set(openId, {
      id: openId,
      profile_id: PROF,
      study_date: saigonToday(),
      status: 'in_progress',
      new_quota: 15,
      review_quota: 30,
      source_config: { supplementary: false },
      current_position: 0,
      total_items: 1,
      started_at: new Date(),
      completed_at: null,
    });
    state.sessionItems.set('item-open-1', {
      id: 'item-open-1',
      session_id: openId,
      profile_id: PROF,
      word: 'apple',
      item_kind: 'new',
      position: 0,
      stage: 'follow',
      status: 'in_progress',
      is_retry: false,
      wrong_times: 0,
      grade: null,
      sentence: null,
      article_id: null,
      self_rating: null,
      duration_ms: 0,
    });

    const r = await callVocab('post', '/sessions', {
      body: { sources: { wordListId: LIST_ID } },
    });
    expect(r.status).toBe(200);
    expect(r.body.session.id).toBe(openId);
    expect(r.body.session.sourceConfig?.kind).not.toBe('word_list');
    expect(state.sessions.size).toBe(1);
  });

  it('phiên word_list đã hoàn thành KHÔNG tính là phiên chính hôm nay (todaySession vẫn null)', async () => {
    const today = saigonToday();
    state.sessions.set('session-done-wl', {
      id: 'session-done-wl',
      profile_id: PROF,
      study_date: today,
      status: 'completed',
      new_quota: 0,
      review_quota: 0,
      source_config: { kind: 'word_list', source: 'word_list', listId: LIST_ID, listName: 'X' },
      current_position: 3,
      total_items: 3,
      started_at: new Date(),
      completed_at: new Date(),
    });
    const r = await callVocab('get', '/today');
    expect(r.status).toBe(200);
    expect(r.body.todaySession).toBeNull();
  });
});
