/**
 * Test tiến trình học theo tài khoản (migration 032 — bảng
 * article_progress) + các route /api/practice/:articleId/progress.
 *
 * Bối cảnh lỗi gốc (2026-10-26): tiến trình chỉ ở localStorage của
 * từng trình duyệt/thiết bị → thẻ thư viện trên thiết bị khác hiện
 * "Đã học 0/37 (0%)" dù đã học nhiều lần. Bộ test này khoá hành vi
 * mới phía server:
 *  1. PUT upsert rồi GET đọc lại đúng vị trí/thống kê/thời gian.
 *  2. Vị trí KHÔNG lùi khi PUT bản cũ hơn (không kèm reset) —
 *     chống đúng lớp lỗi "tiến trình tụt về 0".
 *  3. PUT kèm reset:true thì thay toàn bộ (Học lại từ đầu).
 *  4. completed:true chốt completed_at và DÍNH (PUT thường không
 *     gỡ được); chỉ reset mới gỡ.
 *  5. Own-only: profile khác nhận 404 cho bài của người khác ở cả
 *     GET/PUT/DELETE; bài không tồn tại → 404.
 *  6. Validate: segmentIndex/wordIndex/thời gian âm hoặc sai kiểu
 *     → 422, không ghi gì.
 *  7. DELETE xoá tiến trình; GET sau DELETE trả progress: null.
 *  8. GET / (danh sách) cộng trường progress cho mỗi bài của chủ.
 *
 * Mẫu harness theo practice-difficulty.test.ts / auth-routes.test.ts:
 * pool bị mock bằng "DB giả" có trạng thái định tuyến theo nội dung
 * SQL; handler trích từ router stack, middleware auth THẬT chạy trước.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Hằng số ────────────────────────────────────────────────────

const ACC = 'acc-progress-1';
const ACC2 = 'acc-progress-2';
const PROFILE = 'profile-progress-1';
const PROFILE2 = 'profile-progress-2';
const ARTICLE = 'article-progress-1';
const ARTICLE_OTHER = 'article-progress-2';

// ─── DB giả có trạng thái ───────────────────────────────────────

interface ProgressRow {
  profile_id: string;
  article_id: string;
  segment_index: number;
  word_index: number;
  punctuation_mode: boolean;
  correct_count: number;
  wrong_count: number;
  wrong_words: string[];
  time_spent_seconds: number;
  completed_at: string | null;
  updated_at: string;
}

interface FakeState {
  owners: Map<string, string>; // articleId -> profileId
  progress: Map<string, ProgressRow>; // `${profileId}|${articleId}` -> row
  clock: number; // mốc thời gian giả tăng dần cho updated_at/completed_at
}

function freshState(): FakeState {
  return {
    owners: new Map([
      [ARTICLE, PROFILE],
      [ARTICLE_OTHER, PROFILE2],
    ]),
    progress: new Map(),
    clock: 0,
  };
}

function nextTs(state: FakeState): string {
  state.clock += 1;
  return new Date(Date.UTC(2026, 9, 26, 0, 0, state.clock)).toISOString();
}

function createFakeQuery(state: FakeState) {
  return async (sqlRaw: string, params: unknown[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw);

    if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };

    // Auth: token version + resolve profile
    if (/token_version/i.test(sql)) {
      return { rows: params[0] === ACC || params[0] === ACC2 ? [{ token_version: 0 }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      if (params[0] === ACC) return { rows: [{ id: PROFILE }] };
      if (params[0] === ACC2) return { rows: [{ id: PROFILE2 }] };
      return { rows: [] };
    }

    // resolveArticleAccess
    if (/SELECT profile_id FROM practice_articles WHERE id/i.test(sql)) {
      const owner = state.owners.get(params[0] as string);
      return { rows: owner ? [{ profile_id: owner }] : [] };
    }

    // ── article_progress ──
    if (/INSERT INTO article_progress/i.test(sql)) {
      const [profileId, articleId, seg, word, punct, correct, wrong, wrongWords, timeSpent, completedAt] =
        params as [string, string, number, number, boolean, number, number, string, number, string | null];
      const row: ProgressRow = {
        profile_id: profileId,
        article_id: articleId,
        segment_index: seg,
        word_index: word,
        punctuation_mode: punct,
        correct_count: correct,
        wrong_count: wrong,
        wrong_words: JSON.parse(wrongWords || '[]'),
        time_spent_seconds: timeSpent,
        completed_at: completedAt,
        updated_at: nextTs(state),
      };
      state.progress.set(`${profileId}|${articleId}`, row);
      return { rows: [row] };
    }

    if (/UPDATE article_progress/i.test(sql)) {
      const key = `${params[0]}|${params[1]}`;
      const row = state.progress.get(key);
      if (!row) return { rows: [] };
      if (/SET completed_at/i.test(sql)) {
        row.completed_at = params[2] as string | null;
        row.updated_at = nextTs(state);
        return { rows: [row] };
      }
      const [, , seg, word, punct, correct, wrong, wrongWords, timeSpent, completedAt] =
        params as [string, string, number, number, boolean, number, number, string, number, string | null];
      row.segment_index = seg;
      row.word_index = word;
      row.punctuation_mode = punct;
      row.correct_count = correct;
      row.wrong_count = wrong;
      row.wrong_words = JSON.parse(wrongWords || '[]');
      row.time_spent_seconds = timeSpent;
      row.completed_at = completedAt;
      row.updated_at = nextTs(state);
      return { rows: [row] };
    }

    if (/DELETE FROM article_progress/i.test(sql)) {
      state.progress.delete(`${params[0]}|${params[1]}`);
      return { rows: [] };
    }

    if (/FROM article_progress/i.test(sql)) {
      if (/= ANY/i.test(sql)) {
        const profileId = params[0] as string;
        const ids = params[1] as string[];
        const rows = ids
          .map((id) => state.progress.get(`${profileId}|${id}`))
          .filter(Boolean)
          .map((r) => ({ article_id: r!.article_id, segment_index: r!.segment_index, completed_at: r!.completed_at }));
        return { rows };
      }
      const row = state.progress.get(`${params[0]}|${params[1]}`);
      return { rows: row ? [row] : [] };
    }

    // GET / danh sách: truy vấn chính (practice_articles + segments)
    if (/FROM practice_articles pa/i.test(sql)) {
      const profileId = params[0] as string;
      const rows = [...state.owners.entries()]
        .filter(([, owner]) => owner === profileId)
        .map(([id]) => ({
          id,
          title: `Bài ${id}`,
          created_at: '2026-10-23T00:00:00.000Z',
          createdAt: '2026-10-23T00:00:00.000Z',
          segment_count: 37,
          segmentCount: 37,
          duration_seconds: 101,
          durationSeconds: 101,
        }));
      return { rows };
    }

    // Mọi SQL còn lại (độ khó TT-04 trên đường danh sách...) — route
    // tự nuốt lỗi tầng cộng thêm; ném lỗi để đi đúng nhánh rơi về null.
    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

// ─── Harness req/res ────────────────────────────────────────────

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
    send: vi.fn().mockReturnThis(),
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

async function invokeRoute(router: any, method: string, path: string, req: Request, res: Response): Promise<void> {
  const layer = router.stack.find((s: any) => s.route?.path === path && s.route?.methods?.[method]);
  if (!layer) throw new Error(`Không tìm thấy route ${method.toUpperCase()} ${path}`);
  for (const entry of layer.route.stack) {
    let advanced = false;
    await entry.handle(req, res, () => {
      advanced = true;
    });
    if (!advanced) return;
  }
}

function authReq(account: string, overrides: Record<string, unknown> = {}): Request {
  return makeReq({
    cookies: { auth_token: signToken({ accountId: account, email: 'progress@example.com', tv: 0 }) },
    params: { articleId: ARTICLE },
    ...overrides,
  });
}

let practiceRouter: any;
let state: FakeState;

beforeAll(async () => {
  practiceRouter = (await import('../../routes/practice.route')).default;
});

beforeEach(() => {
  state = freshState();
  const fakeQuery = createFakeQuery(state);
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
});

async function putProgress(account: string, body: Record<string, unknown>, articleId = ARTICLE) {
  const res = makeRes();
  await invokeRoute(practiceRouter, 'put', '/:articleId/progress', authReq(account, { body, params: { articleId } }), res);
  return res;
}

async function getProgress(account: string, articleId = ARTICLE) {
  const res = makeRes();
  await invokeRoute(practiceRouter, 'get', '/:articleId/progress', authReq(account, { params: { articleId } }), res);
  return res;
}

// ═══════════════════════════════════════════════════════════════

describe('Tiến trình theo tài khoản — PUT/GET /:articleId/progress', () => {
  it('PUT lần đầu tạo bản ghi; GET đọc lại đúng vị trí/thống kê/thời gian', async () => {
    const putRes = await putProgress(ACC, {
      segmentIndex: 5,
      wordIndex: 2,
      punctuationMode: true,
      correct: 40,
      wrong: 3,
      wrongWords: ['hello', 'world'],
      timeSpentSeconds: 120,
    });
    expect(statusOf(putRes)).toBe(200);

    const getRes = await getProgress(ACC);
    expect(statusOf(getRes)).toBe(200);
    const progress = bodyOf(getRes).progress;
    expect(progress).toMatchObject({
      segmentIndex: 5,
      wordIndex: 2,
      punctuationMode: true,
      correct: 40,
      wrong: 3,
      wrongWords: ['hello', 'world'],
      timeSpentSeconds: 120,
      completedAt: null,
    });
  });

  it('GET khi chưa có tiến trình → 200 với progress: null', async () => {
    const res = await getProgress(ACC);
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).progress).toBeNull();
  });

  it('vị trí KHÔNG lùi: PUT bản cũ hơn (không reset) giữ nguyên bản cao hơn', async () => {
    await putProgress(ACC, { segmentIndex: 12, wordIndex: 1, correct: 90, wrong: 2, timeSpentSeconds: 300 });
    const stale = await putProgress(ACC, { segmentIndex: 3, wordIndex: 0, correct: 10, wrong: 0, timeSpentSeconds: 60 });
    expect(statusOf(stale)).toBe(200);

    const progress = bodyOf(await getProgress(ACC)).progress;
    expect(progress.segmentIndex).toBe(12);
    expect(progress.wordIndex).toBe(1);
    expect(progress.correct).toBe(90);
    expect(progress.timeSpentSeconds).toBe(300);
  });

  it('PUT kèm reset:true thay toàn bộ kể cả khi vị trí thấp hơn', async () => {
    await putProgress(ACC, { segmentIndex: 12, wordIndex: 1, correct: 90, timeSpentSeconds: 300 });
    await putProgress(ACC, { segmentIndex: 1, wordIndex: 0, correct: 4, timeSpentSeconds: 20, reset: true });

    const progress = bodyOf(await getProgress(ACC)).progress;
    expect(progress.segmentIndex).toBe(1);
    expect(progress.correct).toBe(4);
  });

  it('completed:true chốt completed_at và DÍNH; reset:true gỡ được', async () => {
    await putProgress(ACC, { segmentIndex: 37, wordIndex: 0, correct: 200, timeSpentSeconds: 600, completed: true });
    let progress = bodyOf(await getProgress(ACC)).progress;
    expect(progress.completedAt).toBeTruthy();

    // PUT thường ở vị trí thấp hơn: không gỡ completed, không lùi vị trí.
    await putProgress(ACC, { segmentIndex: 2, wordIndex: 0, correct: 5, timeSpentSeconds: 30 });
    progress = bodyOf(await getProgress(ACC)).progress;
    expect(progress.completedAt).toBeTruthy();
    expect(progress.segmentIndex).toBe(37);

    // Học lại từ đầu (reset) → completed bị gỡ.
    await putProgress(ACC, { segmentIndex: 0, wordIndex: 0, correct: 0, timeSpentSeconds: 0, reset: true });
    progress = bodyOf(await getProgress(ACC)).progress;
    expect(progress.completedAt).toBeNull();
    expect(progress.segmentIndex).toBe(0);
  });

  it('own-only: profile khác nhận 404 ở GET/PUT/DELETE cho bài của người khác', async () => {
    await putProgress(ACC, { segmentIndex: 4, wordIndex: 0 });

    const getRes = await getProgress(ACC2);
    expect(statusOf(getRes)).toBe(404);

    const putRes = await putProgress(ACC2, { segmentIndex: 9, wordIndex: 0 });
    expect(statusOf(putRes)).toBe(404);

    const delRes = makeRes();
    await invokeRoute(practiceRouter, 'delete', '/:articleId/progress', authReq(ACC2), delRes);
    expect(statusOf(delRes)).toBe(404);

    // Bản ghi của chủ bài còn nguyên.
    const progress = bodyOf(await getProgress(ACC)).progress;
    expect(progress.segmentIndex).toBe(4);
  });

  it('bài không tồn tại → 404', async () => {
    const res = await getProgress(ACC, 'article-khong-ton-tai');
    expect(statusOf(res)).toBe(404);
  });

  it('validate: số âm / sai kiểu → 422 và không ghi gì', async () => {
    const bad1 = await putProgress(ACC, { segmentIndex: -1, wordIndex: 0 });
    expect(statusOf(bad1)).toBe(422);

    const bad2 = await putProgress(ACC, { segmentIndex: 2, wordIndex: 0, timeSpentSeconds: -5 });
    expect(statusOf(bad2)).toBe(422);

    const bad3 = await putProgress(ACC, { segmentIndex: 2, wordIndex: 0, wrongWords: 'khong-phai-mang' });
    expect(statusOf(bad3)).toBe(422);

    const progress = bodyOf(await getProgress(ACC)).progress;
    expect(progress).toBeNull();
  });

  it('DELETE xoá tiến trình; GET sau đó trả progress: null', async () => {
    await putProgress(ACC, { segmentIndex: 7, wordIndex: 0 });
    const delRes = makeRes();
    await invokeRoute(practiceRouter, 'delete', '/:articleId/progress', authReq(ACC), delRes);
    expect(statusOf(delRes)).toBe(200);

    const progress = bodyOf(await getProgress(ACC)).progress;
    expect(progress).toBeNull();
  });
});

describe('Tiến trình theo tài khoản — GET / danh sách cộng trường progress', () => {
  it('mỗi bài của chủ kèm progress {segmentIndex, completed}; bài chưa học → null', async () => {
    await putProgress(ACC, { segmentIndex: 12, wordIndex: 0, timeSpentSeconds: 200 });

    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', authReq(ACC, { params: {} }), res);
    expect(statusOf(res)).toBe(200);
    const rows = bodyOf(res) as Array<any>;
    const mine = rows.find((r) => r.id === ARTICLE);
    expect(mine.progress).toMatchObject({ segmentIndex: 12, completed: false });
  });

  it('bài đã hoàn thành → progress.completed = true trong danh sách', async () => {
    await putProgress(ACC, { segmentIndex: 37, wordIndex: 0, completed: true });

    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', authReq(ACC, { params: {} }), res);
    const rows = bodyOf(res) as Array<any>;
    const mine = rows.find((r) => r.id === ARTICLE);
    expect(mine.progress).toMatchObject({ segmentIndex: 37, completed: true });
  });
});
