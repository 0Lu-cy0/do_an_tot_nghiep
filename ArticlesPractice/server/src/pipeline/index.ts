import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { extractAudio, compressAudio } from './audioExtractor';
import { ensureBucket, uploadFile } from './uploader';
import { transcribe } from './transcriber';
import { translateBatch } from './translator';
import { splitIntoSentences, mapSentencesToTimestamps } from './sentenceSplitter';
import type { JobContext, PracticeData, Segment } from '../types/pipeline';

/**
 * Pipeline chính — chạy tuần tự các bước và trả về PracticeData JSON.
 *
 * Bước 1: FFmpeg extract audio → 16kHz mono WAV
 * Bước 1.5: FFmpeg compress WAV → MP3 (for Groq upload, avoids 413)
 * Bước 2: Upload full audio lên MinIO
 * Bước 3: Groq Whisper transcribe (word-level timestamps)
 * Bước 3.5: Llama split sentences
 * Bước 3.6: Map sentences to timestamps
 * Bước 4: Groq dịch batch 1 lần
 * Cleanup: Xóa thư mục temp
 */
export async function runPipeline(ctx: JobContext): Promise<PracticeData> {
  return _runPipeline(ctx.originalFilePath, ctx.title, ctx.jobId, ctx.tempDir);
}

/**
 * Pipeline entry point that accepts a raw file path (used by URL pipeline).
 * Creates its own temp dir if needed.
 */
export async function runPipelineFromFile(
  filePath: string,
  title: string,
  jobId: string,
): Promise<PracticeData> {
  const tempDir = path.join(process.cwd(), 'temp', jobId);
  fs.mkdirSync(tempDir, { recursive: true });
  return _runPipeline(filePath, title, jobId, tempDir);
}

/**
 * Internal shared pipeline logic.
 */
async function _runPipeline(
  originalFilePath: string,
  title: string,
  jobId: string,
  tempDir: string,
): Promise<PracticeData> {
  console.log(`\n========== JOB ${jobId} STARTED ==========`);
  console.log(`Title: "${title}"`);
  console.log(`Input: ${originalFilePath}`);

  try {
    // ───────────────────────────────────────────────
    // Bước 1: Extract audio (WAV — for quality)
    // ───────────────────────────────────────────────
    const fullAudioPath = path.join(tempDir, 'full_audio.wav');
    try {
      console.log('\n[Step 1] Extracting audio...');
      await extractAudio(originalFilePath, fullAudioPath);
      console.log('[Step 1] Done →', fullAudioPath);
    } catch (err: any) {
      console.error('[Step 1] Audio extraction FAILED:', err);
      throw new Error(`Audio extraction failed: ${err.message || err}`);
    }

    // ───────────────────────────────────────────────
    // Bước 1.5: Compress WAV → MP3 for Groq API
    // ───────────────────────────────────────────────
    const compressedAudioPath = path.join(tempDir, 'full_audio_compressed.mp3');
    try {
      console.log('\n[Step 1.5] Compressing audio for transcription...');
      await compressAudio(fullAudioPath, compressedAudioPath);
      const compressedSize = fs.statSync(compressedAudioPath).size;
      console.log(`[Step 1.5] Done → ${compressedAudioPath} (${(compressedSize / (1024 * 1024)).toFixed(1)} MB)`);
    } catch (err: any) {
      console.error('[Step 1.5] Audio compression FAILED:', err);
      throw new Error(`Audio compression failed: ${err.message || err}`);
    }

    // ───────────────────────────────────────────────
    // Bước 2: Upload full audio lên MinIO
    // ───────────────────────────────────────────────
    let audioUrl = '';
    try {
      console.log('\n[Step 2] Uploading full audio to MinIO...');
      await ensureBucket();
      const audioObjectName = `${jobId}/full_audio.wav`;
      audioUrl = await uploadFile(fullAudioPath, audioObjectName);
      console.log('[Step 2] Done →', audioUrl);
    } catch (err: any) {
      console.error('[Step 2] Full audio upload FAILED:', err);
      throw new Error(`Full audio upload failed: ${err.message || err}`);
    }

    // ───────────────────────────────────────────────
    // Bước 3: Transcribe (using compressed MP3, with auto-chunking)
    // ───────────────────────────────────────────────
    let fullText = '';
    let words: any[] = [];
    try {
      console.log('\n[Step 3] Transcribing with Groq Whisper (word-level)...');
      const result = await transcribe(compressedAudioPath);
      fullText = result.text;
      words = result.words;
      console.log(`[Step 3] Done → ${words.length} words with timestamps`);
    } catch (err: any) {
      console.error('[Step 3] Transcription FAILED:', err);
      throw new Error(`Transcription failed: ${err.message || err}`);
    }

    // ───────────────────────────────────────────────
    // Bước 3.5: Tách câu bằng Llama 3.3
    // ───────────────────────────────────────────────
    let sentences: string[] = [];
    try {
      console.log('\n[Step 3.5] Splitting into sentences with Llama...');
      sentences = await splitIntoSentences(fullText);
      console.log(`[Step 3.5] Done → ${sentences.length} sentences`);
    } catch (err: any) {
      console.error('[Step 3.5] Sentence splitting FAILED:', err);
      throw new Error(`Sentence splitting failed: ${err.message || err}`);
    }

    // ───────────────────────────────────────────────
    // Bước 3.6: Khớp timestamps cho câu
    // ───────────────────────────────────────────────
    let rawSegments: any[] = [];
    try {
      console.log('\n[Step 3.6] Mapping sentences to timestamps...');
      rawSegments = mapSentencesToTimestamps(sentences, words);
      console.log(`[Step 3.6] Done → ${rawSegments.length} segments with timestamps`);
    } catch (err: any) {
      console.error('[Step 3.6] Timestamp mapping FAILED:', err);
      throw new Error(`Timestamp mapping failed: ${err.message || err}`);
    }

    // ───────────────────────────────────────────────
    // Bước 4: Dịch batch
    // ───────────────────────────────────────────────
    let translations: string[] = [];
    try {
      console.log('\n[Step 4] Translating with Groq...');
      const texts = rawSegments.map((s) => s.text.trim());
      translations = await translateBatch(texts);
      console.log('[Step 4] Done');
    } catch (err: any) {
      console.error('[Step 4] Translation FAILED:', err);
      throw new Error(`Translation failed: ${err.message || err}`);
    }

    // Build segments directly without cutting audio clips
    const segments: Segment[] = rawSegments.map((gs, i) => ({
      id: `${jobId}_seg_${String(i + 1).padStart(3, '0')}`,
      startTime: gs.startTime,
      endTime: gs.endTime,
      text: gs.text.trim(),
      translation: translations[i],
    }));

    const practiceData: PracticeData = {
      id: jobId,
      title,
      audioUrl,
      segments,
    };

    console.log('\n========== JOB COMPLETE ==========');
    return practiceData;
  } finally {
    // Cleanup temp dir dù thành công hay lỗi
    cleanup(tempDir);
  }
}

function cleanup(tempDir: string): void {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
    console.log(`[Cleanup] Removed ${tempDir}`);
  } catch (err) {
    console.warn(`[Cleanup] Failed to remove ${tempDir}:`, err);
  }
}
