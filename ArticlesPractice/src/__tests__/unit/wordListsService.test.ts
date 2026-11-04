// @vitest-environment jsdom
/**
 * Test service "Từ điển của tôi" (MY-DICTIONARY — hợp đồng ở
 * MY-DICTIONARY-DESIGN.md). Khoá hành vi:
 *
 *  1. getWordLists đọc { lists } và chuẩn hoá wordCount.
 *  2. createWordList POST đúng { name } lên /api/word-lists.
 *  3. addWordToList trả { added } nguyên trạng; lỗi 422 của server
 *     thành WordListApiError giữ code WORD_NOT_FOUND + message.
 *  4. addFilterToList chỉ gửi các tham số lọc đang bật, ĐÚNG tên
 *     trường của browse (level/tag/q/hasAudio/includeEstimated).
 *  5. getWordListWords mang limit/cursor và chuẩn hoá thẻ
 *     (glossVi, audioGain mặc định 1 khi payload thiếu).
 *  6. removeWordFromList DELETE đúng URL đã encode từ.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  addFilterToList,
  addWordToList,
  createWordList,
  getWordListWords,
  getWordLists,
  removeWordFromList,
  WordListApiError,
} from '../../services/wordLists';

interface FetchCall {
  url: string;
  method: string;
  body: unknown;
}

let fetchCalls: FetchCall[] = [];
let responder: (call: FetchCall) => { status: number; payload: unknown } = () => ({
  status: 200,
  payload: {},
});

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown, opts?: { method?: string; body?: string }) => {
      const call: FetchCall = {
        url: String(rawUrl),
        method: opts?.method ?? 'GET',
        body: opts?.body ? JSON.parse(opts.body) : undefined,
      };
      fetchCalls.push(call);
      const { status, payload } = responder(call);
      return {
        status,
        ok: status >= 200 && status < 300,
        json: async () => payload,
      };
    }),
  );
}

beforeEach(() => {
  responder = () => ({ status: 200, payload: {} });
  stubFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('wordLists service', () => {
  it('getWordLists: GET /api/word-lists và chuẩn hoá danh sách', async () => {
    responder = () => ({
      status: 200,
      payload: {
        lists: [
          {
            id: 'l1',
            name: 'IELTS',
            wordCount: 12,
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-02T00:00:00.000Z',
          },
          { id: 'l2', name: 'Trống', word_count: 0 },
        ],
      },
    });
    const lists = await getWordLists();
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe('/api/word-lists');
    expect(fetchCalls[0].method).toBe('GET');
    expect(lists).toEqual([
      {
        id: 'l1',
        name: 'IELTS',
        wordCount: 12,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-02T00:00:00.000Z',
      },
      { id: 'l2', name: 'Trống', wordCount: 0, createdAt: '', updatedAt: '' },
    ]);
  });

  it('createWordList: POST { name } và trả list đã chuẩn hoá', async () => {
    responder = () => ({
      status: 201,
      payload: { list: { id: 'l9', name: 'Mới', wordCount: 0, createdAt: 'x', updatedAt: 'y' } },
    });
    const list = await createWordList('Mới');
    expect(fetchCalls[0].url).toBe('/api/word-lists');
    expect(fetchCalls[0].method).toBe('POST');
    expect(fetchCalls[0].body).toEqual({ name: 'Mới' });
    expect(list.id).toBe('l9');
  });

  it('addWordToList: trả added/headword; trùng → added:false', async () => {
    responder = () => ({ status: 201, payload: { added: true, word: 'run' } });
    await expect(addWordToList('l1', 'running')).resolves.toEqual({ added: true, word: 'run' });
    expect(fetchCalls[0].url).toBe('/api/word-lists/l1/words');
    expect(fetchCalls[0].body).toEqual({ word: 'running' });

    responder = () => ({ status: 200, payload: { added: false } });
    await expect(addWordToList('l1', 'run')).resolves.toEqual({ added: false, word: undefined });
  });

  it('addWordToList: 422 WORD_NOT_FOUND thành WordListApiError giữ code + message', async () => {
    responder = () => ({
      status: 422,
      payload: { error: { code: 'WORD_NOT_FOUND', message: 'Từ “xyz” chưa có trong từ điển' } },
    });
    await expect(addWordToList('l1', 'xyz')).rejects.toMatchObject({
      name: 'WordListApiError',
      status: 422,
      code: 'WORD_NOT_FOUND',
      message: 'Từ “xyz” chưa có trong từ điển',
    });
    await expect(addWordToList('l1', 'xyz')).rejects.toBeInstanceOf(WordListApiError);
  });

  it('addFilterToList: chỉ gửi tham số đang bật với đúng tên trường của browse', async () => {
    responder = () => ({ status: 200, payload: { added: 5, matched: 8, total: 13 } });
    const result = await addFilterToList('l1', {
      level: 'B1',
      tag: null,
      q: '  app ',
      hasAudio: true,
      includeEstimated: false,
    });
    expect(fetchCalls[0].url).toBe('/api/word-lists/l1/words/from-filter');
    expect(fetchCalls[0].method).toBe('POST');
    expect(fetchCalls[0].body).toEqual({ level: 'B1', q: 'app', hasAudio: true });
    expect(result).toEqual({ added: 5, matched: 8, total: 13 });

    // Không lọc gì: body rỗng (server hiểu là toàn bộ kho theo lọc trống của browse).
    await addFilterToList('l1', {});
    expect(fetchCalls[1].body).toEqual({});
  });

  it('getWordListWords: limit/cursor trên query và chuẩn hoá thẻ', async () => {
    responder = () => ({
      status: 200,
      payload: {
        words: [
          {
            word: 'apple',
            phonetic: '/ˈæp.əl/',
            glossVi: 'quả táo',
            cefrLevel: 'A1',
            audioUrl: 'https://example.org/apple.mp3',
            audioGain: 0.64,
          },
          { word: 'zebra', phonetic: null, glossVi: null, cefrLevel: 'C2', audioUrl: null },
        ],
        nextCursor: 'zebra',
      },
    });
    const page = await getWordListWords('l1', 'apple', 50);
    expect(fetchCalls[0].url).toBe('/api/word-lists/l1/words?limit=50&cursor=apple');
    expect(page.nextCursor).toBe('zebra');
    expect(page.words[0]).toEqual({
      word: 'apple',
      phonetic: '/ˈæp.əl/',
      glossVi: 'quả táo',
      cefrLevel: 'A1',
      audioUrl: 'https://example.org/apple.mp3',
      audioGain: 0.64,
    });
    // Thiếu audioGain → chuẩn hoá về 1 (phát nguyên mức).
    expect(page.words[1].audioGain).toBe(1);
    expect(page.words[1].cefrLevel).toBe('C2');
  });

  it('removeWordFromList: DELETE đúng URL đã encode', async () => {
    responder = () => ({ status: 200, payload: {} });
    await removeWordFromList('l1', 'well-known');
    expect(fetchCalls[0].url).toBe('/api/word-lists/l1/words/well-known');
    expect(fetchCalls[0].method).toBe('DELETE');
  });
});
