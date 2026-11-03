import { failStaleProcessingJobs, listProcessingJobs, markJobResumed } from '../db/jobs';

// ─── Reaper job mồ côi ────────────────────────────────────────
// Job tạo bài chạy trong tiến trình server: tiến trình chết
// (OOM — xem pipelineGate.ts — restart, deploy) thì job kẹt
// 'processing' trong DB vĩnh viễn, người dùng chỉ thấy một vòng
// xoay không bao giờ kết thúc. Hàng đợi pipeline ngăn OOM tái
// diễn; reaper này dọn phần còn lại: mọi job 'processing' mà
// updated_at không thay đổi quá 30 phút đều là mồ côi (một
// pipeline khoẻ cập nhật updated_at ở mỗi mốc stage — job solo
// dài nhất từng đo hoàn tất trong ~3 phút) → đánh dấu failed
// với thông điệp rõ ràng để người dùng tạo lại bài.
//
// Hai chế độ quét:
//  - Lượt BOOT (chạy 1 lần lúc khởi động): server chạy đơn instance
//    và pipeline chạy trong tiến trình, nên tại thời điểm boot MỌI
//    job còn 'processing' với updated_at TRƯỚC mốc boot đều chắc
//    chắn thuộc tiến trình cũ đã chết — đánh failed NGAY, không
//    chờ ngưỡng 30 phút (nếu chờ, người dùng thấy "đang xử lý" giả
//    suốt nửa giờ sau mỗi lần server chết — bằng chứng live
//    2026-11-03: hai job chết ở bước downloading vì OOM).
//  - Lượt ĐỊNH KỲ (mỗi 10 phút): giữ nguyên ngưỡng stale 30 phút
//    cho các job mồ côi phát sinh trong lúc tiến trình đang sống.
// Lỗi của một lượt quét chỉ được log — reaper không bao giờ làm
// sập server.
//
// Ngoại lệ ở lượt BOOT (đợt sửa OOM 2026-11-03, migration 046):
// job URL còn đủ nguồn (source_url + title + profile_id) và chưa
// từng được chạy lại (resume_attempts < 1) thì được TỰ CHẠY LẠI
// thay vì đánh failed — một lần server sập giữa chừng (OOM ở bước
// downloading trên Render free) không còn làm hỏng bài của người
// dùng. Job được chạy lại đúng MỘT lần: lần chết tiếp theo của nó
// rơi vào nhánh failed như cũ, tránh vòng lặp sập–chạy lại vô hạn.

/** Ngưỡng mồ côi: processing mà 30 phút không cập nhật tiến độ. */
export const ORPHAN_JOB_THRESHOLD_MS = 30 * 60 * 1000;

/** Chu kỳ quét định kỳ (ngắn hơn ngưỡng để zombie được dọn sớm). */
export const ORPHAN_JOB_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

export const ORPHANED_JOB_MESSAGE =
  'Job bị gián đoạn do máy chủ khởi động lại, vui lòng tạo lại bài.';

export interface ProcessingJobLike {
  id: string;
  status: string;
  updated_at: Date | string | number;
  /** Migration 013 — chủ của job; chạy lại cần để pipeline lưu bài đúng người. */
  profile_id?: string | null;
  /** Migration 046 — chỉ job tạo bài qua URL mới có; null = job file/văn bản. */
  source_url?: string | null;
  /** Migration 046 — tiêu đề bài gốc của job URL. */
  title?: string | null;
  /** Migration 046 — số lần đã chạy lại; undefined/null (chưa migrate) hiểu là 0. */
  resume_attempts?: number | null;
}

/** Job URL đã phân loại là chạy lại được — bộ ba nguồn đã thu hẹp về string chắc chắn có. */
export interface ResumableJobInfo {
  id: string;
  source_url: string;
  title: string;
  profile_id: string;
}

/** Tuỳ chọn tiêm từ tầng khởi động (index.ts) — reaper KHÔNG import urlRunner để tránh vòng lặp import. */
export interface JobReaperOptions {
  resumeUrlJob?: (job: ResumableJobInfo) => Promise<void>;
}

/**
 * Logic chọn job mồ côi (thuần, có unit test): job là mồ côi khi
 * đang 'processing' VÀ updated_at cũ hơn ngưỡng — khớp đúng
 * predicate của câu UPDATE ở tầng DB (updated_at < now - threshold).
 */
export function isStaleProcessingJob(
  job: ProcessingJobLike,
  now: number,
  thresholdMs: number = ORPHAN_JOB_THRESHOLD_MS,
): boolean {
  if (job.status !== 'processing') return false;
  const updatedAt = new Date(job.updated_at).getTime();
  if (!Number.isFinite(updatedAt)) return false;
  return now - updatedAt > thresholdMs;
}

export function selectStaleJobIds(
  jobs: ProcessingJobLike[],
  now: number,
  thresholdMs: number = ORPHAN_JOB_THRESHOLD_MS,
): string[] {
  return jobs.filter((job) => isStaleProcessingJob(job, now, thresholdMs)).map((job) => job.id);
}

/**
 * Logic chọn job của tiến trình TRƯỚC (thuần, có unit test) — chỉ
 * dùng cho lượt quét ở boot: job là mồ côi của lần chết trước khi
 * đang 'processing' VÀ updated_at TRƯỚC mốc boot. Bất đẳng thức
 * NGHIÊM NGẶT (<): job tạo sau boot có updated_at >= thời điểm tạo
 * > bootTime nên không bao giờ bị chọn nhầm; tầng DB cũng kiểm lại
 * đúng predicate này trong câu UPDATE (updated_at < bootTime).
 */
export function isPreBootProcessingJob(job: ProcessingJobLike, bootTime: number): boolean {
  if (job.status !== 'processing') return false;
  const updatedAt = new Date(job.updated_at).getTime();
  if (!Number.isFinite(updatedAt)) return false;
  return updatedAt < bootTime;
}

export function selectPreBootJobIds(jobs: ProcessingJobLike[], bootTime: number): string[] {
  return jobs.filter((job) => isPreBootProcessingJob(job, bootTime)).map((job) => job.id);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Job có đủ nguồn để TỰ CHẠY LẠI không (thuần, có unit test):
 * phải là job URL (có source_url) kèm title + profile_id đầy đủ
 * và chưa từng được chạy lại (resume_attempts < 1; null/undefined
 * — DB chưa migrate hoặc dữ liệu cũ — hiểu là 0). Job file/văn
 * bản không có source_url nên không bao giờ đạt. KHÔNG xét
 * status/thời gian ở đây — điều kiện tiền boot do partition lo.
 */
export function isResumableUrlJob(job: ProcessingJobLike): boolean {
  if (!nonEmptyString(job.source_url)) return false;
  if (!nonEmptyString(job.title)) return false;
  if (!nonEmptyString(job.profile_id)) return false;
  const attempts = typeof job.resume_attempts === 'number' ? job.resume_attempts : 0;
  return attempts < 1;
}

/**
 * Phân loại job TIỀN BOOT thành hai nhóm (thuần, có unit test):
 *  - resumable: đủ nguồn chạy lại (isResumableUrlJob) — bộ ba
 *    nguồn đã thu hẹp về ResumableJobInfo.
 *  - orphanedIds: còn lại (job file/văn bản, job URL thiếu nguồn,
 *    job đã hết lượt chạy lại) — đánh failed như trước nay.
 * Job không phải tiền boot (của tiến trình hiện tại / đã kết
 * thúc) không thuộc nhóm nào.
 */
export function partitionPreBootJobs(
  jobs: ProcessingJobLike[],
  bootTime: number,
): { resumable: ResumableJobInfo[]; orphanedIds: string[] } {
  const resumable: ResumableJobInfo[] = [];
  const orphanedIds: string[] = [];
  for (const job of jobs) {
    if (!isPreBootProcessingJob(job, bootTime)) continue;
    if (isResumableUrlJob(job)) {
      resumable.push({
        id: job.id,
        source_url: job.source_url as string,
        title: job.title as string,
        profile_id: job.profile_id as string,
      });
    } else {
      orphanedIds.push(job.id);
    }
  }
  return { resumable, orphanedIds };
}

/**
 * Một lượt quét: trả về số job thực tế bị đánh failed. Tầng DB
 * kiểm tra lại status + updated_at ngay trong UPDATE nên job vừa
 * cập nhật tiến độ sau lúc SELECT (đang sống thật) không bị dọn.
 */
export async function sweepOrphanedJobs(now: number = Date.now()): Promise<number> {
  const jobs = await listProcessingJobs();
  const staleIds = selectStaleJobIds(jobs, now);
  if (staleIds.length === 0) return 0;
  const cutoff = new Date(now - ORPHAN_JOB_THRESHOLD_MS);
  return failStaleProcessingJobs(staleIds, ORPHANED_JOB_MESSAGE, cutoff);
}

/**
 * Lượt quét Ở BOOT: xử lý ngay mọi job 'processing' có updated_at
 * trước mốc boot — chúng thuộc tiến trình cũ đã chết, không cần
 * chờ ngưỡng stale. Hai nhóm (partitionPreBootJobs):
 *  - ĐỦ NGUỒN CHẠY LẠI + có callback được tiêm: đánh dấu đã resume
 *    ở DB TRƯỚC (markJobResumed — UPDATE có điều kiện chống đua),
 *    rồi mới gọi callback chạy lại pipeline. Đánh dấu trước để
 *    nếu tiến trình lại chết giữa lần chạy lại, lượt boot sau
 *    thấy resume_attempts = 1 và đánh failed thay vì lặp vô hạn.
 *    Không có callback (không tiêm) → rơi về nhóm failed như cũ.
 *  - CÒN LẠI: đánh failed. Cutoff truyền xuống tầng DB chính là
 *    bootTime để câu UPDATE kiểm lại đúng predicate updated_at <
 *    bootTime: job nào kịp cập nhật tiến độ sau boot (chỉ có thể
 *    là job của tiến trình hiện tại) không bị dọn nhầm dù SELECT
 *    đã lấy nó vào danh sách.
 * markJobResumed trả false (job vừa đổi trạng thái giữa lúc quét)
 * → bỏ qua êm, không chạy lại cũng không đánh failed oan.
 * Lỗi của từng lần chạy lại chỉ được log — không làm sập lượt
 * quét, không chặn các job khác. Trả về số job bị đánh failed.
 */
export async function sweepPreBootOrphanedJobs(
  bootTime: number,
  opts?: JobReaperOptions,
): Promise<number> {
  const jobs = await listProcessingJobs();
  const { resumable, orphanedIds } = partitionPreBootJobs(jobs, bootTime);

  const toFailIds = [...orphanedIds];
  const toResume: ResumableJobInfo[] = [];
  if (opts?.resumeUrlJob) {
    toResume.push(...resumable);
  } else {
    toFailIds.push(...resumable.map((job) => job.id));
  }

  let failedCount = 0;
  if (toFailIds.length > 0) {
    failedCount = await failStaleProcessingJobs(toFailIds, ORPHANED_JOB_MESSAGE, new Date(bootTime));
  }

  for (const job of toResume) {
    let marked = false;
    try {
      marked = await markJobResumed(job.id);
    } catch (err) {
      console.warn(`[JobReaper] Không đánh dấu được job ${job.id} đã resume — bỏ qua lần chạy lại:`, err);
      continue;
    }
    if (!marked) continue;
    console.log(`[JobReaper] Tự chạy lại job URL ${job.id} (tiến trình cũ chết giữa chừng).`);
    try {
      await opts!.resumeUrlJob!(job);
    } catch (err) {
      console.error(`[JobReaper] Chạy lại job ${job.id} thất bại — job giữ nguyên 'processing' đã đánh dấu resume:`, err);
    }
  }

  return failedCount;
}

/** Khởi động reaper: quét boot 1 lượt (mốc boot = lúc hàm này được gọi) + quét stale định kỳ. Chỉ gọi 1 lần lúc boot. */
export function startJobReaper(opts?: JobReaperOptions): void {
  // Mốc boot của tiến trình NÀY — startJobReaper được gọi trong
  // luồng khởi động, trước khi server nhận request, nên mọi job
  // 'processing' có updated_at trước mốc này đều của tiến trình cũ.
  const bootTime = Date.now();
  const runSweep = (sweepFn: () => Promise<number>) => {
    sweepFn()
      .then((count) => {
        if (count > 0) {
          console.log(`[JobReaper] Đã đánh dấu ${count} job mồ côi thành failed.`);
        }
      })
      .catch((err) => {
        console.warn('[JobReaper] Lượt quét job mồ côi thất bại — bỏ qua:', err);
      });
  };
  runSweep(() => sweepPreBootOrphanedJobs(bootTime, opts));
  const timer = setInterval(() => runSweep(sweepOrphanedJobs), ORPHAN_JOB_SWEEP_INTERVAL_MS);
  // Không giữ tiến trình sống chỉ vì timer của reaper.
  timer.unref?.();
}
