import Groq from 'groq-sdk';
import fs from 'fs';
import path from 'path';
import 'dotenv/config';
import type { WhisperWord, TranscribeResult } from '../types/pipeline';
import { splitAudio } from './audioExtractor';

let _groq: Groq | null = null;

function getGroq(): Groq {
  if (_groq) return _groq;
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY không được để trống trong .env');
  _groq = new Groq({
    apiKey,
    timeout: 5 * 60 * 1000, // 5 minutes timeout for slow uploads
    maxRetries: 3,           // Auto retry on connection failure
  });
  return _groq;
}

/** Max file size for Groq Whisper API (25MB, use 24MB for safety margin) */
const MAX_GROQ_FILE_SIZE = 24 * 1024 * 1024; // 24 MB

/**
 * Transcribe a single audio file via Groq Whisper.
 * File MUST be under 25MB.
 */
async function transcribeSingle(audioPath: string): Promise<TranscribeResult> {
  const groq = getGroq();

  try {
    const response = await groq.audio.transcriptions.create({
      file: fs.createReadStream(audioPath),
      model: 'whisper-large-v3',
      response_format: 'verbose_json',
      timestamp_granularities: ['segment', 'word'],
      language: 'en',
      prompt: 'Transcribe with proper punctuation and sentence boundaries. Each sentence should end with a period, question mark, or exclamation mark. Separate distinct sentences clearly. Example: "Hi. How was school today? Why do you look sad? Did something happen at school?"',
    });

    const text = response.text || '';
    const words = (response as any).words as WhisperWord[] | undefined;

    if (!words || words.length === 0) {
      throw new Error('[Transcriber] Groq Whisper không trả về words nào.');
    }

    return {
      text,
      words,
    };
  } catch (err: any) {
    console.error('[Transcriber] Groq Whisper API error:', {
      message: err.message,
      status: err.status,
      error: err.error,
      stack: err.stack,
    });
    throw err;
  }
}

/**
 * Transcribe audio file bằng Groq Whisper large-v3.
 * Tự động xử lý file lớn bằng cách chia nhỏ thành chunks.
 *
 * @param audioPath Đường dẫn file audio (WAV hoặc MP3)
 * @returns TranscribeResult có text + word-level timestamps
 */
export async function transcribe(audioPath: string): Promise<TranscribeResult> {
  const stat = fs.statSync(audioPath);
  const fileSizeMB = (stat.size / (1024 * 1024)).toFixed(1);

  console.log(`[Transcriber] File size: ${fileSizeMB} MB (limit: ${MAX_GROQ_FILE_SIZE / (1024 * 1024)} MB)`);

  if (stat.size <= MAX_GROQ_FILE_SIZE) {
    // File is small enough — send directly
    console.log(`[Transcriber] Đang transcribe trực tiếp: ${audioPath}`);
    const result = await transcribeSingle(audioPath);
    console.log(`[Transcriber] OK — ${result.words.length} words.`);
    return result;
  }

  // File too large — split into chunks and transcribe each
  console.log(`[Transcriber] File quá lớn (${fileSizeMB} MB). Chia nhỏ thành chunks...`);

  const chunkDir = path.join(path.dirname(audioPath), '_transcribe_chunks');
  fs.mkdirSync(chunkDir, { recursive: true });

  try {
    // Split into 10-minute chunks (should be well under 24MB each at 64kbps MP3)
    const chunkPaths = await splitAudio(audioPath, chunkDir, 600);
    console.log(`[Transcriber] Chia thành ${chunkPaths.length} chunks.`);

    const allWords: WhisperWord[] = [];
    let fullText = '';
    let timeOffset = 0;

    for (let i = 0; i < chunkPaths.length; i++) {
      const chunkPath = chunkPaths[i];
      console.log(`[Transcriber] Transcribing chunk ${i + 1}/${chunkPaths.length}...`);

      const chunkResult = await transcribeSingle(chunkPath);

      // Append text
      if (fullText) fullText += ' ';
      fullText += chunkResult.text;

      // Adjust timestamps: add the cumulative time offset
      for (const w of chunkResult.words) {
        allWords.push({
          ...w,
          start: w.start + timeOffset,
          end: w.end + timeOffset,
        });
      }

      // Calculate offset for next chunk based on the last word's end time
      if (chunkResult.words.length > 0) {
        timeOffset += chunkResult.words[chunkResult.words.length - 1].end;
      }

      console.log(`[Transcriber] Chunk ${i + 1} done — ${chunkResult.words.length} words (offset: ${timeOffset.toFixed(2)}s)`);
    }

    console.log(`[Transcriber] OK — tổng ${allWords.length} words từ ${chunkPaths.length} chunks.`);
    return {
      text: fullText,
      words: allWords,
    };
  } finally {
    // Cleanup chunk files
    try {
      fs.rmSync(chunkDir, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
}
