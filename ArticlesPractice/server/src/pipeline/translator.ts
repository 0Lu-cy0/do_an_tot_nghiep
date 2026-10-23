import 'dotenv/config';
import { groqParallelLimit, mapWithConcurrency } from './concurrency';
import {
  chatModel,
  createChatClient,
  isRateLimitError,
  llmProvider,
  quotaRetryDelayMs,
  type ChatClient,
} from './llm';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// B-19 (worker-07): khởi tạo Groq LAZY như transcriber.ts/sentenceSplitter.ts.
// Trước đây client được tạo ở cấp module — groq-sdk ném lỗi ngay khi thiếu
// GROQ_API_KEY lúc import, làm sập toàn bộ server (kể cả auth) dù các API
// không cần AI. Nay chỉ tạo khi thật sự dịch và báo lỗi rõ ràng tại đó.
let _groq: ChatClient | null = null;

function getGroq(): ChatClient {
  if (_groq) return _groq;
  // Client theo provider đang chọn (LLM_PROVIDER) — xem pipeline/llm.ts;
  // lỗi thiếu key tương ứng cũng do createChatClient ném với thông điệp rõ.
  _groq = createChatClient({
    timeout: 2 * 60 * 1000, // 2 minutes timeout for translations
    maxRetries: 3,           // Auto retry on connection failure
  });
  return _groq;
}

const BATCH_SIZE = 40; // 40 sentences per batch to avoid context overflow and timeouts

/**
 * Translate English Whisper segments to Vietnamese with Groq.
 * Uses batching to translate in chunks of BATCH_SIZE sentences.
 *
 * @param texts English segment texts
 * @param onProgress Tuỳ chọn: gọi với (số batch đã xong, tổng số batch)
 *   mỗi khi một batch hoàn thành (kể cả batch fallback giữ tiếng Anh) —
 *   phục vụ báo tiến độ job (migration 017).
 * @returns Vietnamese translations in the same order
 */
export async function translateSegments(
  texts: string[],
  onProgress?: (done: number, total: number) => void | Promise<void>,
): Promise<string[]> {
  if (texts.length === 0) return [];

  const batches: string[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    batches.push(texts.slice(i, i + BATCH_SIZE));
  }

  console.log(`[Translator] Translating ${texts.length} segments with ${llmProvider()} (${chatModel()}) in batches of ${BATCH_SIZE}...`);

  // Các batch độc lập nhau → dịch song song có giới hạn (xem concurrency.ts);
  // kết quả ghép lại đúng thứ tự batch dù các batch xong không theo thứ tự.
  // Tiến độ đếm theo SỐ BATCH ĐÃ XONG THẬT — không dùng index vì thứ tự
  // hoàn thành không trùng thứ tự batch.
  let doneBatches = 0;
  const perBatch = await mapWithConcurrency(batches, groqParallelLimit(), async (batch, b) => {
    const translated = await translateOneBatch(batch, b, batches.length);
    doneBatches += 1;
    if (onProgress) await onProgress(doneBatches, batches.length);
    return translated;
  });

  return perBatch.flat();
}

/**
 * Dịch một batch với chính sách thử lại theo loại lỗi; không bao giờ ném
 * lỗi ra ngoài — cạn số lần thử thì fallback giữ nguyên tiếng Anh để
 * pipeline không sập (hành vi giữ nguyên từ bản dịch song song đầu tiên).
 */
async function translateOneBatch(batch: string[], b: number, batchCount: number): Promise<string[]> {
  console.log(`[Translator] Translating batch ${b + 1}/${batchCount} (${batch.length} sentences)...`);
  // Tối đa 3 lần thử cho một batch trước khi fallback giữ tiếng Anh:
  // - Lỗi thường (timeout/5xx sau khi SDK đã tự thử lại): thử lại ngay
  //   đúng 1 lần như trước.
  // - Lỗi quota 429: CHỜ cửa sổ quota một phút trôi qua mới thử lại
  //   (30s rồi 60s — xem llm.ts). Thử lại ngay vô ích: vẫn cùng cửa sổ.
  const MAX_ATTEMPTS = 3;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await translateBatchOfTexts(batch);
    } catch (err: any) {
      const rateLimited = isRateLimitError(err);
      const mayRetry = rateLimited ? attempt < MAX_ATTEMPTS : attempt < 2;
      if (!mayRetry) {
        console.error(`[Translator] Batch ${b + 1} translation failed after ${attempt} attempt(s):`, err);
        // Fallback: giữ nguyên tiếng Anh cho batch này để pipeline không sập.
        console.warn(`[Translator] Using fallback (original English texts) for batch ${b + 1}.`);
        return batch;
      }
      const delay = rateLimited ? quotaRetryDelayMs(attempt) : 0;
      console.warn(
        `[Translator] Batch ${b + 1} attempt ${attempt} threw (${(err?.message ?? String(err)).slice(0, 120)}). Retrying${delay ? ` after ${Math.round(delay / 1000)}s (quota window)` : ''}...`,
      );
      if (delay > 0) await sleep(delay);
    }
  }
  return batch; // không tới được — vòng lặp luôn return ở trên
}

/**
 * Helper to translate a single batch of texts.
 * Nếu kết quả không phân tích được đủ số dòng (model trả rỗng hoặc sai
 * định dạng đánh số), thử lại đúng 1 lần trước khi chịu fallback — kiểm
 * chứng live 2026-10-23: 1/17 batch của một job trả 0 dòng khiến 40 câu
 * phải dùng tạm tiếng Anh thay cho bản dịch.
 */
async function translateBatchOfTexts(texts: string[], attempt: number = 0): Promise<string[]> {
  const numbered = texts
    .map((text, index) => `${index + 1}. ${text}`)
    .join('\n');

  const systemPrompt = `You are a professional translator.
Translate the following English sentences into Vietnamese.
Rules:
- Return ONLY a numbered list in the exact same format as the input.
- Keep the same numbering (1. 2. 3. ...).
- Do not add explanations, notes, or blank lines between items.
- Preserve proper nouns and technical terms as-is.
- Output must have exactly the same number of lines as the input.`;

  const userPrompt = `Translate these sentences:\n${numbered}`;

  const response = await getGroq().chat.completions.create({
    // Provider + model chọn qua env — xem pipeline/llm.ts.
    model: chatModel(),
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.2,
    max_tokens: 8192,
  });

  const raw: string = response.choices[0]?.message?.content || '';

  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^\d+\./.test(line))
    .map((line) => line.replace(/^\d+\.\s*/, '').trim());

  if (lines.length !== texts.length) {
    if (attempt === 0) {
      console.warn(
        `[Translator] Line count mismatch: expected ${texts.length}, got ${lines.length}. Retrying batch once...`,
      );
      return translateBatchOfTexts(texts, 1);
    }
    console.warn(
      `[Translator] Line count mismatch after retry: expected ${texts.length}, got ${lines.length}. Using fallback.`,
    );
    return texts.map((original, index) => lines[index] || original);
  }

  return lines;
}

// Backward-compatible export for the existing pipeline orchestrator.
export const translateBatch = translateSegments;
