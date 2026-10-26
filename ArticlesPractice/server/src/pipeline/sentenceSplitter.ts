import { WhisperWord } from '../types/pipeline';
import { groqParallelLimit, mapWithConcurrency } from './concurrency';
import { chatModel, createChatClient, isRateLimitError, quotaRetryDelayMs, type ChatClient } from './llm';

export interface SentenceSegment {
  text: string;
  startTime: number;
  endTime: number;
}

// ─── PHẦN 1: Model chat tách câu (theo từng đoạn + kiểm độ phủ từ) ────────
//
// Vì sao phải chia đoạn: đưa cả bản chép lời dài (vài nghìn từ) cho model
// trong MỘT lần gọi khiến model lặng lẽ gộp/bỏ nội dung — kiểm chứng live
// 2026-10-23: bản chép 3.651 từ chỉ thu về các câu chứa 2.433 từ (mất
// ~33%, chủ yếu là các câu lặp mà model tự ý khử trùng lặp). Nay:
//   1. Chia bản chép thành các đoạn ~700 từ theo ranh giới từ của Whisper.
//   2. Prompt cấm rõ việc khử trùng lặp/gộp câu lặp.
//   3. Sau mỗi đoạn, ĐO độ phủ = số từ đầu ra / số từ đầu vào; đoạn nào
//      phủ < 95% thì gọi lại với yêu cầu nghiêm hơn (tối đa 3 lần thử,
//      giữ bản phủ cao nhất). Vẫn không đạt thì CHIA ĐÔI đoạn và xử lý
//      từng nửa — vì model còn thỉnh thoảng trả về RỖNG cả khi đã gọi
//      lại (live 2026-10-23: một đoạn 700 từ mất trắng sau 2 lần gọi,
//      bài thiếu ~20% nội dung). Lỗi mất nội dung từ nay bị phát hiện
//      và tự cứu thay vì im lặng.

/** Số từ tối đa trong một đoạn gửi cho model. */
export const SPLIT_CHUNK_WORDS = 700;

/** Ngưỡng độ phủ tối thiểu của một đoạn; dưới ngưỡng này sẽ gọi lại. */
export const SPLIT_MIN_COVERAGE = 0.95;

/** Số lần gọi model tối đa cho một đoạn trước khi chuyển sang chia đôi. */
export const SPLIT_MAX_ATTEMPTS = 3;

/** Nghỉ cơ số giữa các lần gọi lại (nhân với số thứ tự lần thử). */
const RETRY_BACKOFF_MS = 1000;

/** Đoạn nhỏ hơn mức này thì không chia đôi nữa (tránh đệ quy vô ích). */
const SPLIT_MIN_BISECT_WORDS = 200;

const SPLIT_SYSTEM_PROMPT = `You are a sentence boundary detector for audio transcripts.
Split the given English text into individual sentences.

STRICT RULES:
- Each output line = exactly 1 complete sentence
- ONLY split the text — do NOT add, remove, or change any words
- Do NOT insert connector words like "However", "Therefore", "Additionally", "Meanwhile", "Furthermore" or any word not present in the input
- Add punctuation at end of each sentence (. ? !) but do not add commas or other punctuation inside sentences that weren't there
- Do NOT number the lines
- Do NOT add any explanation, preamble, or commentary
- Output only the sentences, one per line
- If a phrase is already a complete thought (even if short), keep it as one sentence
- If a sentence or phrase appears MULTIPLE times in the input, output it EVERY time it appears. NEVER deduplicate, merge, or skip repeated content — this is a practice transcript and every repetition matters.

CRITICAL: The output must contain ALL of the input words, in the same order. Never invent words, never drop words.`;

/** Chia danh sách token thành các đoạn tối đa `size` token, giữ nguyên thứ tự. */
export function chunkTokens(tokens: string[], size: number = SPLIT_CHUNK_WORDS): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < tokens.length; i += size) {
    chunks.push(tokens.slice(i, i + size));
  }
  return chunks;
}

/** Độ phủ từ của đầu ra so với đầu vào: tổng số từ (tokenize) hai phía. */
export function wordCoverage(inputText: string, outputLines: string[]): number {
  const inputCount = tokenize(inputText).length;
  if (inputCount === 0) return 1;
  const outputCount = outputLines.reduce((sum, line) => sum + tokenize(line).length, 0);
  return outputCount / inputCount;
}

/** Số từ của một đoạn text theo đúng tokenize dùng cho độ phủ. */
export function countTokens(text: string): number {
  return tokenize(text).length;
}

// ─── Cổng phủ cứng CẤP TOÀN BÀI (đợt 2026-10-26) ─────────────────────────
//
// Lưới phủ 95% theo từng đoạn ở trên chỉ là lưới MỀM: đoạn nào cũng
// trả bestLines vô điều kiện, nên một bài mất ~25% nội dung (điều tra
// TikTok: đoạn hát trên nhạc bị Whisper chép dao động + splitter bỏ
// khối) vẫn được lưu im lặng. Cổng này đo lại ở cấp TOÀN BÀI bằng đúng
// thước tokenize của lưới mềm: tổng từ đầu ra / tổng từ bản chép.
// Dưới ngưỡng → job failed, KHÔNG lưu bài thiếu (xem LowCoverageError
// và điểm đặt cổng trong pipeline/index.ts).

export interface ArticleCoverageVerdict {
  /** Tỉ lệ phủ 0..1 (có thể > 1 khi đầu ra nhiều từ hơn bản chép). */
  coverage: number;
  /** true = cho qua; false = cổng chặn. */
  pass: boolean;
}

/**
 * Quyết định thuần của cổng phủ toàn bài — tiêm số liệu giả để test.
 * Bản chép 0 từ → pass với coverage 1: ca đó để chốt cũ "0 câu tách
 * được = job failed" xử lý, cổng không giành phần.
 */
export function evaluateArticleCoverage(
  transcriptWordCount: number,
  outputWordCount: number,
): ArticleCoverageVerdict {
  if (transcriptWordCount <= 0) return { coverage: 1, pass: true };
  const coverage = outputWordCount / transcriptWordCount;
  return { coverage, pass: coverage >= SPLIT_MIN_COVERAGE };
}

/** Định dạng phần trăm kiểu Việt Nam (dấu phẩy thập phân, tối đa 1 chữ số lẻ). */
export function formatCoveragePct(coverage: number): string {
  const pct = Math.round(coverage * 1000) / 10;
  return (Number.isInteger(pct) ? String(pct) : String(pct).replace('.', ','));
}

/**
 * Lỗi cổng phủ cứng: độ phủ toàn bài dưới ngưỡng sau mọi retry/chia
 * đôi. pipeline/index.ts giữ NGUYÊN thông điệp này vào
 * jobs.error_message (mẫu NonEnglishVideoError) thay vì bọc thành
 * "Tách câu thất bại" chung chung.
 */
export class LowCoverageError extends Error {
  readonly coveragePct: number;

  constructor(coverage: number) {
    const pct = Math.round(coverage * 1000) / 10;
    super(
      `Bài chỉ nhận diện được khoảng ${formatCoveragePct(coverage)}% nội dung lời nói, ` +
      `dưới mức tối thiểu ${SPLIT_MIN_COVERAGE * 100}% nên không được lưu để tránh bài thiếu nội dung. ` +
      `Việc này thường xảy ra khi video có nhiều đoạn hát hoặc nhạc nền, hoặc giọng nói không rõ. ` +
      `Vui lòng thử một video khác có lời nói rõ ràng hơn.`,
    );
    this.name = 'LowCoverageError';
    this.coveragePct = pct;
  }
}

async function splitChunkOnce(
  groq: ChatClient,
  chunkText: string,
  strict: boolean,
): Promise<string[]> {
  const response = await groq.chat.completions.create({
    // Provider + model chọn qua env — xem pipeline/llm.ts (LLM_PROVIDER,
    // GROQ_CHAT_MODEL / GEMINI_MODEL).
    model: chatModel(),
    max_tokens: 4096,
    // Khoá temperature = 0 (đợt 2026-10-26, từ điều tra TikTok 96 vs
    // 112 câu): tách câu là tác vụ XÁC ĐỊNH — trước đây không khoá
    // tham số sinh nên cùng một bản chép cho số câu/ranh giới khác
    // nhau giữa các lượt (cặp đối chứng YouTube: lệch từ 0,03% nhưng
    // chỉ ~36% ranh giới trùng, 626 vs 635 câu). Một điểm đặt này áp
    // cho cả hai provider: Gemini (pool client) lẫn Groq (đường lui
    // failover giữ nguyên params, chỉ viết lại model). Translator
    // KHÔNG đổi (vẫn 0.2 — dịch cần mềm hơn tách câu).
    temperature: 0,
    messages: [
      { role: 'system', content: SPLIT_SYSTEM_PROMPT },
      {
        role: 'user',
        content: strict
          ? `Your previous attempt dropped or merged some of the text. Reproduce the text COMPLETELY this time: every sentence, including every repeated one, in order.\n\n${chunkText}`
          : chunkText,
      },
    ],
  });

  const raw: string = response.choices[0]?.message?.content ?? '';
  return raw
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0);
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Xử lý MỘT đoạn token với lưới an toàn nhiều lớp:
 *   1. Gọi model tối đa SPLIT_MAX_ATTEMPTS lần (lần đầu thường, các lần
 *      sau dùng prompt nghiêm hơn + nghỉ ngắn giữa các lần), giữ lại bản
 *      có độ phủ từ cao nhất.
 *   2. Nếu vẫn dưới ngưỡng phủ và đoạn đủ lớn, chia đôi đoạn và xử lý
 *      đệ quy từng nửa (chỉ 1 cấp chia đôi) — đầu vào nhỏ ít khi bị
 *      model trả rỗng, và hai nửa cùng rỗng là gần như không thể.
 */
async function splitChunkResilient(
  groq: ChatClient,
  chunk: string[],
  label: string,
  depth: number,
): Promise<string[]> {
  const chunkText = chunk.join(' ').replace(/\s+/g, ' ').trim();
  let bestLines: string[] = [];
  let bestCoverage = 0;

  let lastErr: any = null;
  for (let attempt = 1; attempt <= SPLIT_MAX_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      // Lần thử trước dính 429: chờ cửa sổ quota một phút trôi qua (như
      // translator) thay cho backoff ngắn — xem llm.ts isRateLimitError.
      const wait = isRateLimitError(lastErr)
        ? quotaRetryDelayMs(attempt - 1)
        : RETRY_BACKOFF_MS * (attempt - 1);
      if (wait > 0) await sleep(wait);
    }
    // Một lần gọi văng lỗi (429 chớp nhoáng, timeout, 5xx sau khi SDK đã
    // thử lại) chỉ tính là một lần thử hỏng — không được giết cả job:
    // live 2026-10-23, RateLimitError ở đoạn 5 làm job chết giữa chừng
    // dù các đoạn trước đã xử lý xong.
    let lines: string[] = [];
    try {
      lines = await splitChunkOnce(groq, chunkText, attempt > 1);
      lastErr = null;
    } catch (err) {
      lastErr = err;
      console.warn(
        `[SentenceSplitter] ${label} attempt ${attempt}/${SPLIT_MAX_ATTEMPTS} threw: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`,
      );
    }
    const coverage = wordCoverage(chunkText, lines);
    if (coverage > bestCoverage) {
      bestLines = lines;
      bestCoverage = coverage;
    }
    if (bestCoverage >= SPLIT_MIN_COVERAGE) break;
    console.warn(
      `[SentenceSplitter] ${label} attempt ${attempt}/${SPLIT_MAX_ATTEMPTS} coverage ${(coverage * 100).toFixed(1)}% < ${SPLIT_MIN_COVERAGE * 100}%`,
    );
  }

  if (bestCoverage < SPLIT_MIN_COVERAGE && depth === 0 && chunk.length >= SPLIT_MIN_BISECT_WORDS) {
    const mid = Math.floor(chunk.length / 2);
    console.warn(
      `[SentenceSplitter] ${label} still at ${(bestCoverage * 100).toFixed(1)}% after ${SPLIT_MAX_ATTEMPTS} attempts — splitting in half`,
    );
    const left = await splitChunkResilient(groq, chunk.slice(0, mid), `${label}a`, depth + 1);
    const right = await splitChunkResilient(groq, chunk.slice(mid), `${label}b`, depth + 1);
    const joined = [...left, ...right];
    const joinedCoverage = wordCoverage(chunkText, joined);
    if (joinedCoverage > bestCoverage) {
      bestLines = joined;
      bestCoverage = joinedCoverage;
    }
  }

  console.log(
    `[SentenceSplitter] ${label}: ${chunk.length} words → ${bestLines.length} sentences (coverage ${(bestCoverage * 100).toFixed(1)}%)`,
  );
  return bestLines;
}

export async function splitIntoSentences(
  fullText: string,
  words: WhisperWord[],
  onProgress?: (done: number, total: number) => void | Promise<void>,
): Promise<string[]> {
  const groq = createChatClient({ timeout: 60_000, maxRetries: 2 });

  // Token nguồn cho việc chia đoạn: ưu tiên từ có timestamp của Whisper
  // (ranh giới tin cậy); thiếu thì tách fullText theo khoảng trắng.
  const sourceTokens = words.length > 0
    ? words.map(w => w.word)
    : fullText.split(/\s+/).filter(t => t.length > 0);
  const chunks = chunkTokens(sourceTokens);

  // Các đoạn độc lập nhau → xử lý song song có giới hạn (xem concurrency.ts);
  // kết quả được ghép lại đúng thứ tự đoạn dù các đoạn xong không theo thứ tự.
  // Tiến độ đếm theo SỐ ĐOẠN ĐÃ XONG THẬT (biến đếm tăng sau khi một đoạn
  // xử lý hoàn toàn) — các đoạn xong không theo thứ tự nên tuyệt đối không
  // dùng index của đoạn làm `done`.
  let doneChunks = 0;
  const perChunk = await mapWithConcurrency(chunks, groqParallelLimit(), async (chunk, i) => {
    const lines = await splitChunkResilient(groq, chunk, `Chunk ${i + 1}/${chunks.length}`, 0);
    doneChunks += 1;
    if (onProgress) await onProgress(doneChunks, chunks.length);
    return lines;
  });

  return perChunk.flat();
}

// ─── PHẦN 2: Map câu → timestamp ──────────────────────────────────────────

/** Tìm vị trí bắt đầu của 1 cụm từ liên tiếp (n-gram) trong words[], tăng độ tin cậy match */
function findPhraseIndex(
  tokens: string[],          // n-gram cần tìm, vd 2-3 từ đầu của câu
  words: WhisperWord[],
  fromIdx: number,
  searchBack: number = 30,
  searchForward: number = 200, // cửa sổ rộng hơn nhiều cho trường hợp resync sau fallback
): number {
  if (tokens.length === 0) return -1;
  const normTokens = tokens.map(normalize);
  const start = Math.max(0, fromIdx - searchBack);
  const end = Math.min(fromIdx + searchForward, words.length - tokens.length + 1);

  for (let i = start; i < end; i++) {
    let matched = true;
    for (let j = 0; j < normTokens.length; j++) {
      if (normalize(words[i + j].word) !== normTokens[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

export function mapSentencesToTimestamps(
  sentences: string[],
  words: WhisperWord[]
): SentenceSegment[] {
  const segments: SentenceSegment[] = [];
  let safeAnchor = 0; // Chỉ cập nhật khi match THẬT, không bị fallback làm lệch
  let fallbackCount = 0;

  for (const sentence of sentences) {
    const sentenceTokens = tokenize(sentence);
    if (sentenceTokens.length === 0) continue;

    // Thử n-gram (3 từ → 2 từ) trước, dùng safeAnchor làm điểm xuất phát
    const ngram3 = sentenceTokens.slice(0, 3);
    const ngram2 = sentenceTokens.slice(0, 2);
    let startIdx = ngram3.length === 3 ? findPhraseIndex(ngram3, words, safeAnchor) : -1;
    if (startIdx === -1 && ngram2.length === 2) {
      startIdx = findPhraseIndex(ngram2, words, safeAnchor);
    }
    if (startIdx === -1) {
      startIdx = findWordIndex(sentenceTokens[0], words, safeAnchor);
    }

    if (startIdx === -1) {
      console.warn(`[SentenceSplitter] Cannot find start word "${sentenceTokens[0]}" for sentence: "${sentence.slice(0, 40)}..." — using fallback timestamp`);
      fallbackCount++;

      // Fallback: dùng safeAnchor (KHÔNG dùng số đoán cộng dồn) làm điểm bắt đầu
      const fallbackStart = Math.min(safeAnchor, words.length - 1);
      const fallbackEnd = Math.min(safeAnchor + sentenceTokens.length, words.length - 1);

      segments.push({
        text: sentence,
        startTime: words[fallbackStart].start,
        endTime: words[fallbackEnd].end,
      });

      // QUAN TRỌNG: KHÔNG cập nhật safeAnchor ở đây.
      // Giữ nguyên safeAnchor cũ để câu tiếp theo vẫn tìm được đúng vị trí thật
      continue;
    }

    // Match thành công
    if (fallbackCount > 0) {
      console.log(`[SentenceSplitter] Resynced after ${fallbackCount} fallback(s) at word index ${startIdx} ("${words[startIdx].word}")`);
      fallbackCount = 0;
    }

    // Tìm vị trí kết thúc: từ cuối cùng của câu
    const lastToken = sentenceTokens[sentenceTokens.length - 1];
    const endIdx = findWordIndex(lastToken, words, startIdx);
    const resolvedEndIdx = endIdx !== -1 ? endIdx : startIdx + sentenceTokens.length - 1;
    const clampedEndIdx = Math.min(resolvedEndIdx, words.length - 1);

    segments.push({
      text: sentence,
      startTime: words[startIdx].start,
      endTime: words[clampedEndIdx].end,
    });

    safeAnchor = clampedEndIdx + 1; // chỉ cập nhật khi có match thật
  }

  return segments;
}

// ─── HELPERS ──────────────────────────────────────────────────────────────

/** Tokenize: lowercase, bỏ dấu câu, giữ lại các từ */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s']/g, ' ')  // Bỏ dấu câu (giữ apostrophe)
    .split(/\s+/)
    .filter(t => t.length > 0);
}

/** Tìm index của `targetWord` trong words[] bắt đầu quanh `fromIdx`, tìm 2 chiều */
function findWordIndex(
  targetWord: string,
  words: WhisperWord[],
  fromIdx: number,
  searchBack: number = 30,
  searchForward: number = 60,
): number {
  const target = normalize(targetWord);
  const start = Math.max(0, fromIdx - searchBack);
  const end = Math.min(fromIdx + searchForward, words.length);

  // Pass 1: exact match — ưu tiên vị trí gần fromIdx nhất (tìm theo khoảng cách tăng dần)
  for (let offset = 0; offset < Math.max(fromIdx - start, end - fromIdx); offset++) {
    const iForward = fromIdx + offset;
    const iBackward = fromIdx - offset;
    if (iForward < end && normalize(words[iForward].word) === target) return iForward;
    if (offset > 0 && iBackward >= start && normalize(words[iBackward].word) === target) return iBackward;
  }

  // Pass 2: partial match (giữ logic nối âm), cùng phạm vi [start, end)
  for (let i = start; i < end; i++) {
    const w = normalize(words[i].word);
    if (w.includes(target) || target.includes(w)) return i;
  }

  return -1; // Không tìm được
}

/** Normalize: lowercase + bỏ dấu câu + bỏ apostrophe */
function normalize(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]/g, '');
}
