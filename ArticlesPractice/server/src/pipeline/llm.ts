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

// ─── Ghi nhận route LLM thực served gần nhất (chẩn đoán theo job) ────
//
// Diagnostics của job (migration 029) cần biết bước tách câu ĐÃ THỰC
// SỰ chạy qua provider nào — cấu hình env chỉ nói provider DỰ KIẾN,
// còn failover Gemini→Groq đổi đường giữa chừng mà điểm gọi không
// hay. Mỗi đường served ghi nhận tại đây ngay khi lời gọi thành công:
// pool Gemini → { provider: 'gemini', failover: false }; lớp failover
// trả bằng Groq → { provider: 'groq', failover: true }; client Groq
// trần → { provider: 'groq', failover: false }. Chỉ là tín hiệu
// best-effort trong bộ nhớ (tiến trình chạy 1 pipeline đồng thời theo
// mặc định nên không lẫn giữa các job); pipeline đọc ngay sau bước
// tách câu. KHÔNG chứa key hay nội dung lời gọi.

export interface ChatRouteInfo {
  provider: LlmProvider;
  model: string;
  /** true khi lời gọi được served bởi đường lui Groq sau khi Gemini dính 429. */
  failover: boolean;
}

let lastChatRoute: ChatRouteInfo | null = null;

function noteChatRoute(provider: LlmProvider, model: string, failover: boolean): void {
  lastChatRoute = { provider, model, failover };
}

/** Route của lời gọi chat thành công gần nhất; null khi chưa lời gọi nào xong. */
export function lastChatRouteInfo(): ChatRouteInfo | null {
  return lastChatRoute;
}

/** Chỉ dùng cho test: xoá ghi nhận route. */
export function _resetLastChatRoute(): void {
  lastChatRoute = null;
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
              const result = await clients[i].chat.completions.create(params);
              noteChatRoute('gemini', params.model, false);
              return result;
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
            const result = await clients[idx].chat.completions.create(params);
            noteChatRoute('gemini', params.model, false);
            return result;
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
              // Đường chính served thành công tự ghi nhận route ở pool
              // client (noteChatRoute 'gemini') — không ghi đè ở đây.
              return await primary.chat.completions.create(params);
            } catch (err) {
              if (!isRateLimitError(err)) throw err;
              failoverUntil = Date.now() + FAILOVER_COOLDOWN_MS;
              console.error(
                '[LLM] Gemini chạm trần quota (429) — chuyển sang Groq dự phòng trong 5 phút',
              );
            }
          }
          const fallbackModel = process.env.GROQ_CHAT_MODEL || DEFAULT_GROQ_MODEL;
          const result = await fallback.chat.completions.create({
            ...params,
            model: fallbackModel,
          });
          noteChatRoute('groq', fallbackModel, true);
          return result;
        },
      },
    },
  };
}

/** Tạo client chat theo provider đang chọn — xem ghi chú đầu file. */
export function createChatClient(opts: {
  timeout: number;
  maxRetries: number;
  /** Nhãn chức năng cho bộ đếm DX-31 (mục dưới); điểm gọi cũ không truyền → 'pipeline'. */
  purpose?: LlmPurpose;
}): ChatClient {
  const purpose = opts.purpose ?? 'pipeline';
  if (llmProvider() === 'gemini') {
    // Client chính là CẢ pool key Gemini (xoay vòng khi 429 — xem
    // createGeminiPoolClient); thiếu key thì hàm đó ném lỗi rõ ràng.
    const primary = createGeminiPoolClient(opts);
    // Có key Groq thì bọc thêm lớp dự phòng tự chuyển (xem withGroqFailover);
    // thiếu key Groq thì dùng Gemini trần như cũ.
    const groqKey = process.env.GROQ_API_KEY;
    if (!groqKey) return withUsageCounting(primary, purpose);
    const fallback = new Groq({ apiKey: groqKey, timeout: opts.timeout, maxRetries: opts.maxRetries });
    return withUsageCounting(withGroqFailover(primary, fallback), purpose);
  }
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY không được để trống trong .env');
  const groq = new Groq({ apiKey, timeout: opts.timeout, maxRetries: opts.maxRetries });
  // Bọc ghi nhận route thực served (chẩn đoán theo job) trước lớp đếm.
  const routeNoted: ChatClient = {
    chat: {
      completions: {
        create: async (params: any) => {
          const result = await groq.chat.completions.create(params);
          noteChatRoute('groq', params.model, false);
          return result;
        },
      },
    },
  };
  return withUsageCounting(routeNoted, purpose);
}

// ─── DX-31 TỐI THIỂU: bộ đếm lời gọi LLM theo ngày (TT-02 đợt 2) ────────
//
// Điều kiện vận hành của spec tinh gọn (mục 3, DX-31): từ chức năng AI
// thứ hai trở đi dùng chung key free, phải NHÌN THẤY được dòng chảy
// quota. Bản tối thiểu này chỉ ĐẾM, không chặn:
//
// - Điểm đếm duy nhất: mọi client sinh từ createChatClient đều được
//   bọc withUsageCounting — một "lời gọi" = một lần create() logic qua
//   client đó (xoay key/failover bên trong tính là MỘT lời gọi).
// - Cửa sổ: NGÀY PACIFIC (America/Los_Angeles) — khớp mốc reset quota
//   ngày của Gemini free (cùng logic của msUntilNextPacificMidnight);
//   cửa sổ tự lăn khi ngày Pacific đổi, không cần job dọn.
// - Đếm: tổng lời gọi, thành công/lỗi/429, và prompt/completion token
//   cộng từ response.usage KHI provider trả về (không trả → hai đếm
//   token giữ null, vẫn đếm lời gọi). Tách theo purpose:
//   'pipeline' (tạo bài + mọi điểm gọi cũ), 'dictionary' (tra từ game),
//   'diagnosis' (TT-02 đợt 3), 'quiz' (TT-03).
// - Ngưỡng cảnh báo: env LLM_DAILY_CALL_WARN, mặc định 800 lời
//   gọi/ngày. Vượt ngưỡng → console.error ĐÚNG MỘT LẦN mỗi ngày
//   Pacific. CHỈ LOG — không chặn cứng lời gọi nào (chặn thuộc về
//   từng chức năng: TT-02 đã tự giới hạn bằng cache theo kỳ).
// - Lưu TRONG BỘ NHỚ tiến trình (như geminiCooldownUntil): RESTART
//   LÀ MẤT SỐ ĐẾM — giới hạn đã biết và chấp nhận cho bản tối thiểu;
//   bền hoá bằng bảng DB là việc sau, ngoài phạm vi đợt này.
// - Phơi qua GET /health (khoá llmUsage): chỉ số đếm, không dữ kiện
//   nhạy cảm.

export type LlmPurpose = 'pipeline' | 'dictionary' | 'diagnosis' | 'quiz' | 'exercises';

export interface LlmUsageBucket {
  calls: number;
  succeeded: number;
  failed: number;
  rateLimited: number;
  /** Tổng prompt token từ response.usage; null = chưa lời gọi nào báo usage. */
  promptTokens: number | null;
  /** Tổng completion token từ response.usage; null như trên. */
  completionTokens: number | null;
}

const LLM_PURPOSES: readonly LlmPurpose[] = ['pipeline', 'dictionary', 'diagnosis', 'quiz', 'exercises'];

function emptyUsageBucket(): LlmUsageBucket {
  return { calls: 0, succeeded: 0, failed: 0, rateLimited: 0, promptTokens: null, completionTokens: null };
}

function freshUsageByPurpose(): Record<LlmPurpose, LlmUsageBucket> {
  return { pipeline: emptyUsageBucket(), dictionary: emptyUsageBucket(), diagnosis: emptyUsageBucket(), quiz: emptyUsageBucket(), exercises: emptyUsageBucket() };
}

let llmUsageDayKey = '';
let llmUsageByPurpose: Record<LlmPurpose, LlmUsageBucket> = freshUsageByPurpose();
let llmUsageWarnedDayKey = '';

/** Khoá ngày Pacific 'YYYY-MM-DD' của một mốc thời gian (mốc reset quota Gemini). */
function pacificDayKey(nowMs: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(nowMs));
  } catch {
    // Intl lỗi (rất hiếm): rơi về ngày UTC — cửa sổ vẫn lăn theo ngày.
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

/** Lăn cửa sổ đếm khi ngày Pacific đã đổi (bộ đếm cũ thuộc về hôm qua). */
function rollLlmUsageWindow(nowMs: number): void {
  const key = pacificDayKey(nowMs);
  if (key !== llmUsageDayKey) {
    llmUsageDayKey = key;
    llmUsageByPurpose = freshUsageByPurpose();
  }
}

function totalUsageCalls(): number {
  return LLM_PURPOSES.reduce((sum, p) => sum + llmUsageByPurpose[p].calls, 0);
}

/** Ngưỡng cảnh báo lời gọi/ngày: env LLM_DAILY_CALL_WARN, mặc định 800. */
function llmDailyCallWarnThreshold(): number {
  const raw = Number(process.env.LLM_DAILY_CALL_WARN);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 800;
}

/** Vượt ngưỡng → log cảnh báo đúng một lần mỗi ngày Pacific. KHÔNG chặn lời gọi. */
function maybeWarnLlmUsage(): void {
  const threshold = llmDailyCallWarnThreshold();
  const total = totalUsageCalls();
  if (total > threshold && llmUsageWarnedDayKey !== llmUsageDayKey) {
    llmUsageWarnedDayKey = llmUsageDayKey;
    console.error(
      `[LLM] DX-31: tổng lời gọi LLM ngày ${llmUsageDayKey} (giờ Pacific) đã vượt ngưỡng cảnh báo ${threshold} (hiện ${total}) — chỉ cảnh báo, không chặn lời gọi.`,
    );
  }
}

/**
 * Chạy một lời gọi LLM qua bộ đếm: tăng đếm TRƯỚC khi gọi (lời gọi
 * hỏng vẫn tốn quota phía provider), phân loại kết quả sau khi xong.
 * Lỗi ném lại nguyên vẹn cho lớp trên xử lý như cũ.
 */
async function trackLlmCall<T>(purpose: LlmPurpose, call: () => Promise<T>): Promise<T> {
  rollLlmUsageWindow(Date.now());
  const bucket = llmUsageByPurpose[purpose];
  bucket.calls++;
  maybeWarnLlmUsage();
  try {
    const result = await call();
    bucket.succeeded++;
    const usage = (result as any)?.usage;
    if (usage && typeof usage === 'object') {
      if (typeof usage.prompt_tokens === 'number' && Number.isFinite(usage.prompt_tokens)) {
        bucket.promptTokens = (bucket.promptTokens ?? 0) + usage.prompt_tokens;
      }
      if (typeof usage.completion_tokens === 'number' && Number.isFinite(usage.completion_tokens)) {
        bucket.completionTokens = (bucket.completionTokens ?? 0) + usage.completion_tokens;
      }
    }
    return result;
  } catch (err) {
    bucket.failed++;
    if (isRateLimitError(err)) bucket.rateLimited++;
    throw err;
  }
}

/** Bọc client bằng bộ đếm DX-31 — xem ghi chú đầu mục. */
function withUsageCounting(client: ChatClient, purpose: LlmPurpose): ChatClient {
  return {
    chat: {
      completions: {
        create: (params: any) =>
          trackLlmCall(purpose, () => client.chat.completions.create(params)),
      },
    },
  };
}

export interface LlmUsageStatus extends LlmUsageBucket {
  /** Ngày Pacific hiện tại của cửa sổ đếm ('YYYY-MM-DD'). */
  date: string;
  byPurpose: Record<LlmPurpose, LlmUsageBucket>;
}

/**
 * Tóm tắt bộ đếm DX-31 cho /health — chỉ số đếm, không dữ kiện nhạy
 * cảm. Tổng ở tầng trên là cộng dồn của byPurpose.
 */
export function llmUsageStatus(nowMs: number = Date.now()): LlmUsageStatus {
  rollLlmUsageWindow(nowMs);
  const total = emptyUsageBucket();
  for (const p of LLM_PURPOSES) {
    const b = llmUsageByPurpose[p];
    total.calls += b.calls;
    total.succeeded += b.succeeded;
    total.failed += b.failed;
    total.rateLimited += b.rateLimited;
    if (b.promptTokens !== null) total.promptTokens = (total.promptTokens ?? 0) + b.promptTokens;
    if (b.completionTokens !== null) total.completionTokens = (total.completionTokens ?? 0) + b.completionTokens;
  }
  const snapshot = (b: LlmUsageBucket): LlmUsageBucket => ({ ...b });
  return {
    date: llmUsageDayKey,
    ...total,
    byPurpose: {
      pipeline: snapshot(llmUsageByPurpose.pipeline),
      dictionary: snapshot(llmUsageByPurpose.dictionary),
      diagnosis: snapshot(llmUsageByPurpose.diagnosis),
      quiz: snapshot(llmUsageByPurpose.quiz),
      exercises: snapshot(llmUsageByPurpose.exercises),
    },
  };
}

/** Chỉ dùng cho test: xoá toàn bộ bộ đếm DX-31. */
export function _resetLlmUsage(): void {
  llmUsageDayKey = '';
  llmUsageByPurpose = freshUsageByPurpose();
  llmUsageWarnedDayKey = '';
}
