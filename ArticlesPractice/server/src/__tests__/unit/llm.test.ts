import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock groq-sdk: ghi lại tham số khởi tạo để kiểm tra createChatClient
// chọn đúng key/baseURL theo provider (LLM_PROVIDER).
const ctorCalls: any[] = [];
vi.mock('groq-sdk', () => ({
  default: class MockGroq {
    constructor(opts: any) {
      ctorCalls.push(opts);
    }
    chat = { completions: { create: vi.fn() } };
  },
}));

import { llmProvider, chatModel, createChatClient, withProviderParams } from '../../pipeline/llm';

const ENV_KEYS = ['LLM_PROVIDER', 'GROQ_API_KEY', 'GROQ_CHAT_MODEL', 'GEMINI_API_KEY', 'GEMINI_MODEL'] as const;
const saved: Record<string, string | undefined> = {};

describe('llm — chọn provider/model qua env', () => {
  beforeEach(() => {
    ctorCalls.length = 0;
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

  it('mặc định: provider groq, model openai/gpt-oss-20b, client không baseURL lạ', () => {
    expect(llmProvider()).toBe('groq');
    expect(chatModel()).toBe('openai/gpt-oss-20b');
    createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(ctorCalls).toHaveLength(1);
    expect(ctorCalls[0].apiKey).toBe('groq-key-test');
    expect(ctorCalls[0].baseURL).toBeUndefined();
  });

  it('GROQ_CHAT_MODEL override được tôn trọng ở provider groq', () => {
    process.env.GROQ_CHAT_MODEL = 'openai/gpt-oss-120b';
    expect(chatModel()).toBe('openai/gpt-oss-120b');
  });

  it('LLM_PROVIDER=gemini: model mặc định 3.5-flash-lite, client trỏ endpoint Google với key Gemini', () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'gemini-key-test';
    expect(llmProvider()).toBe('gemini');
    expect(chatModel()).toBe('gemini-3.5-flash-lite');
    createChatClient({ timeout: 1000, maxRetries: 1 });
    expect(ctorCalls[0].apiKey).toBe('gemini-key-test');
    expect(ctorCalls[0].baseURL).toContain('generativelanguage.googleapis.com');
  });

  it('GEMINI_MODEL override được tôn trọng ở provider gemini', () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_MODEL = 'gemini-3.1-flash-lite';
    expect(chatModel()).toBe('gemini-3.1-flash-lite');
  });

  it('provider gemini mà thiếu GEMINI_API_KEY: ném lỗi rõ ràng', () => {
    process.env.LLM_PROVIDER = 'gemini';
    expect(() => createChatClient({ timeout: 1000, maxRetries: 1 })).toThrow(/GEMINI_API_KEY/);
  });

  it('withProviderParams: groq giữ nguyên, gemini gắn thinking_budget=0', () => {
    const p1 = withProviderParams({ model: 'x' } as any);
    expect((p1 as any).extra_body).toBeUndefined();

    process.env.LLM_PROVIDER = 'gemini';
    const p2 = withProviderParams({ model: 'y' } as any);
    expect((p2 as any).extra_body.google.thinking_config.thinking_budget).toBe(0);
  });
});
