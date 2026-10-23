import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock CẢ HAI SDK: createChatClient phải chọn đúng gói theo provider —
// groq → groq-sdk (không baseURL lạ); gemini → gói openai với baseURL
// Google (groq-sdk ghép cứng hậu tố /openai/v1 nên dùng nó cho Gemini
// sẽ ra URL nhân đôi → 404; xem llm.ts).
const groqCtorCalls: any[] = [];
const openaiCtorCalls: any[] = [];
const groqCreateMock = vi.fn();
const openaiCreateMock = vi.fn();
vi.mock('groq-sdk', () => ({
  default: class MockGroq {
    constructor(opts: any) {
      groqCtorCalls.push(opts);
    }
    chat = { completions: { create: groqCreateMock } };
  },
}));
vi.mock('openai', () => ({
  default: class MockOpenAI {
    constructor(opts: any) {
      openaiCtorCalls.push(opts);
    }
    chat = { completions: { create: openaiCreateMock } };
  },
}));

import { llmProvider, chatModel, createChatClient, isRateLimitError, quotaRetryDelayMs } from '../../pipeline/llm';

const ENV_KEYS = ['LLM_PROVIDER', 'GROQ_API_KEY', 'GROQ_CHAT_MODEL', 'GEMINI_API_KEY', 'GEMINI_MODEL'] as const;
const saved: Record<string, string | undefined> = {};

describe('llm — chọn provider/model/client qua env', () => {
  beforeEach(() => {
    groqCtorCalls.length = 0;
    openaiCtorCalls.length = 0;
    groqCreateMock.mockReset();
    openaiCreateMock.mockReset();
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    process.env.GROQ_API_KEY = 'groq-key-test';
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('mặc định: provider groq, model openai/gpt-oss-20b, client từ groq-sdk không baseURL lạ', () => {
    expect(llmProvider()).toBe('groq');
    expect(chatModel()).toBe('openai/gpt-oss-20b');
    createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(groqCtorCalls).toHaveLength(1);
    expect(openaiCtorCalls).toHaveLength(0);
    expect(groqCtorCalls[0].apiKey).toBe('groq-key-test');
    expect(groqCtorCalls[0].baseURL).toBeUndefined();
  });

  it('GROQ_CHAT_MODEL override được tôn trọng ở provider groq', () => {
    process.env.GROQ_CHAT_MODEL = 'openai/gpt-oss-120b';
    expect(chatModel()).toBe('openai/gpt-oss-120b');
  });

  it('LLM_PROVIDER=gemini: client chính từ gói openai (baseURL Google đúng), kèm client Groq dự phòng', () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    expect(llmProvider()).toBe('gemini');
    expect(chatModel()).toBe('gemini-3.5-flash-lite');
    createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(openaiCtorCalls).toHaveLength(1);
    expect(openaiCtorCalls[0].apiKey).toBe('gemini-key-test');
    // baseURL phải kết thúc đúng ở /v1beta/openai — gói openai tự ghép
    // /chat/completions; thừa đoạn nào là URL nhân đôi (lỗi live 2026-10-23).
    expect(openaiCtorCalls[0].baseURL).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
    // Client dự phòng Groq được tạo sẵn (vì GROQ_API_KEY có mặt trong test).
    expect(groqCtorCalls).toHaveLength(1);
    expect(groqCtorCalls[0].apiKey).toBe('groq-key-test');
  });

  it('failover: Gemini dính 429 → lời gọi được Groq trả lời, model được viết lại, các lời gọi sau đi thẳng Groq', async () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    const err429: any = new Error('429 quota exceeded');
    err429.status = 429;
    openaiCreateMock.mockRejectedValue(err429);
    groqCreateMock.mockResolvedValue({ choices: [{ message: { content: 'từ Groq' } }] });

    const client = createChatClient({ timeout: 1000, maxRetries: 1 });
    const r1 = await client.chat.completions.create({ model: 'gemini-3.5-flash-lite', messages: [] });
    expect(r1.choices[0].message.content).toBe('từ Groq');
    // Model gửi sang Groq phải là model Groq, không phải tên model Gemini.
    expect(groqCreateMock.mock.calls[0][0].model).toBe('openai/gpt-oss-20b');

    // Đang trong thời gian nguội 5 phút: không thử Gemini nữa.
    await client.chat.completions.create({ model: 'gemini-3.5-flash-lite', messages: [] });
    expect(openaiCreateMock).toHaveBeenCalledTimes(1);
    expect(groqCreateMock).toHaveBeenCalledTimes(2);
  });

  it('failover: hết thời gian nguội thì thử lại Gemini', async () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    const err429: any = new Error('429 quota exceeded');
    err429.status = 429;
    openaiCreateMock.mockRejectedValueOnce(err429);
    openaiCreateMock.mockResolvedValue({ choices: [{ message: { content: 'từ Gemini' } }] });
    groqCreateMock.mockResolvedValue({ choices: [{ message: { content: 'từ Groq' } }] });

    const nowSpy = vi.spyOn(Date, 'now');
    try {
      const t0 = Date.now();
      nowSpy.mockImplementation(() => t0);
      const client = createChatClient({ timeout: 1000, maxRetries: 1 });
      await client.chat.completions.create({ model: 'gemini-3.5-flash-lite', messages: [] });
      expect(groqCreateMock).toHaveBeenCalledTimes(1);
      // Nhảy đồng hồ qua 5 phút nguội → lời gọi sau phải thử Gemini lại.
      nowSpy.mockImplementation(() => t0 + 6 * 60 * 1000);
      const r = await client.chat.completions.create({ model: 'gemini-3.5-flash-lite', messages: [] });
      expect(r.choices[0].message.content).toBe('từ Gemini');
      expect(openaiCreateMock).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('failover: lỗi KHÔNG phải 429 ở Gemini thì ném tiếp, không đụng Groq', async () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    openaiCreateMock.mockRejectedValue(new Error('500 boom'));
    const client = createChatClient({ timeout: 1000, maxRetries: 1 });
    await expect(client.chat.completions.create({ model: 'm', messages: [] })).rejects.toThrow('500 boom');
    expect(groqCreateMock).not.toHaveBeenCalled();
  });

  it('provider gemini mà KHÔNG có GROQ_API_KEY: không bọc failover, 429 ném thẳng', async () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    delete process.env.GROQ_API_KEY;
    const err429: any = new Error('429 quota exceeded');
    err429.status = 429;
    openaiCreateMock.mockRejectedValue(err429);
    const client = createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(groqCtorCalls).toHaveLength(0);
    await expect(client.chat.completions.create({ model: 'm', messages: [] })).rejects.toThrow('429');
  });

  it('GEMINI_MODEL override được tôn trọng ở provider gemini', () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_MODEL = 'gemini-3.1-flash-lite';
    expect(chatModel()).toBe('gemini-3.1-flash-lite');
  });

  it('provider gemini mà thiếu GEMINI_API_KEY: ném lỗi rõ ràng, không tạo client nào', () => {
    process.env.LLM_PROVIDER = 'gemini';
    expect(() => createChatClient({ timeout: 1000, maxRetries: 1 })).toThrow(/GEMINI_API_KEY/);
    expect(openaiCtorCalls).toHaveLength(0);
    expect(groqCtorCalls).toHaveLength(0);
  });

  it('isRateLimitError: nhận diện 429 qua status, code và nội dung message', () => {
    expect(isRateLimitError({ status: 429 })).toBe(true);
    expect(isRateLimitError({ code: '429' })).toBe(true);
    expect(isRateLimitError(new Error('429 Too Many Requests'))).toBe(true);
    expect(isRateLimitError(new Error('You exceeded your current quota'))).toBe(true);
    expect(isRateLimitError(new Error('Rate limit reached for model'))).toBe(true);
    expect(isRateLimitError(new Error('500 Internal Server Error'))).toBe(false);
    expect(isRateLimitError(new Error('socket timeout'))).toBe(false);
    expect(isRateLimitError(null)).toBe(false);
    expect(isRateLimitError(undefined)).toBe(false);
  });

  it('quotaRetryDelayMs: 30s sau lần thử đầu, 60s từ lần thứ hai', () => {
    expect(quotaRetryDelayMs(1)).toBe(30_000);
    expect(quotaRetryDelayMs(2)).toBe(60_000);
    expect(quotaRetryDelayMs(3)).toBe(60_000);
  });

  it('client tạo ra có đúng hình dạng chat.completions.create ở cả hai provider', () => {
    const c1 = createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(typeof c1.chat.completions.create).toBe('function');
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    const c2 = createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(typeof c2.chat.completions.create).toBe('function');
  });
});
