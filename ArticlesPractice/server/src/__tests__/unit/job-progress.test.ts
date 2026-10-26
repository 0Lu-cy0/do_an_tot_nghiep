/**
 * Tiến độ tạo bài (migration 017) — job.stage/stage_index/stage_total/
 * sub_done/sub_total.
 *
 * Ba lớp được kiểm chứng trong file này:
 *   1. db/jobs: updateJobStage ghi đúng tham số; createJobStageReporter
 *      ánh xạ stage → stageIndex theo thứ tự của mode, reset sub khi vào
 *      giai đoạn mới và KHÔNG BAO GIỜ ném lỗi (best-effort); getJob trả
 *      đủ 5 trường tiến độ.
 *   2. Route GET /api/practice/job/:jobId: nhánh processing trả trường
 *      tiến độ, nhánh failed kèm stage cuối trước khi hỏng.
 *   3. Pipeline: onStage ném lỗi ở mọi lần gọi vẫn không làm hỏng job,
 *      và thứ tự báo giai đoạn + chuyển tiếp tiến độ con từ splitter/
 *      translator đúng thiết kế.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';
import { pool } from '../../db';

// ─── Mock DB pool (mẫu idor.test.ts) ────────────────────────
vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Mock các module nặng quanh route/pipeline ──────────────
vi.mock('groq-sdk', () => ({
  default: vi.fn().mockImplementation(() => ({})),
}));
vi.mock('../../pipeline/runner', () => ({
  runPipelineAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/urlRunner', () => ({
  runUrlPipeline: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/downloader', () => ({
  fetchUrlMetadata: vi.fn(),
}));
vi.mock('../../pipeline/uploader', () => ({
  ensureBucket: vi.fn().mockResolvedValue(undefined),
  uploadFile: vi.fn().mockResolvedValue('https://storage.test/job/full_audio.mp3'),
  deleteArticleFiles: vi.fn().mockResolvedValue(undefined),
}));

// ─── Mock các bước pipeline cho ca kiểm chứng _runPipeline ──
const pipeCapture = vi.hoisted(() => ({
  splitResult: undefined as string[] | undefined,
  splitOnProgress: undefined as undefined | ((done: number, total: number) => unknown),
  translateOnProgress: undefined as undefined | ((done: number, total: number) => unknown),
}));
vi.mock('../../pipeline/audioExtractor', () => ({
  extractAndCompressAudio: vi.fn(async (_src: string, wavPath: string, mp3Path: string) => {
    const fsp = await import('node:fs');
    fsp.writeFileSync(wavPath, 'wav');
    fsp.writeFileSync(mp3Path, 'mp3');
  }),
}));
vi.mock('../../pipeline/transcriber', () => ({
  transcribe: vi.fn(async () => ({
    text: 'Hello world.',
    words: [
      { word: 'Hello', start: 0, end: 0.4 },
      { word: 'world.', start: 0.5, end: 1 },
    ],
  })),
}));
vi.mock('../../pipeline/sentenceSplitter', () => ({
  splitIntoSentences: vi.fn(
    async (_text: string, _words: unknown, onProgress?: (done: number, total: number) => unknown) => {
      pipeCapture.splitOnProgress = onProgress;
      if (onProgress) await onProgress(1, 1);
      return pipeCapture.splitResult ?? ['Hello world.'];
    },
  ),
  mapSentencesToTimestamps: vi.fn(() => [{ text: 'Hello world.', startTime: 0, endTime: 1 }]),
  // Bề mặt mới của module thật mà pipeline/index.ts dùng từ đợt khoá
  // tách câu + cổng phủ cứng (2026-10-26): mock tối thiểu cùng ngữ nghĩa.
  countTokens: (text: string) => text.split(/\s+/).filter(Boolean).length,
  evaluateArticleCoverage: (transcriptWordCount: number, outputWordCount: number) =>
    transcriptWordCount <= 0
      ? { coverage: 1, pass: true }
      : {
          coverage: outputWordCount / transcriptWordCount,
          pass: outputWordCount / transcriptWordCount >= 0.95,
        },
  LowCoverageError: class LowCoverageError extends Error {
    coveragePct = 0;
    constructor(coverage?: number) {
      super('phủ thấp (mock)');
      this.name = 'LowCoverageError';
      this.coveragePct = coverage !== undefined ? Math.round(coverage * 1000) / 10 : 0;
    }
  },
}));
vi.mock('../../pipeline/translator', () => ({
  translateBatch: vi.fn(
    async (texts: string[], onProgress?: (done: number, total: number) => unknown) => {
      pipeCapture.translateOnProgress = onProgress;
      if (onProgress) await onProgress(1, 1);
      return texts.map(() => 'Xin chào');
    },
  ),
  translateSegments: vi.fn(async (texts: string[]) => texts.map(() => 'Xin chào')),
}));

// ─── DB giả có trạng thái tối thiểu cho jobs ────────────────

interface FakeDb {
  jobRow: Record<string, unknown> | null;
  calls: { sql: string; params: any[] }[];
  failUpdates: boolean;
}

function installFakeDb(fake: FakeDb): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    fake.calls.push({ sql, params });
    // Kiểm tra cột của jobs.ts (profile_id / stage): luôn "đã migrate".
    if (/information_schema\.columns/i.test(sql)) return { rows: [{ ok: 1 }] };
    if (/^UPDATE jobs/i.test(sql)) {
      if (fake.failUpdates) throw new Error('DB sập (mô phỏng)');
      return { rows: [] };
    }
    if (/FROM jobs WHERE id/i.test(sql)) {
      return { rows: fake.jobRow ? [fake.jobRow] : [] };
    }
    return { rows: [] };
  }) as any);
}

function freshFake(): FakeDb {
  return { jobRow: null, calls: [], failUpdates: false };
}

function updateCalls(fake: FakeDb): { sql: string; params: any[] }[] {
  return fake.calls.filter((c) => /^UPDATE jobs/i.test(c.sql));
}

// ─── Tiện ích cho route (mẫu idor.test.ts) ──────────────────

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

type Handler = (req: Request, res: Response) => Promise<void> | void;

function lastHandler(router: any, method: string, routePath: string): Handler {
  const layer = router.stack.find(
    (s: any) => s.route?.path === routePath && s.route?.methods?.[method],
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) throw new Error(`Không tìm thấy handler ${method.toUpperCase()} ${routePath}`);
  return handler;
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
});

// ════════════════════════════════════════════════════════════

describe('job progress — db/jobs', () => {
  it('updateJobStage: UPDATE đúng 5 cột tiến độ + updated_at, tham số đúng thứ tự', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const { updateJobStage } = await import('../../db/jobs');

    await updateJobStage('job-9', {
      stage: 'translating',
      stageIndex: 6,
      stageTotal: 7,
      subDone: 3,
      subTotal: 16,
    });

    const calls = updateCalls(fake);
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toMatch(/stage = \$1, stage_index = \$2, stage_total = \$3, sub_done = \$4, sub_total = \$5, updated_at = NOW\(\)/);
    expect(calls[0].params).toEqual(['translating', 6, 7, 3, 16, 'job-9']);
  });

  it('updateJobStage: subDone/subTotal null ghi NULL (xoá tiến độ con)', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const { updateJobStage } = await import('../../db/jobs');

    await updateJobStage('job-9', {
      stage: 'extracting',
      stageIndex: 2,
      stageTotal: 7,
      subDone: null,
      subTotal: null,
    });

    expect(updateCalls(fake)[0].params).toEqual(['extracting', 2, 7, null, null, 'job-9']);
  });

  it('createJobStageReporter: ánh xạ index theo thứ tự mode, reset sub khi sang giai đoạn mới', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const { createJobStageReporter } = await import('../../db/jobs');
    const reporter = createJobStageReporter('job-7', [
      'downloading',
      'extracting',
      'uploading',
      'transcribing',
      'splitting',
      'translating',
      'saving',
    ]);

    await reporter('splitting'); // vào giai đoạn mới — không kèm sub
    await reporter('splitting', { done: 2, total: 5 }); // tiến độ con
    await reporter('translating'); // sang giai đoạn — sub phải về null

    const params = updateCalls(fake).map((c) => c.params);
    expect(params).toEqual([
      ['splitting', 5, 7, null, null, 'job-7'],
      ['splitting', 5, 7, 2, 5, 'job-7'],
      ['translating', 6, 7, null, null, 'job-7'],
    ]);
  });

  it('createJobStageReporter: DB lỗi thì nuốt lỗi, không ném ra ngoài', async () => {
    const fake = freshFake();
    fake.failUpdates = true;
    installFakeDb(fake);
    const { createJobStageReporter } = await import('../../db/jobs');
    const reporter = createJobStageReporter('job-7', ['extracting', 'saving']);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(reporter('extracting')).resolves.toBeUndefined();
    warn.mockRestore();
  });

  it('getJob: trả đủ 5 trường tiến độ từ dòng jobs', async () => {
    const fake = freshFake();
    fake.jobRow = {
      status: 'processing',
      article_id: null,
      error_message: null,
      profile_id: 'ProfileA',
      stage: 'translating',
      stage_index: 6,
      stage_total: 7,
      sub_done: 3,
      sub_total: 16,
    };
    installFakeDb(fake);
    const { getJob } = await import('../../db/jobs');

    const job = await getJob('job-1');
    expect(job).toMatchObject({
      status: 'processing',
      profile_id: 'ProfileA',
      stage: 'translating',
      stage_index: 6,
      stage_total: 7,
      sub_done: 3,
      sub_total: 16,
    });
    const select = fake.calls.find((c) => /FROM jobs WHERE id/i.test(c.sql));
    expect(select?.sql).toContain('stage, stage_index, stage_total, sub_done, sub_total');
  });
});

// ════════════════════════════════════════════════════════════

describe('job progress — GET /api/practice/job/:jobId', () => {
  it('processing: response chứa stage/stageIndex/stageTotal/subDone/subTotal', async () => {
    const fake = freshFake();
    fake.jobRow = {
      status: 'processing',
      article_id: null,
      error_message: null,
      profile_id: 'ProfileA',
      stage: 'splitting',
      stage_index: 5,
      stage_total: 7,
      sub_done: 4,
      sub_total: 6,
    };
    installFakeDb(fake);
    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'get', '/job/:jobId');

    const req = { params: { jobId: 'job-1' }, profileId: 'ProfileA' } as unknown as Request;
    const res = makeRes();
    await handler(req, res);

    expect(bodyOf(res)).toEqual({
      status: 'processing',
      stage: 'splitting',
      stageIndex: 5,
      stageTotal: 7,
      subDone: 4,
      subTotal: 6,
    });
  });

  it('processing chưa có mốc nào: các trường tiến độ đều null', async () => {
    const fake = freshFake();
    fake.jobRow = {
      status: 'processing',
      article_id: null,
      error_message: null,
      profile_id: 'ProfileA',
      stage: null,
      stage_index: null,
      stage_total: null,
      sub_done: null,
      sub_total: null,
    };
    installFakeDb(fake);
    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'get', '/job/:jobId');

    const req = { params: { jobId: 'job-1' }, profileId: 'ProfileA' } as unknown as Request;
    const res = makeRes();
    await handler(req, res);

    expect(bodyOf(res)).toEqual({
      status: 'processing',
      stage: null,
      stageIndex: null,
      stageTotal: null,
      subDone: null,
      subTotal: null,
    });
  });

  it('failed: response giữ message cũ và kèm stage cuối trước khi hỏng', async () => {
    const fake = freshFake();
    fake.jobRow = {
      status: 'failed',
      article_id: null,
      error_message: 'Dịch bài viết thất bại',
      profile_id: 'ProfileA',
      stage: 'translating',
      stage_index: 6,
      stage_total: 7,
      sub_done: 2,
      sub_total: 16,
    };
    installFakeDb(fake);
    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'get', '/job/:jobId');

    const req = { params: { jobId: 'job-1' }, profileId: 'ProfileA' } as unknown as Request;
    const res = makeRes();
    await handler(req, res);

    expect(bodyOf(res)).toEqual({
      status: 'failed',
      message: 'Dịch bài viết thất bại',
      stage: 'translating',
      // diagnostics (migration 029): job giả không có chẩn đoán → null.
      diagnostics: null,
    });
  });
});

// ════════════════════════════════════════════════════════════

describe('job progress — pipeline best-effort', () => {
  it('onStage ném lỗi ở mọi lần gọi: job vẫn hoàn thành và trả đủ dữ liệu', async () => {
    const { runPipeline } = await import('../../pipeline/index');
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'job-progress-'));
    const throwingOnStage = vi.fn(async () => {
      throw new Error('reporter hỏng (mô phỏng)');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const data = await runPipeline({
      jobId: 'job-progress-1',
      tempDir,
      title: 'Bài kiểm chứng',
      originalFilePath: path.join(tempDir, 'input.mp4'),
      onStage: throwingOnStage,
    });

    expect(throwingOnStage).toHaveBeenCalled();
    expect(data.segments).toHaveLength(1);
    expect(data.segments[0].translation).toBe('Xin chào');
    expect(data.audioUrl).toContain('.mp3');
    warn.mockRestore();
  });

  it('thứ tự giai đoạn đúng và tiến độ con của splitter/translator được chuyển tiếp kèm stage', async () => {
    const { runPipeline } = await import('../../pipeline/index');
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'job-progress-'));
    const seen: Array<[string, unknown]> = [];
    const onStage = vi.fn(async (stage: string, sub?: { done: number; total: number }) => {
      seen.push([stage, sub ?? null]);
    });

    const data = await runPipeline({
      jobId: 'job-progress-2',
      tempDir,
      title: 'Bài kiểm chứng',
      originalFilePath: path.join(tempDir, 'input.mp4'),
      onStage: onStage as any,
    });

    expect(data.segments).toHaveLength(1);
    // Pipeline phải truyền hàm onProgress xuống cả splitter lẫn translator.
    expect(typeof pipeCapture.splitOnProgress).toBe('function');
    expect(typeof pipeCapture.translateOnProgress).toBe('function');
    expect(seen).toEqual([
      ['extracting', null],
      ['uploading', null],
      ['transcribing', null],
      ['splitting', null],
      ['splitting', { done: 1, total: 1 }],
      ['translating', null],
      ['translating', { done: 1, total: 1 }],
    ]);
  });

  it('cổng phủ cứng: đầu ra thiếu một nửa bản chép → job ném LowCoverageError và chẩn đoán ghi failedStage=splitting', async () => {
    const { runPipeline } = await import('../../pipeline/index');
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'job-progress-'));
    const diagPatches: Array<Record<string, unknown>> = [];
    // Bản chép mock có 2 từ (Hello / world.); splitter chỉ trả 1 từ →
    // phủ 50% < 95% → cổng chặn, không tới bước dịch.
    pipeCapture.splitResult = ['Hello.'];
    try {
      await expect(
        runPipeline({
          jobId: 'job-progress-3',
          tempDir,
          title: 'Bài phủ thấp',
          originalFilePath: path.join(tempDir, 'input.mp4'),
          onDiagnostics: async (patch) => {
            diagPatches.push(patch as Record<string, unknown>);
          },
        }),
      ).rejects.toMatchObject({ name: 'LowCoverageError' });
    } finally {
      pipeCapture.splitResult = undefined;
    }
    // Chẩn đoán đã kịp ghi số đo tách câu TRƯỚC khi cổng chặn, và
    // failedStage được ghi khi job sắp ném lỗi.
    const merged = Object.assign({}, ...diagPatches);
    expect(merged.transcriptWords).toBe(2);
    expect(merged.outputWords).toBe(1);
    expect(merged.outputSentences).toBe(1);
    expect(merged.coveragePct).toBe(50);
    expect(merged.failedStage).toBe('splitting');
  });
});
