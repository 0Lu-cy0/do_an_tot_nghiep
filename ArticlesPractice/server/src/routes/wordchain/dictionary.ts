/**
 * Dictionary service for Word Chain module
 * Cache-first lookup: DB → Free Dictionary API + AI translate → cache
 * Spec: FR-09, FR-10, FR-11, EH-06, EH-07
 */

import { pool } from '../../db';
import Groq from 'groq-sdk';

// ─── Rate Limiter (in-memory, per IP/userId) ───────────────

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitMap = new Map<string, RateLimitEntry>();

const RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
const RATE_LIMIT_MAX = parseInt(process.env.WORDCHAIN_DICTIONARY_RATE_LIMIT ?? '30', 10);

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(key);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true; // allowed
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false; // blocked
  }

  entry.count++;
  return true; // allowed
}

// Cleanup old entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitMap) {
    if (now > entry.resetAt) {
      rateLimitMap.delete(key);
    }
  }
}, 5 * 60_000); // every 5 minutes

// ─── Types ──────────────────────────────────────────────────

export interface WordDefinition {
  pos: string;           // part of speech
  meaning_en: string;
  meaning_vi: string | null;
  example: string | null;
}

export interface LookupResult {
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  definitions: WordDefinition[];
  cached: boolean;
}

// ─── Cache Lookup ───────────────────────────────────────────

async function lookupCache(word: string): Promise<LookupResult | null> {
  const result = await pool.query(
    'SELECT word, phonetic, audio_url, definitions FROM word_definitions WHERE word = $1',
    [word]
  );
  if (result.rows.length === 0) return null;

  const row = result.rows[0];
  return {
    word: row.word,
    phonetic: row.phonetic,
    audioUrl: row.audio_url,
    definitions: row.definitions,
    cached: true,
  };
}

async function saveCache(word: string, phonetic: string | null, audioUrl: string | null, definitions: WordDefinition[]): Promise<void> {
  await pool.query(
    `INSERT INTO word_definitions (word, phonetic, audio_url, definitions, source, cached_at)
     VALUES ($1, $2, $3, $4, 'dictionaryapi', now())
     ON CONFLICT (word) DO NOTHING`,
    [word, phonetic, audioUrl, JSON.stringify(definitions)]
  );
}

// ─── Free Dictionary API ────────────────────────────────────

interface DictApiMeaning {
  partOfSpeech: string;
  definitions: Array<{ definition: string; example?: string }>;
}

interface DictApiEntry {
  word: string;
  phonetic?: string;
  phonetics?: Array<{ text?: string; audio?: string }>;
  meanings: DictApiMeaning[];
}

async function fetchFreeDictionary(word: string): Promise<{ phonetic: string | null; audioUrl: string | null; meanings: DictApiMeaning[] } | null> {
  try {
    // WC-07: timeout 5s — upstream treo không còn treo theo request của user
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Dictionary API returned ${res.status}`);

    const data = (await res.json()) as DictApiEntry[];
    if (!data || data.length === 0) return null;

    const entry = data[0];
    const phonetic = entry.phonetic || entry.phonetics?.find(p => p.text)?.text || null;
    const audioUrl = entry.phonetics?.find(p => p.audio && p.audio.length > 0)?.audio || null;

    return {
      phonetic,
      audioUrl,
      meanings: entry.meanings || [],
    };
  } catch (err) {
    console.error('[Dictionary] Free Dictionary API error:', (err as Error).message);
    throw err;
  }
}

// ─── AI Translate (Groq) ────────────────────────────────────

let groqClient: Groq | null = null;

function getGroqClient(): Groq {
  if (!groqClient) {
    // WC-07: giới hạn thời gian chờ + số lần retry của Groq
    groqClient = new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: 10_000, maxRetries: 1 });
  }
  return groqClient;
}

async function translateToVietnamese(meanings: Array<{ pos: string; meaningEn: string }>): Promise<Map<string, string>> {
  const translations = new Map<string, string>();

  try {
    const prompt = meanings.map((m, i) => `${i + 1}. [${m.pos}] ${m.meaningEn}`).join('\n');
    const groq = getGroqClient();
    const completion = await groq.chat.completions.create({
      model: 'llama-3.3-70b-versatile',
      messages: [
        {
          role: 'system',
          content: 'Bạn là từ điển Anh-Việt. Dịch từng nghĩa sau sang tiếng Việt ngắn gọn. Trả về đúng định dạng: mỗi dòng là "số. bản dịch". Không giải thích thêm.',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.1,
      max_tokens: 500,
    });

    const responseText = completion.choices[0]?.message?.content ?? '';
    const lines = responseText.split('\n').filter(l => l.trim());

    for (const line of lines) {
      const match = line.match(/^(\d+)\.\s*(.+)/);
      if (match) {
        const idx = parseInt(match[1], 10) - 1;
        if (idx >= 0 && idx < meanings.length) {
          // Clean up: remove [pos] prefix if AI included it
          let vi = match[2].trim();
          vi = vi.replace(/^\[.*?\]\s*/, '');
          translations.set(`${idx}`, vi);
        }
      }
    }
  } catch (err) {
    console.error('[Dictionary] AI translate error:', (err as Error).message);
    // EH-07: fallback — return empty translations, caller will use null for meaning_vi
  }

  return translations;
}

// ─── Main Lookup Function ───────────────────────────────────

/**
 * Look up a word definition (cache-first, no lemmatization)
 * 
 * @param word - lowercase word to look up
 * @param rateLimitKey - key for rate limiting (IP or userId)
 * @returns LookupResult or throws
 */
export async function lookupWord(word: string, rateLimitKey: string): Promise<LookupResult> {
  // 1. Check cache first (FR-11: cache hit bypasses rate limit)
  const cached = await lookupCache(word);
  if (cached) return cached;

  // 2. Cache miss — check rate limit before external calls
  if (!checkRateLimit(rateLimitKey)) {
    const error = new Error('RATE_LIMITED');
    (error as any).statusCode = 429;
    throw error;
  }

  // 3. Fetch from Free Dictionary API
  const dictResult = await fetchFreeDictionary(word);

  // EH-06: word not found — return 404, don't cache negative results
  if (!dictResult) {
    const error = new Error('NOT_FOUND');
    (error as any).statusCode = 404;
    throw error;
  }

  // 4. Build definitions array
  const rawMeanings: Array<{ pos: string; meaningEn: string; example: string | null }> = [];
  for (const meaning of dictResult.meanings) {
    for (const def of meaning.definitions.slice(0, 3)) { // max 3 definitions per POS
      rawMeanings.push({
        pos: meaning.partOfSpeech,
        meaningEn: def.definition,
        example: def.example ?? null,
      });
    }
  }

  // 5. AI translate EN → VI (EH-07: fallback to null if fails)
  const viTranslations = await translateToVietnamese(
    rawMeanings.map(m => ({ pos: m.pos, meaningEn: m.meaningEn }))
  );

  const definitions: WordDefinition[] = rawMeanings.map((m, i) => ({
    pos: m.pos,
    meaning_en: m.meaningEn,
    meaning_vi: viTranslations.get(`${i}`) ?? null,
    example: m.example,
  }));

  // 6. Save to cache (permanent, FR-11)
  await saveCache(word, dictResult.phonetic, dictResult.audioUrl, definitions);

  return {
    word,
    phonetic: dictResult.phonetic,
    audioUrl: dictResult.audioUrl,
    definitions,
    cached: false,
  };
}
