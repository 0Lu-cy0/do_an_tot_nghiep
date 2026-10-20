import path from 'path';
import fs from 'fs';
import { downloadUrl } from './downloader';
import { runPipelineFromFile } from './index';
import { updateJobCompleted, updateJobFailed } from '../db/jobs';
import { saveArticle } from '../db/articles';

/**
 * Async URL pipeline runner — called in the background (fire-and-forget).
 * Downloads media from URL via yt-dlp, then runs through the same pipeline.
 */
export async function runUrlPipeline(
  url: string,
  title: string,
  jobId: string,
  profileId: string,
): Promise<void> {
  const tempDir = path.join(process.cwd(), 'temp', jobId);

  try {
    console.log(`[urlPipeline] ${jobId} — downloading: ${url}`);
    const filePath = await downloadUrl(url, tempDir);

    console.log(`[urlPipeline] ${jobId} — downloaded to ${filePath}`);

    // Reuse existing pipeline — pass file path instead of Multer file
    const practiceData = await runPipelineFromFile(filePath, title, jobId);

    await saveArticle(practiceData, profileId);
    await updateJobCompleted(jobId, practiceData.id);
    console.log(`[urlPipeline] ${jobId} — completed`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định';
    console.error(`[urlPipeline] ${jobId} — failed:`, message);
    await updateJobFailed(jobId, message);
  } finally {
    // Cleanup temp
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}
