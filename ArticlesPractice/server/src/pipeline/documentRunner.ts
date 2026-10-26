import { runDocumentPipeline, DOC_STAGE_ORDER } from './documentPipeline';
import { runWithPipelineGate } from './pipelineGate';
import { saveArticle } from '../db/articles';
import { computeAndStoreDifficulty } from '../services/articleDifficulty';
import { createJobDiagnosticsReporter, createJobStageReporter, updateJobCompleted, updateJobFailed } from '../db/jobs';
import { TtsNotConfiguredError } from './tts';
import type { JobContext } from '../types/pipeline';

/**
 * Async document pipeline runner — called in the background
 * (fire-and-forget) từ POST /api/practice/upload-document.
 * Khuôn hệt runner.ts của mode file media, chỉ khác pipeline chạy
 * bên trong (runDocumentPipeline) và JobContext có thêm profileId
 * (phục vụ trần TTS theo người dùng — xem types/pipeline.ts).
 *
 * Toàn bộ pipeline chạy qua pipeline gate dùng chung
 * (pipelineGate.ts) như hai mode cũ: tối đa
 * PIPELINE_MAX_CONCURRENT pipeline đồng thời (mặc định 1); job
 * nộp khi đang bận xếp hàng FIFO và tự chạy khi tới lượt. Phần
 * chép file upload vào thư mục job nằm TRONG gate — file multer
 * tạm giữ nguyên trên đĩa trong lúc chờ.
 */
export async function runDocumentPipelineAsync(
  file: { path: string; originalname: string },
  title: string,
  jobId: string,
  profileId: string,
): Promise<void> {
  return runWithPipelineGate(
    () => runDocumentPipelineAsyncInner(file, title, jobId, profileId),
    `document job ${jobId}`,
  );
}

async function runDocumentPipelineAsyncInner(
  file: { path: string; originalname: string },
  title: string,
  jobId: string,
  profileId: string,
): Promise<void> {
  const path = await import('path');
  const fs = await import('fs');

  const TEMP_ROOT = path.default.resolve(process.cwd(), 'temp');
  const jobDir = path.default.join(TEMP_ROOT, jobId);

  try {
    fs.default.mkdirSync(jobDir, { recursive: true });

    // Chép file đã upload vào thư mục job (giữ đuôi gốc —
    // documentPipeline nhận diện loại theo NỘI DUNG, đuôi chỉ
    // phân biệt txt/md).
    const ext = path.default.extname(file.originalname) || '.txt';
    const destPath = path.default.join(jobDir, `original${ext}`);
    fs.default.copyFileSync(file.path, destPath);

    // Xoá file multer gốc như runner media.
    try {
      fs.default.unlinkSync(file.path);
    } catch {
      // ignore cleanup errors
    }

    // Reporter tiến độ theo DOC_STAGE_ORDER (6 giai đoạn) —
    // best-effort, không bao giờ ném lỗi.
    const reportStage = createJobStageReporter(jobId, DOC_STAGE_ORDER);

    const ctx: JobContext = {
      jobId,
      tempDir: jobDir,
      title,
      originalFilePath: destPath,
      // Chỉ pipeline văn bản đặt profileId — phục vụ trần TTS.
      profileId,
      onStage: reportStage,
      // Chẩn đoán theo job (migration 029) — reporter tự nuốt lỗi ghi.
      onDiagnostics: createJobDiagnosticsReporter(jobId),
    };

    const practiceData = await runDocumentPipeline(ctx);
    await reportStage('saving');
    await saveArticle(practiceData, profileId);
    // TT-04: tính hồ sơ độ khó ngay khi lưu bài — best-effort như
    // runner media: lỗi tính độ khó KHÔNG bao giờ được làm hỏng
    // job tạo bài.
    try {
      await computeAndStoreDifficulty(practiceData.id);
    } catch (err) {
      console.error(`[DocumentRunner] TT-04 difficulty compute failed for article ${practiceData.id}:`, err);
    }
    await updateJobCompleted(jobId, practiceData.id);
    console.log(`[DocumentRunner] Job ${jobId} completed → article ${practiceData.id}`);
  } catch (err: unknown) {
    // Thông điệp lỗi được ghi nguyên vào jobs.error_message cho
    // người dùng đọc: TtsNotConfiguredError và DocumentExtractError
    // đều đã mang sẵn thông điệp trung thực/thân thiện — giữ
    // nguyên, không bọc lại.
    const message = err instanceof Error ? err.message : 'Lỗi xử lý không xác định';
    if (err instanceof TtsNotConfiguredError) {
      console.warn(`[DocumentRunner] Job ${jobId} failed — TTS chưa cấu hình: ${message}`);
    }
    await updateJobFailed(jobId, message);
    console.error(`[DocumentRunner] Job ${jobId} failed:`, message);
  } finally {
    // Dọn thư mục job best-effort như runner media.
    try {
      if (fs.default.existsSync(jobDir)) {
        fs.default.rmSync(jobDir, { recursive: true, force: true });
        console.log(`[DocumentRunner] Cleaned up job dir: ${jobDir}`);
      }
    } catch {
      // ignore cleanup errors
    }
  }
}
