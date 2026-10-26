import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  normalizeSearchPrefix,
  escapeLikePattern,
  searchWordSuggestions,
  resetDictionaryCaches,
} from '../../routes/wordchain/dictionary';
import { pool } from '../../db';

vi.mock('../../db', () => {
  return {
    pool: {
      query: vi.fn(),
    },
  };
});

describe('normalizeSearchPrefix', () => {
  it('chấp nhận tiền tố thường và chuẩn hoá chữ hoa/khoảng trắng', () => {
    expect(normalizeSearchPrefix('  Res ')).toBe('res');
    expect(normalizeSearchPrefix('well-being')).toBe('well-being');
    expect(normalizeSearchPrefix("don't")).toBe("don't");
  });

  it('từ chối đầu vào không dùng được làm tiền tố', () => {
    expect(normalizeSearchPrefix('')).toBeNull();
    expect(normalizeSearchPrefix('   ')).toBeNull();
    expect(normalizeSearchPrefix('123')).toBeNull();
    expect(normalizeSearchPrefix('%_')).toBeNull();
    expect(normalizeSearchPrefix('a'.repeat(33))).toBeNull();
    expect(normalizeSearchPrefix(undefined)).toBeNull();
    expect(normalizeSearchPrefix(null)).toBeNull();
    expect(normalizeSearchPrefix(42)).toBeNull();
  });
});

describe('escapeLikePattern', () => {
  it('escape đúng các ký tự đặc biệt của LIKE', () => {
    expect(escapeLikePattern('re%')).toBe('re\\%');
    expect(escapeLikePattern('a_b')).toBe('a\\_b');
    expect(escapeLikePattern('a\\b')).toBe('a\\\\b');
    expect(escapeLikePattern('plain')).toBe('plain');
  });
});

describe('searchWordSuggestions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetDictionaryCaches();
  });

  it('trả gợi ý đã ánh xạ (word + cefrLevel) từ hàng DB', async () => {
    (pool.query as any).mockResolvedValueOnce({
      rows: [
        { word: 'resilient', cefr_level: 'B2' },
        { word: 'restore', cefr_level: null },
        { word: 'result', cefr_level: '' },
      ],
    });

    const out = await searchWordSuggestions('res');
    expect(out).toEqual([
      { word: 'resilient', cefrLevel: 'B2' },
      { word: 'restore', cefrLevel: null },
      { word: 'result', cefrLevel: null },
    ]);

    const [sql, params] = (pool.query as any).mock.calls[0];
    expect(sql).toContain('FROM word_definitions');
    expect(sql).toContain("ESCAPE '\\'");
    expect(params[0]).toBe('res%');
    expect(params[1]).toBe(10);
  });

  it('tiền tố không hợp lệ → danh sách rỗng và KHÔNG chạm DB', async () => {
    await expect(searchWordSuggestions('')).resolves.toEqual([]);
    await expect(searchWordSuggestions('123')).resolves.toEqual([]);
    await expect(searchWordSuggestions(undefined)).resolves.toEqual([]);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('trần limit kẹp ở 10 kể cả khi caller xin nhiều hơn', async () => {
    (pool.query as any).mockResolvedValueOnce({ rows: [] });
    await searchWordSuggestions('a', 500);
    expect((pool.query as any).mock.calls[0][1][1]).toBe(10);
  });

  it('DB chưa có bảng từ điển (42P01) → suy giảm mềm thành danh sách rỗng', async () => {
    const schemaErr: any = new Error('relation "word_definitions" does not exist');
    schemaErr.code = '42P01';
    (pool.query as any).mockRejectedValueOnce(schemaErr);
    await expect(searchWordSuggestions('res')).resolves.toEqual([]);
  });

  it('lỗi DB khác vẫn ném ra để route trả 500', async () => {
    const boom: any = new Error('connection terminated');
    boom.code = '08006';
    (pool.query as any).mockRejectedValueOnce(boom);
    await expect(searchWordSuggestions('res')).rejects.toThrow('connection terminated');
  });
});
