import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  ORPHAN_JOB_THRESHOLD_MS,
  ORPHANED_JOB_MESSAGE,
  isStaleProcessingJob,
  selectStaleJobIds,
  sweepOrphanedJobs,
} from '../../services/jobReaper';
import { failStaleProcessingJobs, listProcessingJobs } from '../../db/jobs';

// ─── Mock tầng DB (mẫu job-progress.test.ts mock pool) ──────
vi.mock('../../db/jobs', () => ({
  listProcessingJobs: vi.fn(),
  failStaleProcessingJobs: vi.fn(),
}));

const mockedList = vi.mocked(listProcessingJobs);
const mockedFail = vi.mocked(failStaleProcessingJobs);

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
