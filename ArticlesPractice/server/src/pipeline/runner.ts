import { runPipeline as runPipelineOrchestrator } from './index';
import { runWithPipelineGate } from './pipelineGate';
import { saveArticle } from '../db/articles';
import { computeAndStoreDifficulty } from '../services/articleDifficulty';
import { createJobDiagnosticsReporter, createJobStageReporter, updateJobCompleted, updateJobFailed } from '../db/jobs';
import type { JobContext, StageCode } from '../types/pipeline';

/** Thứ tự giai đoạn của mode file (không có 'downloading') — tổng 6. */
const FILE_STAGE_ORDER: readonly StageCode[] = [
  'extracting',
  'uploading',
  'transcribing',
  'splitting',
  'translating',
  'saving',
];

/**
 * Async pipeline runner — called in the background (fire-and-forget).
 * Wraps the existing pipeline orchestrator with DB persistence.
 *
 * Toàn bộ pipeline chạy qua pipeline gate dùng chung (pipelineGate.ts)
 * như mode URL: tối đa PIPELINE_MAX_CONCURRENT pipeline đồng thời
 * (mặc định 1); job nộp khi đang bận xếp hàng FIFO và tự chạy khi
 * tới lượt. Phần chép file upload vào thư mục job nằm TRONG gate —
 * file multer tạm giữ nguyên trên đĩa trong lúc chờ.
 */
export async function runPipelineAsync(
  file: Express.Multer.File,
  title: string,
  jobId: string,
  profileId: string,
): Promise<void> {
  return runWithPipelineGate(
    () => runPipelineAsyncInner(file, title, jobId, profileId),
    `file job ${jobId}`,
  );
}

async function runPipelineAsyncInner(
  file: Express.Multer.File,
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

    // Move uploaded file into job temp dir
    const ext = path.default.extname(file.originalname) || '.mp4';
    const destPath = path.default.join(jobDir, `original${ext}`);
    fs.default.copyFileSync(file.path, destPath);

    // Remove the original multer file
    try {
      fs.default.unlinkSync(file.path);
    } catch {
      // ignore cleanup errors
    }

    // Reporter tiến độ (best-effort, không bao giờ ném lỗi) — pipeline
    // gọi qua ctx.onStage; runner tự báo mốc 'saving' ngay trước khi lưu.
    const reportStage = createJobStageReporter(jobId, FILE_STAGE_ORDER);

    const ctx: JobContext = {
      jobId,
      tempDir: jobDir,
      title,
      originalFilePath: destPath,
      onStage: reportStage,
      // Chẩn đoán theo job (migration 029) — reporter tự nuốt lỗi ghi.
      onDiagnostics: createJobDiagnosticsReporter(jobId),
    };

    const practiceData = await runPipelineOrchestrator(ctx);
    await reportStage('saving');
    await saveArticle(practiceData, profileId);
    // TT-04: tính hồ sơ độ khó ngay khi lưu bài (thiết kế mục 5.3) —
    // bọc best-effort: lỗi tính độ khó KHÔNG bao giờ được làm hỏng
    // job tạo bài; thiếu hồ sơ thì đường backfill lười ở endpoint
    // đọc bù sau.
    try {
      await computeAndStoreDifficulty(practiceData.id);
    } catch (err) {
      console.error(`[Runner] TT-04 difficulty compute failed for article ${practiceData.id}:`, err);
    }
    await updateJobCompleted(jobId, practiceData.id);
    console.log(`[Runner] Job ${jobId} completed → article ${practiceData.id}`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Lỗi xử lý không xác định';
    await updateJobFailed(jobId, message);
    console.error(`[Runner] Job ${jobId} failed:`, message);
  } finally {
    // Best-effort cleanup of jobDir in case it wasn't cleaned up by _runPipeline, or if copy/save failed
    try {
      if (fs.default.existsSync(jobDir)) {
        fs.default.rmSync(jobDir, { recursive: true, force: true });
        console.log(`[Runner] Cleaned up job dir: ${jobDir}`);
      }
    } catch {
      // ignore cleanup errors
    }
  }
}
