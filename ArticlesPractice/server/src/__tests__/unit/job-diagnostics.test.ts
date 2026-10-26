import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock pool DB: db/jobs.ts tự kiểm tra information_schema cho từng cột
// tuỳ chọn (profile_id / stage / diagnostics) — mock trả "có cột" cho
// mọi kiểm tra, và ghi lại các câu UPDATE diagnostics để khẳng định.
const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('../../db', () => ({
  pool: { query: queryMock },
}));

import {
  createJobDiagnosticsReporter,
  updateJobDiagnostics,
  getJob,
} from '../../db/jobs';

interface DiagWrite { sql: string; params: any[] }

let diagWrites: DiagWrite[];
let jobRow: Record<string, unknown> | null;

beforeEach(() => {
  queryMock.mockReset();
  diagWrites = [];
  jobRow = null;
  queryMock.mockImplementation(async (sql: string, params: any[] = []) => {
    if (sql.includes('information_schema')) return { rows: [{}], rowCount: 1 };
    if (sql.includes('SET diagnostics')) {
      diagWrites.push({ sql, params });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM jobs')) {
      return { rows: jobRow ? [jobRow] : [], rowCount: jobRow ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  });
});

describe('jobs diagnostics (migration 029)', () => {
  it('updateJobDiagnostics ghi JSONB toàn bộ object chẩn đoán', async () => {
    await updateJobDiagnostics('job-1', {
      transcriptWords: 477,
      outputWords: 360,
      coveragePct: 75.5,
      splitRoute: 'gemini',
    });
    expect(diagWrites).toHaveLength(1);
    expect(JSON.parse(diagWrites[0].params[0])).toEqual({
      transcriptWords: 477,
      outputWords: 360,
      coveragePct: 75.5,
      splitRoute: 'gemini',
    });
    expect(diagWrites[0].params[1]).toBe('job-1');
  });

  it('reporter gộp các patch theo thứ tự (patch sau thắng khoá trùng)', async () => {
    const report = createJobDiagnosticsReporter('job-2');
    await report({ transcriptWords: 477 });
    await report({ outputWords: 477, outputSentences: 96, coveragePct: 100 });
    await report({ coveragePct: 99.9, failedStage: 'splitting' });
    const last = JSON.parse(diagWrites[diagWrites.length - 1].params[0]);
    expect(last).toEqual({
      transcriptWords: 477,
      outputWords: 477,
      outputSentences: 96,
      coveragePct: 99.9,
      failedStage: 'splitting',
    });
  });

  it('reporter nuốt lỗi ghi DB — không bao giờ ném ra ngoài', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('information_schema')) return { rows: [{}], rowCount: 1 };
      throw new Error('DB down');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const report = createJobDiagnosticsReporter('job-3');
    await expect(report({ transcriptWords: 10 })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('getJob trả diagnostics dạng object; thiếu thì null', async () => {
    jobRow = {
      status: 'failed',
      article_id: null,
      error_message: 'phủ thấp',
      profile_id: 'p1',
      stage: 'splitting',
      stage_index: 5,
      stage_total: 7,
      sub_done: null,
      sub_total: null,
      diagnostics: { coveragePct: 75.5, failedStage: 'splitting' },
    };
    const job = await getJob('job-4');
    expect(job?.diagnostics).toEqual({ coveragePct: 75.5, failedStage: 'splitting' });

    jobRow = { ...jobRow, diagnostics: null };
    const job2 = await getJob('job-4');
    expect(job2?.diagnostics).toBeNull();
  });
});
