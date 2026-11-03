import { failStaleProcessingJobs, listProcessingJobs } from '../db/jobs';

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
 * Lượt quét Ở BOOT: đánh failed ngay mọi job 'processing' có
 * updated_at trước mốc boot — chúng thuộc tiến trình cũ đã chết,
 * không cần chờ ngưỡng stale. Cutoff truyền xuống tầng DB chính là
 * bootTime để câu UPDATE kiểm lại đúng predicate updated_at <
 * bootTime: job nào kịp cập nhật tiến độ sau boot (chỉ có thể là
 * job của tiến trình hiện tại) không bị dọn nhầm dù SELECT đã lấy
 * nó vào danh sách.
 */
export async function sweepPreBootOrphanedJobs(bootTime: number): Promise<number> {
  const jobs = await listProcessingJobs();
  const preBootIds = selectPreBootJobIds(jobs, bootTime);
  if (preBootIds.length === 0) return 0;
  return failStaleProcessingJobs(preBootIds, ORPHANED_JOB_MESSAGE, new Date(bootTime));
}

/** Khởi động reaper: quét boot 1 lượt (mốc boot = lúc hàm này được gọi) + quét stale định kỳ. Chỉ gọi 1 lần lúc boot. */
export function startJobReaper(): void {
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
  runSweep(() => sweepPreBootOrphanedJobs(bootTime));
  const timer = setInterval(() => runSweep(sweepOrphanedJobs), ORPHAN_JOB_SWEEP_INTERVAL_MS);
  // Không giữ tiến trình sống chỉ vì timer của reaper.
  timer.unref?.();
}
