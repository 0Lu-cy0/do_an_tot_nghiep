import path from 'path';
import fs from 'fs';
import { downloadUrl } from './downloader';
import { runPipelineFromFile } from './index';
import { runWithPipelineGate } from './pipelineGate';
import { createJobDiagnosticsReporter, createJobStageReporter, updateJobCompleted, updateJobFailed } from '../db/jobs';
import { saveArticle } from '../db/articles';
import { computeAndStoreDifficulty } from '../services/articleDifficulty';
import type { StageCode } from '../types/pipeline';

/** Thứ tự giai đoạn của mode URL (đủ 7, bắt đầu bằng 'downloading'). */
const URL_STAGE_ORDER: readonly StageCode[] = [
  'downloading',
  'extracting',
  'uploading',
  'transcribing',
  'splitting',
  'translating',
  'saving',
];

/**
 * Async URL pipeline runner — called in the background (fire-and-forget).
 * Downloads media from URL via yt-dlp, then runs through the same pipeline.
 *
 * Toàn bộ pipeline chạy qua pipeline gate dùng chung (pipelineGate.ts):
 * tối đa PIPELINE_MAX_CONCURRENT pipeline đồng thời (mặc định 1) để
 * không OOM trên instance nhỏ; job nộp khi đang bận xếp hàng FIFO và
 * tự chạy khi tới lượt.
 */
export async function runUrlPipeline(
  url: string,
  title: string,
  jobId: string,
  profileId: string,
): Promise<void> {
  return runWithPipelineGate(
    () => runUrlPipelineInner(url, title, jobId, profileId),
    `url job ${jobId}`,
  );
}

async function runUrlPipelineInner(
  url: string,
  title: string,
  jobId: string,
  profileId: string,
): Promise<void> {
  const tempDir = path.join(process.cwd(), 'temp', jobId);

  // Dọn sạch thư mục tạm của job TRƯỚC khi tải: khi job được
  // jobReaper chạy lại sau một lần tiến trình chết giữa chừng
  // (migration 046), file tải dở của tiến trình cũ có thể còn nằm
  // trên đĩa cùng instance — để lẫn vào sẽ làm downloader tưởng
  // file đã trọn hoặc nối thêm vào file hỏng. Job mới thì tempDir
  // vốn chưa tồn tại, xoá force là no-op an toàn.
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }

  // Reporter tiến độ (best-effort, không bao giờ ném lỗi).
  const reportStage = createJobStageReporter(jobId, URL_STAGE_ORDER);

  try {
    await reportStage('downloading');
    console.log(`[urlPipeline] ${jobId} — downloading: ${url}`);
    const filePath = await downloadUrl(url, tempDir);

    console.log(`[urlPipeline] ${jobId} — downloaded to ${filePath}`);

    // Reuse existing pipeline — pass file path instead of Multer file.
    // Kèm reporter chẩn đoán (migration 029) — tự nuốt lỗi ghi.
    const practiceData = await runPipelineFromFile(
      filePath,
      title,
      jobId,
      reportStage,
      createJobDiagnosticsReporter(jobId),
    );

    await reportStage('saving');
    await saveArticle(practiceData, profileId);
    // TT-04: tính hồ sơ độ khó ngay khi lưu bài (thiết kế mục 5.3) —
    // bọc best-effort: lỗi tính độ khó KHÔNG bao giờ được làm hỏng
    // job tạo bài; thiếu hồ sơ thì đường backfill lười ở endpoint
    // đọc bù sau.
    try {
      await computeAndStoreDifficulty(practiceData.id);
    } catch (err) {
      console.error(`[urlPipeline] TT-04 difficulty compute failed for article ${practiceData.id}:`, err);
    }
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
