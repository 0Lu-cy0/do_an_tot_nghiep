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
// Đổi provider/model đều bằng env, không sửa code. Ngoài ra, khi provider
// chính là Gemini và có GROQ_API_KEY, client được bọc lớp TỰ CHUYỂN DỰ
// PHÒNG (withGroqFailover): Gemini dính 429 thì lời gọi chạy sang Groq
// ngay, giữ nguyên nhịp cho tới khi hết 5 phút nguội thì thử lại Gemini.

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

/**
 * Lỗi này có phải lỗi chạm trần quota (HTTP 429) không? Cả hai provider
 * đều giới hạn theo CỬA SỔ MỘT PHÚT (Groq: token/phút, Gemini: request/
 * phút) — thử lại trong vòng vài giây vẫn nằm trong cùng cửa sổ nên gần
 * như chắc chắn dính 429 tiếp (bài học live 2026-10-23: 2/16 batch dịch
 * trên Gemini cháy cả hai lần thử cách nhau vài giây → 80 câu fallback).
 */
export function isRateLimitError(err: any): boolean {
  if (!err) return false;
  const status = (err as any).status ?? (err as any).code;
  if (status === 429 || status === '429') return true;
  const msg = String((err as any).message ?? err);
  return /\b429\b|rate.?limit|quota|too many requests/i.test(msg);
}

/**
 * Thời gian chờ trước lần thử kế tiếp khi dính 429: 30s sau lần thử đầu,
 * 60s từ lần thứ hai — đủ để cửa sổ quota một phút trôi qua.
 */
export function quotaRetryDelayMs(failedAttempt: number): number {
  return failedAttempt <= 1 ? 30_000 : 60_000;
}

const FAILOVER_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * Bọc client chính (Gemini) bằng client dự phòng (Groq): khi lời gọi tới
 * Gemini dính 429 (hết quota ngày hoặc chạm trần phút), tự chuyển lời gọi
 * đó — và mọi lời gọi trong 5 phút tiếp theo — sang Groq, rồi thử lại
 * Gemini sau thời gian nguội. Tên model được viết lại theo provider đích
 * (model Gemini vô nghĩa với Groq). Lỗi không phải 429 thì ném tiếp như
 * cũ để các lớp retry/fallback ở trên xử lý.
 */
function withGroqFailover(primary: ChatClient, fallback: ChatClient): ChatClient {
  let failoverUntil = 0;
  return {
    chat: {
      completions: {
        create: async (params: any) => {
          if (Date.now() >= failoverUntil) {
            try {
              return await primary.chat.completions.create(params);
            } catch (err) {
              if (!isRateLimitError(err)) throw err;
              failoverUntil = Date.now() + FAILOVER_COOLDOWN_MS;
              console.error(
                '[LLM] Gemini chạm trần quota (429) — chuyển sang Groq dự phòng trong 5 phút',
              );
            }
          }
          return fallback.chat.completions.create({
            ...params,
            model: process.env.GROQ_CHAT_MODEL || DEFAULT_GROQ_MODEL,
          });
        },
      },
    },
  };
}

/** Tạo client chat theo provider đang chọn — xem ghi chú đầu file. */
export function createChatClient(opts: { timeout: number; maxRetries: number }): ChatClient {
  if (llmProvider() === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY không được để trống trong .env');
    const primary = new OpenAI({
      apiKey,
      baseURL: GEMINI_BASE_URL,
      timeout: opts.timeout,
      maxRetries: opts.maxRetries,
    });
    // Có key Groq thì bọc thêm lớp dự phòng tự chuyển (xem withGroqFailover);
    // thiếu key Groq thì dùng Gemini trần như cũ.
    const groqKey = process.env.GROQ_API_KEY;
    if (!groqKey) return primary;
    const fallback = new Groq({ apiKey: groqKey, timeout: opts.timeout, maxRetries: opts.maxRetries });
    return withGroqFailover(primary, fallback);
  }
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY không được để trống trong .env');
  return new Groq({ apiKey, timeout: opts.timeout, maxRetries: opts.maxRetries });
}
