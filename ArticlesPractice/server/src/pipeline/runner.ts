import { runPipeline as runPipelineOrchestrator } from './index';
import { saveArticle } from '../db/articles';
import { updateJobCompleted, updateJobFailed } from '../db/jobs';
import type { JobContext } from '../types/pipeline';

/**
 * Async pipeline runner — called in the background (fire-and-forget).
 * Wraps the existing pipeline orchestrator with DB persistence.
 */
export async function runPipelineAsync(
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

    const ctx: JobContext = {
      jobId,
      tempDir: jobDir,
      title,
      originalFilePath: destPath,
    };

    const practiceData = await runPipelineOrchestrator(ctx);
    await saveArticle(practiceData, profileId);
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
