/**
 * Đội 7 — Đường dự phòng từ điển ngoài hỏng phải hạ cấp êm:
 * trước đây fetchFreeDictionary ném lỗi ra ngoài → lookupWord ném
 * lỗi lạ → route trả 502 UPSTREAM_ERROR cho mọi từ không có trong
 * bộ dữ liệu nội bộ (kể cả "podcast"). Nay mọi lỗi upstream
 * (mạng/timeout/HTTP lỗi) được coi như nguồn ngoài không có từ →
 * lookupWord kết thúc bằng NOT_FOUND (route trả 404).
 *
 * Mock: pool luôn trả rows rỗng (cache miss + không có biến hình),
 * fetch toàn cục bị stub theo từng ca.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { lookupWord, resetDictionaryCaches } from '../../routes/wordchain/dictionary';
import { pool } from '../../db';

vi.mock('../../db', () => {
  return {
    pool: {
      query: vi.fn(),
    },
  };
});

describe('Dictionary Service — upstream hỏng thì NOT_FOUND, không ném lỗi lạ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetDictionaryCaches();
    // Mọi truy vấn → không có dòng: cache miss, word_forms trống.
    (pool.query as any).mockImplementation(async () => ({ rows: [] }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('mạng lỗi (fetch reject) → NOT_FOUND', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('fetch failed');
    }));
    await expect(lookupWord('podcast', 'key-degrade-network')).rejects.toThrow('NOT_FOUND');
  });

  it('timeout (AbortSignal.timeout) → NOT_FOUND', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }));
    await expect(lookupWord('podcast', 'key-degrade-timeout')).rejects.toThrow('NOT_FOUND');
  });

  it('HTTP 500 từ upstream → NOT_FOUND', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 500, ok: false, json: async () => ({}) })));
    await expect(lookupWord('xerox', 'key-degrade-500')).rejects.toThrow('NOT_FOUND');
  });

  it('HTTP 404 từ upstream → NOT_FOUND (hành vi cũ, giữ nguyên)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) })));
    await expect(lookupWord('wendy', 'key-degrade-404')).rejects.toThrow('NOT_FOUND');
  });
});
