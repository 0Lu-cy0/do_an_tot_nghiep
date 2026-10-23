import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock groq-sdk như sentence-splitter.test.ts: translator tạo client lười
// qua getGroq() và gọi chat.completions.create cho từng batch 40 câu.
const createMock = vi.fn();
vi.mock('groq-sdk', () => ({
  default: class MockGroq {
    chat = { completions: { create: createMock } };
  },
}));

import { translateSegments } from '../../pipeline/translator';

function completion(content: string) {
  return { choices: [{ message: { content } }] };
}

const ORIGINAL_KEY = process.env.GROQ_API_KEY;

describe('translator — translateSegments (mock Groq)', () => {
  beforeEach(() => {
    createMock.mockReset();
    process.env.GROQ_API_KEY = 'test-key-khong-that';
  });

  afterEach(() => {
    if (ORIGINAL_KEY === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = ORIGINAL_KEY;
  });

  it('dịch đúng định dạng đánh số: dùng luôn, gọi model 1 lần cho 1 batch', async () => {
    createMock.mockImplementation(async () => completion('1. Xin chào\n2. Tạm biệt'));
    const out = await translateSegments(['Hello', 'Goodbye']);
    expect(out).toEqual(['Xin chào', 'Tạm biệt']);
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('batch đầu trả sai định dạng (0 dòng đọc được): thử lại 1 lần rồi dùng bản dịch', async () => {
    let calls = 0;
    createMock.mockImplementation(async () => {
      calls++;
      // Lần 1: model trả văn xuôi không đánh số → parser đọc được 0 dòng.
      if (calls === 1) return completion('Xin chào. Tạm biệt.');
      return completion('1. Xin chào\n2. Tạm biệt');
    });
    const out = await translateSegments(['Hello', 'Goodbye']);
    expect(calls).toBe(2);
    expect(out).toEqual(['Xin chào', 'Tạm biệt']);
  });

  it('lần gọi đầu tiên văng lỗi (429/timeout): batch thử lại 1 lần rồi dùng bản dịch', async () => {
    let calls = 0;
    createMock.mockImplementation(async () => {
      calls++;
      // Lần 1: lỗi văng ra thay vì trả kết quả (mô phỏng 429 sau khi SDK đã retry).
      if (calls === 1) throw new Error('429 RateLimitError (mô phỏng)');
      return completion('1. Xin chào\n2. Tạm biệt');
    });
    const out = await translateSegments(['Hello', 'Goodbye']);
    expect(calls).toBe(2);
    expect(out).toEqual(['Xin chào', 'Tạm biệt']);
  });

  it('thử lại vẫn sai định dạng: fallback giữ nguyên tiếng Anh, không ném lỗi', async () => {
    createMock.mockImplementation(async () => completion('văn xuôi không đánh số'));
    const out = await translateSegments(['Hello', 'Goodbye']);
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(out).toEqual(['Hello', 'Goodbye']);
  });
});
