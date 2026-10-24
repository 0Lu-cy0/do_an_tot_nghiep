import { describe, it, expect, vi, afterEach } from 'vitest';
import { recordLookup, setWordSaved } from '../../services/vocab';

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

  it('nuốt lỗi mạng — không bao giờ ném ra ngoài (fire-and-forget)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));

    await expect(recordLookup('cancel')).resolves.toBeUndefined();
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
