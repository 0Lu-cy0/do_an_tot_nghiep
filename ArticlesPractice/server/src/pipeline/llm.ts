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
//
// Gemini còn có POOL KEY (mục "Pool key Gemini" ở dưới): env
// GEMINI_API_KEYS chứa nhiều key AI Studio phân tách bằng dấu phẩy để
// xoay vòng — một key chạm trần thì nguội theo loại lỗi (quota ngày
// nguội tới mốc reset ~00:00 giờ Pacific, rate ngắn nguội theo
// Retry-After/60 giây) và lời gọi chuyển ngay sang key kế tiếp trong
// cùng request. Chưa đặt biến này thì pool là đúng một key
// GEMINI_API_KEY như trước giờ.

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

// ─── Pool key Gemini ─────────────────────────────────────────────────────
//
// Danh sách key lấy từ env GEMINI_API_KEYS (phân tách bằng dấu phẩy,
// trim, bỏ rỗng, khử trùng). Biến này trống/không có thì pool rút xuống
// đúng [GEMINI_API_KEY] như trước — tương thích ngược tuyệt đối: bản
// live hiện tại không đặt GEMINI_API_KEYS vẫn chạy y hệt, và sau này
// thêm key chỉ cần sửa env trên Render, không sửa code.
//
// Chọn key: key đầu tiên không "đang nguội". Một key dính 429 thì bị
// đánh dấu nguội và lời gọi thử NGAY key kế tiếp trong cùng request.
// Thời gian nguội theo loại lỗi (phân biệt tối thiểu):
// - Quota NGÀY ("resource exhausted" / "quota exceeded" / lỗi nhắc tới
//   giới hạn theo ngày): nguội tới mốc reset ngày của gói free —
//   khoảng 00:00 giờ Pacific (America/Los_Angeles).
// - Rate NGẮN (chạm trần phút): theo Retry-After nếu nhà cung cấp gửi
//   (header hoặc câu "retry in Xs" trong thông điệp), mặc định 60 giây.
// Mọi key đều nguội thì pool ném lại lỗi 429 cuối cùng để lớp
// withGroqFailover ở dưới chuyển sang Groq như cũ.
//
// Riêng trường hợp MỌI key đang nguội từ các request TRƯỚC (request này
// chưa thử key nào): vẫn thử key hết nguội sớm nhất đúng một lần — "phao
// cuối". Phân loại nguội là heuristic nên một lần thử rẻ giúp pool tự
// hồi nếu đoán sai loại lỗi, thay vì câm hẳn tới hết giờ nguội; lần thử
// đó cũng 429 thì failover Groq chịu tiếp.
//
// BẢO MẬT: trạng thái nguội lưu trong Map lấy GIÁ TRỊ key làm khoá
// nhưng chỉ nằm trong bộ nhớ tiến trình — không ghi ra log, response
// hay file ở bất kỳ đường nào. Mọi log chỉ dùng SỐ THỨ TỰ của key
// trong pool (vd "gemini key #2 cooling").

/** Danh sách key Gemini hiệu lực: GEMINI_API_KEYS trước, GEMINI_API_KEY là đường lui. */
export function parseGeminiApiKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  const fromList = (env.GEMINI_API_KEYS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const deduped = [...new Set(fromList)];
  if (deduped.length > 0) return deduped;
  const single = (env.GEMINI_API_KEY ?? '').trim();
  return single ? [single] : [];
}

/** Giá trị key → mốc hết nguội (ms epoch). Chỉ trong bộ nhớ — xem ghi chú bảo mật ở trên. */
const geminiCooldownUntil = new Map<string, number>();

/** Gộp các mảnh text của lỗi để phân loại (không bao giờ chứa key — lỗi đến từ nhà cung cấp). */
function quotaErrorText(err: any): string {
  return [err?.message, err?.error?.message, err?.error?.status, err?.code]
    .filter(Boolean)
    .join(' ');
}

/** Retry-After (ms) từ header của SDK hoặc câu "retry in Xs" trong thông điệp; không có thì undefined. */
function retryAfterMs(err: any): number | undefined {
  const headerSets = [err?.headers, err?.response?.headers];
  for (const h of headerSets) {
    if (!h) continue;
    const v = typeof h.get === 'function' ? h.get('retry-after') : (h['retry-after'] ?? h['Retry-After']);
    const secs = Number(v);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(Math.max(secs * 1000, 1000), 24 * 3600 * 1000);
    }
  }
  const m = /retry in (\d+(?:\.\d+)?)\s*s/i.exec(quotaErrorText(err));
  if (m) return Math.min(Math.max(Math.round(parseFloat(m[1]) * 1000), 1000), 24 * 3600 * 1000);
  return undefined;
}

/** Lỗi có nói rõ là giới hạn theo NGÀY không (metric/từ khoá per-day, daily). */
export function isDailyQuotaError(err: any): boolean {
  return /per.?day|daily/i.test(quotaErrorText(err));
}

/**
 * Ms từ `nowMs` tới 00:00 Pacific kế tiếp — mốc reset quota ngày của
 * gói Gemini free. Tính phần đã trôi qua của "ngày Pacific" hiện tại
 * bằng Intl; ngày chuyển DST (23/25 giờ) có thể lệch tối đa ~1 giờ —
 * chấp nhận được cho một thời gian nguội (đã có phao cuối bù).
 */
function msUntilNextPacificMidnight(nowMs: number): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(nowMs));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const intoDay = ((get('hour') % 24) * 3600 + get('minute') * 60 + get('second')) * 1000 + (nowMs % 1000);
    return Math.max(86_400_000 - intoDay, 30_000);
  } catch {
    return 6 * 3600 * 1000; // Intl lỗi (rất hiếm): nguội cố định 6 giờ
  }
}

/** Thời gian nguội cho một key vừa dính 429 — xem quy tắc phân loại ở đầu mục. */
export function geminiKeyCooldownMs(err: any, nowMs: number = Date.now()): number {
  if (isDailyQuotaError(err)) return msUntilNextPacificMidnight(nowMs);
  const ra = retryAfterMs(err);
  if (ra !== undefined && ra <= 3600_000) return ra;
  if (/resource.?exhausted|quota exceeded|exceeded your current quota/i.test(quotaErrorText(err))) {
    return msUntilNextPacificMidnight(nowMs);
  }
  return ra ?? 60_000;
}

function markGeminiKeyCooling(keys: string[], index: number, err: any): void {
  const ms = geminiKeyCooldownMs(err);
  geminiCooldownUntil.set(keys[index], Date.now() + ms);
  // CHỈ log số thứ tự của key trong pool — tuyệt đối không log giá trị key.
  console.error(
    `[LLM] Gemini key #${index + 1} chạm trần quota (429) — nguội ~${Math.round(ms / 1000)}s, chuyển sang key kế tiếp/dự phòng`,
  );
}

/**
 * Tóm tắt trạng thái pool cho /health — chỉ gồm số đếm, không chứa bất
 * kỳ phần nào của key: { total, available, cooling }.
 */
export function geminiKeyPoolStatus(nowMs: number = Date.now()): {
  total: number;
  available: number;
  cooling: number;
} {
  const keys = parseGeminiApiKeys();
  let cooling = 0;
  for (const k of keys) {
    if ((geminiCooldownUntil.get(k) ?? 0) > nowMs) cooling++;
  }
  return { total: keys.length, available: keys.length - cooling, cooling };
}

/** Chỉ dùng cho test: xoá trạng thái nguội của pool. */
export function _resetGeminiKeyCooldowns(): void {
  geminiCooldownUntil.clear();
}

/**
 * Client Gemini trên CẢ pool key: thử lần lượt các key chưa nguội,
 * key nào dính 429 thì đánh dấu nguội rồi sang key kế tiếp ngay trong
 * cùng request (xem ghi chú đầu mục về phao cuối và phân loại nguội).
 * Lỗi không phải 429 ném thẳng như cũ; hết key thì ném lại lỗi 429
 * cuối cùng để lớp failover phía trên xử lý.
 */
function createGeminiPoolClient(opts: { timeout: number; maxRetries: number }): ChatClient {
  const keys = parseGeminiApiKeys();
  if (keys.length === 0) throw new Error('GEMINI_API_KEY không được để trống trong .env');
  const clients = keys.map(
    (apiKey) =>
      new OpenAI({
        apiKey,
        baseURL: GEMINI_BASE_URL,
        timeout: opts.timeout,
        maxRetries: opts.maxRetries,
      }),
  );
  return {
    chat: {
      completions: {
        create: async (params: any) => {
          const now = Date.now();
          let lastErr: any = null;
          for (let i = 0; i < keys.length; i++) {
            if ((geminiCooldownUntil.get(keys[i]) ?? 0) > now) continue; // đang nguội → bỏ qua
            try {
              return await clients[i].chat.completions.create(params);
            } catch (err) {
              if (!isRateLimitError(err)) throw err;
              markGeminiKeyCooling(keys, i, err);
              lastErr = err;
            }
          }
          if (lastErr) throw lastErr;
          // Mọi key đều đang nguội từ các request trước — phao cuối:
          // thử key hết nguội sớm nhất đúng một lần.
          let idx = 0;
          let earliest = Infinity;
          for (let i = 0; i < keys.length; i++) {
            const until = geminiCooldownUntil.get(keys[i]) ?? 0;
            if (until < earliest) {
              earliest = until;
              idx = i;
            }
          }
          try {
            return await clients[idx].chat.completions.create(params);
          } catch (err) {
            if (!isRateLimitError(err)) throw err;
            markGeminiKeyCooling(keys, idx, err);
            throw err;
          }
        },
      },
    },
  };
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
    // Client chính là CẢ pool key Gemini (xoay vòng khi 429 — xem
    // createGeminiPoolClient); thiếu key thì hàm đó ném lỗi rõ ràng.
    const primary = createGeminiPoolClient(opts);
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
