import Groq from 'groq-sdk';
import OpenAI from 'openai';

// ─── Chọn nhà cung cấp model chat qua env ────────────────────────────────
//
// LLM_PROVIDER=groq (mặc định) | gemini
//
// - groq:   Groq API qua groq-sdk như cũ. Model: GROQ_CHAT_MODEL, mặc định
//           openai/gpt-oss-20b (llama-3.3-70b-versatile đã bị Groq chuyển
//           sang gói Enterprise — key thường nhận 404).
// - gemini: Google Gemini qua endpoint TƯƠNG THÍCH OpenAI của AI Studio,
//           dùng gói `openai` chính chủ. Model: GEMINI_MODEL, mặc định
//           gemini-3.5-flash-lite (kiểm chứng live 2026-10-23 bằng key
//           AI Studio free: gemini-2.5-flash bị khoá cho user mới, dòng
//           Flash đầy đủ trả 503 quá tải, bản Lite chạy nhanh và đúng).
//           Lý do chọn Gemini khi cần tốc độ: trần free ~250K token/phút
//           so với 8K của Groq free — nút thắt thật của pipeline.
//
// Vì sao hai provider dùng HAI SDK khác nhau (bài học live 2026-10-23):
// groq-sdk GHÉP CỨNG hậu tố "/openai/v1/chat/completions" vào baseURL
// (đúng layout của Groq). Trỏ baseURL của nó sang Google cho ra URL nhân
// đôi ".../v1beta/openai/openai/v1/chat/completions" → 404 body rỗng ở
// MỌI lần gọi, dù key và endpoint đều đúng khi gọi thẳng. Gói `openai`
// ghép "/chat/completions" nên baseURL ".../v1beta/openai" cho ra đúng
// route của Google (đã kiểm chứng 200 bằng chính key production).
// Cũng vì kiểm chứng live: tham số tắt thinking (extra_body
// google.thinking_config) bị lớp tương thích của Google trả 400 nên
// KHÔNG gắn kèm — các lưới an toàn (đo độ phủ, kiểm số dòng) chịu phần
// dao động định dạng nếu có.
//
// Đổi provider/model đều bằng env, không sửa code; provider kia luôn là
// đường lui khi một bên gặp sự cố (hết quota ngày, quá tải...).

export type LlmProvider = 'groq' | 'gemini';

/**
 * Hình dạng client tối thiểu mà các điểm gọi dùng chung: cả groq-sdk và
 * gói openai đều thoả (chat.completions.create cùng chữ ký cơ bản và
 * cùng cấu trúc choices[0].message.content ở phản hồi).
 */
export interface ChatClient {
  chat: {
    completions: {
      create(params: any): Promise<any>;
    };
  };
}

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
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

/** Tạo client chat theo provider đang chọn — xem ghi chú đầu file. */
export function createChatClient(opts: { timeout: number; maxRetries: number }): ChatClient {
  if (llmProvider() === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY không được để trống trong .env');
    return new OpenAI({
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
