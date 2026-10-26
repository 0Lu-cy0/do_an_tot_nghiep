import { describe, it, expect, vi, afterEach } from 'vitest';
import { lookupWord, searchWordSuggestions } from '../../services/dictionary';

function mockFetchOnce(response: { status: number; body?: unknown }) {
  const fetchMock = vi.fn(async (_url: string) => ({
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

describe('lookupWord (service tra từ)', () => {
  it('gọi endpoint backend của dự án, KHÔNG gọi api.dictionaryapi.dev', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: {
        word: 'book',
        phonetic: '/bʊk/',
        audio_url: 'https://example.org/book.mp3',
        definitions: [
          { pos: 'noun', meaning_en: 'a set of pages', meaning_vi: 'sách', example: null },
        ],
        cefr_level: 'A1',
        source: 'kaikki+fvdp',
      },
    });

    const outcome = await lookupWord('book');

    expect(outcome.status).toBe('success');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl).toBe('/api/wordchain/words/lookup?word=book');
    expect(calledUrl).not.toContain('dictionaryapi.dev');
    if (outcome.status === 'success') {
      expect(outcome.result.word).toBe('book');
      expect(outcome.result.cefr_level).toBe('A1');
      expect(outcome.result.definitions[0].meaning_vi).toBe('sách');
    }
  });

  it('URL-encode từ khi gọi endpoint', async () => {
    const fetchMock = mockFetchOnce({ status: 404 });
    await lookupWord('give up');
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/wordchain/words/lookup?word=give%20up');
  });

  it('404 → notfound', async () => {
    mockFetchOnce({ status: 404 });
    const outcome = await lookupWord('zzzqx');
    expect(outcome).toEqual({ status: 'notfound' });
  });

  it('429 → error với thông báo thử lại sau', async () => {
    mockFetchOnce({ status: 429 });
    const outcome = await lookupWord('book');
    expect(outcome.status).toBe('error');
    if (outcome.status === 'error') {
      expect(outcome.message).toBe('Quá nhiều yêu cầu, thử lại sau');
    }
  });

  it('mất kết nối (fetch ném lỗi) → error "Không thể kết nối"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));
    const outcome = await lookupWord('book');
    expect(outcome.status).toBe('error');
    if (outcome.status === 'error') {
      expect(outcome.message).toBe('Không thể kết nối');
    }
  });
});

describe('lookupWord — chuẩn hoá token bấm-từ-bài (Đội 7)', () => {
  it('"friends." → cắt dấu câu bao quanh, gọi API với word=friends', async () => {
    const fetchMock = mockFetchOnce({ status: 404 });
    const outcome = await lookupWord('friends.');
    expect(outcome).toEqual({ status: 'notfound' });
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/wordchain/words/lookup?word=friends');
  });

  it('"lunch," → word=lunch; "What\'s" giữ dấu nháy trong lõi', async () => {
    const fetchMock1 = mockFetchOnce({ status: 404 });
    await lookupWord('lunch,');
    expect(String(fetchMock1.mock.calls[0][0])).toBe('/api/wordchain/words/lookup?word=lunch');

    // encodeURIComponent không mã hoá dấu nháy (ký tự không dành riêng)
    // nên URL mang "what's" nguyên dạng — server vẫn phân tích đúng.
    const fetchMock2 = mockFetchOnce({ status: 404 });
    await lookupWord("What's");
    expect(String(fetchMock2.mock.calls[0][0])).toBe("/api/wordchain/words/lookup?word=what's");
  });

  it('token chỉ còn dấu câu ("...") → notfound, KHÔNG gọi API', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: {} });
    const outcome = await lookupWord('...');
    expect(outcome).toEqual({ status: 'notfound' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('422 từ server → notfound (không phải lỗi kết nối)', async () => {
    mockFetchOnce({ status: 422 });
    const outcome = await lookupWord('zzz');
    expect(outcome).toEqual({ status: 'notfound' });
  });
});

describe('searchWordSuggestions (gợi ý tiền tố cho trang Từ điển)', () => {
  it('gọi endpoint /words/search và ánh xạ kết quả (cefr lạ → null)', async () => {
    const fetchMock = mockFetchOnce({
      status: 200,
      body: {
        suggestions: [
          { word: 'resilient', cefr_level: 'B2' },
          { word: 'restore', cefr_level: null },
          { word: 'result', cefr_level: 'X9' },
        ],
      },
    });

    const out = await searchWordSuggestions('  Res ');
    expect(out).toEqual([
      { word: 'resilient', cefr_level: 'B2' },
      { word: 'restore', cefr_level: null },
      { word: 'result', cefr_level: null },
    ]);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/wordchain/words/search?q=res');
  });

  it('dưới 2 ký tự → rỗng, KHÔNG gọi API', async () => {
    const fetchMock = mockFetchOnce({ status: 200, body: { suggestions: [] } });
    await expect(searchWordSuggestions('r')).resolves.toEqual([]);
    await expect(searchWordSuggestions('')).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lỗi HTTP hoặc shape lạ → hạ cấp thành danh sách rỗng', async () => {
    mockFetchOnce({ status: 500 });
    await expect(searchWordSuggestions('res')).resolves.toEqual([]);

    mockFetchOnce({ status: 200, body: { nope: true } });
    await expect(searchWordSuggestions('res')).resolves.toEqual([]);

    mockFetchOnce({
      status: 200,
      body: { suggestions: [{ word: '' }, { nope: 1 }, { word: 'ok', cefr_level: 'A1' }] },
    });
    await expect(searchWordSuggestions('res')).resolves.toEqual([
      { word: 'ok', cefr_level: 'A1' },
    ]);
  });
});
