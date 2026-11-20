/**
 * Test hợp đồng Đợt 2 của /api/vocab (TT-01 phiên học):
 *
 * - Thuật toán trộn gói (mục 5): thứ tự ưu tiên review → lookup →
 *   hay sai → bài của user → CEFR; trần ôn = liều × ratio; loại trừ
 *   MASTERED / đã học xong hôm nay / hay sai đã có log ôn hôm nay /
 *   trùng trong phiên; phiên phụ
 *   sau khi đã hoàn thành một phiên trong ngày (liều mới = 0).
 * - POST /sessions lần hai trả phiên đang mở (200); gói rỗng → 409
 *   EMPTY_PACKAGE.
 * - Nộp kết quả (mục 3.5/4.2): chuyển stage đúng chuỗi theo
 *   item_kind (kèm bỏ listen khi từ không có audio), sai ở follow
 *   không tính vào hạng nhưng cộng wrong_total, chốt grade khi done,
 *   ghi đè identify (Biết → ≥Good, Không biết → Again) — từ migration
 *   023 áp cả cho item review nhờ self_rating ĐÃ LƯU trên item, kèm
 *   duration_ms cộng dồn qua các stage; hạn ôn do FSRS quyết định từ
 *   đợt 4 (đợt 2 là lịch cố định +7/+3/+1 — các kỳ vọng hạn ở đây đã
 *   đổi sang khoảng FSRS đo thật, khai báo ở báo cáo đợt 4),
 *   thuộc tự động sau 3 lần gặp liên tiếp 0 sai, vòng làm lại
 *   follow → spell cho item có sai — từ migration 051: ứng viên
 *   theo tổng sai CHƯA lọc, lặp vòng tới khi spell qua sạch,
 *   trần 3 vòng — complete còn item → 409.
 * - GET /sessions/:id khôi phục học dở đúng position/stage/wrong_times;
 *   lệch chủ → 404. Ba sổ + learning (mục 3.7/5.3), mastered/enqueue.
 *
 * Harness noi theo vocab-routes.test.ts: pool bị mock bằng DB giả
 * có trạng thái định tuyến theo nội dung SQL; JWT thật qua
 * authenticateProfile thật.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { gradeFromWrongTimes } from '../../services/vocabScheduler';
import { stageChainFor, saigonToday } from '../../services/vocabSessions';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Hằng số ──────────────────────────────────────────────────

const ACC = 'acc-vocab-a';
const PROF = 'prof-vocab-a';
const ACC2 = 'acc-vocab-b';
const PROF2 = 'prof-vocab-b';
const ARTICLE_ID = '3f6d0e62-6c4f-4f3a-9d2a-1b2c3d4e5f60';
const ARTICLE_ID_2 = '4f6d0e62-6c4f-4f3a-9d2a-1b2c3d4e5f61';
const DAY = 86400000;

const PROFILES: Record<string, string> = { [ACC]: PROF, [ACC2]: PROF2 };

const DEFAULT_SETTINGS_ROW = {
  new_per_day: 15,
  review_ratio: 2,
  easy_max_wrong: 0,
  good_max_wrong: 3,
  hard_max_wrong: 6,
  cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'],
};

function daysFromNow(n: number): Date {
  return new Date(Date.now() + n * DAY);
}

/**
 * Hạn FSRS (đợt 4) kiểm theo KHOẢNG, không khóa số cứng: thư viện
 * bật fuzz nên hạn của thẻ Review dao động quanh khoảng danh định
 * (đo thật: thẻ mới Good → 2 ngày, Easy → 10 ngày; Again/Hard ở
 * bước học trong ngày → tính theo phút, xem expectDueWithinMinutes).
 */
function expectDueInDays(due: unknown, minDays: number, maxDays: number): void {
  const days = (new Date(due as any).getTime() - Date.now()) / DAY;
  expect(days).toBeGreaterThanOrEqual(minDays);
  expect(days).toBeLessThanOrEqual(maxDays);
}

function expectDueWithinMinutes(due: unknown, maxMinutes: number): void {
  const ms = new Date(due as any).getTime() - Date.now();
  expect(ms).toBeGreaterThan(0);
  expect(ms).toBeLessThanOrEqual(maxMinutes * 60 * 1000);
}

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
  return new Map<string, DictWord>([
    ['apple', { phonetic: '/ˈæp.əl/', audio_url: audio('apple'), definitions: def('quả táo'), cefr_level: 'A1', family_root: null }],
    ['banana', { phonetic: '/bəˈnɑː.nə/', audio_url: null, definitions: def('quả chuối'), cefr_level: 'A1', family_root: null }],
    ['cat', { phonetic: '/kæt/', audio_url: audio('cat'), definitions: def('con mèo'), cefr_level: 'A1', family_root: null }],
    ['dog', { phonetic: '/dɒɡ/', audio_url: audio('dog'), definitions: def('con chó'), cefr_level: 'A1', family_root: null }],
    ['friend', { phonetic: '/frend/', audio_url: audio('friend'), definitions: def('bạn bè'), cefr_level: 'A1', family_root: null }],
    ['act', { phonetic: '/ækt/', audio_url: audio('act'), definitions: def('hành động'), cefr_level: 'A2', family_root: 'act' }],
    ['action', { phonetic: '/ˈæk.ʃən/', audio_url: audio('action'), definitions: def('hành động (danh từ)'), cefr_level: 'A2', family_root: 'act' }],
    ['actor', { phonetic: '/ˈæk.tər/', audio_url: audio('actor'), definitions: def('diễn viên'), cefr_level: 'A2', family_root: 'act' }],
    ['bird', { phonetic: '/bɜːd/', audio_url: audio('bird'), definitions: def('con chim'), cefr_level: 'A2', family_root: null }],
    ['cancel', { phonetic: '/ˈkæn.səl/', audio_url: audio('cancel'), definitions: def('huỷ bỏ'), cefr_level: 'A2', family_root: null }],
    ['active', { phonetic: '/ˈæk.tɪv/', audio_url: audio('active'), definitions: def('năng động'), cefr_level: 'B1', family_root: 'act' }],
    ['ancient', { phonetic: '/ˈeɪn.ʃənt/', audio_url: audio('ancient'), definitions: def('cổ xưa'), cefr_level: 'B2', family_root: null }],
    ['govern', { phonetic: '/ˈɡʌv.ən/', audio_url: audio('govern'), definitions: def('cai trị'), cefr_level: 'B2', family_root: null }],
    ['simmer', { phonetic: '/ˈsɪm.ər/', audio_url: audio('simmer'), definitions: def('đun nhỏ lửa'), cefr_level: 'B2', family_root: null }],
  ]);
}

// ─── DB giả có trạng thái ─────────────────────────────────────

interface FakeCard {
  id: string;
  profile_id: string;
  word: string;
  learning_state: string;
  is_saved: boolean;
  encounter_count: number;
  last_encountered_at: Date;
  source: string | null;
  wrong_total: number;
  reps: number;
  scheduled_days: number | null;
  due_at: Date | null;
  last_review_at: Date | null;
  mastered_at: Date | null;
  // Cột FSRS (migration 022) — đợt 4 scheduler đọc/ghi đủ bộ này.
  fsrs_state: number;
  stability: number | null;
  difficulty: number | null;
  lapses: number;
  elapsed_days: number;
  learning_steps: number;
}

interface FakeEvent {
  id: string;
  profile_id: string;
  word: string;
  token_raw: string | null;
  article_id: string | null;
  segment_index: number | null;
  sentence: string | null;
  consumed: boolean;
  consumed_session_id: string | null;
  looked_up_at: number;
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
  wrong_total_all: number;
  retry_round: number;
  retry_passed: boolean | null;
}

interface FakeArticle {
  id: string;
  profile_id: string;
  created_at: number;
  segments: Array<{ text: string; sort_order: number }>;
}

interface FakeLog {
  vocabulary_id: string;
  game_type: string;
  wrong_times: number;
  grade: number | null;
  result: string | null;
  session_id: string | null;
  exercise_type: string | null;
  review_time: Date;
  seq: number;
  // Snapshot FSRS sau lần ôn (đợt 4 ghi thật; log seed cũ để trống).
  stability_after?: number | null;
  difficulty_after?: number | null;
}

interface FakeState {
  settings: Map<string, Record<string, unknown>>;
  cards: Map<string, FakeCard>;
  events: FakeEvent[];
  sessions: Map<string, FakeSession>;
  items: Map<string, FakeItem>;
  articles: Map<string, FakeArticle>;
  logs: FakeLog[];
  dict: Map<string, DictWord>;
  formMap: Map<string, Array<{ lemma: string; form_class: string; label_vi: string }>>;
  seq: number;
}

let cardSeq = 0;

function freshState(): FakeState {
  return {
    settings: new Map(),
    cards: new Map(),
    events: [],
    sessions: new Map(),
    items: new Map(),
    articles: new Map(),
    logs: [],
    dict: freshDict(),
    formMap: new Map([
      ['simmering', [{ lemma: 'simmer', form_class: 'verb_ing', label_vi: 'dạng -ing' }]],
      ['friends', [{ lemma: 'friend', form_class: 'plural', label_vi: 'số nhiều' }]],
    ]),
    seq: 0,
  };
}

function seedCard(state: FakeState, partial: Partial<FakeCard> & { word: string }): FakeCard {
  const card: FakeCard = {
    id: `card-${++cardSeq}`,
    profile_id: PROF,
    learning_state: 'NEW',
    is_saved: false,
    encounter_count: 1,
    last_encountered_at: new Date(),
    source: 'cefr',
    wrong_total: 0,
    reps: 0,
    scheduled_days: null,
    due_at: null,
    last_review_at: null,
    mastered_at: null,
    fsrs_state: 0,
    stability: null,
    difficulty: null,
    lapses: 0,
    elapsed_days: 0,
    learning_steps: 0,
    ...partial,
  };
  state.cards.set(`${card.profile_id}|${card.word}`, card);
  return card;
}

function seedEvent(state: FakeState, partial: Partial<FakeEvent> & { word: string }): FakeEvent {
  const ev: FakeEvent = {
    id: `ev-${state.events.length + 1}-${Math.random().toString(36).slice(2, 8)}`,
    profile_id: PROF,
    token_raw: partial.word,
    article_id: null,
    segment_index: null,
    sentence: null,
    consumed: false,
    consumed_session_id: null,
    looked_up_at: ++state.seq,
    ...partial,
  };
  state.events.push(ev);
  return ev;
}

function getCard(state: FakeState, word: string, profileId: string = PROF): FakeCard | undefined {
  return state.cards.get(`${profileId}|${word}`);
}

function sessionItems(state: FakeState, sessionId: string): FakeItem[] {
  return [...state.items.values()]
    .filter((i) => i.session_id === sessionId)
    .sort((a, b) => a.position - b.position);
}

function createFakeQuery(state: FakeState) {
  const cardsOf = (profileId: string) =>
    [...state.cards.values()].filter((c) => c.profile_id === profileId);

  const upsertCard = (profileId: string, word: string, init: Partial<FakeCard>): FakeCard => {
    const key = `${profileId}|${word}`;
    let card = state.cards.get(key);
    if (!card) {
      card = {
        id: `card-${++cardSeq}`,
        profile_id: profileId,
        word,
        learning_state: 'NEW',
        is_saved: false,
        encounter_count: 1,
        last_encountered_at: new Date(),
        source: null,
        wrong_total: 0,
        reps: 0,
        scheduled_days: null,
        due_at: null,
        last_review_at: null,
        mastered_at: null,
        fsrs_state: 0,
        stability: null,
        difficulty: null,
        lapses: 0,
        elapsed_days: 0,
        learning_steps: 0,
        ...init,
      };
      state.cards.set(key, card);
    }
    return card;
  };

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
    if (/UPDATE vocab_study_settings/i.test(sql)) {
      state.settings.set(params[0], {
        new_per_day: params[1],
        review_ratio: params[2],
        easy_max_wrong: params[3],
        good_max_wrong: params[4],
        hard_max_wrong: params[5],
        cefr_levels: params[6],
      });
      return { rows: [] };
    }
    if (/FROM vocab_study_settings/i.test(sql)) {
      const row = state.settings.get(params[0]);
      return { rows: row ? [row] : [] };
    }

    // ── dictionary resolve (dictionary.ts) ──
    if (/family_members/i.test(sql)) {
      const d = state.dict.get(params[0]);
      if (!d) return { rows: [] };
      return {
        rows: [{
          word: params[0],
          phonetic: d.phonetic,
          audio_url: d.audio_url,
          definitions: d.definitions,
          cefr_level: d.cefr_level,
          family_root: d.family_root,
          level_inherited: false,
          family_members: [],
          form_candidates: [],
          forms_list: [],
        }],
      };
    }
    if (/SELECT lemma, form_class, label_vi FROM word_forms/i.test(sql)) {
      return { rows: state.formMap.get(params[0]) ?? [] };
    }

    // ── sessions: đọc ──
    if (/AS done_items/.test(sql)) {
      const open = [...state.sessions.values()]
        .filter((s) => s.profile_id === params[0] && s.status === 'in_progress')
        .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())[0];
      if (!open) return { rows: [] };
      const done = sessionItems(state, open.id).filter(
        (i) => i.status === 'done' || i.status === 'skipped'
      ).length;
      return {
        rows: [{
          id: open.id,
          current_position: open.current_position,
          total_items: open.total_items,
          done_items: done,
        }],
      };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_study_sessions/.test(sql)) {
      const n = [...state.sessions.values()].filter(
        (s) => s.profile_id === params[0] && s.study_date === params[1] && s.status === 'completed'
      ).length;
      return { rows: [{ n }] };
    }
    if (/FROM vocab_study_sessions/.test(sql) && /status = 'completed'/.test(sql)) {
      const done = [...state.sessions.values()]
        .filter((s) => s.profile_id === params[0] && s.study_date === params[1] && s.status === 'completed')
        .sort((a, b) => (b.completed_at?.getTime() ?? 0) - (a.completed_at?.getTime() ?? 0))[0];
      return { rows: done ? [{ id: done.id, total_items: done.total_items }] : [] };
    }
    if (/FROM vocab_study_sessions WHERE id = \$1 FOR UPDATE/.test(sql)) {
      const s = state.sessions.get(params[0]);
      return {
        rows: s
          ? [{ id: s.id, profile_id: s.profile_id, status: s.status, total_items: s.total_items }]
          : [],
      };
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
      const [id, profileId, studyDate, newQuota, reviewQuota, sourceConfig, totalItems] = params;
      state.sessions.set(id, {
        id,
        profile_id: profileId,
        study_date: studyDate,
        status: 'in_progress',
        new_quota: newQuota,
        review_quota: reviewQuota,
        source_config: JSON.parse(sourceConfig),
        current_position: 0,
        total_items: totalItems,
        started_at: new Date(),
        completed_at: null,
      });
      return { rows: [] };
    }
    if (/UPDATE vocab_study_sessions/.test(sql)) {
      const s = state.sessions.get(params[0]);
      if (s) {
        if (/current_position = \$2/.test(sql)) s.current_position = params[1];
        if (/status = 'completed'/.test(sql)) {
          s.status = 'completed';
          s.completed_at = params[1];
        }
        if (/status = 'abandoned'/.test(sql)) s.status = 'abandoned';
      }
      return { rows: [] };
    }

    // ── session items ──
    if (/INSERT INTO vocab_session_items/.test(sql)) {
      const [id, sessionId, profileId, word, kind, position, stage, status, sentence, articleId] = params;
      state.items.set(id, {
        id,
        session_id: sessionId,
        profile_id: profileId,
        word,
        item_kind: kind,
        position,
        stage,
        status,
        is_retry: false,
        wrong_times: 0,
        grade: null,
        sentence,
        article_id: articleId,
        self_rating: null,
        duration_ms: 0,
        wrong_total_all: 0,
        retry_round: 0,
        retry_passed: null,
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
    if (/FROM vocab_session_items/.test(sql) && /FOR UPDATE/.test(sql)) {
      const item = state.items.get(params[0]);
      return { rows: item && item.session_id === params[1] ? [item] : [] };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_session_items/.test(sql) && /is_retry = false/.test(sql)) {
      const n = sessionItems(state, params[0]).filter(
        (i) => !i.is_retry && (i.status === 'pending' || i.status === 'in_progress')
      ).length;
      return { rows: [{ n }] };
    }
    if (/SELECT id FROM vocab_session_items/.test(sql) && /wrong_total_all > 0/.test(sql)) {
      // Migration 051: ứng viên vòng làm lại hợp nhất (vòng đầu +
      // vòng kế) — done, tổng sai chưa lọc > 0, chưa qua sạch,
      // chưa chạm trần 3 vòng.
      const rows = sessionItems(state, params[0])
        .filter(
          (i) =>
            i.status === 'done' &&
            i.wrong_total_all > 0 &&
            i.retry_passed !== true &&
            i.retry_round < 3
        )
        .map((i) => ({ id: i.id }));
      return { rows };
    }
    if (/SELECT id FROM vocab_session_items/.test(sql) && /wrong_times > 0/.test(sql)) {
      const rows = sessionItems(state, params[0])
        .filter((i) => !i.is_retry && i.status === 'done' && i.wrong_times > 0)
        .map((i) => ({ id: i.id }));
      return { rows };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_session_items/.test(sql) && /status IN \('done', 'skipped'\)/.test(sql)) {
      const n = sessionItems(state, params[0]).filter(
        (i) => i.status === 'done' || i.status === 'skipped'
      ).length;
      return { rows: [{ n }] };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_session_items/.test(sql)) {
      const n = sessionItems(state, params[0]).filter(
        (i) => i.status === 'pending' || i.status === 'in_progress'
      ).length;
      return { rows: [{ n }] };
    }
    if (/FROM vocab_session_items WHERE session_id = \$1 ORDER BY position ASC/.test(sql)) {
      return { rows: sessionItems(state, params[0]) };
    }
    if (/UPDATE vocab_session_items/.test(sql)) {
      if (/is_retry = true/.test(sql)) {
        for (const id of params[0] as string[]) {
          const item = state.items.get(id);
          if (item) {
            item.is_retry = true;
            item.status = 'pending';
            item.stage = 'follow';
            item.retry_round += 1;
          }
        }
        return { rows: [] };
      }
      const item = state.items.get(params[0]);
      if (item) {
        if (/SET wrong_total_all = wrong_total_all/.test(sql)) {
          // Migration 051: cộng tổng sai chưa lọc của item gốc
          item.wrong_total_all += params[1] as number;
        } else if (/SET duration_ms = duration_ms/.test(sql)) {
          // Migration 023: cộng dồn thời lượng + lưu self_rating ở identify
          item.duration_ms += params[1] as number;
          if (params[2]) item.self_rating = params[3] as string;
        } else if (/SET stage = \$2, status = 'in_progress'/.test(sql)) {
          item.stage = params[1];
          item.status = 'in_progress';
          item.wrong_times = params[2];
        } else if (/SET status = 'skipped'/.test(sql)) {
          item.status = 'skipped';
          item.wrong_times = params[1];
        } else if (/SET status = 'done', grade = \$2/.test(sql)) {
          item.status = 'done';
          item.grade = params[1];
          item.wrong_times = params[2];
        } else if (/SET status = 'done', retry_passed = \$2/.test(sql)) {
          // Migration 051: khép một vòng làm lại — qua sạch hay chưa
          item.status = 'done';
          item.retry_passed = params[1] as boolean;
        } else if (/SET status = 'done', updated_at/.test(sql)) {
          item.status = 'done';
        }
      }
      return { rows: [] };
    }

    // ── lookup events ──
    if (/UPDATE vocab_lookup_events/.test(sql) && /consumed = true/.test(sql)) {
      for (const id of params[0] as string[]) {
        const ev = state.events.find((e) => e.id === id);
        if (ev) {
          ev.consumed = true;
          ev.consumed_session_id = params[1];
        }
      }
      return { rows: [] };
    }
    if (/SELECT id, word, sentence, article_id(, origin)? FROM vocab_lookup_events/.test(sql)) {
      const rows = state.events
        .filter((e) => e.profile_id === params[0] && !e.consumed)
        .sort((a, b) => a.looked_up_at - b.looked_up_at)
        .map((e) => ({ id: e.id, word: e.word, sentence: e.sentence, article_id: e.article_id, origin: (e as any).origin }));
      return { rows };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_lookup_events/.test(sql)) {
      const n = state.events.filter((e) => e.profile_id === params[0] && !e.consumed).length;
      return { rows: [{ n }] };
    }
    if (/SELECT id FROM vocab_lookup_events/.test(sql)) {
      const pending = state.events.filter(
        (e) => e.profile_id === params[0] && e.word === params[1] && !e.consumed
      );
      return { rows: pending.length ? [{ id: pending[pending.length - 1].id }] : [] };
    }
    if (/UPDATE vocab_lookup_events/.test(sql)) {
      const ev = state.events.find((e) => e.id === params[0]);
      if (ev) {
        ev.token_raw = params[1];
        ev.article_id = params[2];
        ev.segment_index = params[3];
        ev.sentence = params[4];
      }
      return { rows: [] };
    }
    if (/INSERT INTO vocab_lookup_events/.test(sql)) {
      state.events.push({
        id: params[0],
        profile_id: params[1],
        word: params[2],
        token_raw: params[3],
        // enqueue ghi NULL bằng literal trong SQL (chỉ truyền 4 param)
        article_id: params[4] ?? null,
        segment_index: params[5] ?? null,
        sentence: params[6] ?? null,
        consumed: false,
        consumed_session_id: null,
        looked_up_at: ++state.seq,
      });
      return { rows: [] };
    }

    // ── trộn gói: các truy vấn chọn từ ──
    if (/FROM practice_articles pa/.test(sql) && /JOIN segments s/.test(sql)) {
      const rows: Array<{ article_id: string; text: string }> = [];
      const articles = [...state.articles.values()]
        .filter((a) => a.profile_id === params[0])
        .filter((a) => params.length < 2 || (params[1] as string[]).includes(a.id))
        .sort((a, b) => b.created_at - a.created_at);
      for (const a of articles) {
        for (const seg of [...a.segments].sort((x, y) => x.sort_order - y.sort_order)) {
          rows.push({ article_id: a.id, text: seg.text });
        }
      }
      return { rows };
    }
    if (/SELECT word FROM word_definitions WHERE word = ANY/.test(sql)) {
      return { rows: (params[0] as string[]).filter((w) => state.dict.has(w)).map((word) => ({ word })) };
    }
    if (/SELECT form, lemma FROM word_forms/.test(sql)) {
      const rows: Array<{ form: string; lemma: string }> = [];
      for (const form of params[0] as string[]) {
        for (const f of state.formMap.get(form) ?? []) {
          if (f.lemma !== form) rows.push({ form, lemma: f.lemma });
        }
      }
      return { rows };
    }
    if (/SELECT word, family_root FROM word_definitions WHERE word = \$1/.test(sql)) {
      const d = state.dict.get(params[0]);
      return { rows: d ? [{ word: params[0], family_root: d.family_root }] : [] };
    }
    if (/SELECT lemma FROM word_forms WHERE form = \$1/.test(sql)) {
      return { rows: (state.formMap.get(params[0]) ?? []).map((f) => ({ lemma: f.lemma })) };
    }
    if (/wd\.family_root = \$1/.test(sql)) {
      const [root, profileId, excluded, limit] = params;
      const rows = [...state.dict.entries()]
        .filter(([w, d]) => w === root || d.family_root === root)
        .filter(([w]) => !getCard(state, w, profileId) && !(excluded as string[]).includes(w))
        .map(([word]) => ({ word }))
        .sort((a, b) => (a.word < b.word ? -1 : 1))
        .slice(0, limit);
      return { rows };
    }
    if (/wd\.cefr_level = ANY/.test(sql)) {
      const [levels, profileId, excluded, limit] = params;
      const rank = (lv: string | null) =>
        ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(lv ?? '') + 1 || 7;
      const rows = [...state.dict.entries()]
        .filter(([, d]) => d.cefr_level && (levels as string[]).includes(d.cefr_level))
        .filter(([w]) => !getCard(state, w, profileId) && !(excluded as string[]).includes(w))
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
            word: w,
            phonetic: d.phonetic,
            audio_url: d.audio_url,
            definitions: d.definitions,
            cefr_level: d.cefr_level,
            family_root: d.family_root,
            forms_list: [],
          };
        });
      return { rows };
    }
    if (/SELECT audio_url FROM word_definitions WHERE word = \$1/.test(sql)) {
      const d = state.dict.get(params[0]);
      return { rows: d ? [{ audio_url: d.audio_url }] : [] };
    }

    // ── user_vocabularies: chọn/đếm cho trộn gói + today ──
    if (/COUNT\(\*\) FILTER/.test(sql)) {
      const mine = cardsOf(params[0]);
      return {
        rows: [{
          learning: mine.filter((c) => ['NEW', 'LEARNING', 'REVIEWING'].includes(c.learning_state)).length,
          mastered: mine.filter((c) => c.learning_state === 'MASTERED').length,
          saved: mine.filter((c) => c.is_saved).length,
          wrong: mine.filter((c) => c.wrong_total > 0 && c.learning_state !== 'MASTERED').length,
        }],
      };
    }
    if (/COUNT\(\*\)::int AS n FROM user_vocabularies/.test(sql) && /due_at <= now\(\)/.test(sql)) {
      const now = Date.now();
      const n = cardsOf(params[0]).filter(
        (c) => c.due_at && c.due_at.getTime() <= now && c.learning_state !== 'MASTERED'
      ).length;
      return { rows: [{ n }] };
    }
    if (/SELECT word FROM user_vocabularies/.test(sql) && /due_at IS NOT NULL AND due_at <= now\(\)/.test(sql)) {
      const now = Date.now();
      const excluded = new Set(params[2] as string[]);
      const rows = cardsOf(params[0])
        .filter((c) => c.due_at && c.due_at.getTime() <= now && c.learning_state !== 'MASTERED')
        .filter((c) => !excluded.has(c.word))
        .sort((a, b) => a.due_at!.getTime() - b.due_at!.getTime())
        .slice(0, params[1])
        .map((c) => ({ word: c.word }));
      return { rows };
    }
    if (/SELECT word FROM user_vocabularies WHERE profile_id = \$1 AND learning_state = 'MASTERED'/.test(sql)) {
      return {
        rows: cardsOf(params[0])
          .filter((c) => c.learning_state === 'MASTERED')
          .map((c) => ({ word: c.word })),
      };
    }
    if (/SELECT word FROM user_vocabularies/.test(sql) && /wrong_total > 0/.test(sql)) {
      const now = Date.now();
      // NOT EXISTS log ôn trong ngày (Asia/Saigon) — params[1] là
      // ngày học hiện tại dạng 'YYYY-MM-DD' do service truyền vào.
      const reviewedToday = new Set(
        state.logs
          .filter((l) => l.review_time && saigonToday(l.review_time) === params[1])
          .map((l) => l.vocabulary_id)
      );
      const rows = cardsOf(params[0])
        .filter((c) => c.wrong_total > 0 && c.learning_state !== 'MASTERED')
        .filter((c) => !c.due_at || c.due_at.getTime() > now)
        .filter((c) => c.reps === 0 || c.learning_state === 'LEARNING')
        .filter((c) => !reviewedToday.has(c.id))
        .sort((a, b) => b.wrong_total - a.wrong_total || (a.word < b.word ? -1 : 1))
        .map((c) => ({ word: c.word }));
      return { rows };
    }
    if (/SELECT word FROM user_vocabularies WHERE profile_id = \$1$/.test(sql)) {
      return { rows: cardsOf(params[0]).map((c) => ({ word: c.word })) };
    }

    // ── scheduler: thẻ + nhật ký ──
    if (/SELECT id, learning_state, fsrs_state, stability, difficulty, due_at/.test(sql)) {
      const card = getCard(state, params[1], params[0]);
      return {
        rows: card
          ? [{
              id: card.id,
              learning_state: card.learning_state,
              fsrs_state: card.fsrs_state,
              stability: card.stability,
              difficulty: card.difficulty,
              due_at: card.due_at,
              last_review_at: card.last_review_at,
              reps: card.reps,
              lapses: card.lapses,
              elapsed_days: card.elapsed_days,
              scheduled_days: card.scheduled_days,
              learning_steps: card.learning_steps,
            }]
          : [],
      };
    }
    if (/SELECT learning_state, reps, due_at FROM user_vocabularies/.test(sql)) {
      const card = getCard(state, params[1], params[0]);
      return {
        rows: card
          ? [{ learning_state: card.learning_state, reps: card.reps, due_at: card.due_at }]
          : [],
      };
    }
    if (/SELECT wrong_times FROM vocabulary_reviews/.test(sql)) {
      const rows = state.logs
        .filter((l) => l.vocabulary_id === params[0] && l.game_type === 'study')
        .sort((a, b) => b.seq - a.seq)
        .slice(0, 2)
        .map((l) => ({ wrong_times: l.wrong_times }));
      return { rows };
    }
    if (/INSERT INTO vocabulary_reviews/.test(sql)) {
      state.logs.push({
        vocabulary_id: params[1],
        game_type: 'study',
        wrong_times: params[10],
        grade: params[11],
        result: params[3],
        session_id: params[8],
        exercise_type: params[9],
        review_time: params[2],
        stability_after: params[12],
        difficulty_after: params[13],
        seq: ++state.seq,
      });
      return { rows: [] };
    }
    if (/UPDATE user_vocabularies/.test(sql) && /fsrs_state = \$7/.test(sql)) {
      const card = [...state.cards.values()].find((c) => c.id === params[0]);
      if (card) {
        card.learning_state = params[1];
        card.reps = params[2];
        card.scheduled_days = params[3];
        card.due_at = params[4];
        card.last_review_at = params[5];
        card.fsrs_state = params[6];
        card.stability = params[7];
        card.difficulty = params[8];
        card.lapses = params[9];
        card.elapsed_days = params[10];
        card.learning_steps = params[11];
        if (params[12]) card.mastered_at = params[5];
      }
      return { rows: [] };
    }
    if (/UPDATE user_vocabularies/.test(sql) && /mastered_at = NULL/.test(sql)) {
      const card = getCard(state, params[1], params[0]);
      if (card) {
        card.learning_state = params[2];
        card.mastered_at = null;
      }
      return { rows: [] };
    }

    // ── user_vocabularies: các INSERT upsert ──
    if (/INSERT INTO user_vocabularies/.test(sql)) {
      const [, profileId, word] = params;
      if (/wrong_total/.test(sql)) {
        const card = upsertCard(profileId, word, { source: params[4] });
        card.wrong_total += params[5];
        return { rows: [] };
      }
      if (/'MASTERED'/.test(sql)) {
        const card = upsertCard(profileId, word, { source: params[4] });
        card.learning_state = 'MASTERED';
        card.mastered_at = params[3];
        return { rows: [] };
      }
      if (/'lookup'/.test(sql)) {
        const card = upsertCard(profileId, word, { source: 'lookup' });
        card.encounter_count += 1;
        card.source = 'lookup';
        return { rows: [] };
      }
      if (/VALUES \(\$1, \$2, \$3, 'NEW', 0, false, 1, \$4, \$5\)/.test(sql)) {
        const card = upsertCard(profileId, word, { source: params[4] });
        card.id = params[0];
        return { rows: [] };
      }
      if (typeof params[3] === 'boolean') {
        const card = upsertCard(profileId, word, { source: 'manual' });
        card.is_saved = params[3];
        return { rows: [] };
      }
      const card = upsertCard(profileId, word, { source: 'manual' });
      card.source = 'manual';
      return { rows: [] };
    }

    // ── các sổ (listWords) ──
    if (/FROM user_vocabularies uv/.test(sql)) {
      let rows = cardsOf(params[0]).filter((c) => state.dict.has(c.word));
      if (/uv\.is_saved = true/.test(sql)) {
        rows = rows.filter((c) => c.is_saved);
        rows.sort(
          (a, b) =>
            b.last_encountered_at.getTime() - a.last_encountered_at.getTime() ||
            (a.word < b.word ? -1 : 1)
        );
      } else if (/uv\.wrong_total > 0/.test(sql)) {
        rows = rows.filter((c) => c.wrong_total > 0 && c.learning_state !== 'MASTERED');
        rows.sort((a, b) => b.wrong_total - a.wrong_total || (a.word < b.word ? -1 : 1));
      } else if (/uv\.learning_state = 'MASTERED'/.test(sql)) {
        rows = rows.filter((c) => c.learning_state === 'MASTERED');
        rows.sort(
          (a, b) =>
            (b.mastered_at?.getTime() ?? -1) - (a.mastered_at?.getTime() ?? -1) ||
            (a.word < b.word ? -1 : 1)
        );
      } else {
        rows = rows.filter((c) => c.learning_state !== 'MASTERED');
        rows.sort((a, b) => {
          if (a.due_at && b.due_at) return a.due_at.getTime() - b.due_at.getTime();
          if (a.due_at) return -1;
          if (b.due_at) return 1;
          return a.word < b.word ? -1 : 1;
        });
      }
      if (/COUNT\(\*\)/.test(sql)) return { rows: [{ n: rows.length }] };
      const [limit, offset] = [params[1], params[2]];
      return {
        rows: rows.slice(offset, offset + limit).map((c) => {
          const d = state.dict.get(c.word)!;
          const firstVi = d.definitions.find(
            (x) => typeof x.meaning_vi === 'string' && x.meaning_vi !== ''
          );
          return {
            word: c.word,
            learning_state: c.learning_state,
            is_saved: c.is_saved,
            due_at: c.due_at,
            reps: c.reps,
            wrong_total: c.wrong_total,
            mastered_at: c.mastered_at,
            phonetic: d.phonetic,
            cefr_level: d.cefr_level,
            meaning_vi: firstVi ? (firstVi.meaning_vi as string) : null,
          };
        }),
      };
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
  res: Response
): Promise<void> {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method]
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
      auth_token: signToken({ accountId: account, email: 'vocab@example.com', tv: 0 }),
    },
    ...overrides,
  });
}

async function call(
  method: string,
  path: string,
  overrides: Record<string, unknown> = {},
  account: string = ACC
): Promise<{ status: number; body: any }> {
  const res = makeRes();
  await invokeRoute(vocabRouter, method, path, authReq(overrides, account), res);
  return { status: statusOf(res), body: bodyOf(res) };
}

async function createSessionOk(body: Record<string, unknown> = {}): Promise<any> {
  const r = await call('post', '/sessions', { body });
  expect([200, 201]).toContain(r.status);
  // Hợp đồng 3.4: { session: {...}, items: [...] } — dàn phẳng cho gọn assertion
  return { ...r.body.session, items: r.body.items };
}

async function submit(
  sessionId: string,
  itemId: string,
  resultBody: Record<string, unknown>
): Promise<{ status: number; body: any }> {
  return call('post', '/sessions/:id/items/:itemId/result', {
    params: { id: sessionId, itemId },
    body: resultBody,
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

function setSettings(partial: Partial<typeof DEFAULT_SETTINGS_ROW>): void {
  state.settings.set(PROF, { ...DEFAULT_SETTINGS_ROW, ...partial });
}

// ═══════════════════════════════════════════════════════════════
// Hàm thuần: hạng / chuỗi dạng bài / ngày học
// ═══════════════════════════════════════════════════════════════

describe('gradeFromWrongTimes (mục 2.3)', () => {
  const th = { easyMaxWrong: 0, goodMaxWrong: 3, hardMaxWrong: 6 };
  it('biên hạng theo ngưỡng mặc định: 0/1/3/4/6/7 sai → Easy/Good/Good/Hard/Hard/Again', () => {
    expect(gradeFromWrongTimes(0, th)).toBe(4);
    expect(gradeFromWrongTimes(1, th)).toBe(3);
    expect(gradeFromWrongTimes(3, th)).toBe(3);
    expect(gradeFromWrongTimes(4, th)).toBe(2);
    expect(gradeFromWrongTimes(6, th)).toBe(2);
    expect(gradeFromWrongTimes(7, th)).toBe(1);
  });
  // Lịch ôn từ đợt 4 là FSRS (ts-fsrs) — hành vi hạn theo hạng kiểm
  // ở vocab-scheduler.test.ts (cardFromRow/applyGrade) và qua
  // nextDueAt trong các luồng phiên dưới đây.
});

describe('stageChainFor (mục 4.2)', () => {
  it('chuỗi theo item_kind + audio + vòng làm lại', () => {
    expect(stageChainFor('new', true, false)).toEqual(['follow', 'listen', 'spell', 'identify']);
    expect(stageChainFor('lookup', true, false)).toEqual(['follow', 'listen', 'spell', 'identify']);
    expect(stageChainFor('new', false, false)).toEqual(['follow', 'spell', 'identify']);
    expect(stageChainFor('review', true, false)).toEqual(['identify', 'listen', 'spell']);
    expect(stageChainFor('review', false, false)).toEqual(['identify', 'spell']);
    expect(stageChainFor('new', true, true)).toEqual(['follow', 'spell']);
  });
});

describe('saigonToday (mục 4.4)', () => {
  it('đổi ngày theo Asia/Saigon, không theo UTC', () => {
    expect(saigonToday(new Date('2026-10-24T16:59:59Z'))).toBe('2026-10-24');
    expect(saigonToday(new Date('2026-10-24T17:30:00Z'))).toBe('2026-10-25');
  });
});

// ═══════════════════════════════════════════════════════════════
// Trộn gói (mục 5) + tạo phiên (mục 3.4)
// ═══════════════════════════════════════════════════════════════

describe('POST /api/vocab/sessions — trộn gói', () => {
  it('thứ tự ưu tiên review → lookup → hay sai; trần ôn = liều × ratio; MASTERED bị loại', async () => {
    setSettings({ new_per_day: 3, review_ratio: 2 });
    // 7 từ đến hạn, hạn cũ nhất trước — trần ôn 3 × 2 = 6
    const dueWords = ['apple', 'banana', 'cat', 'dog', 'friend', 'bird', 'cancel'];
    dueWords.forEach((w, i) =>
      seedCard(state, {
        word: w,
        learning_state: 'REVIEWING',
        reps: 1,
        due_at: daysFromNow(-7 + i),
      })
    );
    // Đã thuộc dù đến hạn vẫn bị loại khỏi mọi nhóm
    seedCard(state, { word: 'govern', learning_state: 'MASTERED', reps: 3, due_at: daysFromNow(-1), mastered_at: new Date() });
    // Lookup chờ: tính vào liều mới (3) — lấy trước từ hay sai
    seedEvent(state, { word: 'simmer', sentence: 'Let it simmer gently.', article_id: ARTICLE_ID, token_raw: 'simmering' });
    seedEvent(state, { word: 'ancient' });
    // Từ hay sai chưa đến hạn
    seedCard(state, { word: 'actor', wrong_total: 5, reps: 0, learning_state: 'NEW' });

    const r = await call('post', '/sessions', { body: {} });
    expect(r.status).toBe(201);
    const body = r.body;
    expect(body.session.newQuota).toBe(3);
    expect(body.session.reviewQuota).toBe(6);
    expect(body.session.totalItems).toBe(9);
    expect(body.items.map((i: any) => i.word)).toEqual([
      'apple', 'banana', 'cat', 'dog', 'friend', 'bird', // review, trừ 'cancel' vượt trần
      'simmer', 'ancient', // lookup
      'actor', // hay sai — từ mới thứ 3, đủ liều
    ]);
    expect(body.items.map((i: any) => i.kind)).toEqual([
      'review', 'review', 'review', 'review', 'review', 'review',
      'lookup', 'lookup', 'new',
    ]);
    // Item đầu ở trạng thái đang học, stage mở đầu của review là identify
    expect(body.items[0]).toMatchObject({ status: 'in_progress', stage: 'identify', position: 0 });
    expect(body.items[1].status).toBe('pending');
    // Item lookup mang câu gốc + bài nguồn, mở đầu bằng follow
    expect(body.items[6]).toMatchObject({
      kind: 'lookup',
      stage: 'follow',
      sentence: 'Let it simmer gently.',
      articleId: ARTICLE_ID,
    });
    // Payload từ đúng hình dạng lookup: có card kèm definitions/cefr
    expect(body.items[6].card).toMatchObject({ word: 'simmer', cefr_level: 'B2' });
    expect(body.items[6].card.definitions[0].meaning_vi).toBe('đun nhỏ lửa');
    // Event đã tiêu thụ gắn đúng phiên
    const evs = state.events.filter((e) => e.word === 'simmer' || e.word === 'ancient');
    expect(evs.every((e) => e.consumed && e.consumed_session_id === body.session.id)).toBe(true);
  });

  it('POST lần hai khi đang có phiên mở → 200 trả đúng phiên đó', async () => {
    seedEvent(state, { word: 'simmer' });
    const first = await createSessionOk();
    const r = await call('post', '/sessions', { body: {} });
    expect(r.status).toBe(200);
    expect(r.body.session.id).toBe(first.id);
    expect(state.sessions.size).toBe(1);
  });

  it('nguồn bài của user: trích từ segments, tần suất giảm dần, kèm câu đầu chứa từ', async () => {
    setSettings({ new_per_day: 2 });
    state.articles.set(ARTICLE_ID, {
      id: ARTICLE_ID,
      profile_id: PROF,
      created_at: 1,
      segments: [
        { text: 'A zebra and an apple.', sort_order: 0 },
        { text: 'The apple fell down.', sort_order: 1 },
      ],
    });
    const body = await createSessionOk();
    // 'zebra' không có trong từ điển → bỏ; 'apple' gặp 2 lần (câu đầu = segment 1)
    expect(body.items[0]).toMatchObject({
      word: 'apple',
      kind: 'new',
      sentence: 'A zebra and an apple.',
      articleId: ARTICLE_ID,
    });
    // Còn 1 liều → lấp bằng CEFR: A1 trước, theo bảng chữ cái — 'banana'
    expect(body.items[1]).toMatchObject({ word: 'banana', kind: 'new', sentence: null });
    expect(body.totalItems).toBe(2);
  });

  it('nguồn bài: từ chức năng có trong từ điển vẫn bị loại, từ nội dung giữ đúng thứ tự tần suất', async () => {
    setSettings({ new_per_day: 3 });
    // Production: từ chức năng CÓ trong word_definitions — chính là
    // điều kiện làm lộ lỗi gói toàn "the/it/to/is" qua smoke live.
    for (const w of ['the', 'is', 'and', 'it', 'to']) {
      state.dict.set(w, {
        phonetic: null,
        audio_url: null,
        definitions: def(w),
        cefr_level: 'A1',
        family_root: null,
      });
    }
    state.articles.set(ARTICLE_ID, {
      id: ARTICLE_ID,
      profile_id: PROF,
      created_at: 1,
      segments: [
        { text: 'The story is the govern and the govern rules.', sort_order: 0 },
        { text: 'It is time to govern the ancient land and cancel it.', sort_order: 1 },
      ],
    });
    const body = await createSessionOk();
    // Tần suất thô: the×4, govern×3, is×2, and×2, it×2, ancient×1,
    // cancel×1, to×1 — sau khi lọc từ chức năng chỉ còn từ nội dung,
    // vẫn sắp tần suất giảm dần (ancient/cancel hoà 1 → bảng chữ cái).
    expect(body.items.map((i: any) => i.word)).toEqual(['govern', 'ancient', 'cancel']);
    expect(body.items.map((i: any) => i.word)).not.toContain('the');
    expect(body.items[0]).toMatchObject({
      kind: 'new',
      sentence: 'The story is the govern and the govern rules.',
      articleId: ARTICLE_ID,
    });
    expect(body.totalItems).toBe(3);
  });

  it('includeFamilyOf: từ cùng họ chưa học chèn đầu nhóm CEFR', async () => {
    setSettings({ new_per_day: 3 });
    const body = await createSessionOk({ sources: { includeFamilyOf: 'action' } });
    expect(body.items.map((i: any) => i.word)).toEqual(['act', 'action', 'active']);
    expect(body.items.every((i: any) => i.kind === 'new')).toBe(true);
  });

  it('loại trừ: từ đã học xong trong phiên completed cùng ngày + từ trùng hai nguồn', async () => {
    setSettings({ new_per_day: 5 });
    const today = saigonToday();
    state.sessions.set('sess-done', {
      id: 'sess-done',
      profile_id: PROF,
      study_date: today,
      status: 'completed',
      new_quota: 5,
      review_quota: 10,
      source_config: {},
      current_position: 1,
      total_items: 1,
      started_at: new Date(),
      completed_at: new Date(),
    });
    state.items.set('item-done-dog', {
      id: 'item-done-dog',
      session_id: 'sess-done',
      profile_id: PROF,
      word: 'dog',
      item_kind: 'review',
      position: 0,
      stage: 'spell',
      status: 'done',
      is_retry: false,
      wrong_times: 0,
      grade: 4,
      sentence: null,
      article_id: null,
      self_rating: null,
      duration_ms: 0,
      wrong_total_all: 0,
      retry_round: 0,
      retry_passed: null,
    });
    seedCard(state, { word: 'dog', learning_state: 'REVIEWING', reps: 2, due_at: daysFromNow(-1) });
    // 'cat' vừa đến hạn vừa có event chờ: vào gói MỘT lần dạng review, câu gốc đi kèm
    seedCard(state, { word: 'cat', learning_state: 'REVIEWING', reps: 1, due_at: daysFromNow(-2) });
    seedEvent(state, { word: 'cat', sentence: 'The cat sat on the mat.' });

    const body = await createSessionOk();
    const words = body.items.map((i: any) => i.word);
    expect(words).not.toContain('dog');
    expect(words.filter((w: string) => w === 'cat')).toHaveLength(1);
    const catItem = body.items.find((i: any) => i.word === 'cat');
    expect(catItem).toMatchObject({ kind: 'review', sentence: 'The cat sat on the mat.' });
    expect(state.events.find((e) => e.word === 'cat')?.consumed).toBe(true);
  });

  it('nhóm hay sai: từ vừa chốt hạng hôm nay bị loại, từ chỉ có log ôn hôm qua vẫn vào gói', async () => {
    setSettings({ new_per_day: 2 });
    // Đúng ca smoke live: 'simmer' vừa học xong sáng nay (Good, hạn
    // +3 ngày, wrong_total = 1) — có log ôn NGÀY HÔM NAY nên không
    // được chui lại vào phiên mới cùng ngày qua nhóm hay sai.
    const simmer = seedCard(state, {
      word: 'simmer',
      wrong_total: 1,
      reps: 1,
      learning_state: 'LEARNING',
      due_at: daysFromNow(3),
    });
    state.logs.push({
      vocabulary_id: simmer.id,
      game_type: 'study',
      wrong_times: 1,
      grade: 3,
      result: 'good',
      session_id: 'sess-sang-nay',
      exercise_type: 'identify',
      review_time: new Date(),
      seq: ++state.seq,
    });
    // 'actor' hay sai thật sự: log ôn gần nhất là HÔM QUA → vẫn vào.
    const actor = seedCard(state, {
      word: 'actor',
      wrong_total: 5,
      reps: 1,
      learning_state: 'LEARNING',
      due_at: daysFromNow(2),
    });
    state.logs.push({
      vocabulary_id: actor.id,
      game_type: 'study',
      wrong_times: 2,
      grade: 2,
      result: 'hard',
      session_id: 'sess-hom-qua',
      exercise_type: 'spell',
      review_time: daysFromNow(-1),
      seq: ++state.seq,
    });

    const body = await createSessionOk();
    const words = body.items.map((i: any) => i.word);
    expect(words).not.toContain('simmer');
    // actor vào bằng nhóm hay sai; liều còn lại lấp bằng CEFR (apple)
    expect(body.items[0]).toMatchObject({ word: 'actor', kind: 'new' });
    expect(words).toEqual(['actor', 'apple']);
  });

  it('gói rỗng → 409 EMPTY_PACKAGE và không tạo phiên/event nào bị tiêu thụ', async () => {
    setSettings({ cefr_levels: ['C2'] }); // từ điển giả không có từ C2
    const r = await call('post', '/sessions', { body: {} });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('EMPTY_PACKAGE');
    expect(state.sessions.size).toBe(0);
  });

  it('phiên phụ: đã có phiên completed hôm nay → liều mới 0, chỉ nhận ôn + lookup mới', async () => {
    setSettings({ new_per_day: 4 });
    const today = saigonToday();
    state.sessions.set('sess-done', {
      id: 'sess-done',
      profile_id: PROF,
      study_date: today,
      status: 'completed',
      new_quota: 4,
      review_quota: 8,
      source_config: {},
      current_position: 0,
      total_items: 0,
      started_at: new Date(),
      completed_at: new Date(),
    });
    seedCard(state, { word: 'dog', learning_state: 'REVIEWING', reps: 1, due_at: daysFromNow(-1) });
    seedEvent(state, { word: 'simmer' });
    seedCard(state, { word: 'actor', wrong_total: 9, reps: 0 }); // hay sai — KHÔNG vào phiên phụ

    const r = await call('post', '/sessions', { body: {} });
    expect(r.status).toBe(201);
    expect(r.body.session.newQuota).toBe(0);
    const stored = [...state.sessions.values()].find((x) => x.id === r.body.session.id);
    expect(stored?.source_config.supplementary).toBe(true);
    expect(r.body.items.map((i: any) => [i.word, i.kind])).toEqual([
      ['dog', 'review'],
      ['simmer', 'lookup'],
    ]);
  });

  it('sources sai định dạng → 422', async () => {
    for (const body of [
      { sources: { cefrLevels: ['X9'] } },
      { sources: { cefrLevels: [] } },
      { sources: { articleIds: ['khong-phai-uuid'] } },
      { sources: { includeLookup: 'yes' } },
    ]) {
      const r = await call('post', '/sessions', { body });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('không đăng nhập → 401', async () => {
    const res = makeRes();
    await invokeRoute(vocabRouter, 'post', '/sessions', makeReq({ body: {} }), res);
    expect(statusOf(res)).toBe(401);
    expect(state.sessions.size).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════
// Luồng phiên: nộp kết quả, chuỗi stage, hạng + lịch (3.5/4.2)
// ═══════════════════════════════════════════════════════════════

describe('luồng học một item lookup (chuỗi đầy đủ + vòng làm lại)', () => {
  it('follow sai không vào hạng nhưng cộng wrong_total; chốt Good ở 1 sai đã lọc → hạn FSRS của thẻ mới; làm lại tới khi sạch (vòng 1 trượt → vòng 2 qua) rồi complete', async () => {
    setSettings({ new_per_day: 1 });
    seedEvent(state, { word: 'simmer', sentence: 'Let it simmer.' });
    const session = await createSessionOk();
    expect(session.totalItems).toBe(1);
    const item = session.items[0];
    expect(item).toMatchObject({ word: 'simmer', kind: 'lookup', stage: 'follow' });

    // Nộp lệch stage hiện tại → 422
    const wrongStage = await submit(session.id, item.id, { stage: 'listen', wrongTimes: 0 });
    expect(wrongStage.status).toBe(422);

    // follow: sai 3 — KHÔNG tính vào hạng, vẫn cộng wrong_total
    let r = await submit(session.id, item.id, { stage: 'follow', wrongTimes: 3 });
    expect(r.status).toBe(200);
    expect(r.body.item).toMatchObject({ stage: 'listen', wrongTimes: 0, status: 'in_progress' });
    expect(getCard(state, 'simmer')?.wrong_total).toBe(3);

    // listen: sai 1 — bắt đầu tính vào hạng
    r = await submit(session.id, item.id, { stage: 'listen', wrongTimes: 1 });
    expect(r.body.item).toMatchObject({ stage: 'spell', wrongTimes: 1 });

    // Khôi phục học dở qua GET: đúng stage/wrong_times/position
    const mid = await call('get', '/sessions/:id', { params: { id: session.id } });
    expect(mid.status).toBe(200);
    expect(mid.body.items[0]).toMatchObject({ stage: 'spell', wrongTimes: 1, status: 'in_progress' });
    expect(mid.body.session.currentPosition).toBe(0);

    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0 });
    expect(r.body.item.stage).toBe('identify');
    r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0, durationMs: 4000 });
    // Đã lọc = 1 → Good (3); hạn do FSRS quyết: thẻ mới Good → ≈2 ngày
    // (đợt 2 lịch cố định là +3); hạng chốt ngay, không chờ cuối phiên
    expect(r.body.item).toMatchObject({ status: 'done', grade: 3, gradeLabel: 'Good' });
    expectDueInDays(r.body.item.nextDueAt, 1, 4);
    const card = getCard(state, 'simmer')!;
    expect(card.learning_state).toBe('LEARNING');
    expect(card.reps).toBe(1);
    expectDueInDays(card.due_at, 1, 4);
    // FSRS đã khởi tạo trên thẻ + snapshot ghi vào log (đợt 4)
    expect(card.stability).toBeGreaterThan(0);
    expect(card.fsrs_state).toBe(2);
    expect(state.logs).toHaveLength(1);
    expect(state.logs[0]).toMatchObject({ grade: 3, wrong_times: 1, exercise_type: 'identify' });
    expect(state.logs[0].stability_after).toBeGreaterThan(0);
    expect(state.logs[0].difficulty_after).toBeGreaterThan(0);

    // Tổng sai chưa lọc = 4 (3 follow + 1 listen) > 0 → mở vòng
    // làm lại 1 (follow → spell), payload mang retryRound = 1
    expect(r.body.retryItems).toEqual([item.id]);
    const retryView = await call('get', '/sessions/:id', { params: { id: session.id } });
    expect(retryView.body.items[0]).toMatchObject({
      isRetry: true, stage: 'follow', status: 'pending', grade: 3, retryRound: 1, retryPassed: null,
    });

    // Chưa xong vòng làm lại → complete bị chặn 409
    const early = await call('post', '/sessions/:id/complete', { params: { id: session.id } });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('CONFLICT');

    r = await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    expect(r.body.item.stage).toBe('spell');
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 2 });
    expect(r.body.item.status).toBe('done');
    // Vòng 1 spell còn sai → CHƯA qua sạch: mở ngay vòng 2 trong
    // cùng response (siết vòng làm lại, migration 051)
    expect(r.body.item.retryPassed).toBe(false);
    expect(r.body.retryItems).toEqual([item.id]);
    // Vòng làm lại: không đổi hạng/lịch, không thêm log; sai vẫn cộng wrong_total (3+1+2)
    expect(state.logs).toHaveLength(1);
    expect(getCard(state, 'simmer')?.wrong_total).toBe(6);
    expect(sessionItems(state, session.id)[0].grade).toBe(3);

    // Còn vòng làm lại chưa qua → complete vẫn bị chặn 409
    const stillEarly = await call('post', '/sessions/:id/complete', { params: { id: session.id } });
    expect(stillEarly.status).toBe(409);

    // Vòng 2: gõ sạch cả follow + spell → qua sạch, không mở vòng nữa
    r = await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    expect(r.body.item.stage).toBe('spell');
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0 });
    expect(r.body.item.status).toBe('done');
    expect(r.body.item.retryPassed).toBe(true);
    expect(r.body.retryItems).toBeUndefined();
    expect(getCard(state, 'simmer')?.wrong_total).toBe(6);
    expect(sessionItems(state, session.id)[0].grade).toBe(3);
    const passedView = await call('get', '/sessions/:id', { params: { id: session.id } });
    expect(passedView.body.items[0]).toMatchObject({ retryRound: 2, retryPassed: true });

    const done = await call('post', '/sessions/:id/complete', { params: { id: session.id } });
    expect(done.status).toBe(200);
    expect(done.body.session.status).toBe('completed');
  });
});

describe('siết vòng làm lại (migration 051)', () => {
  it('(a) từ CHỈ sai ở follow (đã lọc = 0) vẫn vào vòng làm lại theo tổng sai chưa lọc; (b) spell vòng làm lại 0 sai → qua sạch, không mở vòng nữa', async () => {
    setSettings({ new_per_day: 1 });
    seedEvent(state, { word: 'banana' }); // banana: không audio → follow → spell → identify
    const session = await createSessionOk();
    expect(session.totalItems).toBe(1);
    const item = session.items[0];
    expect(item).toMatchObject({ word: 'banana', kind: 'lookup', stage: 'follow' });

    // follow sai 2: đã lọc giữ 0 (hạng Easy) nhưng tổng chưa lọc = 2
    let r = await submit(session.id, item.id, { stage: 'follow', wrongTimes: 2 });
    expect(r.body.item).toMatchObject({ stage: 'spell', wrongTimes: 0 });
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0 });
    r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0 });
    expect(r.body.item).toMatchObject({ status: 'done', grade: 4, gradeLabel: 'Easy' });
    // Trước 051: sai đã lọc = 0 → KHÔNG có vòng làm lại. Nay ứng
    // viên tính theo wrong_total_all → mở vòng 1.
    expect(r.body.retryItems).toEqual([item.id]);
    expect(sessionItems(state, session.id)[0]).toMatchObject({
      wrong_times: 0, wrong_total_all: 2, retry_round: 1, retry_passed: null,
    });
    const view = await call('get', '/sessions/:id', { params: { id: session.id } });
    expect(view.body.items[0]).toMatchObject({ retryRound: 1, retryPassed: null });

    // (b) Vòng làm lại gõ sạch → retry_passed = true, không mở vòng kế
    r = await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    expect(r.body.item.stage).toBe('spell');
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0 });
    expect(r.body.item).toMatchObject({ status: 'done', retryPassed: true, retryRound: 1 });
    expect(r.body.retryItems).toBeUndefined();
    expect(sessionItems(state, session.id)[0]).toMatchObject({ retry_round: 1, retry_passed: true });

    const done = await call('post', '/sessions/:id/complete', { params: { id: session.id } });
    expect(done.status).toBe(200);
    expect(done.body.session.status).toBe('completed');
  });

  it('(c) spell vòng làm lại còn sai → mở vòng 2 rồi vòng 3; (d) chạm trần 3 vòng vẫn sai → phiên kết thúc, retry_passed = false; (e) grade/lịch không đổi vì vòng làm lại', async () => {
    setSettings({ new_per_day: 1 });
    seedEvent(state, { word: 'simmer', sentence: 'Let it simmer.' });
    const session = await createSessionOk();
    expect(session.totalItems).toBe(1);
    const item = session.items[0];

    // Chuỗi gốc: listen sai 1 (đã lọc 1 → Good), còn lại sạch
    await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    await submit(session.id, item.id, { stage: 'listen', wrongTimes: 1 });
    await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0 });
    const fin = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0 });
    expect(fin.body.item).toMatchObject({ status: 'done', grade: 3, gradeLabel: 'Good' });
    expect(fin.body.retryItems).toEqual([item.id]);
    const cardBefore = getCard(state, 'simmer')!;
    const dueBefore = new Date(cardBefore.due_at as any).getTime();
    expect(cardBefore.reps).toBe(1);
    expect(state.logs).toHaveLength(1);

    // Vòng 1: spell sai 2 → trượt, mở vòng 2 ngay trong cùng response
    let r = await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    expect(r.body.item.stage).toBe('spell');
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 2 });
    expect(r.body.item).toMatchObject({ status: 'done', retryPassed: false, retryRound: 1 });
    expect(r.body.retryItems).toEqual([item.id]);
    let view = await call('get', '/sessions/:id', { params: { id: session.id } });
    expect(view.body.items[0]).toMatchObject({ retryRound: 2, retryPassed: false, status: 'pending' });

    // Vòng 2: spell sai 1 → trượt, mở vòng 3 (vòng cuối)
    await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 1 });
    expect(r.body.item).toMatchObject({ status: 'done', retryPassed: false, retryRound: 2 });
    expect(r.body.retryItems).toEqual([item.id]);
    view = await call('get', '/sessions/:id', { params: { id: session.id } });
    expect(view.body.items[0]).toMatchObject({ retryRound: 3, retryPassed: false, status: 'pending' });

    // Vòng 3: spell vẫn sai → hết trần: KHÔNG mở vòng 4, item đóng hẳn
    await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 1 });
    expect(r.body.item).toMatchObject({ status: 'done', retryPassed: false, retryRound: 3 });
    expect(r.body.retryItems).toBeUndefined();
    expect(sessionItems(state, session.id)[0]).toMatchObject({
      retry_round: 3, retry_passed: false, status: 'done',
    });

    // (d) Phiên kết thúc được dù từ chưa qua sạch
    const done = await call('post', '/sessions/:id/complete', { params: { id: session.id } });
    expect(done.status).toBe(200);
    expect(done.body.session.status).toBe('completed');

    // (e) Grade + lịch FSRS giữ nguyên bất kể kết quả vòng làm lại:
    // hạng vẫn Good, reps vẫn 1, hạn không nhúc nhích, không thêm log;
    // wrong_total toàn cục vẫn cộng mọi lần sai ở vòng làm lại (1 + 2 + 1 + 1)
    expect(sessionItems(state, session.id)[0].grade).toBe(3);
    const cardAfter = getCard(state, 'simmer')!;
    expect(cardAfter.reps).toBe(1);
    expect(new Date(cardAfter.due_at as any).getTime()).toBe(dueBefore);
    expect(cardAfter.wrong_total).toBe(5);
    expect(state.logs).toHaveLength(1);
  });
});

describe('chuỗi stage theo item_kind và audio', () => {
  it('item review: identify → listen → spell; sai tích luỹ xuyên stage, hạn theo tổng đã lọc', async () => {
    setSettings({ new_per_day: 1 });
    seedCard(state, { word: 'dog', learning_state: 'REVIEWING', reps: 2, due_at: daysFromNow(-1) });
    const session = await createSessionOk();
    const item = session.items[0];
    expect(item).toMatchObject({ word: 'dog', kind: 'review', stage: 'identify' });

    let r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 2, selfRating: 'know' });
    expect(r.body.item).toMatchObject({ stage: 'listen', wrongTimes: 2 });
    r = await submit(session.id, item.id, { stage: 'listen', wrongTimes: 2 });
    expect(r.body.item).toMatchObject({ stage: 'spell', wrongTimes: 4 });
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0 });
    // Đã lọc 4 (đáng Hard) nhưng self_rating 'know' ĐÃ LƯU ở identify
    // ép tối thiểu Good theo 2.3 (migration 023); hạn do FSRS quyết
    // theo HẠNG ĐÃ CHỐT (Good): thẻ tiền-FSRS (stability NULL) được
    // khởi tạo như thẻ mới → ≈2 ngày (đợt 2: lịch theo số sai, +1);
    // thẻ đã có lịch → REVIEWING, reps 2→3
    expect(r.body.item).toMatchObject({ status: 'done', grade: 3, gradeLabel: 'Good' });
    expectDueInDays(r.body.item.nextDueAt, 1, 4);
    const card = getCard(state, 'dog')!;
    expect(card.learning_state).toBe('REVIEWING');
    expect(card.reps).toBe(3);
    expect(card.stability).toBeGreaterThan(0);
  });

  it('từ không có audio: chuỗi bỏ listen (follow → spell → identify)', async () => {
    setSettings({ new_per_day: 1 });
    seedEvent(state, { word: 'banana' }); // banana: audio_url = null
    const session = await createSessionOk();
    const item = session.items[0];
    let r = await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    expect(r.body.item.stage).toBe('spell');
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 2 });
    expect(r.body.item.stage).toBe('identify');
    r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0 });
    // 2 sai đã lọc → Good theo ngưỡng (≤3); FSRS theo hạng Good của
    // thẻ mới → ≈2 ngày (đợt 2 lịch cố định theo số sai là +1 ngày)
    expect(r.body.item).toMatchObject({ status: 'done', grade: 3, gradeLabel: 'Good' });
    expectDueInDays(r.body.item.nextDueAt, 1, 4);
  });
});

describe('grade biên + ghi đè identify (item new/lookup — identify là stage cuối)', () => {
  async function runCleanUntilIdentify(word: string, spellWrong: number) {
    setSettings({ new_per_day: 1 });
    seedEvent(state, { word });
    const session = await createSessionOk();
    const item = session.items.find((i: any) => i.word === word);
    await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 });
    await submit(session.id, item.id, { stage: 'listen', wrongTimes: 0 });
    await submit(session.id, item.id, { stage: 'spell', wrongTimes: spellWrong });
    return { session, item };
  }

  it('0 sai đã lọc → Easy (4), hạn FSRS của thẻ mới (≈10 ngày)', async () => {
    const { session, item } = await runCleanUntilIdentify('apple', 0);
    const r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0 });
    expect(r.body.item).toMatchObject({ status: 'done', grade: 4, gradeLabel: 'Easy' });
    // Fuzz của FSRS (enable_fuzz=true) làm hạn Easy thẻ mới dao động ~6–11 ngày quanh danh định — biên dưới nới xuống 5 để test không flake theo lượt chạy.
    expectDueInDays(r.body.item.nextDueAt, 5, 14);
  });

  it('7 sai đã lọc → Again (1), hạn ở bước học trong ngày (10 phút)', async () => {
    const { session, item } = await runCleanUntilIdentify('govern', 7);
    const r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0 });
    expect(r.body.item).toMatchObject({ status: 'done', grade: 1, gradeLabel: 'Again' });
    expectDueWithinMinutes(r.body.item.nextDueAt, 30);
  });

  it('"Biết" nâng hạng lên tối thiểu Good dù 5 sai (hạn FSRS theo hạng Good)', async () => {
    const { session, item } = await runCleanUntilIdentify('govern', 5);
    const r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0, selfRating: 'know' });
    expect(r.body.item).toMatchObject({ status: 'done', grade: 3, gradeLabel: 'Good' });
    expectDueInDays(r.body.item.nextDueAt, 1, 4);
  });

  it('"Không biết" → Again bất kể 0 sai (hạn ở bước học 10 phút), và tính thêm 1 sai đã lọc', async () => {
    const { session, item } = await runCleanUntilIdentify('ancient', 0);
    const r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0, selfRating: 'dontknow' });
    expect(r.body.item).toMatchObject({ status: 'done', grade: 1, gradeLabel: 'Again' });
    expectDueWithinMinutes(r.body.item.nextDueAt, 30);
    expect(state.logs[0].wrong_times).toBe(1);
  });

  it('"Đã thuộc" ở identify: item skipped, thẻ MASTERED không xoá, không ghi log hạng', async () => {
    // cefr_levels C2 (từ điển giả không có) để gói chỉ gồm đúng item review này
    setSettings({ new_per_day: 1, cefr_levels: ['C2'] });
    seedCard(state, { word: 'bird', learning_state: 'REVIEWING', reps: 3, due_at: daysFromNow(-1) });
    const session = await createSessionOk();
    expect(session.totalItems).toBe(1);
    const item = session.items[0];
    const r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0, selfRating: 'mastered' });
    expect(r.body.item).toMatchObject({ status: 'skipped', mastered: true });
    const card = getCard(state, 'bird')!;
    expect(card.learning_state).toBe('MASTERED');
    expect(card.mastered_at).toBeTruthy();
    expect(card.reps).toBe(3); // lịch sử giữ nguyên — không xoá thẻ
    expect(state.logs).toHaveLength(0);
    const done = await call('post', '/sessions/:id/complete', { params: { id: session.id } });
    expect(done.status).toBe(200);
  });
});

describe('migration 023 — self_rating đã lưu + duration_ms cộng dồn (item review)', () => {
  it('"Không biết" ở identify (stage đầu) được lưu và ép Again ở stage cuối; hạn ở bước học lại 10 phút', async () => {
    setSettings({ new_per_day: 1 });
    seedCard(state, { word: 'dog', learning_state: 'REVIEWING', reps: 2, due_at: daysFromNow(-1) });
    const session = await createSessionOk();
    const item = session.items[0];
    expect(item).toMatchObject({ word: 'dog', kind: 'review', stage: 'identify' });

    // Lượt bấm "Không biết" tính 1 sai phía client (mục 4.3) + 1 sai
    // cộng thêm phía server → đã lọc 2; rating phải được LƯU trên item.
    let r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 1, selfRating: 'dontknow', durationMs: 1000 });
    expect(r.body.item).toMatchObject({ stage: 'listen', wrongTimes: 2 });
    expect(sessionItems(state, session.id)[0].self_rating).toBe('dontknow');

    r = await submit(session.id, item.id, { stage: 'listen', wrongTimes: 0, durationMs: 2000 });
    expect(r.body.item).toMatchObject({ stage: 'spell', wrongTimes: 2 });
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0, durationMs: 3000 });
    // Không ghi đè thì đã lọc 2 → Good; self_rating ĐÃ LƯU ép Again
    // (mục 2.3); FSRS cho Again ở thẻ (đang được khởi tạo từ tiền-FSRS)
    // → bước học lại 10 phút trong ngày (đợt 2 lịch cố định là +1 ngày).
    expect(r.body.item).toMatchObject({ status: 'done', grade: 1, gradeLabel: 'Again' });
    expectDueWithinMinutes(r.body.item.nextDueAt, 30);
    expectDueWithinMinutes(getCard(state, 'dog')!.due_at, 30);
    expect(state.logs).toHaveLength(1);
    expect(state.logs[0]).toMatchObject({ grade: 1, wrong_times: 2 });
    expect(sessionItems(state, session.id)[0].duration_ms).toBe(6000);
  });

  it('"Biết" ở identify (stage đầu) được lưu: sai 5 lần ở spell vẫn tối thiểu Good', async () => {
    setSettings({ new_per_day: 1 });
    seedCard(state, { word: 'dog', learning_state: 'REVIEWING', reps: 1, due_at: daysFromNow(-2) });
    const session = await createSessionOk();
    const item = session.items[0];

    let r = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0, selfRating: 'know' });
    expect(r.body.item).toMatchObject({ stage: 'listen', wrongTimes: 0 });
    expect(sessionItems(state, session.id)[0].self_rating).toBe('know');
    r = await submit(session.id, item.id, { stage: 'listen', wrongTimes: 0 });
    expect(r.body.item).toMatchObject({ stage: 'spell', wrongTimes: 0 });
    r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 5 });
    // Đã lọc 5 → Hard theo ngưỡng; 'know' ĐÃ LƯU nâng lên Good (mục 2.3)
    expect(r.body.item).toMatchObject({ status: 'done', grade: 3, gradeLabel: 'Good' });
    expect(state.logs[0]).toMatchObject({ grade: 3, wrong_times: 5 });
  });

  it('durationMs cộng dồn qua 3 stage và hiện trong payload GET; vượt trần 30 phút/stage thì kẹp về trần', async () => {
    setSettings({ new_per_day: 1 });
    seedCard(state, { word: 'dog', learning_state: 'REVIEWING', reps: 1, due_at: daysFromNow(-1) });
    const session = await createSessionOk();
    const item = session.items[0];

    // Âm → vẫn 422, stage không đổi
    expect((await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0, durationMs: -5 })).status).toBe(422);

    // Vượt trần (người học treo phiên quá lâu rồi làm tiếp): KHÔNG từ
    // chối nữa — kết quả được nhận, thời lượng kẹp về đúng trần.
    const over = await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0, durationMs: 1800001 });
    expect(over.status).toBe(200);
    await submit(session.id, item.id, { stage: 'listen', wrongTimes: 0, durationMs: 2500 });
    const r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0, durationMs: 3500 });
    expect(r.body.item.status).toBe('done');

    expect(sessionItems(state, session.id)[0].duration_ms).toBe(1806000);
    const view = await call('get', '/sessions/:id', { params: { id: session.id } });
    expect(view.status).toBe(200);
    expect(view.body.items[0].durationMs).toBe(1806000);
  });
});

describe('thuộc tự động (mục 2.5 bước 1)', () => {
  it('3 lần gặp liên tiếp đều 0 sai đã lọc → MASTERED, log vẫn ghi đủ', async () => {
    setSettings({ new_per_day: 1 });
    const card = seedCard(state, { word: 'ancient', learning_state: 'LEARNING', reps: 2, due_at: daysFromNow(-1) });
    state.logs.push(
      { vocabulary_id: card.id, game_type: 'study', wrong_times: 0, grade: 4, result: 'easy', session_id: 's-old-1', exercise_type: 'identify', review_time: daysFromNow(-9), seq: 901 },
      { vocabulary_id: card.id, game_type: 'study', wrong_times: 0, grade: 4, result: 'easy', session_id: 's-old-2', exercise_type: 'identify', review_time: daysFromNow(-4), seq: 902 }
    );
    const session = await createSessionOk();
    const item = session.items[0];
    expect(item.kind).toBe('review');
    await submit(session.id, item.id, { stage: 'identify', wrongTimes: 0 });
    await submit(session.id, item.id, { stage: 'listen', wrongTimes: 0 });
    const r = await submit(session.id, item.id, { stage: 'spell', wrongTimes: 0 });
    expect(r.body.item).toMatchObject({ status: 'done', grade: 4 });
    const after = getCard(state, 'ancient')!;
    expect(after.learning_state).toBe('MASTERED');
    expect(after.mastered_at).toBeTruthy();
    expect(state.logs.filter((l) => l.vocabulary_id === card.id)).toHaveLength(3);
  });
});

describe('validate + sở hữu + vòng đời phiên', () => {
  it('nộp kết quả: wrongTimes âm → 422; selfRating ngoài identify → 422; phiên/item lạ → 404', async () => {
    setSettings({ new_per_day: 1 });
    seedEvent(state, { word: 'simmer' });
    const session = await createSessionOk();
    const item = session.items[0];

    expect((await submit(session.id, item.id, { stage: 'follow', wrongTimes: -1 })).status).toBe(422);
    expect((await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0, selfRating: 'know' })).status).toBe(422);
    expect((await submit(session.id, item.id, { stage: 'follow' })).status).toBe(422);
    expect((await submit('sess-khong-co', item.id, { stage: 'follow', wrongTimes: 0 })).status).toBe(404);
    expect((await submit(session.id, 'item-khong-co', { stage: 'follow', wrongTimes: 0 })).status).toBe(404);
  });

  it('lệch chủ sở hữu: GET/nộp kết quả bằng tài khoản khác → 404', async () => {
    seedEvent(state, { word: 'simmer' });
    const session = await createSessionOk();
    const item = session.items[0];
    const g = await call('get', '/sessions/:id', { params: { id: session.id } }, ACC2);
    expect(g.status).toBe(404);
    const s = await call(
      'post',
      '/sessions/:id/items/:itemId/result',
      { params: { id: session.id, itemId: item.id }, body: { stage: 'follow', wrongTimes: 0 } },
      ACC2
    );
    expect(s.status).toBe(404);
  });

  it('complete khi còn item → 409; abandon → nộp tiếp 409, complete phiên đã bỏ 409, tạo phiên mới được', async () => {
    setSettings({ new_per_day: 1 });
    seedEvent(state, { word: 'simmer' });
    const session = await createSessionOk();
    const item = session.items[0];

    const early = await call('post', '/sessions/:id/complete', { params: { id: session.id } });
    expect(early.status).toBe(409);

    const ab = await call('post', '/sessions/:id/abandon', { params: { id: session.id } });
    expect(ab.status).toBe(200);
    expect(ab.body.session.status).toBe('abandoned');

    expect((await submit(session.id, item.id, { stage: 'follow', wrongTimes: 0 })).status).toBe(409);
    expect((await call('post', '/sessions/:id/complete', { params: { id: session.id } })).status).toBe(409);

    const fresh = await call('post', '/sessions', { body: {} });
    expect(fresh.status).toBe(201);
    expect(fresh.body.session.id).not.toBe(session.id);
  });
});

// ═══════════════════════════════════════════════════════════════
// Today (3.3) + các sổ (3.7/5.3) + mastered/enqueue
// ═══════════════════════════════════════════════════════════════

describe('GET /api/vocab/today', () => {
  it('đếm đúng due/lookup/counts; có phiên mở thì kèm tóm tắt phiên', async () => {
    seedCard(state, { word: 'apple', learning_state: 'REVIEWING', reps: 1, due_at: daysFromNow(-1) });
    seedCard(state, { word: 'banana', learning_state: 'LEARNING', reps: 1, due_at: daysFromNow(-2) });
    seedCard(state, { word: 'cat', learning_state: 'MASTERED', reps: 5, mastered_at: new Date() });
    seedCard(state, { word: 'dog', learning_state: 'REVIEWING', reps: 1, is_saved: true });
    seedCard(state, { word: 'friend', learning_state: 'LEARNING', reps: 0, wrong_total: 4 });
    seedEvent(state, { word: 'simmer' });

    const r = await call('get', '/today');
    expect(r.status).toBe(200);
    expect(r.body.date).toBe(saigonToday());
    expect(r.body.openSession).toBeNull();
    expect(r.body.todaySession).toBeNull();
    expect(r.body.dueCount).toBe(2);
    expect(r.body.lookupPending).toBe(1);
    expect(r.body.counts).toEqual({ learning: 4, mastered: 1, saved: 1, wrong: 1 });

    const session = await createSessionOk();
    const r2 = await call('get', '/today');
    expect(r2.body.openSession).toMatchObject({
      id: session.id,
      doneItems: 0,
      totalItems: session.totalItems,
      currentPosition: 0,
    });
  });
});

describe('GET /api/vocab/words — các sổ', () => {
  beforeEach(() => {
    seedCard(state, { word: 'apple', is_saved: true, last_encountered_at: new Date(Date.now() - 2000) });
    seedCard(state, { word: 'banana', is_saved: true, last_encountered_at: new Date(Date.now() - 1000) });
    seedCard(state, { word: 'cat', learning_state: 'LEARNING', wrong_total: 3 });
    seedCard(state, { word: 'dog', learning_state: 'LEARNING', wrong_total: 9, due_at: daysFromNow(1) });
    seedCard(state, { word: 'friend', learning_state: 'MASTERED', reps: 4, mastered_at: new Date(Date.now() - 5000) });
    seedCard(state, { word: 'bird', learning_state: 'MASTERED', reps: 6, mastered_at: new Date(Date.now() - 1000) });
  });

  it('saved: theo lần gặp gần nhất giảm dần, kèm card rút gọn', async () => {
    const r = await call('get', '/words', { query: { book: 'saved' } });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    expect(r.body.items.map((i: any) => i.word)).toEqual(['banana', 'apple']);
    expect(r.body.items[0].card).toEqual({
      word: 'banana',
      phonetic: '/bəˈnɑː.nə/',
      cefr_level: 'A1',
      cefr_suggested: false,
      meaning_vi: 'quả chuối',
      tags: [],
    });
  });

  it('wrong: wrong_total > 0 và chưa thuộc, sai nhiều trước', async () => {
    const r = await call('get', '/words', { query: { book: 'wrong' } });
    expect(r.body.items.map((i: any) => i.word)).toEqual(['dog', 'cat']);
    expect(r.body.items[0]).toMatchObject({ wrongTotal: 9 });
  });

  it('mastered: theo mastered_at giảm dần', async () => {
    const r = await call('get', '/words', { query: { book: 'mastered' } });
    expect(r.body.items.map((i: any) => i.word)).toEqual(['bird', 'friend']);
  });

  it('learning: chưa thuộc, due_at tăng dần, chưa có lịch xuống cuối', async () => {
    const r = await call('get', '/words', { query: { book: 'learning' } });
    expect(r.body.items.map((i: any) => i.word)).toEqual(['dog', 'apple', 'banana', 'cat']);
  });

  it('phân trang: page/pageSize cắt đúng, total giữ nguyên', async () => {
    const p1 = await call('get', '/words', { query: { book: 'wrong', page: '1', pageSize: '1' } });
    expect(p1.body).toMatchObject({ total: 2, page: 1, pageSize: 1 });
    expect(p1.body.items.map((i: any) => i.word)).toEqual(['dog']);
    const p2 = await call('get', '/words', { query: { book: 'wrong', page: '2', pageSize: '1' } });
    expect(p2.body.items.map((i: any) => i.word)).toEqual(['cat']);
  });

  it('book lạ / page sai → 422', async () => {
    expect((await call('get', '/words', { query: { book: 'tat-ca' } })).status).toBe(422);
    expect((await call('get', '/words', { query: { book: 'saved', page: '0' } })).status).toBe(422);
    expect((await call('get', '/words', { query: { book: 'saved', pageSize: '101' } })).status).toBe(422);
  });
});

describe('POST /words/:word/mastered + /enqueue (3.7)', () => {
  it('mastered: đặt thuộc → bỏ thuộc khôi phục trạng thái theo lịch sử ôn', async () => {
    const r1 = await call('post', '/words/:word/mastered', {
      params: { word: 'cancel' },
      body: { mastered: true },
    });
    expect(r1.status).toBe(200);
    expect(r1.body).toEqual({ word: 'cancel', mastered: true });
    expect(getCard(state, 'cancel')?.learning_state).toBe('MASTERED');

    const r2 = await call('post', '/words/:word/mastered', {
      params: { word: 'cancel' },
      body: { mastered: false },
    });
    expect(r2.body).toEqual({ word: 'cancel', mastered: false });
    const card = getCard(state, 'cancel')!;
    expect(card.learning_state).toBe('NEW'); // reps = 0 → khôi phục NEW
    expect(card.mastered_at).toBeNull();
  });

  it('mastered: biến hình resolve về headword; mastered không phải boolean → 422; từ lạ → 404', async () => {
    const r = await call('post', '/words/:word/mastered', {
      params: { word: 'simmering' },
      body: { mastered: true },
    });
    expect(r.status).toBe(200);
    expect(r.body.word).toBe('simmer');
    expect(getCard(state, 'simmer')?.learning_state).toBe('MASTERED');

    const bad = await call('post', '/words/:word/mastered', {
      params: { word: 'cancel' },
      body: { mastered: 'yes' },
    });
    expect(bad.status).toBe(422);
    const unknown = await call('post', '/words/:word/mastered', {
      params: { word: 'zzqxunknown' },
      body: { mastered: true },
    });
    expect(unknown.status).toBe(404);
  });

  it('enqueue: ghi event không ngữ cảnh + thẻ source manual; gọi lặp không nhân đôi event; vào được phiên', async () => {
    const r1 = await call('post', '/words/:word/enqueue', { params: { word: 'cancel' } });
    expect(r1.status).toBe(201);
    expect(r1.body).toEqual({ queued: true, word: 'cancel' });
    expect(state.events).toHaveLength(1);
    expect(state.events[0]).toMatchObject({
      word: 'cancel',
      token_raw: 'cancel',
      article_id: null,
      sentence: null,
      consumed: false,
    });
    expect(getCard(state, 'cancel')?.source).toBe('manual');

    const r2 = await call('post', '/words/:word/enqueue', { params: { word: 'cancel' } });
    expect(r2.status).toBe(201);
    expect(state.events).toHaveLength(1);

    const session = await createSessionOk();
    const item = session.items.find((i: any) => i.word === 'cancel');
    expect(item).toMatchObject({ kind: 'lookup' });
  });
});
