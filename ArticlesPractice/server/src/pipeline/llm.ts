import Groq from 'groq-sdk';

// ─── Chọn nhà cung cấp model chat qua env ────────────────────────────────
//
// LLM_PROVIDER=groq (mặc định) | gemini
//
// - groq:   Groq API như cũ. Model: GROQ_CHAT_MODEL, mặc định
//           openai/gpt-oss-20b (llama-3.3-70b-versatile đã bị Groq chuyển
//           sang gói Enterprise — key thường nhận 404).
// - gemini: Google Gemini qua endpoint TƯƠNG THÍCH OpenAI của AI Studio
//           (cùng giao diện chat.completions) — vẫn dùng chính class client
//           của groq-sdk, chỉ đổi baseURL + key. Model: GEMINI_MODEL, mặc
//           định gemini-3.5-flash-lite (kiểm chứng live 2026-10-23 bằng key
//           AI Studio free: gemini-2.5-flash bị khoá cho user mới, dòng
//           Flash đầy đủ trả 503 quá tải, bản Lite chạy nhanh và đúng).
//           Lý do chọn Gemini khi cần tốc độ: trần free ~250K token/phút
//           so với 8K của Groq free — nút thắt thật của pipeline.
//           Lời gọi Gemini kèm thinking_budget=0 (qua extra_body): các
//           tác vụ ở đây thuần cơ học (tách câu, dịch, gloss từ điển),
//           tắt "suy nghĩ" cho ra đáp án nhanh và đỡ tốn ngân sách token
//           đầu ra — endpoint đã chấp nhận tham số này (kiểm chứng live).
//
// Đổi provider/model đều bằng env, không sửa code; provider kia luôn là
// đường lui khi một bên gặp sự cố (hết quota ngày, quá tải...).

export type LlmProvider = 'groq' | 'gemini';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b';

export function llmProvider(): LlmProvider {
  return process.env.LLM_PROVIDER === 'gemini' ? 'gemini' : 'groq';
}

/** Tên model chat theo provider đang chọn. */
export function chatModel(): string {
  return llmProvider() === 'gemini'
    ? process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL
    : process.env.GROQ_CHAT_MODEL || DEFAULT_GROQ_MODEL;
}

/**
 * Tạo client chat theo provider đang chọn. Client luôn là class của
 * groq-sdk (giao diện OpenAI) nên mọi điểm gọi hiện hữu giữ nguyên.
 */
export function createChatClient(opts: { timeout: number; maxRetries: number }): Groq {
  if (llmProvider() === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY không được để trống trong .env');
    return new Groq({
      apiKey,
      baseURL: GEMINI_BASE_URL,
      timeout: opts.timeout,
      maxRetries: opts.maxRetries,
    });
  }
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY không được để trống trong .env');
  return new Groq({ apiKey, timeout: opts.timeout, maxRetries: opts.maxRetries });
}

/**
 * Gắn thêm tham số riêng của provider vào body của một lần gọi chat:
 * Gemini → tắt thinking (xem ghi chú đầu file); Groq → giữ nguyên.
 */
export function withProviderParams<T extends Record<string, any>>(params: T): T {
  if (llmProvider() === 'gemini') {
    (params as Record<string, any>).extra_body = {
      google: { thinking_config: { thinking_budget: 0 } },
    };
  }
  return params;
}
