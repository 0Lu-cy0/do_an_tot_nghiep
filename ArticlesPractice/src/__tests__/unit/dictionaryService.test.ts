import { describe, it, expect, vi, afterEach } from 'vitest';
import { lookupWord } from '../../services/dictionary';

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
