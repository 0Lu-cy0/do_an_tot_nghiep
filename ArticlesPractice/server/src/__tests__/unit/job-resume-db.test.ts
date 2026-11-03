/**
 * Nguồn chạy lại của job URL ở tầng DB (migration 046):
 * saveJobSource / markJobResumed / listProcessingJobs trong
 * db/jobs.
 *
 *  1. saveJobSource ghi đúng UPDATE + tham số (URL, title, id)
 *     và không bao giờ ném lỗi.
 *  2. markJobResumed phát UPDATE có điều kiện chống đua ngay
 *     trong SQL (status='processing' AND resume_attempts < 1),
 *     tăng attempts + đặt lại stage 'downloading'; rowCount là
 *     nguồn sự thật của kết quả true/false.
 *  3. listProcessingJobs trả thêm profile_id + bộ ba nguồn khi
 *     DB đã migrate.
 *  4. DB CHƯA migrate (information_schema không có cột): mọi
 *     hàm thoái hoá êm — không UPDATE nào được phát, mark trả
 *     false, list rơi xuống SELECT tối thiểu như hành vi cũ.
 *
 * Mock pool dùng handler dùng chung trong biến hoisted để trạng
 * thái "cột tồn tại hay không" sống qua vi.resetModules (cache
 * kiểm tra cột của db/jobs nằm ở module scope nên ca chưa-migrate
 * phải nạp lại module mới).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const dbState = vi.hoisted(() => ({
  columnsExist: true,
  markRowCount: 1,
  calls: [] as { text: string; params?: unknown[] }[],
  listRows: [] as Record<string, unknown>[],
}));

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(async (text: string, params?: unknown[]) => {
      dbState.calls.push({ text, params });
      if (text.includes('information_schema')) {
        return { rows: dbState.columnsExist ? [{ ok: 1 }] : [], rowCount: dbState.columnsExist ? 1 : 0 };
      }
      if (text.includes('resume_attempts = resume_attempts + 1')) {
        return { rows: [], rowCount: dbState.markRowCount };
      }
      if (text.includes('SET source_url')) {
        return { rows: [], rowCount: 1 };
      }
      if (text.includes("WHERE status = 'processing'")) {
        return { rows: dbState.listRows, rowCount: dbState.listRows.length };
      }
      return { rows: [], rowCount: 0 };
    }),
    connect: vi.fn(),
  },
}));

import { listProcessingJobs, markJobResumed, saveJobSource } from '../../db/jobs';

const JOB_ID = '0f6d2a54-9f3a-4c1e-9a2b-1a2b3c4d5e6f';
const SOURCE_URL = 'https://www.youtube.com/watch?v=abc123XYZ';

function updateCalls(fragment: string) {
  return dbState.calls.filter((c) => c.text.includes(fragment));
}

beforeEach(() => {
  dbState.calls = [];
  dbState.columnsExist = true;
  dbState.markRowCount = 1;
  dbState.listRows = [];
});

describe('db/jobs — saveJobSource (migration 046)', () => {
  it('ghi source_url + title vào đúng dòng job với đúng tham số', async () => {
    await saveJobSource(JOB_ID, SOURCE_URL, 'Bài từ URL');

    const calls = updateCalls('SET source_url');
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toMatch(/UPDATE jobs SET source_url = \$1, title = \$2/);
    expect(calls[0].params).toEqual([SOURCE_URL, 'Bài từ URL', JOB_ID]);
  });
});

describe('db/jobs — markJobResumed (migration 046)', () => {
  it('rowCount = 1 → true; SQL có điều kiện chống đua + tăng attempts + stage downloading', async () => {
    await expect(markJobResumed(JOB_ID)).resolves.toBe(true);

    const calls = updateCalls('resume_attempts = resume_attempts + 1');
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain("status = 'processing'");
    expect(calls[0].text).toContain('resume_attempts < 1');
    expect(calls[0].text).toContain("stage = 'downloading'");
    expect(calls[0].params).toEqual([JOB_ID]);
  });

  it('rowCount = 0 (thua đua / job đã đổi trạng thái) → false', async () => {
    dbState.markRowCount = 0;
    await expect(markJobResumed(JOB_ID)).resolves.toBe(false);
  });
});

describe('db/jobs — listProcessingJobs kèm nguồn chạy lại', () => {
  it('SELECT có profile_id + source_url/title/resume_attempts và trả nguyên các trường đó', async () => {
    dbState.listRows = [
      {
        id: JOB_ID,
        status: 'processing',
        updated_at: new Date('2026-11-03T08:00:00.000Z'),
        profile_id: 'profile-1',
        source_url: SOURCE_URL,
        title: 'Bài từ URL',
        resume_attempts: 0,
      },
    ];

    const rows = await listProcessingJobs();

    const select = dbState.calls.find((c) => c.text.includes("WHERE status = 'processing'"));
    expect(select?.text).toContain('source_url');
    expect(select?.text).toContain('resume_attempts');
    expect(select?.text).toContain('profile_id');
    expect(rows).toHaveLength(1);
    expect(rows[0].source_url).toBe(SOURCE_URL);
    expect(rows[0].title).toBe('Bài từ URL');
    expect(rows[0].profile_id).toBe('profile-1');
    expect(rows[0].resume_attempts).toBe(0);
  });
});

describe('db/jobs — DB chưa migrate 046 thì thoái hoá êm', () => {
  it('không cột: saveJobSource bỏ qua không UPDATE, markJobResumed trả false, list dùng SELECT tối thiểu', async () => {
    dbState.columnsExist = false;
    dbState.listRows = [
      { id: JOB_ID, status: 'processing', updated_at: new Date('2026-11-03T08:00:00.000Z') },
    ];
    // Cache kiểm tra cột nằm ở module scope — nạp module mới để
    // các cache được tính lại theo trạng thái "chưa migrate".
    vi.resetModules();
    const fresh = await import('../../db/jobs');
    dbState.calls = [];

    await expect(fresh.saveJobSource(JOB_ID, SOURCE_URL, 'Bài từ URL')).resolves.toBeUndefined();
    await expect(fresh.markJobResumed(JOB_ID)).resolves.toBe(false);
    const rows = await fresh.listProcessingJobs();

    expect(updateCalls('SET source_url')).toHaveLength(0);
    expect(updateCalls('resume_attempts = resume_attempts + 1')).toHaveLength(0);
    const select = dbState.calls.find((c) => c.text.includes("WHERE status = 'processing'"));
    expect(select?.text).not.toContain('source_url');
    expect(rows).toHaveLength(1);
    expect(rows[0].source_url).toBeUndefined();
  });
});
