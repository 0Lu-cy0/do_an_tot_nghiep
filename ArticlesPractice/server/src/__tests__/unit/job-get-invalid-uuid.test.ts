import { describe, it, expect, vi, beforeEach } from 'vitest';

// Tái hiện sự cố GET /api/practice/job/<id bị cắt cụt> → HTTP 500:
// id ghi trong hồ sơ kiểm chứng cổng ngôn ngữ "71a5f06a-...-24708b7b8a"
// chỉ có 34 ký tự (UUID chuẩn 36) → Postgres ném 22P02
// (invalid input syntax for type uuid) ở cột jobs.id (kiểu uuid).
// getJob trước bản vá chỉ xử lý 42703 nên 22P02 bị ném thẳng lên
// route → 500. Sau bản vá: 22P02 → null (route trả 404 như job
// không tồn tại); lỗi DB khác vẫn ném nguyên.
const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('../../db', () => ({
  pool: { query: queryMock },
}));

import { getJob } from '../../db/jobs';

const TRUNCATED_ID = '71a5f06a-b8c9-478c-a73b-24708b7b8a';
const VALID_ID = '71a5f06a-b8c9-478c-a73b-24708b7b8a12';

function pgError(code: string): Error & { code: string } {
  const err = new Error(`pg error ${code}`) as Error & { code: string };
  err.code = code;
  return err;
}

beforeEach(() => {
  queryMock.mockReset();
});

describe('getJob với jobId sai định dạng uuid', () => {
  it('pool ném 22P02 → getJob trả null thay vì ném lỗi (route sẽ 404, không 500)', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('information_schema')) return { rows: [{}], rowCount: 1 };
      if (sql.includes('FROM jobs')) throw pgError('22P02');
      return { rows: [], rowCount: 0 };
    });
    await expect(getJob(TRUNCATED_ID)).resolves.toBeNull();
  });

  it('lỗi DB khác (không phải 22P02) vẫn ném nguyên — không nuốt lỗi thật', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('information_schema')) return { rows: [{}], rowCount: 1 };
      if (sql.includes('FROM jobs')) throw pgError('XX000');
      return { rows: [], rowCount: 0 };
    });
    await expect(getJob(VALID_ID)).rejects.toMatchObject({ code: 'XX000' });
  });

  it('đối chứng: id hợp lệ + có dòng → đọc đúng bản ghi như cũ', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('information_schema')) return { rows: [{}], rowCount: 1 };
      if (sql.includes('FROM jobs')) {
        return {
          rows: [{
            status: 'failed',
            article_id: null,
            error_message: 'boom',
            profile_id: 'profile-1',
            stage: 'downloading',
            stage_index: 1,
            stage_total: 7,
            sub_done: null,
            sub_total: null,
            diagnostics: null,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const job = await getJob(VALID_ID);
    expect(job?.status).toBe('failed');
    expect(job?.stage).toBe('downloading');
    expect(job?.error_message).toBe('boom');
  });
});
