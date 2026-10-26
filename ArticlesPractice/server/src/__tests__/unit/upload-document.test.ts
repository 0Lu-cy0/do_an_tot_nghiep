/**
 * Test ROUTE POST /api/practice/upload-document (đợt tích hợp
 * TTS, 2026-10-27) — cổng văn bản tại route + trần TTS + cổng
 * khách, theo hợp đồng checkpoint mục 2:
 *   - txt hợp lệ → 202 {jobId}, job gắn đúng profile, runner văn
 *     bản được gọi đúng tham số;
 *   - fake.pdf (binary MZ đổi tên .pdf) → 422
 *     INVALID_DOCUMENT_FILE (lớp magic bytes, không tin đuôi);
 *   - vietnamese.txt → 422 DOCUMENT_NOT_ENGLISH;
 *   - khách đã dùng bài free → 403 GUEST_FREE_ARTICLE_LIMIT;
 *     khách chưa dùng → 202 như tài khoản (guest parity).
 *
 * Cách mô phỏng upload (ghi rõ theo yêu cầu): harness
 * invokeRoute/lastHandler như guest-experience.test.ts — handler
 * CUỐI của route được gọi trực tiếp với req đã gắn sẵn `file`
 * (trỏ tới file THẬT trên đĩa tạm, handler đọc/gate/dọn như
 * thật), `profileId`, `isGuestIdentity`; các middleware đứng
 * trước handler (resolvePracticeIdentity, idempotentReplay,
 * jobCreationLimiter, multer uploadDocumentSingle) bị BỎ QUA vì
 * req giả không phải stream multipart cho multer đọc được —
 * đúng tiền lệ test /upload trong guest-experience.test.ts.
 * Hệ quả: fileFilter/LIMIT_FILE_SIZE của multer văn bản không
 * được test ở đây (chúng được khoá bằng cùng khuôn B-12 đã có
 * test ở đường media); phần handler — nơi chứa cổng văn bản,
 * trần TTS và cổng khách — chạy THẬT 100%.
 *
 * DB là pool giả có trạng thái tối thiểu (jobs + tts_usage +
 * đếm bài/job cho cổng khách); documentRunner bị mock để
 * pipeline thật không chạy.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pool } from '../../db';
import { runDocumentPipelineAsync } from '../../pipeline/documentRunner';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

vi.mock('groq-sdk', () => ({
  default: vi.fn().mockImplementation(() => ({})),
}));
vi.mock('../../pipeline/runner', () => ({
  runPipelineAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/urlRunner', () => ({
  runUrlPipeline: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/documentRunner', () => ({
  runDocumentPipelineAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/uploader', () => ({
  ensureBucket: vi.fn().mockResolvedValue(undefined),
  uploadFile: vi.fn().mockResolvedValue('https://storage.test/job/full_audio.mp3'),
  deleteArticleFiles: vi.fn().mockResolvedValue(undefined),
  getMinioClient: vi.fn(),
}));
vi.mock('../../pipeline/audioExtractor', () => ({
  probeMediaInfo: vi.fn(async () => ({ hasAudioStream: true, durationSeconds: 120 })),
}));

// ─── DB giả có trạng thái tối thiểu ─────────────────────────────

interface FakeState {
  jobs: Map<string, { id: string; profile_id: string | null; status: string }>;
  articles: Map<string, { id: string; profile_id: string | null }>;
  ttsUsage: Map<string, number>;
}

let state: FakeState;

function freshState(): FakeState {
  return { jobs: new Map(), articles: new Map(), ttsUsage: new Map() };
}

function createFakeQuery() {
  return async (sqlRaw: string, params: unknown[] = []): Promise<{ rows: any[]; rowCount?: number }> => {
    const sql = String(sqlRaw);

    if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
    if (/pg_advisory_xact_lock/i.test(sql)) return { rows: [] };
    if (/information_schema\.columns/i.test(sql)) return { rows: [{}] };

    // Cổng 1 bài free của khách: đếm bài + job processing.
    if (/SELECT COUNT\(\*\)::int FROM practice_articles WHERE profile_id/i.test(sql) && /FROM jobs WHERE profile_id/i.test(sql)) {
      const profileId = params[0] as string;
      const articles = [...state.articles.values()].filter((a) => a.profile_id === profileId).length;
      const processing = [...state.jobs.values()].filter(
        (j) => j.profile_id === profileId && j.status === 'processing',
      ).length;
      return { rows: [{ used: articles + processing }] };
    }

    if (/INSERT INTO jobs/i.test(sql)) {
      const [id, profileId] = params as [string, string | undefined];
      state.jobs.set(id, { id, profile_id: profileId ?? null, status: 'processing' });
      return { rows: [] };
    }
    if (/DELETE FROM jobs/i.test(sql)) {
      state.jobs.delete(params[0] as string);
      return { rows: [] };
    }

    // tts_usage: đọc + cộng dồn của services/ttsUsage.
    if (/SELECT sentences FROM tts_usage/i.test(sql)) {
      const used = state.ttsUsage.get(params[0] as string);
      return { rows: used === undefined ? [] : [{ sentences: used }] };
    }
    if (/INSERT INTO tts_usage/i.test(sql)) {
      const [profileId, , sentences] = params as [string, string, number];
      state.ttsUsage.set(profileId, (state.ttsUsage.get(profileId) ?? 0) + sentences);
      return { rows: [] };
    }

    return { rows: [] };
  };
}

// ─── Harness req/res (mẫu guest-experience.test.ts) ─────────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
    params: {},
    query: {},
    ip: '203.0.113.10',
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
    getHeader: vi.fn().mockReturnValue(undefined),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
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

let practiceRouter: any;
let uploadDir: string;

beforeAll(async () => {
  practiceRouter = (await import('../../routes/practice.route')).default;
  uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-document-test-'));
});

afterAll(() => {
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

beforeEach(() => {
  state = freshState();
  const fakeQuery = createFakeQuery();
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
  vi.mocked(runDocumentPipelineAsync).mockReset().mockResolvedValue(undefined as any);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

/** Ghi một file upload THẬT xuống đĩa tạm và dựng req gắn sẵn file + danh tính. */
let fileSeq = 0;
function uploadReq(
  originalname: string,
  content: Buffer | string,
  identity: { profileId: string; isGuestIdentity?: boolean },
  title = 'Bài học văn bản',
): Request {
  const filePath = path.join(uploadDir, `upload_${Date.now()}_${fileSeq++}_${originalname}`);
  fs.writeFileSync(filePath, content);
  return makeReq({
    file: { originalname, path: filePath },
    body: { title },
    profileId: identity.profileId,
    isGuestIdentity: identity.isGuestIdentity ?? false,
  });
}

const VALID_TXT =
  'The sun rises in the east. Birds sing in the morning light. ' +
  'Everyone wakes up and starts a new day full of energy.';

describe('POST /api/practice/upload-document — handler', () => {
  it('txt hợp lệ (tài khoản) → 202 + job gắn đúng profile + runner được gọi đúng tham số', async () => {
    const handler = lastHandler(practiceRouter, 'post', '/upload-document');
    const req = uploadReq('lesson.txt', VALID_TXT, { profileId: 'profile-acc-1' });
    const filePath = (req as any).file.path as string;

    const res = makeRes();
    await handler(req, res);

    expect(statusOf(res)).toBe(202);
    const jobId = bodyOf(res).jobId as string;
    expect(typeof jobId).toBe('string');
    expect(state.jobs.get(jobId)?.profile_id).toBe('profile-acc-1');
    expect(runDocumentPipelineAsync).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runDocumentPipelineAsync).mock.calls[0]).toEqual([
      { path: filePath, originalname: 'lesson.txt' },
      'Bài học văn bản',
      jobId,
      'profile-acc-1',
    ]);
  });

  it('fake.pdf (binary MZ đổi tên) → 422 INVALID_DOCUMENT_FILE, không sinh job, không gọi runner', async () => {
    const handler = lastHandler(practiceRouter, 'post', '/upload-document');
    const mzBinary = Buffer.concat([
      Buffer.from('MZ'),
      Buffer.from([0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0xff, 0xff, 0x00, 0x00]),
      Buffer.from('This program cannot be run in DOS mode.'),
    ]);
    const req = uploadReq('fake.pdf', mzBinary, { profileId: 'profile-acc-1' });
    const filePath = (req as any).file.path as string;

    const res = makeRes();
    await handler(req, res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('INVALID_DOCUMENT_FILE');
    expect(state.jobs.size).toBe(0);
    expect(runDocumentPipelineAsync).not.toHaveBeenCalled();
    // File tạm bị dọn như mọi nhánh từ chối sau upload (B-12).
    expect(fs.existsSync(filePath)).toBe(false);
  });

  it('vietnamese.txt → 422 DOCUMENT_NOT_ENGLISH, không sinh job', async () => {
    const handler = lastHandler(practiceRouter, 'post', '/upload-document');
    const req = uploadReq(
      'vietnamese.txt',
      'Hôm nay trời đẹp quá. Chúng tôi đi học tiếng Việt ở trường mỗi ngày. Mọi người đều vui vẻ và chăm chỉ học tập.',
      { profileId: 'profile-acc-1' },
    );

    const res = makeRes();
    await handler(req, res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('DOCUMENT_NOT_ENGLISH');
    expect(state.jobs.size).toBe(0);
    expect(runDocumentPipelineAsync).not.toHaveBeenCalled();
  });

  it('đã chạm trần TTS ngày → 422 TTS_DAILY_LIMIT nêu số đã dùng/trần', async () => {
    const handler = lastHandler(practiceRouter, 'post', '/upload-document');
    // Trần mặc định 1000 câu/ngày; seed đã dùng hết 1000.
    state.ttsUsage.set('profile-acc-1', 1000);
    const req = uploadReq('lesson.txt', VALID_TXT, { profileId: 'profile-acc-1' });

    const res = makeRes();
    await handler(req, res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('TTS_DAILY_LIMIT');
    expect(bodyOf(res).error.message).toContain('1000/1000');
    expect(state.jobs.size).toBe(0);
    expect(runDocumentPipelineAsync).not.toHaveBeenCalled();
  });

  it('khách chưa dùng bài free → 202 (guest parity) + job gắn hồ sơ khách', async () => {
    const handler = lastHandler(practiceRouter, 'post', '/upload-document');
    const req = uploadReq('lesson.txt', VALID_TXT, {
      profileId: 'profile-guest-1',
      isGuestIdentity: true,
    });

    const res = makeRes();
    await handler(req, res);

    expect(statusOf(res)).toBe(202);
    const jobId = bodyOf(res).jobId as string;
    expect(state.jobs.get(jobId)?.profile_id).toBe('profile-guest-1');
    expect(runDocumentPipelineAsync).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runDocumentPipelineAsync).mock.calls[0][3]).toBe('profile-guest-1');
  });

  it('khách đã có bài free → 403 GUEST_FREE_ARTICLE_LIMIT, không gọi runner', async () => {
    const handler = lastHandler(practiceRouter, 'post', '/upload-document');
    state.articles.set('article-free-1', { id: 'article-free-1', profile_id: 'profile-guest-1' });
    const req = uploadReq('lesson.txt', VALID_TXT, {
      profileId: 'profile-guest-1',
      isGuestIdentity: true,
    });

    const res = makeRes();
    await handler(req, res);

    expect(statusOf(res)).toBe(403);
    expect(bodyOf(res).error.code).toBe('GUEST_FREE_ARTICLE_LIMIT');
    expect(runDocumentPipelineAsync).not.toHaveBeenCalled();
  });
});
