import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock CẢ HAI SDK: createChatClient phải chọn đúng gói theo provider —
// groq → groq-sdk (không baseURL lạ); gemini → gói openai với baseURL
// Google (groq-sdk ghép cứng hậu tố /openai/v1 nên dùng nó cho Gemini
// sẽ ra URL nhân đôi → 404; xem llm.ts).
const groqCtorCalls: any[] = [];
const openaiCtorCalls: any[] = [];
vi.mock('groq-sdk', () => ({
  default: class MockGroq {
    constructor(opts: any) {
      groqCtorCalls.push(opts);
    }
    chat = { completions: { create: vi.fn() } };
  },
}));
vi.mock('openai', () => ({
  default: class MockOpenAI {
    constructor(opts: any) {
      openaiCtorCalls.push(opts);
    }
    chat = { completions: { create: vi.fn() } };
  },
}));

import { llmProvider, chatModel, createChatClient } from '../../pipeline/llm';

const ENV_KEYS = ['LLM_PROVIDER', 'GROQ_API_KEY', 'GROQ_CHAT_MODEL', 'GEMINI_API_KEY', 'GEMINI_MODEL'] as const;
const saved: Record<string, string | undefined> = {};

describe('llm — chọn provider/model/client qua env', () => {
  beforeEach(() => {
    groqCtorCalls.length = 0;
    openaiCtorCalls.length = 0;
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

  it('LLM_PROVIDER=gemini: client từ gói openai, baseURL Google KHÔNG kèm hậu tố lạ, key Gemini', () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    expect(llmProvider()).toBe('gemini');
    expect(chatModel()).toBe('gemini-3.5-flash-lite');
    createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(groqCtorCalls).toHaveLength(0);
    expect(openaiCtorCalls).toHaveLength(1);
    expect(openaiCtorCalls[0].apiKey).toBe('gemini-key-test');
    // baseURL phải kết thúc đúng ở /v1beta/openai — gói openai tự ghép
    // /chat/completions; thừa đoạn nào là URL nhân đôi (lỗi live 2026-10-23).
    expect(openaiCtorCalls[0].baseURL).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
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

  it('client tạo ra có đúng hình dạng chat.completions.create ở cả hai provider', () => {
    const c1 = createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(typeof c1.chat.completions.create).toBe('function');
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    const c2 = createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(typeof c2.chat.completions.create).toBe('function');
  });
});
