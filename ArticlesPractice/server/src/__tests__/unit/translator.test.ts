import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock groq-sdk như sentence-splitter.test.ts: translator tạo client lười
// qua getGroq() và gọi chat.completions.create cho từng batch 40 câu.
const createMock = vi.fn();
vi.mock('groq-sdk', () => ({
  default: class MockGroq {
    chat = { completions: { create: createMock } };
  },
}));

// Rút thời gian chờ quota xuống 1ms trong test (mặc định thật 30s/60s);
// mọi hàm llm khác giữ nguyên bản thật.
vi.mock('../../pipeline/llm', async (importOriginal) => {
  const orig = await importOriginal<any>();
  return { ...orig, quotaRetryDelayMs: () => 1 };
});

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

  it('onProgress: báo theo số batch ĐÃ XONG (1..tổng batch), không theo thứ tự batch', async () => {
    // Model "ngoan": dịch mọi dòng đánh số trong prompt thành "Bản dịch N".
    createMock.mockImplementation(async (params: any) => {
      const numbered = String(params.messages[1].content)
        .split('\n')
        .filter((l: string) => /^\d+\./.test(l));
      return completion(numbered.map((l: string) => l.replace(/^(\d+)\..*$/, '$1. Bản dịch $1')).join('\n'));
    });
    const texts = Array.from({ length: 45 }, (_, i) => `Sentence ${i + 1}`); // 2 batch: 40 + 5
    const progress: Array<[number, number]> = [];
    const out = await translateSegments(texts, (done, total) => {
      progress.push([done, total]);
    });
    expect(out).toHaveLength(45);
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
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

  it('batch dính 429 hai lần liên tiếp: chờ quota, thử lần 3 thành công — không fallback', async () => {
    let calls = 0;
    createMock.mockImplementation(async () => {
      calls++;
      if (calls <= 2) {
        const e: any = new Error('You exceeded your current quota');
        e.status = 429;
        throw e;
      }
      return completion('1. Xin chào\n2. Tạm biệt');
    });
    const out = await translateSegments(['Hello', 'Goodbye']);
    expect(calls).toBe(3);
    expect(out).toEqual(['Xin chào', 'Tạm biệt']);
  });

  it('batch dính 429 cả 3 lần thử (đã chờ quota): mới fallback giữ tiếng Anh', async () => {
    createMock.mockImplementation(async () => {
      const e: any = new Error('429 Too Many Requests');
      e.status = 429;
      throw e;
    });
    const out = await translateSegments(['Hello', 'Goodbye']);
    expect(createMock).toHaveBeenCalledTimes(3);
    expect(out).toEqual(['Hello', 'Goodbye']);
  });

  it('thử lại vẫn sai định dạng: fallback giữ nguyên tiếng Anh, không ném lỗi', async () => {
    createMock.mockImplementation(async () => completion('văn xuôi không đánh số'));
    const out = await translateSegments(['Hello', 'Goodbye']);
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(out).toEqual(['Hello', 'Goodbye']);
  });
});
