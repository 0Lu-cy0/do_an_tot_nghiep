import { describe, it, expect, vi, beforeEach } from 'vitest';
import { lookupWord, resetDictionaryCaches } from '../../routes/wordchain/dictionary';
import { pool } from '../../db';

vi.mock('../../db', () => {
  return {
    pool: {
      query: vi.fn(),
    },
  };
});

describe('Dictionary Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetDictionaryCaches();
  });

  it('should return cached result if word exists in cache', async () => {
    const mockResult = {
      rows: [
        {
          word: 'test',
          phonetic: '/test/',
          audio_url: 'http://test.com/audio.mp3',
          definitions: [
            { pos: 'noun', meaning_en: 'a test', meaning_vi: 'bài kiểm tra', example: null },
          ],
        },
      ],
    };
    (pool.query as any).mockResolvedValueOnce(mockResult);

    const result = await lookupWord('test', 'client-ip');
    expect(result.word).toBe('test');
    expect(result.cached).toBe(true);
    expect(result.definitions[0].meaning_vi).toBe('bài kiểm tra');
    expect(pool.query).toHaveBeenCalledTimes(1);
  });
});
