// ─── Pipeline tạo bài từ VĂN BẢN (đợt tích hợp TTS, 2026-10-27) ─────
//
// Nhánh pipeline RIÊNG cho tệp tài liệu (txt/md/docx/pdf), tách hẳn
// khỏi pipeline media (pipeline/index.ts): đầu vào là CHỮ SẠCH có
// sẵn nên không có bước tải/chép lời — thay vào đó là đọc + trích
// chữ (documentExtractor), tách câu THUẦN LUẬT (documentSplitter,
// tất định, không tốn quota LLM), dịch bằng translateBatch như cũ,
// rồi TỔNG HỢP giọng đọc TTS theo câu (pipeline/tts.ts) và lắp
// thành MỘT file audio toàn bài — cùng khuôn bài media (một
// audioUrl + segments start/end), không dùng clip theo câu.
//
// Lắp ráp bằng PCM THUẦN: mỗi MP3 câu được giải mã về PCM s16le
// 16kHz mono, chèn khoảng lặng giữa câu/đoạn, nối buffer (mốc câu
// chính xác tới mẫu: giây = byte / 32000), dựng WAV từ PCM rồi
// nén MP3 64kbps làm bản phát — WAV giữ làm bản lưu trữ, khớp
// khuôn hai bản của pipeline media.
//
// Sáu giai đoạn DOC_STAGE_ORDER: reading → splitting →
// translating → synthesizing → uploading → saving. Pipeline tự
// báo năm giai đoạn đầu; mốc 'saving' do documentRunner báo ngay
// trước khi lưu bài (đúng khuôn runner media/urlRunner).

import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { compressAudio, getAudioDuration } from './audioExtractor';
import { detectDocumentKind, evaluateExtractedText } from './documentGate';
import { DocumentExtractError, extractDocumentText } from './documentExtractor';
import { splitDocumentText } from './documentSplitter';
import { translateBatch } from './translator';
import { synthesizeSentences } from './tts';
import { ensureBucket, uploadFile } from './uploader';
import { addTtsUsage } from '../services/ttsUsage';
import type {
  JobContext,
  JobDiagnostics,
  PracticeData,
  Segment,
  StageCode,
  StageSubProgress,
} from '../types/pipeline';

const execFileAsync = promisify(execFile);

/** Thứ tự 6 giai đoạn của mode văn bản — runner dùng để tính stageIndex/stageTotal. */
export const DOC_STAGE_ORDER: readonly StageCode[] = [
  'reading',
  'splitting',
  'translating',
  'synthesizing',
  'uploading',
  'saving',
];

/** Khoảng lặng giữa hai câu LIỀN trong cùng đoạn (ms) — nhịp nghỉ tự nhiên khi nghe liền mạch. */
export const SILENCE_BETWEEN_SENTENCES_MS = 350;

/** Khoảng lặng giữa hai ĐOẠN văn (ms) — dài hơn lặng câu để người học cảm nhận được chuyển đoạn. */
export const SILENCE_BETWEEN_PARAGRAPHS_MS = 800;

/** PCM s16le 16kHz mono: 16000 mẫu/giây × 2 byte/mẫu = 32000 byte mỗi giây. */
const PCM_BYTES_PER_SECOND = 16000 * 2;

/** Callback báo tiến độ mà runner truyền vào (xem JobContext.onStage). */
type StageReporter = (stage: StageCode, sub?: StageSubProgress) => Promise<void>;

/**
 * Giải mã một MP3 câu về PCM s16le 16kHz mono THÔ (không header)
 * bằng ffmpeg — định dạng thô là bắt buộc để nối PCM thuần bằng
 * Buffer.concat mà không lẫn header WAV của từng câu vào giữa.
 */
async function decodeMp3ToPcm(mp3Path: string, pcmPath: string): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-y', '-v', 'error',
    '-i', mp3Path,
    '-ar', '16000', '-ac', '1',
    '-f', 's16le',
    pcmPath,
  ]);
}

/**
 * Dựng header WAV 44 byte chuẩn cho PCM s16le 16kHz mono quanh
 * khối dữ liệu PCM thô — hàm thuần để test kiểm chứng độc lập.
 */
export function buildWavHeader(dataLength: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // kích thước chunk fmt (PCM)
  header.writeUInt16LE(1, 20); // audio format 1 = PCM
  header.writeUInt16LE(1, 22); // 1 kênh (mono)
  header.writeUInt32LE(16000, 24); // sample rate
  header.writeUInt32LE(PCM_BYTES_PER_SECOND, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align = kênh × byte/mẫu
  header.writeUInt16LE(16, 34); // bit/mẫu
  header.write('data', 36);
  header.writeUInt32LE(dataLength, 40);
  return header;
}

/** Làm tròn mốc giây tới mili-giây — đủ mịn cho đồng bộ luyện gõ, tránh số lẻ dài trong DB. */
function roundSeconds(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Chuỗi tóm tắt provider thắng cho chẩn đoán job: chỉ Fish →
 * 'fish'; chỉ Edge → 'edge'; cả hai → 'fish+edge'; không câu nào
 * tổng hợp thật (toàn cache) → 'cache'.
 */
function summarizeProviders(providers: Record<string, number>): string {
  const winners = Object.keys(providers).filter((name) => providers[name] > 0);
  if (winners.length === 0) return 'cache';
  if (winners.length === 1) return winners[0];
  return winners.sort().join('+').replace('edge+fish', 'fish+edge');
}

/**
 * Chạy toàn bộ pipeline văn bản cho một job và trả PracticeData
 * (documentRunner lo lưu bài + trạng thái job). Mọi lỗi nghiệp vụ
 * (cổng văn bản, TTS chưa cấu hình…) được ném nguyên vẹn — các
 * lỗi này đều mang sẵn thông điệp/`code` thân thiện để runner ghi
 * vào jobs.error_message.
 */
export async function runDocumentPipeline(ctx: JobContext): Promise<PracticeData> {
  console.log(`\n========== DOCUMENT JOB ${ctx.jobId} STARTED ==========`);
  console.log(`Title: "${ctx.title}"`);
  console.log(`Input: ${ctx.originalFilePath}`);

  // Giai đoạn hiện tại của lượt chạy (nội bộ): dùng cho chẩn đoán
  // failedStage khi job hỏng.
  let currentStage: StageCode = 'reading';

  // Reporter bọc best-effort như pipeline media: báo tiến độ/ghi
  // chẩn đoán là tín hiệu phụ trợ — lỗi ở tầng đó KHÔNG bao giờ
  // được làm hỏng job.
  const report: StageReporter = async (stage, sub) => {
    currentStage = stage;
    if (!ctx.onStage) return;
    try {
      await ctx.onStage(stage, sub);
    } catch (err) {
      console.warn(`[DocumentPipeline] Báo tiến độ "${stage}" thất bại — bỏ qua:`, err);
    }
  };
  const reportDiagnostics = async (patch: Partial<JobDiagnostics>): Promise<void> => {
    if (!ctx.onDiagnostics) return;
    try {
      await ctx.onDiagnostics(patch);
    } catch (err) {
      console.warn(`[DocumentPipeline] Ghi chẩn đoán job ${ctx.jobId} thất bại — bỏ qua:`, err);
    }
  };

  try {
    // ── reading: đọc file + nhận diện loại theo NỘI DUNG + trích chữ ──
    // Pipeline trích LẠI từ đầu dù route đã trích một lần để
    // validate: trích là rẻ và tất định, còn route không phải lưu
    // chữ trung gian qua job. Nhận diện lại theo magic bytes —
    // không tin đuôi file (lớp 2 của documentGate).
    await report('reading');
    const buffer = await fs.promises.readFile(ctx.originalFilePath);
    const kind = detectDocumentKind(buffer, path.basename(ctx.originalFilePath));
    if (!kind) {
      throw new DocumentExtractError(
        'INVALID_DOCUMENT_FILE',
        'Không nhận diện được định dạng thật của tệp — tệp có thể đã hỏng hoặc không phải văn bản (TXT, MD, DOCX, PDF).',
      );
    }
    const { text } = await extractDocumentText(buffer, kind);
    console.log(`[DocumentPipeline] Đã trích ${text.length} ký tự từ tệp ${kind}`);

    // ── splitting: tách câu thuần luật + cổng lớp 3 ──
    await report('splitting');
    const sentences = splitDocumentText(text);
    const gate = evaluateExtractedText(text, sentences.length);
    if (!gate.accepted) {
      // DocumentExtractError mang đúng `code` của cổng (vd
      // NO_TEXT_EXTRACTED / DOCUMENT_TOO_LONG /
      // DOCUMENT_NOT_ENGLISH) để runner map vào job failed.
      throw new DocumentExtractError(gate.code, gate.message);
    }
    console.log(`[DocumentPipeline] Đã tách ${sentences.length} câu`);

    // ── translating: dịch displayText (bản ĐÃ ẨN tag cảm xúc) ──
    // translateBatch giữ nguyên chính sách fallback của translator
    // (batch hỏng → giữ tiếng Anh cho batch đó, không sập job).
    await report('translating');
    const translations = await translateBatch(
      sentences.map((s) => s.displayText),
      (done, total) => report('translating', { done, total }),
    );

    // ── synthesizing: TTS theo câu (cache vĩnh viễn theo nội dung) ──
    await report('synthesizing');
    const ttsResult = await synthesizeSentences(sentences, ctx.tempDir, (done, total) =>
      report('synthesizing', { done, total }),
    );
    console.log(
      `[DocumentPipeline] TTS xong: ${ttsResult.synthesized} câu tổng hợp thật, ` +
        `${ttsResult.cacheHits} câu từ cache, providers=${JSON.stringify(ttsResult.providers)}`,
    );

    // Ghi trần ngày theo số câu tổng hợp THẬT — best-effort: lỗi
    // ghi usage không được làm hỏng job đã tổng hợp xong (trần là
    // lớp bảo vệ chi phí, không phải dữ kiện của bài học).
    if (ctx.profileId && ttsResult.synthesized > 0) {
      try {
        await addTtsUsage(ctx.profileId, ttsResult.synthesized);
      } catch (err) {
        console.warn(
          `[DocumentPipeline] Ghi tts_usage cho job ${ctx.jobId} thất bại — bỏ qua:`,
          err,
        );
      }
    }
    await reportDiagnostics({
      ttsProvider: summarizeProviders(ttsResult.providers),
      ttsSynthesized: ttsResult.synthesized,
      ttsCacheHits: ttsResult.cacheHits,
    });

    // ── Lắp ráp audio toàn bài bằng PCM thuần ──
    // Giải mã từng MP3 câu về PCM thô rồi nối kèm khoảng lặng:
    // lặng nằm GIỮA hai câu (thuộc về khoảng nghỉ sau câu trước),
    // câu cuối bài không chèn lặng thừa ở đuôi.
    const segments: Segment[] = [];
    const pcmParts: Buffer[] = [];
    let cursorBytes = 0;
    for (let i = 0; i < sentences.length; i++) {
      const pcmPath = path.join(ctx.tempDir, `tts_${String(i).padStart(3, '0')}.pcm`);
      await decodeMp3ToPcm(ttsResult.mp3Paths[i], pcmPath);
      const pcm = await fs.promises.readFile(pcmPath);

      const startBytes = cursorBytes;
      const endBytes = cursorBytes + pcm.length;
      segments.push({
        id: `${ctx.jobId}_seg_${String(i + 1).padStart(3, '0')}`,
        startTime: roundSeconds(startBytes / PCM_BYTES_PER_SECOND),
        endTime: roundSeconds(endBytes / PCM_BYTES_PER_SECOND),
        text: sentences[i].displayText,
        translation: translations[i] ?? sentences[i].displayText,
      });
      pcmParts.push(pcm);
      cursorBytes = endBytes;

      if (i < sentences.length - 1) {
        const paragraphBreak = sentences[i + 1].paragraphIndex !== sentences[i].paragraphIndex;
        const silenceMs = paragraphBreak
          ? SILENCE_BETWEEN_PARAGRAPHS_MS
          : SILENCE_BETWEEN_SENTENCES_MS;
        // ms × 16 mẫu/ms × 2 byte/mẫu.
        const silence = Buffer.alloc(Math.round(silenceMs * 16 * 2), 0);
        pcmParts.push(silence);
        cursorBytes += silence.length;
      }
    }

    const pcmAll = Buffer.concat(pcmParts);
    const wavPath = path.join(ctx.tempDir, 'assembled.wav');
    await fs.promises.writeFile(wavPath, Buffer.concat([buildWavHeader(pcmAll.length), pcmAll]));
    const mp3Path = path.join(ctx.tempDir, 'assembled.mp3');
    await compressAudio(wavPath, mp3Path);

    // Kiểm chứng thời lượng: ffprobe trên bản WAV phải khớp tổng
    // PCM đã tính (lệch > 0,5s là dấu hiệu giải mã/nối có vấn đề)
    // — chỉ cảnh báo để hồi cứu, không chặn job vì mốc câu lấy từ
    // chính PCM đã nối là nguồn sự thật nhất quán với file WAV.
    try {
      const actualDuration = await getAudioDuration(wavPath);
      const expectedDuration = pcmAll.length / PCM_BYTES_PER_SECOND;
      if (Math.abs(actualDuration - expectedDuration) > 0.5) {
        console.warn(
          `[DocumentPipeline] Thời lượng WAV lệch kỳ vọng: ffprobe=${actualDuration.toFixed(2)}s, ` +
            `PCM tính=${expectedDuration.toFixed(2)}s`,
        );
      }
    } catch (err) {
      console.warn(`[DocumentPipeline] Không kiểm chứng được thời lượng WAV — bỏ qua:`, err);
    }

    // ── uploading: WAV lưu trữ + MP3 phát (audioUrl = bản MP3) ──
    await report('uploading');
    await ensureBucket();
    await uploadFile(wavPath, `${ctx.jobId}/audio.wav`);
    const audioUrl = await uploadFile(mp3Path, `${ctx.jobId}/audio.mp3`);
    console.log(`[DocumentPipeline] Đã tải audio lên kho lưu trữ → ${audioUrl}`);

    console.log('\n========== DOCUMENT JOB COMPLETE ==========');
    return {
      id: ctx.jobId,
      title: ctx.title,
      audioUrl,
      segments,
    };
  } catch (err) {
    // Ghi giai đoạn đang chạy khi hỏng vào chẩn đoán (như pipeline
    // media) rồi ném nguyên vẹn cho runner đánh failed.
    await reportDiagnostics({ failedStage: currentStage });
    throw err;
  }
}
