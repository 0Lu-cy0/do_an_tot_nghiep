import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock groq-sdk: splitIntoSentences tạo `new Groq(...)` rồi gọi
// groq.chat.completions.create — thay bằng mock để điều khiển đầu ra
// của "model" theo từng ca kiểm thử (phủ đủ / đánh rơi từ / retry).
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

import {
  splitIntoSentences,
  chunkTokens,
  wordCoverage,
  SPLIT_CHUNK_WORDS,
} from '../../pipeline/sentenceSplitter';
import type { WhisperWord } from '../../types/pipeline';

function makeWords(n: number): WhisperWord[] {
  return Array.from({ length: n }, (_, i) => ({ word: `w${i}`, start: i, end: i + 0.5 }));
}

function completion(lines: string[]) {
  return { choices: [{ message: { content: lines.join('\n') } }] };
}

function groupLines(words: string[], perLine = 10): string[] {
  const lines: string[] = [];
  for (let i = 0; i < words.length; i += perLine) {
    lines.push(words.slice(i, i + perLine).join(' ') + '.');
  }
  return lines;
}

/** Hành vi "model ngoan": trả lại TOÀN BỘ từ của đoạn, nhóm 10 từ/dòng. */
function echoImpl(params: any) {
  const raw: string = params.messages[1].content;
  const text = raw.replace(/^Your previous attempt[\s\S]*?\n\n/, '');
  const ws = text.split(/\s+/).filter(Boolean);
  return completion(groupLines(ws));
}

function countWords(lines: string[]): number {
  return lines.reduce((sum, l) => sum + l.replace(/\./g, '').split(/\s+/).filter(Boolean).length, 0);
}

describe('sentenceSplitter — chunkTokens / wordCoverage', () => {
  it('chia token thành các đoạn tối đa SPLIT_CHUNK_WORDS, giữ nguyên thứ tự', () => {
    const tokens = Array.from({ length: 1500 }, (_, i) => `w${i}`);
    const chunks = chunkTokens(tokens);
    expect(chunks.map(c => c.length)).toEqual([SPLIT_CHUNK_WORDS, SPLIT_CHUNK_WORDS, 100]);
    expect(chunks.flat()).toEqual(tokens);
  });

  it('wordCoverage = tỉ lệ số từ đầu ra / đầu vào', () => {
    expect(wordCoverage('một hai ba bốn', ['một hai', 'ba bốn'])).toBe(1);
    expect(wordCoverage('một hai ba bốn', ['một hai'])).toBe(0.5);
    expect(wordCoverage('', [])).toBe(1);
  });
});

const ORIGINAL_GROQ_KEY = process.env.GROQ_API_KEY;

describe('sentenceSplitter — splitIntoSentences (mock Groq)', () => {
  beforeEach(() => {
    createMock.mockReset();
    // createChatClient (pipeline/llm.ts) yêu cầu có key dù client là mock.
    process.env.GROQ_API_KEY = 'test-key-khong-that';
  });

  afterEach(() => {
    if (ORIGINAL_GROQ_KEY === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = ORIGINAL_GROQ_KEY;
  });

  it('bản chép ngắn: gọi model đúng 1 lần, giữ đủ mọi từ', async () => {
    createMock.mockImplementation(echoImpl);
    const words = makeWords(50);
    const sentences = await splitIntoSentences(words.map(w => w.word).join(' '), words);
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(countWords(sentences)).toBe(50);
  });

  it('bản chép dài: chia nhiều đoạn và ghép đủ mọi từ theo thứ tự', async () => {
    createMock.mockImplementation(echoImpl);
    const words = makeWords(1500);
    const sentences = await splitIntoSentences(words.map(w => w.word).join(' '), words);
    expect(createMock).toHaveBeenCalledTimes(3);
    expect(countWords(sentences)).toBe(1500);
    expect(sentences[0].startsWith('w0')).toBe(true);
    expect(sentences[sentences.length - 1]).toContain('w1499');
  });

  it('onProgress: báo theo số đoạn ĐÃ XONG (1..tổng đoạn), không theo thứ tự đoạn', async () => {
    createMock.mockImplementation(echoImpl);
    const words = makeWords(1500); // 3 đoạn: 700 + 700 + 100
    const progress: Array<[number, number]> = [];
    await splitIntoSentences(words.map(w => w.word).join(' '), words, (done, total) => {
      progress.push([done, total]);
    });
    // Các đoạn chạy song song và xong không theo thứ tự, nhưng biến đếm
    // hoàn thành phải tăng đều 1 → 2 → 3 và tổng luôn là số đoạn.
    expect(progress).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('đoạn phủ từ thấp: gọi lại 1 lần với prompt nghiêm hơn và giữ bản tốt hơn', async () => {
    const words = makeWords(100);
    let calls = 0;
    createMock.mockImplementation((params: any) => {
      calls++;
      const raw: string = params.messages[1].content;
      const isStrict = raw.startsWith('Your previous attempt');
      const text = raw.replace(/^Your previous attempt[\s\S]*?\n\n/, '');
      const ws = text.split(/\s+/).filter(Boolean);
      // Lần đầu "model lười": chỉ trả 40/100 từ. Lần strict: trả đủ.
      return completion(groupLines(isStrict ? ws : ws.slice(0, 40)));
    });
    const sentences = await splitIntoSentences(words.map(w => w.word).join(' '), words);
    expect(calls).toBe(2);
    expect(countWords(sentences)).toBe(100);
  });

  it('các lần gọi lại còn tệ hơn: thử đủ 3 lần, giữ bản tốt nhất, không mất thêm từ', async () => {
    const words = makeWords(100);
    let calls = 0;
    createMock.mockImplementation((params: any) => {
      calls++;
      const raw: string = params.messages[1].content;
      const isStrict = raw.startsWith('Your previous attempt');
      const text = raw.replace(/^Your previous attempt[\s\S]*?\n\n/, '');
      const ws = text.split(/\s+/).filter(Boolean);
      return completion(groupLines(isStrict ? ws.slice(0, 30) : ws.slice(0, 40)));
    });
    const sentences = await splitIntoSentences(words.map(w => w.word).join(' '), words);
    expect(calls).toBe(3);
    expect(countWords(sentences)).toBe(40);
  }, 20000);

  it('đoạn lớn bị trả rỗng ở cả 3 lần thử: tự chia đôi và cứu đủ nội dung', async () => {
    const words = makeWords(600);
    let calls = 0;
    createMock.mockImplementation((params: any) => {
      calls++;
      const raw: string = params.messages[1].content;
      const text = raw.replace(/^Your previous attempt[\s\S]*?\n\n/, '');
      const ws = text.split(/\s+/).filter(Boolean);
      // "Model" cứ gặp đoạn > 400 từ là trả rỗng; đoạn nhỏ thì làm đúng.
      if (ws.length > 400) return completion([]);
      return completion(groupLines(ws));
    });
    const sentences = await splitIntoSentences(words.map(w => w.word).join(' '), words);
    // 3 lần thử hỏng cho đoạn 600 từ + 1 lần cho mỗi nửa 300 từ.
    expect(calls).toBe(5);
    expect(countWords(sentences)).toBe(600);
  }, 20000);

  it('một lần gọi văng lỗi API: tính là lần thử hỏng rồi tự phục hồi ở lần sau', async () => {
    const words = makeWords(100);
    let calls = 0;
    createMock.mockImplementation((params: any) => {
      calls++;
      if (calls === 1) throw new Error('429 RateLimitError (mô phỏng)');
      return echoImpl(params);
    });
    const sentences = await splitIntoSentences(words.map(w => w.word).join(' '), words);
    expect(calls).toBe(2);
    expect(countWords(sentences)).toBe(100);
  }, 20000);

  it('model trả rỗng dai dẳng với đoạn nhỏ: trả mảng rỗng sau 3 lần thử, không ném lỗi', async () => {
    const words = makeWords(100);
    createMock.mockImplementation(async () => completion([]));
    const sentences = await splitIntoSentences(words.map(w => w.word).join(' '), words);
    expect(createMock).toHaveBeenCalledTimes(3);
    expect(sentences).toEqual([]);
  }, 20000);
});
