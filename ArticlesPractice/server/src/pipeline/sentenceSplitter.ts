import Groq from 'groq-sdk';
import { WhisperWord } from '../types/pipeline';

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
//      phủ < 95% thì gọi lại một lần với yêu cầu nghiêm hơn và giữ bản
//      phủ cao hơn. Lỗi mất nội dung từ nay bị phát hiện thay vì im lặng.

/** Số từ tối đa trong một đoạn gửi cho model. */
export const SPLIT_CHUNK_WORDS = 700;

/** Ngưỡng độ phủ tối thiểu của một đoạn; dưới ngưỡng này sẽ gọi lại. */
export const SPLIT_MIN_COVERAGE = 0.95;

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

async function splitChunkOnce(
  groq: Groq,
  chunkText: string,
  strict: boolean,
): Promise<string[]> {
  const response = await groq.chat.completions.create({
    // Model chat của Groq đổi qua env GROQ_CHAT_MODEL (xem .env.example).
    // Mặc định openai/gpt-oss-20b: llama-3.3-70b-versatile đã bị Groq
    // chuyển sang gói Enterprise — key thường nhận 404 model_not_found
    // (kiểm chứng live 2026-10-23 ở đúng bước này).
    model: process.env.GROQ_CHAT_MODEL || 'openai/gpt-oss-20b',
    max_tokens: 4096,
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

  const raw = response.choices[0]?.message?.content ?? '';
  return raw
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0);
}

export async function splitIntoSentences(fullText: string, words: WhisperWord[]): Promise<string[]> {
  const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY,
    timeout: 60_000,
    maxRetries: 2,
  });

  // Token nguồn cho việc chia đoạn: ưu tiên từ có timestamp của Whisper
  // (ranh giới tin cậy); thiếu thì tách fullText theo khoảng trắng.
  const sourceTokens = words.length > 0
    ? words.map(w => w.word)
    : fullText.split(/\s+/).filter(t => t.length > 0);
  const chunks = chunkTokens(sourceTokens);

  const allSentences: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunkText = chunks[i].join(' ').replace(/\s+/g, ' ').trim();
    let lines = await splitChunkOnce(groq, chunkText, false);
    let coverage = wordCoverage(chunkText, lines);

    if (coverage < SPLIT_MIN_COVERAGE) {
      console.warn(
        `[SentenceSplitter] Chunk ${i + 1}/${chunks.length} coverage ${(coverage * 100).toFixed(1)}% < ${SPLIT_MIN_COVERAGE * 100}% — retrying with strict prompt`,
      );
      const retryLines = await splitChunkOnce(groq, chunkText, true);
      const retryCoverage = wordCoverage(chunkText, retryLines);
      if (retryCoverage > coverage) {
        lines = retryLines;
        coverage = retryCoverage;
      }
    }

    console.log(
      `[SentenceSplitter] Chunk ${i + 1}/${chunks.length}: ${chunks[i].length} words → ${lines.length} sentences (coverage ${(coverage * 100).toFixed(1)}%)`,
    );
    allSentences.push(...lines);
  }

  return allSentences;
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
