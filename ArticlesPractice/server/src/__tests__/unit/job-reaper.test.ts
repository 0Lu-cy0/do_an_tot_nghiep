import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  ORPHAN_JOB_THRESHOLD_MS,
  ORPHANED_JOB_MESSAGE,
  isPreBootProcessingJob,
  isResumableUrlJob,
  isStaleProcessingJob,
  partitionPreBootJobs,
  selectPreBootJobIds,
  selectStaleJobIds,
  sweepOrphanedJobs,
  sweepPreBootOrphanedJobs,
} from '../../services/jobReaper';
import { failStaleProcessingJobs, listProcessingJobs, markJobResumed } from '../../db/jobs';

// ─── Mock tầng DB (mẫu job-progress.test.ts mock pool) ──────
vi.mock('../../db/jobs', () => ({
  listProcessingJobs: vi.fn(),
  failStaleProcessingJobs: vi.fn(),
  markJobResumed: vi.fn(),
}));

const mockedList = vi.mocked(listProcessingJobs);
const mockedFail = vi.mocked(failStaleProcessingJobs);
const mockedMark = vi.mocked(markJobResumed);

const NOW = Date.parse('2026-10-26T07:00:00.000Z');
const MIN = 60 * 1000;

describe('jobReaper — isStaleProcessingJob / selectStaleJobIds', () => {
  it('processing + updated_at quá 30 phút → mồ côi', () => {
    const job = { id: 'a', status: 'processing', updated_at: new Date(NOW - 31 * MIN) };
    expect(isStaleProcessingJob(job, NOW)).toBe(true);
  });

  it('processing + updated_at trong ngưỡng 30 phút → đang sống, không dọn', () => {
    const job = { id: 'a', status: 'processing', updated_at: new Date(NOW - 29 * MIN) };
    expect(isStaleProcessingJob(job, NOW)).toBe(false);
  });

  it('đúng biên 30 phút → chưa coi là mồ côi (khớp predicate SQL updated_at < cutoff)', () => {
    const job = { id: 'a', status: 'processing', updated_at: new Date(NOW - ORPHAN_JOB_THRESHOLD_MS) };
    expect(isStaleProcessingJob(job, NOW)).toBe(false);
  });

  it('completed/failed dù rất cũ → không bao giờ dọn', () => {
    const old = new Date(NOW - 24 * 60 * MIN);
    expect(isStaleProcessingJob({ id: 'a', status: 'completed', updated_at: old }, NOW)).toBe(false);
    expect(isStaleProcessingJob({ id: 'b', status: 'failed', updated_at: old }, NOW)).toBe(false);
  });

  it('updated_at dạng chuỗi ISO (như pg trả qua JSON) vẫn xét đúng', () => {
    const job = { id: 'a', status: 'processing', updated_at: new Date(NOW - 45 * MIN).toISOString() };
    expect(isStaleProcessingJob(job, NOW)).toBe(true);
  });

  it('selectStaleJobIds chỉ lấy đúng các job mồ côi trong danh sách trộn', () => {
    const jobs = [
      { id: 'stale-1', status: 'processing', updated_at: new Date(NOW - 60 * MIN) },
      { id: 'alive', status: 'processing', updated_at: new Date(NOW - 1 * MIN) },
      { id: 'done', status: 'completed', updated_at: new Date(NOW - 90 * MIN) },
      { id: 'stale-2', status: 'processing', updated_at: new Date(NOW - 31 * MIN) },
    ];
    expect(selectStaleJobIds(jobs, NOW)).toEqual(['stale-1', 'stale-2']);
  });
});

describe('jobReaper — isPreBootProcessingJob / selectPreBootJobIds (lượt quét ở boot)', () => {
  const BOOT = NOW; // mốc boot giả lập

  it('processing + updated_at ngay trước boot (dù mới 1 phút) → mồ côi của tiến trình cũ, dọn ngay không chờ 30 phút', () => {
    const job = { id: 'a', status: 'processing', updated_at: new Date(BOOT - 1 * MIN) };
    expect(isPreBootProcessingJob(job, BOOT)).toBe(true);
    // Đối chiếu: cùng job này KHÔNG stale theo ngưỡng định kỳ.
    expect(isStaleProcessingJob(job, BOOT)).toBe(false);
  });

  it('đúng biên updated_at == bootTime → KHÔNG dọn (bất đẳng thức nghiêm ngặt)', () => {
    const job = { id: 'a', status: 'processing', updated_at: new Date(BOOT) };
    expect(isPreBootProcessingJob(job, BOOT)).toBe(false);
  });

  it('processing + updated_at SAU boot (job của tiến trình hiện tại) → không bao giờ dọn', () => {
    const job = { id: 'a', status: 'processing', updated_at: new Date(BOOT + 5 * MIN) };
    expect(isPreBootProcessingJob(job, BOOT)).toBe(false);
  });

  it('completed/failed trước boot → không dọn', () => {
    const old = new Date(BOOT - 60 * MIN);
    expect(isPreBootProcessingJob({ id: 'a', status: 'completed', updated_at: old }, BOOT)).toBe(false);
    expect(isPreBootProcessingJob({ id: 'b', status: 'failed', updated_at: old }, BOOT)).toBe(false);
  });

  it('updated_at dạng chuỗi ISO vẫn xét đúng', () => {
    const job = { id: 'a', status: 'processing', updated_at: new Date(BOOT - 2 * MIN).toISOString() };
    expect(isPreBootProcessingJob(job, BOOT)).toBe(true);
  });

  it('updated_at không hợp lệ → không dọn (an toàn)', () => {
    const job = { id: 'a', status: 'processing', updated_at: 'không-phải-ngày' };
    expect(isPreBootProcessingJob(job, BOOT)).toBe(false);
  });

  it('selectPreBootJobIds chỉ lấy đúng các job tiền boot trong danh sách trộn', () => {
    const jobs = [
      { id: 'pre-1', status: 'processing', updated_at: new Date(BOOT - 45 * MIN) },
      { id: 'pre-2', status: 'processing', updated_at: new Date(BOOT - 10) },
      { id: 'at-boot', status: 'processing', updated_at: new Date(BOOT) },
      { id: 'post-boot', status: 'processing', updated_at: new Date(BOOT + 1 * MIN) },
      { id: 'done-old', status: 'completed', updated_at: new Date(BOOT - 90 * MIN) },
    ];
    expect(selectPreBootJobIds(jobs, BOOT)).toEqual(['pre-1', 'pre-2']);
  });
});

describe('jobReaper — sweepOrphanedJobs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('có job mồ côi → gọi tầng DB đánh failed với đúng ids, thông điệp và cutoff', async () => {
    mockedList.mockResolvedValue([
      { id: 'stale-1', status: 'processing', updated_at: new Date(NOW - 60 * MIN) },
      { id: 'alive', status: 'processing', updated_at: new Date(NOW - 1 * MIN) },
    ] as never);
    mockedFail.mockResolvedValue(1 as never);

    const count = await sweepOrphanedJobs(NOW);

    expect(count).toBe(1);
    expect(mockedFail).toHaveBeenCalledTimes(1);
    const [ids, message, cutoff] = mockedFail.mock.calls[0];
    expect(ids).toEqual(['stale-1']);
    expect(message).toBe(ORPHANED_JOB_MESSAGE);
    expect((cutoff as Date).getTime()).toBe(NOW - ORPHAN_JOB_THRESHOLD_MS);
  });

  it('không có job mồ côi → không gọi UPDATE, trả 0', async () => {
    mockedList.mockResolvedValue([
      { id: 'alive', status: 'processing', updated_at: new Date(NOW - 5 * MIN) },
    ] as never);

    const count = await sweepOrphanedJobs(NOW);

    expect(count).toBe(0);
    expect(mockedFail).not.toHaveBeenCalled();
  });

  it('DB không có job processing nào → trả 0, không gọi UPDATE', async () => {
    mockedList.mockResolvedValue([] as never);

    await expect(sweepOrphanedJobs(NOW)).resolves.toBe(0);
    expect(mockedFail).not.toHaveBeenCalled();
  });
});

describe('jobReaper — sweepPreBootOrphanedJobs (lượt quét ở boot)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('dọn ngay cả job tiền boot chưa stale 30 phút; cutoff truyền xuống DB đúng bằng bootTime', async () => {
    mockedList.mockResolvedValue([
      { id: 'pre-boot-recent', status: 'processing', updated_at: new Date(NOW - 1 * MIN) },
      { id: 'pre-boot-old', status: 'processing', updated_at: new Date(NOW - 60 * MIN) },
      { id: 'post-boot', status: 'processing', updated_at: new Date(NOW + 1 * MIN) },
    ] as never);
    mockedFail.mockResolvedValue(2 as never);

    const count = await sweepPreBootOrphanedJobs(NOW);

    expect(count).toBe(2);
    expect(mockedFail).toHaveBeenCalledTimes(1);
    const [ids, message, cutoff] = mockedFail.mock.calls[0];
    expect(ids).toEqual(['pre-boot-recent', 'pre-boot-old']);
    expect(message).toBe(ORPHANED_JOB_MESSAGE);
    expect((cutoff as Date).getTime()).toBe(NOW);
  });

  it('không có job tiền boot (toàn job sau boot) → không gọi UPDATE, trả 0', async () => {
    mockedList.mockResolvedValue([
      { id: 'post-boot', status: 'processing', updated_at: new Date(NOW + 30 * 1000) },
      { id: 'at-boot', status: 'processing', updated_at: new Date(NOW) },
    ] as never);

    const count = await sweepPreBootOrphanedJobs(NOW);

    expect(count).toBe(0);
    expect(mockedFail).not.toHaveBeenCalled();
  });

  it('DB không có job processing nào → trả 0, không gọi UPDATE', async () => {
    mockedList.mockResolvedValue([] as never);

    await expect(sweepPreBootOrphanedJobs(NOW)).resolves.toBe(0);
    expect(mockedFail).not.toHaveBeenCalled();
  });
});

// ─── Đợt chạy lại job URL (migration 046, 2026-11-03) ───────

const PRE_BOOT_OLD = new Date(NOW - 5 * MIN);
const URL_JOB = {
  id: 'url-1',
  status: 'processing',
  updated_at: PRE_BOOT_OLD,
  source_url: 'https://www.youtube.com/watch?v=abc123XYZ',
  title: 'Bài từ URL',
  profile_id: 'profile-1',
  resume_attempts: 0,
};

describe('jobReaper — isResumableUrlJob (đủ nguồn chạy lại?)', () => {
  it('job URL đủ source_url + title + profile_id và resume_attempts = 0 → chạy lại được', () => {
    expect(isResumableUrlJob(URL_JOB)).toBe(true);
  });

  it('resume_attempts null/undefined (DB chưa migrate / dữ liệu cũ) → hiểu là 0, vẫn chạy lại được', () => {
    expect(isResumableUrlJob({ ...URL_JOB, resume_attempts: null })).toBe(true);
    expect(isResumableUrlJob({ ...URL_JOB, resume_attempts: undefined })).toBe(true);
  });

  it('thiếu source_url (job file/văn bản) → không chạy lại', () => {
    expect(isResumableUrlJob({ ...URL_JOB, source_url: null })).toBe(false);
    expect(isResumableUrlJob({ ...URL_JOB, source_url: undefined })).toBe(false);
    expect(isResumableUrlJob({ ...URL_JOB, source_url: '   ' })).toBe(false);
  });

  it('thiếu title → không chạy lại', () => {
    expect(isResumableUrlJob({ ...URL_JOB, title: null })).toBe(false);
    expect(isResumableUrlJob({ ...URL_JOB, title: '' })).toBe(false);
  });

  it('thiếu profile_id → không chạy lại (pipeline không biết lưu bài cho ai)', () => {
    expect(isResumableUrlJob({ ...URL_JOB, profile_id: null })).toBe(false);
    expect(isResumableUrlJob({ ...URL_JOB, profile_id: undefined })).toBe(false);
  });

  it('đã hết lượt resume (resume_attempts >= 1) → không chạy lại nữa', () => {
    expect(isResumableUrlJob({ ...URL_JOB, resume_attempts: 1 })).toBe(false);
    expect(isResumableUrlJob({ ...URL_JOB, resume_attempts: 3 })).toBe(false);
  });
});

describe('jobReaper — partitionPreBootJobs (phân loại hai nhóm)', () => {
  const BOOT = NOW;

  it('trộn đủ loại: URL đủ nguồn → resumable (bộ ba đã thu hẹp); còn lại tiền boot → orphanedIds; job sau boot/kết thúc bị bỏ qua', () => {
    const jobs = [
      URL_JOB,
      // job file: không có source_url
      { id: 'file-1', status: 'processing', updated_at: PRE_BOOT_OLD, profile_id: 'profile-1' },
      // job URL đã hết lượt resume
      { ...URL_JOB, id: 'url-spent', resume_attempts: 1 },
      // job URL thiếu profile
      { ...URL_JOB, id: 'url-noprofile', profile_id: null },
      // job của tiến trình hiện tại (sau boot) — không thuộc nhóm nào
      { ...URL_JOB, id: 'post-boot', updated_at: new Date(BOOT + 1 * MIN) },
      // job đã kết thúc trước boot — không thuộc nhóm nào
      { ...URL_JOB, id: 'done-old', status: 'completed' },
    ];

    const { resumable, orphanedIds } = partitionPreBootJobs(jobs, BOOT);

    expect(resumable).toEqual([
      {
        id: 'url-1',
        source_url: 'https://www.youtube.com/watch?v=abc123XYZ',
        title: 'Bài từ URL',
        profile_id: 'profile-1',
      },
    ]);
    expect(orphanedIds).toEqual(['file-1', 'url-spent', 'url-noprofile']);
  });

  it('không có job tiền boot → hai nhóm đều rỗng', () => {
    const { resumable, orphanedIds } = partitionPreBootJobs(
      [{ ...URL_JOB, updated_at: new Date(BOOT + MIN) }],
      BOOT,
    );
    expect(resumable).toEqual([]);
    expect(orphanedIds).toEqual([]);
  });
});

describe('jobReaper — sweepPreBootOrphanedJobs với chạy lại (DI callback)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('có callback: job đủ nguồn được mark + chạy lại (KHÔNG bị đánh failed); job còn lại vẫn failed', async () => {
    mockedList.mockResolvedValue([
      URL_JOB,
      { id: 'file-1', status: 'processing', updated_at: PRE_BOOT_OLD, profile_id: 'profile-1' },
    ] as never);
    mockedFail.mockResolvedValue(1 as never);
    mockedMark.mockResolvedValue(true as never);
    const resumeUrlJob = vi.fn().mockResolvedValue(undefined);

    const count = await sweepPreBootOrphanedJobs(NOW, { resumeUrlJob });

    expect(count).toBe(1);
    // Chỉ job file bị đánh failed.
    expect(mockedFail).toHaveBeenCalledTimes(1);
    expect(mockedFail.mock.calls[0][0]).toEqual(['file-1']);
    expect(mockedFail.mock.calls[0][1]).toBe(ORPHANED_JOB_MESSAGE);
    // Job URL: đánh dấu resume TRƯỚC, rồi callback với đúng bộ ba nguồn.
    expect(mockedMark).toHaveBeenCalledTimes(1);
    expect(mockedMark).toHaveBeenCalledWith('url-1');
    expect(resumeUrlJob).toHaveBeenCalledTimes(1);
    expect(resumeUrlJob).toHaveBeenCalledWith({
      id: 'url-1',
      source_url: 'https://www.youtube.com/watch?v=abc123XYZ',
      title: 'Bài từ URL',
      profile_id: 'profile-1',
    });
    expect(mockedMark.mock.invocationCallOrder[0]).toBeLessThan(resumeUrlJob.mock.invocationCallOrder[0]);
  });

  it('KHÔNG có callback được tiêm: job URL đủ nguồn cũng bị đánh failed như hành vi cũ', async () => {
    mockedList.mockResolvedValue([URL_JOB] as never);
    mockedFail.mockResolvedValue(1 as never);

    const count = await sweepPreBootOrphanedJobs(NOW);

    expect(count).toBe(1);
    expect(mockedFail.mock.calls[0][0]).toEqual(['url-1']);
    expect(mockedMark).not.toHaveBeenCalled();
  });

  it('markJobResumed trả false (job vừa đổi trạng thái) → không gọi callback, không đánh failed oan', async () => {
    mockedList.mockResolvedValue([URL_JOB] as never);
    mockedMark.mockResolvedValue(false as never);
    const resumeUrlJob = vi.fn().mockResolvedValue(undefined);

    const count = await sweepPreBootOrphanedJobs(NOW, { resumeUrlJob });

    expect(count).toBe(0);
    expect(resumeUrlJob).not.toHaveBeenCalled();
    expect(mockedFail).not.toHaveBeenCalled();
  });

  it('callback chạy lại ném lỗi → chỉ log, lượt quét vẫn xong và job khác vẫn được xử lý', async () => {
    mockedList.mockResolvedValue([
      URL_JOB,
      { ...URL_JOB, id: 'url-2' },
      { id: 'file-1', status: 'processing', updated_at: PRE_BOOT_OLD, profile_id: 'profile-1' },
    ] as never);
    mockedFail.mockResolvedValue(1 as never);
    mockedMark.mockResolvedValue(true as never);
    const resumeUrlJob = vi
      .fn()
      .mockRejectedValueOnce(new Error('pipeline gate sập'))
      .mockResolvedValue(undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const count = await sweepPreBootOrphanedJobs(NOW, { resumeUrlJob });

    expect(count).toBe(1);
    expect(resumeUrlJob).toHaveBeenCalledTimes(2);
    expect(resumeUrlJob.mock.calls[1][0].id).toBe('url-2');
    errorSpy.mockRestore();
  });

  it('job URL đã hết lượt resume → failed kể cả khi có callback', async () => {
    mockedList.mockResolvedValue([{ ...URL_JOB, resume_attempts: 1 }] as never);
    mockedFail.mockResolvedValue(1 as never);
    const resumeUrlJob = vi.fn().mockResolvedValue(undefined);

    const count = await sweepPreBootOrphanedJobs(NOW, { resumeUrlJob });

    expect(count).toBe(1);
    expect(mockedFail.mock.calls[0][0]).toEqual(['url-1']);
    expect(mockedMark).not.toHaveBeenCalled();
    expect(resumeUrlJob).not.toHaveBeenCalled();
  });
});
