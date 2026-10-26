import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  recordLookup,
  setWordSaved,
  getWordSaved,
  setWordMastered,
  enqueueWord,
  getToday,
  getStats,
  getProgress,
  getVocabSettings,
  updateVocabSettings,
  createSession,
  getSession,
  submitItemResult,
  completeSession,
  getWords,
  getTags,
  VocabApiError,
} from '../../services/vocab';

function mockFetchOnce(response: { status: number; body?: unknown }) {
  const fetchMock = vi.fn(async (_url: string, _init?: unknown) => ({
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    json: async () => response.body,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('recordLookup (TT-05 — ghi vết tra)', () => {
  it('POST đúng endpoint /api/vocab/lookups kèm ngữ cảnh bài/đoạn/câu', async () => {
    const fetchMock = mockFetchOnce({ status: 201, body: { queued: true, word: 'simmer' } });

    await recordLookup('simmering', {
      articleId: '3f6d0e62-6c4f-4f3a-9d2a-1b2c3d4e5f60',
      segmentIndex: 12,
      sentence: 'Keep the sauce simmering gently.',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vocab/lookups');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(JSON.parse(String(init.body))).toEqual({
      word: 'simmering',
      articleId: '3f6d0e62-6c4f-4f3a-9d2a-1b2c3d4e5f60',
      segmentIndex: 12,
      sentence: 'Keep the sauce simmering gently.',
    });
  });

  it('không có context → gửi các trường ngữ cảnh là null', async () => {
    const fetchMock = mockFetchOnce({ status: 201, body: { queued: true, word: 'cancel' } });

    await recordLookup('cancel');

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      word: 'cancel',
      articleId: null,
      segmentIndex: null,
      sentence: null,
    });
  });

  it('nuốt lỗi mạng — không bao giờ ném ra ngoài, trả null (fire-and-forget)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));

    await expect(recordLookup('cancel')).resolves.toBeNull();
  });

  it('trả payload gồm cờ saved để popup khởi tạo nút Lưu (đợt 3)', async () => {
    mockFetchOnce({ status: 201, body: { queued: true, word: 'cancel', saved: true } });

    await expect(recordLookup('cancel')).resolves.toEqual({
      queued: true,
      word: 'cancel',
      saved: true,
    });
  });

  it('server trả lỗi (404 không resolve được từ) → trả null, không ném', async () => {
    mockFetchOnce({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } });

    await expect(recordLookup('zzqx')).resolves.toBeNull();
  });
});

describe('setWordSaved (nút Lưu từ)', () => {
  it('POST favorite và trả trạng thái saved từ response', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: { word: 'cancel', saved: true } });

    const saved = await setWordSaved('cancel', true);

    expect(saved).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vocab/words/cancel/favorite');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ saved: true });
  });

  it('URL-encode từ trong đường dẫn', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: { word: "o'clock", saved: false } });

    await setWordSaved("o'clock", false);

    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/vocab/words/o'clock/favorite");
  });

  it('endpoint lỗi → trả null để UI giữ nguyên trạng thái cũ', async () => {
    mockFetchOnce({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } });

    await expect(setWordSaved('zzqx', true)).resolves.toBeNull();
  });

  it('lỗi mạng → trả null, không ném', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));

    await expect(setWordSaved('cancel', true)).resolves.toBeNull();
  });
});

describe('getWordSaved (đọc trạng thái Lưu — vá nút Lưu trang Từ điển)', () => {
  it('GET favorite và trả cờ saved từ response (đã lưu)', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: { word: 'journey', saved: true } });

    const saved = await getWordSaved('journey');

    expect(saved).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vocab/words/journey/favorite');
    expect(init.method ?? 'GET').toBe('GET');
  });

  it('chưa lưu → trả false (không phải null)', async () => {
    mockFetchOnce({ status: 200, body: { word: 'journey', saved: false } });

    await expect(getWordSaved('journey')).resolves.toBe(false);
  });

  it('endpoint lỗi (404) → trả null để UI giữ nguyên trạng thái đang có', async () => {
    mockFetchOnce({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } });

    await expect(getWordSaved('zzqx')).resolves.toBeNull();
  });

  it('body thiếu cờ saved dạng boolean → trả null', async () => {
    mockFetchOnce({ status: 200, body: { word: 'journey' } });

    await expect(getWordSaved('journey')).resolves.toBeNull();
  });

  it('lỗi mạng → trả null, không ném', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));

    await expect(getWordSaved('journey')).resolves.toBeNull();
  });
});

describe('API phiên học (đợt 3)', () => {
  it('getToday GET /api/vocab/today kèm credentials', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: { date: '2026-10-24', openSession: null, dueCount: 3, lookupPending: 1, todaySession: null, counts: { learning: 5, mastered: 2, saved: 1, wrong: 4 } },
    });

    const today = await getToday();

    expect(today.dueCount).toBe(3);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vocab/today');
    expect(init.credentials).toBe('include');
  });

  it('getStats GET /api/vocab/stats', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: { todayMs: 1000, totalMs: 5000, totalDays: 2, week: [] },
    });

    const stats = await getStats();

    expect(stats.totalDays).toBe(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/vocab/stats');
  });

  it('getProgress GET /api/vocab/progress (đợt 4)', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: {
        levels: [{ level: 'A1', total: 1077, seen: 3, learning: 2, mastered: 1, due: 1 }],
        totals: { seen: 3, mastered: 1, dueToday: 1 },
        weekActivity: [{ date: '2026-10-24', itemsDone: 5, sessions: 1 }],
      },
    });

    const progress = await getProgress();

    expect(progress.levels[0]).toMatchObject({ level: 'A1', total: 1077, seen: 3 });
    expect(progress.totals.dueToday).toBe(1);
    expect(progress.weekActivity[0].itemsDone).toBe(5);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/vocab/progress');
  });

  it('getVocabSettings / updateVocabSettings đúng method + body', async () => {
    const getMock = mockFetchOnce({
      status: 200,
      body: { newPerDay: 15, reviewRatio: 2, easyMaxWrong: 0, goodMaxWrong: 3, hardMaxWrong: 6, cefrLevels: ['A1'] },
    });
    await getVocabSettings();
    expect(String(getMock.mock.calls[0][0])).toBe('/api/vocab/settings');

    const putMock = mockFetchOnce({
      status: 200,
      body: { newPerDay: 20, reviewRatio: 2, easyMaxWrong: 0, goodMaxWrong: 3, hardMaxWrong: 6, cefrLevels: ['A1'] },
    });
    const updated = await updateVocabSettings({ newPerDay: 20 });
    expect(updated.newPerDay).toBe(20);
    const [, init] = putMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({ newPerDay: 20 });
  });

  it('createSession POST kèm sources khi được truyền', async () => {
    const fetchMock = mockFetchOnce({ status: 201, body: { session: { id: 's1' }, items: [] } });

    await createSession({ cefrLevels: ['A2', 'B1'], includeLookup: true });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vocab/sessions');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      sources: { cefrLevels: ['A2', 'B1'], includeLookup: true },
    });
  });

  it('createSession không sources → body rỗng {}', async () => {
    const fetchMock = mockFetchOnce({ status: 201, body: { session: { id: 's1' }, items: [] } });

    await createSession();

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({});
  });

  it('createSession truyền sources.tags (lớp thẻ) nguyên vẹn vào body', async () => {
    const fetchMock = mockFetchOnce({ status: 201, body: { session: { id: 's1' }, items: [] } });

    await createSession({ cefrLevels: ['B1'], includeLookup: true, tags: ['ielts', 'academic'] });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      sources: { cefrLevels: ['B1'], includeLookup: true, tags: ['ielts', 'academic'] },
    });
  });

  it('getSession GET đúng đường dẫn', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: { session: { id: 's1' }, items: [] } });

    await getSession('s1');

    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/vocab/sessions/s1');
  });

  it('submitItemResult POST đúng URL + body (hợp đồng identify: wrongTimes 0 + selfRating)', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: {
        item: { id: 'i1', word: 'simmer', status: 'done', stage: 'identify', wrongTimes: 1, grade: 1, gradeLabel: 'Again', nextDueAt: '2026-10-25T00:00:00.000Z' },
        session: { doneItems: 1, totalItems: 3, currentPosition: 1, status: 'in_progress' },
        nextItemId: 'i2',
      },
    });

    const res = await submitItemResult('s1', 'i1', {
      stage: 'identify',
      wrongTimes: 0,
      durationMs: 4200,
      selfRating: 'dontknow',
    });

    expect(res.item.gradeLabel).toBe('Again');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vocab/sessions/s1/items/i1/result');
    expect(JSON.parse(String(init.body))).toEqual({
      stage: 'identify',
      wrongTimes: 0,
      durationMs: 4200,
      selfRating: 'dontknow',
    });
  });

  it('completeSession POST /complete', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: { session: { id: 's1', status: 'completed' }, items: [] } });

    await completeSession('s1');

    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/vocab/sessions/s1/complete');
  });

  it('getWords GET kèm book + phân trang', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: { items: [], total: 0, page: 2, pageSize: 20 },
    });

    const page = await getWords('wrong', 2, 20);

    expect(page.page).toBe(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/vocab/words?book=wrong&page=2&pageSize=20');
  });

  it('lỗi nghiệp vụ → ném VocabApiError mang code + message của server', async () => {
    mockFetchOnce({
      status: 409,
      body: { error: { code: 'EMPTY_PACKAGE', message: 'Chưa có từ nào để học với nguồn đã chọn' } },
    });

    await expect(createSession()).rejects.toMatchObject({
      name: 'VocabApiError',
      status: 409,
      code: 'EMPTY_PACKAGE',
      message: 'Chưa có từ nào để học với nguồn đã chọn',
    });
    await expect(createSession()).rejects.toBeInstanceOf(VocabApiError);
  });
});

describe('getTags (lớp thẻ kỳ thi)', () => {
  it('GET /api/vocab/tags kèm credentials và trả danh mục thẻ', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: {
        tags: [
          { key: 'cambridge', label: 'Cambridge', description: 'Cambridge PET/FCE', wordCount: 2521 },
          { key: 'ielts', label: 'IELTS', description: 'AWL', wordCount: 524 },
        ],
      },
    });

    const res = await getTags();

    expect(res.tags).toHaveLength(2);
    expect(res.tags[0]).toMatchObject({ key: 'cambridge', label: 'Cambridge', wordCount: 2521 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vocab/tags');
    expect(init.credentials).toBe('include');
  });

  it('lỗi server → ném VocabApiError (store tự nuốt và ẩn khối thẻ)', async () => {
    mockFetchOnce({ status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'x' } } });

    await expect(getTags()).rejects.toBeInstanceOf(VocabApiError);
  });
});

describe('setWordMastered / enqueueWord (trang sổ)', () => {
  it('setWordMastered POST /mastered và trả trạng thái từ response', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: { word: 'cancel', mastered: true } });

    await expect(setWordMastered('cancel', true)).resolves.toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/vocab/words/cancel/mastered');
    expect(JSON.parse(String(init.body))).toEqual({ mastered: true });
  });

  it('setWordMastered lỗi → null', async () => {
    mockFetchOnce({ status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'x' } } });
    await expect(setWordMastered('cancel', true)).resolves.toBeNull();
  });

  it('enqueueWord POST /enqueue → true khi queued', async () => {
    const fetchMock = mockFetchOnce({ status: 201, body: { queued: true, word: 'cancel' } });

    await expect(enqueueWord('cancel')).resolves.toBe(true);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/vocab/words/cancel/enqueue');
  });

  it('enqueueWord lỗi → false', async () => {
    mockFetchOnce({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } });
    await expect(enqueueWord('zzqx')).resolves.toBe(false);
  });
});
