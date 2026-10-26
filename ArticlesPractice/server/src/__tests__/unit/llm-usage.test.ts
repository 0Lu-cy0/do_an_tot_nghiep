/**
 * TT-02 đợt 2 — DX-31 TỐI THIỂU: bộ đếm lời gọi LLM trong llm.ts
 * (thiết kế mục 7):
 *
 *  1. Mọi client từ createChatClient đều qua bộ đếm: lời gọi
 *     thành công tăng calls/succeeded và cộng token từ
 *     response.usage khi provider trả về; không có usage → hai
 *     đếm token giữ null.
 *  2. Lời gọi lỗi tăng failed; lỗi 429 tăng thêm rateLimited; lỗi
 *     vẫn ném lại nguyên vẹn cho lớp trên.
 *  3. Đếm tách theo purpose: mặc định 'pipeline', truyền
 *     'diagnosis'/'dictionary' thì vào đúng ngăn; tổng ở tầng
 *     trên là cộng dồn mọi ngăn.
 *  4. Vượt ngưỡng env LLM_DAILY_CALL_WARN → console.error cảnh
 *     báo ĐÚNG MỘT LẦN trong ngày (chỉ log, không chặn).
 *
 * Mock SDK như llm.test.ts; không gọi API thật ra ngoài.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const groqCreateMock = vi.fn();
vi.mock('groq-sdk', () => ({
  default: class MockGroq {
    chat = { completions: { create: groqCreateMock } };
  },
}));
vi.mock('openai', () => ({
  default: class MockOpenAI {
    chat = { completions: { create: vi.fn() } };
  },
}));

import { createChatClient, llmUsageStatus, _resetLlmUsage } from '../../pipeline/llm';

const ENV_KEYS = ['LLM_PROVIDER', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'GEMINI_API_KEYS', 'LLM_DAILY_CALL_WARN'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.GROQ_API_KEY = 'test-groq-key';
  groqCreateMock.mockReset();
  _resetLlmUsage();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

describe('llm DX-31 — bộ đếm lời gọi theo purpose', () => {
  it('lời gọi thành công có usage → đếm calls/succeeded + cộng token', async () => {
    groqCreateMock.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
      usage: { prompt_tokens: 120, completion_tokens: 30 },
    });
    const client = createChatClient({ timeout: 1000, maxRetries: 0 });

    await client.chat.completions.create({ model: 'x', messages: [] });
    await client.chat.completions.create({ model: 'x', messages: [] });

    const status = llmUsageStatus();
    expect(status.calls).toBe(2);
    expect(status.succeeded).toBe(2);
    expect(status.failed).toBe(0);
    expect(status.promptTokens).toBe(240);
    expect(status.completionTokens).toBe(60);
    expect(status.byPurpose.pipeline.calls).toBe(2);
    expect(status.byPurpose.diagnosis.calls).toBe(0);
    expect(status.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('phản hồi không có usage → đếm token giữ null, vẫn đếm lời gọi', async () => {
    groqCreateMock.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });
    const client = createChatClient({ timeout: 1000, maxRetries: 0 });

    await client.chat.completions.create({});

    const status = llmUsageStatus();
    expect(status.calls).toBe(1);
    expect(status.promptTokens).toBeNull();
    expect(status.completionTokens).toBeNull();
  });

  it('lời gọi lỗi → failed; lỗi 429 → thêm rateLimited; lỗi ném lại nguyên vẹn', async () => {
    const boom = new Error('boom');
    const rateLimited = Object.assign(new Error('429 quota exceeded'), { status: 429 });
    groqCreateMock.mockRejectedValueOnce(boom).mockRejectedValueOnce(rateLimited);
    const client = createChatClient({ timeout: 1000, maxRetries: 0 });

    await expect(client.chat.completions.create({})).rejects.toBe(boom);
    await expect(client.chat.completions.create({})).rejects.toBe(rateLimited);

    const status = llmUsageStatus();
    expect(status.calls).toBe(2);
    expect(status.succeeded).toBe(0);
    expect(status.failed).toBe(2);
    expect(status.rateLimited).toBe(1);
  });

  it('purpose truyền vào opts vào đúng ngăn; tổng là cộng dồn mọi ngăn', async () => {
    groqCreateMock.mockResolvedValue({ choices: [] });
    const diagnosisClient = createChatClient({ timeout: 1000, maxRetries: 0, purpose: 'diagnosis' });
    const dictionaryClient = createChatClient({ timeout: 1000, maxRetries: 0, purpose: 'dictionary' });
    const pipelineClient = createChatClient({ timeout: 1000, maxRetries: 0 });

    await diagnosisClient.chat.completions.create({});
    await dictionaryClient.chat.completions.create({});
    await pipelineClient.chat.completions.create({});

    const status = llmUsageStatus();
    expect(status.byPurpose.diagnosis.calls).toBe(1);
    expect(status.byPurpose.dictionary.calls).toBe(1);
    expect(status.byPurpose.pipeline.calls).toBe(1);
    expect(status.calls).toBe(3);
  });

  it('vượt ngưỡng LLM_DAILY_CALL_WARN → cảnh báo console.error đúng một lần, lời gọi vẫn chạy', async () => {
    process.env.LLM_DAILY_CALL_WARN = '1';
    groqCreateMock.mockResolvedValue({ choices: [] });
    const client = createChatClient({ timeout: 1000, maxRetries: 0 });

    await client.chat.completions.create({});
    await client.chat.completions.create({});
    await client.chat.completions.create({});

    const warnings = vi
      .mocked(console.error)
      .mock.calls.filter((c) => String(c[0]).includes('DX-31'));
    expect(warnings).toHaveLength(1);
    // Không chặn cứng: cả 3 lời gọi đều tới SDK
    expect(groqCreateMock).toHaveBeenCalledTimes(3);
    expect(llmUsageStatus().calls).toBe(3);
  });

  it("TT-03: purpose 'quiz' vào đúng ngăn byPurpose.quiz", async () => {
    groqCreateMock.mockResolvedValue({ choices: [] });
    const quizClient = createChatClient({ timeout: 1000, maxRetries: 0, purpose: 'quiz' });

    await quizClient.chat.completions.create({});

    const status = llmUsageStatus();
    expect(status.byPurpose.quiz.calls).toBe(1);
    expect(status.byPurpose.pipeline.calls).toBe(0);
    expect(status.byPurpose.diagnosis.calls).toBe(0);
    expect(status.calls).toBe(1);
  });

  it('_resetLlmUsage đưa bộ đếm về 0', async () => {
    groqCreateMock.mockResolvedValue({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } });
    const client = createChatClient({ timeout: 1000, maxRetries: 0 });
    await client.chat.completions.create({});

    _resetLlmUsage();

    const status = llmUsageStatus();
    expect(status.calls).toBe(0);
    expect(status.promptTokens).toBeNull();
    expect(status.byPurpose.pipeline.calls).toBe(0);
  });
});
