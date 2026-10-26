import path from 'path';
import fs from 'fs';
import { extractAndCompressAudio } from './audioExtractor';
import { ensureBucket, uploadFile } from './uploader';
import { transcribe, NonEnglishVideoError } from './transcriber';
import { translateBatch } from './translator';
import {
  splitIntoSentences,
  mapSentencesToTimestamps,
  countTokens,
  evaluateArticleCoverage,
  LowCoverageError,
} from './sentenceSplitter';
import { llmProvider, chatModel, lastChatRouteInfo } from './llm';
import type { JobContext, JobDiagnostics, PracticeData, Segment, StageCode, StageSubProgress } from '../types/pipeline';

/** Callback báo tiến độ mà runner truyền vào pipeline (xem JobContext.onStage). */
type StageReporter = (stage: StageCode, sub?: StageSubProgress) => Promise<void>;

/**
 * Bọc reporter trong best-effort: báo tiến độ là tín hiệu phụ trợ cho
 * UI — lỗi ở bất kỳ lần báo nào (DB chập chờn, reporter của runner ném
 * lỗi...) chỉ được cảnh báo rồi NUỐT, không bao giờ làm hỏng job.
 */
function bestEffortReporter(onStage?: StageReporter): StageReporter {
  return async (stage, sub) => {
    if (!onStage) return;
    try {
      await onStage(stage, sub);
    } catch (err) {
      console.warn(`[Pipeline] Báo tiến độ "${stage}" thất bại — bỏ qua:`, err);
    }
  };
}

/**
 * Pipeline chính — chạy tuần tự các bước và trả về PracticeData JSON.
 *
 * Bước 1+1.5: MỘT lượt FFmpeg cho cả hai đầu ra — WAV 16kHz mono (lưu trữ)
 * và MP3 64kbps (gửi Groq Whisper, tránh 413)
 * Bước 2: Upload full audio lên MinIO
 * Bước 3: Groq Whisper transcribe (word-level timestamps)
 * Bước 3.5: Llama split sentences
 * Bước 3.6: Map sentences to timestamps
 * Bước 4: Groq dịch batch 1 lần
 * Cleanup: Xóa thư mục temp
 */
export async function runPipeline(ctx: JobContext): Promise<PracticeData> {
  return _runPipeline(ctx.originalFilePath, ctx.title, ctx.jobId, ctx.tempDir, ctx.onStage, ctx.onDiagnostics);
}

/**
 * Pipeline entry point that accepts a raw file path (used by URL pipeline).
 * Creates its own temp dir if needed.
 */
export async function runPipelineFromFile(
  filePath: string,
  title: string,
  jobId: string,
  onStage?: StageReporter,
  onDiagnostics?: (patch: Partial<JobDiagnostics>) => Promise<void>,
): Promise<PracticeData> {
  const tempDir = path.join(process.cwd(), 'temp', jobId);
  fs.mkdirSync(tempDir, { recursive: true });
  return _runPipeline(filePath, title, jobId, tempDir, onStage, onDiagnostics);
}

/**
 * Internal shared pipeline logic.
 */
async function _runPipeline(
  originalFilePath: string,
  title: string,
  jobId: string,
  tempDir: string,
  onStage?: StageReporter,
  onDiagnostics?: (patch: Partial<JobDiagnostics>) => Promise<void>,
): Promise<PracticeData> {
  console.log(`\n========== JOB ${jobId} STARTED ==========`);
  console.log(`Title: "${title}"`);
  console.log(`Input: ${originalFilePath}`);

  // Reporter đã bọc best-effort — mọi lần gọi report(...) đều an toàn.
  const innerReport = bestEffortReporter(onStage);

  // Giai đoạn hiện tại của lượt chạy (nội bộ): dùng cho chẩn đoán
  // failedStage khi job hỏng — jobs.stage phía DB chỉ có mốc ĐÃ ghi
  // thành công, còn biến này luôn bám lần report gần nhất.
  let currentStage: StageCode = 'extracting';
  const report: StageReporter = async (stage, sub) => {
    currentStage = stage;
    await innerReport(stage, sub);
  };

  // Ghi chẩn đoán best-effort (migration 029): lỗi ghi chỉ cảnh báo
  // rồi nuốt — chẩn đoán là tín hiệu hồi cứu, KHÔNG BAO GIỜ được làm
  // hỏng job (kể cả khi DB chưa migrate).
  const reportDiagnostics = async (patch: Partial<JobDiagnostics>): Promise<void> => {
    if (!onDiagnostics) return;
    try {
      await onDiagnostics(patch);
    } catch (err) {
      console.warn(`[Pipeline] Ghi chẩn đoán job ${jobId} thất bại — bỏ qua:`, err);
    }
  };

  try {
    // ───────────────────────────────────────────────
    // Bước 1 + 1.5: Một lượt FFmpeg, hai đầu ra (WAV lưu trữ + MP3 cho
    // Groq) — giải mã nguồn một lần thay vì hai lượt riêng lẻ.
    // ───────────────────────────────────────────────
    const fullAudioPath = path.join(tempDir, 'full_audio.wav');
    const compressedAudioPath = path.join(tempDir, 'full_audio_compressed.mp3');
    await report('extracting');
    try {
      console.log('\n[Step 1] Extracting + compressing audio (single FFmpeg pass)...');
      await extractAndCompressAudio(originalFilePath, fullAudioPath, compressedAudioPath);
      const compressedSize = fs.statSync(compressedAudioPath).size;
      console.log(`[Step 1] Done → ${fullAudioPath}`);
      console.log(`[Step 1] Done → ${compressedAudioPath} (${(compressedSize / (1024 * 1024)).toFixed(1)} MB)`);
    } catch (err: any) {
      console.error('[Step 1] Audio extraction/compression FAILED:', err);
      throw new Error('Không trích xuất được âm thanh từ file');
    }

    // ───────────────────────────────────────────────
    // Bước 2: Upload audio lên kho lưu trữ (R2/MinIO)
    // Trình phát dùng bản MP3 nén (~0,5 MB/phút) làm audioUrl: bản WAV
    // gốc nặng gấp ~4 lần (≈2 MB/phút) khiến người học chờ tải rất lâu
    // khi mở bài — WAV vẫn được tải lên làm bản lưu trữ chất lượng gốc.
    // ───────────────────────────────────────────────
    let audioUrl = '';
    await report('uploading');
    try {
      console.log('\n[Step 2] Uploading audio to storage (MP3 for playback + WAV archive)...');
      await ensureBucket();
      audioUrl = await uploadFile(compressedAudioPath, `${jobId}/full_audio.mp3`);
      await uploadFile(fullAudioPath, `${jobId}/full_audio.wav`);
      console.log('[Step 2] Done →', audioUrl);
    } catch (err: any) {
      console.error('[Step 2] Audio upload FAILED:', err);
      throw new Error('Tải âm thanh lên kho lưu trữ thất bại');
    }

    // ───────────────────────────────────────────────
    // Bước 3: Transcribe (using compressed MP3, with auto-chunking)
    // ───────────────────────────────────────────────
    let fullText = '';
    let words: any[] = [];
    // Số từ bản chép theo ĐÚNG nguồn token của bước tách câu (Whisper
    // words khi có, không thì tokenize fullText) — thước của cổng phủ
    // cứng + chẩn đoán (migration 029).
    let transcriptWords = 0;
    await report('transcribing');
    try {
      console.log('\n[Step 3] Transcribing with Groq Whisper (word-level)...');
      const result = await transcribe(compressedAudioPath);
      fullText = result.text;
      words = result.words;
      transcriptWords = words.length > 0 ? words.length : countTokens(fullText);
      await reportDiagnostics({ transcriptWords });
      console.log(`[Step 3] Done → ${words.length} words with timestamps`);
    } catch (err: any) {
      console.error('[Step 3] Transcription FAILED:', err);
      // Cổng chặn ngôn ngữ: giữ NGUYÊN thông điệp thân thiện của
      // NonEnglishVideoError để runner ghi vào job cho user đọc, thay
      // vì bọc thành thông điệp chép lời chung chung.
      if (err instanceof NonEnglishVideoError) throw err;
      throw new Error('Chuyển âm thanh thành văn bản thất bại');
    }

    // ───────────────────────────────────────────────
    // Bước 3.5: Tách câu bằng model chat (provider qua env — llm.ts)
    // ───────────────────────────────────────────────
    let sentences: string[] = [];
    await report('splitting');
    try {
      console.log(`\n[Step 3.5] Splitting into sentences with ${llmProvider()} chat model (${chatModel()})...`);
      sentences = await splitIntoSentences(fullText, words, (done, total) =>
        report('splitting', { done, total }),
      );
      // Chẩn đoán bước tách (migration 029): ghi TRƯỚC các chốt chặn
      // để cả job bị cổng chặn vẫn hồi cứu được số đo + route thực
      // served (llm.ts ghi nhận route của lời gọi cuối — đọc ngay tại
      // đây, trước bước dịch ghi đè).
      const outputWords = sentences.reduce((sum, s) => sum + countTokens(s), 0);
      const coverageVerdict = evaluateArticleCoverage(transcriptWords, outputWords);
      const route = lastChatRouteInfo();
      await reportDiagnostics({
        outputWords,
        outputSentences: sentences.length,
        coveragePct: Math.round(coverageVerdict.coverage * 1000) / 10,
        splitProvider: llmProvider(),
        splitModel: chatModel(),
        ...(route
          ? { splitRoute: route.failover ? 'groq-failover' : route.provider }
          : {}),
      });
      // Chốt chặn bài rỗng (bài học live 2026-10-23): provider chết 100%
      // (mọi lần gọi lỗi) từng cho ra 0 câu mà job vẫn "completed" và lưu
      // bài trống. 0 câu = tách câu THẤT BẠI — thà job failed còn hơn
      // lưu một bài rỗng cho người dùng.
      if (sentences.length === 0) {
        throw new Error('Model không trả về câu nào — từ chối lưu bài rỗng');
      }
      // Cổng phủ CỨNG cấp toàn bài (đợt 2026-10-26): lưới phủ theo đoạn
      // trong splitter chỉ là lưới mềm (trả bản tốt nhất vô điều kiện)
      // nên bài mất ~25% nội dung ở đoạn hát/nhạc vẫn từng được lưu im
      // lặng. Nay: phủ toàn bài < 95% → job failed, KHÔNG lưu bài
      // thiếu; thông điệp của LowCoverageError được giữ nguyên xuống
      // jobs.error_message qua catch ở dưới.
      if (!coverageVerdict.pass) {
        throw new LowCoverageError(coverageVerdict.coverage);
      }
      console.log(`[Step 3.5] Done → ${sentences.length} sentences`);
    } catch (err: any) {
      console.error('[Step 3.5] Sentence splitting FAILED:', err);
      // Giữ nguyên thông điệp cổng phủ cho user đọc (như
      // NonEnglishVideoError ở bước chép lời).
      if (err instanceof LowCoverageError) throw err;
      throw new Error('Tách câu thất bại');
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
      throw new Error('Gán mốc thời gian cho câu thất bại');
    }

    // ───────────────────────────────────────────────
    // Bước 4: Dịch batch
    // ───────────────────────────────────────────────
    let translations: string[] = [];
    await report('translating');
    try {
      console.log(`\n[Step 4] Translating with ${llmProvider()} (${chatModel()})...`);
      const texts = rawSegments.map((s) => s.text.trim());
      translations = await translateBatch(texts, (done, total) =>
        report('translating', { done, total }),
      );
      console.log('[Step 4] Done');
    } catch (err: any) {
      console.error('[Step 4] Translation FAILED:', err);
      throw new Error('Dịch bài viết thất bại');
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
  } catch (err) {
    // Chẩn đoán job failed: ghi giai đoạn đang chạy khi hỏng (kèm mọi
    // số đo đã kịp ghi ở các mốc trước) rồi ném lại nguyên vẹn cho
    // runner đánh failed như cũ.
    await reportDiagnostics({ failedStage: currentStage });
    throw err;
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
