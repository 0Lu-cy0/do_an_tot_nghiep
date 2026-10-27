/**
 * Test EXPORT bài ra PDF/Word phía server (đợt TTS Integration,
 * 2026-10-27 — hợp đồng TTS-INTEGRATION-CHECKPOINT mục 1–2):
 *
 *  1. buildArticleExportModel: giữ thứ tự, bỏ segment rỗng chữ,
 *     đánh số lại từ 1.
 *  2. generateArticleDocx: buffer là zip OOXML hợp lệ — giải nén
 *     bằng jszip phải có [Content_Types].xml + _rels/.rels +
 *     word/document.xml chứa tiêu đề/câu EN/bản dịch VI ĐÃ ESCAPE
 *     XML (fixture chứa & < > để chứng minh) + style Heading1.
 *  3. generateArticlePdf: buffer bắt đầu '%PDF-', đủ lớn, sinh
 *     được với fixture tiếng Việt đầy đủ dấu (font DejaVu có sẵn
 *     trên máy này). Môi trường KHÔNG có font nào → phải ném
 *     ExportError EXPORT_FONT_UNAVAILABLE thay vì PDF vỡ chữ —
 *     test viết chịu được cả hai môi trường, kỳ vọng có font.
 *  4. sanitizeExportFilename: ký tự cấm, ký tự điều khiển, gộp
 *     khoảng trắng, cắt 80 ký tự, rỗng → 'bai-luyen'.
 *  5. Route GET /:articleId/export qua invokeRoute + pool giả
 *     (khuôn guest-experience.test.ts), getArticle mock ở tầng
 *     module db/articles: format lạ/thiếu → 422, bài người khác/
 *     không tồn tại → 404, docx → 200 + content-type + disposition
 *     .docx + filename* UTF-8, pdf → 200 + '%PDF-'.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { Request, Response } from 'express';
import JSZip from 'jszip';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { getArticle } from '../../db/articles';
import {
  buildArticleExportModel,
  generateArticleDocx,
  generateArticlePdf,
  isMissingOrFallbackTranslation,
  sanitizeExportFilename,
  resolvePdfFontPath,
  ExportError,
  MISSING_TRANSLATION_NOTE,
} from '../../services/articleExport';
import type { PracticeData } from '../../types/pipeline';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

vi.mock('../../db/articles', () => ({
  getArticle: vi.fn(),
  deleteArticle: vi.fn().mockResolvedValue(null),
  saveArticle: vi.fn().mockResolvedValue(undefined),
  listArticles: vi.fn().mockResolvedValue([]),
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
vi.mock('../../pipeline/uploader', () => ({
  ensureBucket: vi.fn().mockResolvedValue(undefined),
  uploadFile: vi.fn().mockResolvedValue('https://storage.test/job/full_audio.mp3'),
  deleteArticleFiles: vi.fn().mockResolvedValue(undefined),
  presignStoredAudioUrl: vi.fn().mockResolvedValue(null),
  getMinioClient: vi.fn(),
}));
vi.mock('../../pipeline/audioExtractor', () => ({
  probeMediaInfo: vi.fn(async () => ({ hasAudioStream: true, durationSeconds: 120 })),
}));

// ─── Fixture ────────────────────────────────────────────────────

const ARTICLE_ID = 'article-export-1';
const ACCOUNT_ID = 'acc-export-1';
const PROFILE_ID = 'profile-export-1';

const fixture: PracticeData = {
  id: ARTICLE_ID,
  title: 'Bài học & kiểm tra <số 1>',
  audioUrl: '',
  segments: [
    {
      id: 'seg-1', startTime: 0, endTime: 2,
      text: 'Tom & Jerry <cartoon> is fun.',
      translation: 'Tom & Jerry <phim hoạt hình> rất vui.',
    },
    {
      id: 'seg-2', startTime: 2, endTime: 4,
      text: '   ',
      translation: 'Câu rỗng — phải bị bỏ khi xuất.',
    },
    {
      id: 'seg-3', startTime: 4, endTime: 7,
      text: 'Learning English every day helps you grow.',
      translation: 'Học tiếng Anh mỗi ngày giúp bạn tiến bộ rõ rệt.',
    },
  ],
};

// ─── 1. Mô hình xuất ────────────────────────────────────────────

describe('buildArticleExportModel', () => {
  it('giữ thứ tự, bỏ segment rỗng chữ, đánh số lại từ 1, trim hai đầu', () => {
    const model = buildArticleExportModel(fixture);
    expect(model.title).toBe('Bài học & kiểm tra <số 1>');
    expect(model.items).toEqual([
      { index: 1, en: 'Tom & Jerry <cartoon> is fun.', vi: 'Tom & Jerry <phim hoạt hình> rất vui.' },
      { index: 2, en: 'Learning English every day helps you grow.', vi: 'Học tiếng Anh mỗi ngày giúp bạn tiến bộ rõ rệt.' },
    ]);
  });

  it('bài không có segment nào có chữ → items rỗng', () => {
    const model = buildArticleExportModel({
      id: 'x', title: 'Trống', audioUrl: '',
      segments: [{ id: 's', startTime: 0, endTime: 1, text: '  ', translation: 'x' }],
    });
    expect(model.items).toEqual([]);
  });

  // B9a (Đợt 3, mục 3.3): bản dịch fallback/rỗng KHÔNG được in
  // làm dòng dịch — mô hình gán vi='' để tầng dựng in ghi chú.
  it('B9a: translation trùng nguyên văn (khác hoa thường/khoảng trắng) → vi rỗng', () => {
    const model = buildArticleExportModel({
      id: 'x', title: 'Fallback', audioUrl: '',
      segments: [
        { id: 's1', startTime: 0, endTime: 1, text: 'Learning English is fun.', translation: '  learning   english is fun. ' },
        { id: 's2', startTime: 1, endTime: 2, text: 'Another good sentence here.', translation: '' },
        { id: 's3', startTime: 2, endTime: 3, text: 'A real translated sentence.', translation: 'Một câu đã dịch thật.' },
      ],
    });
    expect(model.items).toEqual([
      { index: 1, en: 'Learning English is fun.', vi: '' },
      { index: 2, en: 'Another good sentence here.', vi: '' },
      { index: 3, en: 'A real translated sentence.', vi: 'Một câu đã dịch thật.' },
    ]);
  });

  it('B9a: isMissingOrFallbackTranslation — rỗng/fallback là true, dịch thật ngắn là false', () => {
    expect(isMissingOrFallbackTranslation('Hello world.', '')).toBe(true);
    expect(isMissingOrFallbackTranslation('Hello world.', '   ')).toBe(true);
    expect(isMissingOrFallbackTranslation('Hello world.', null)).toBe(true);
    expect(isMissingOrFallbackTranslation('Hello world.', 'HELLO   WORLD.')).toBe(true);
    // Câu dịch đúng mà ngắn/khác nguyên văn không bị nuốt nhầm.
    expect(isMissingOrFallbackTranslation('Hello world.', 'Xin chào thế giới.')).toBe(false);
    expect(isMissingOrFallbackTranslation('Yes.', 'Vâng.')).toBe(false);
  });
});

// ─── 2. DOCX ────────────────────────────────────────────────────

describe('generateArticleDocx', () => {
  it('sinh OOXML hợp lệ: đủ part bắt buộc + nội dung đã escape XML', async () => {
    const buffer = await generateArticleDocx(fixture);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    // Zip nào cũng bắt đầu bằng chữ ký PK.
    expect(buffer.subarray(0, 2).toString()).toBe('PK');

    const zip = await JSZip.loadAsync(buffer);
    expect(zip.file('[Content_Types].xml')).toBeTruthy();
    expect(zip.file('_rels/.rels')).toBeTruthy();
    expect(zip.file('word/styles.xml')).toBeTruthy();

    const contentTypes = await zip.file('[Content_Types].xml')!.async('string');
    expect(contentTypes).toContain('wordprocessingml.document.main');

    const documentXml = await zip.file('word/document.xml')!.async('string');
    expect(documentXml).toContain('<w:document');
    expect(documentXml).toContain('<w:body>');
    // Tiêu đề dùng style Heading1 + nội dung đã escape & và <.
    expect(documentXml).toContain('Heading1');
    expect(documentXml).toContain('Bài học &amp; kiểm tra &lt;số 1&gt;');
    // Dòng meta đếm đúng số câu sau khi bỏ câu rỗng.
    expect(documentXml).toContain('ArticlesPractice — 2 câu');
    // Câu EN + bản dịch VI, đều đã escape.
    expect(documentXml).toContain('1. Tom &amp; Jerry &lt;cartoon&gt; is fun.');
    expect(documentXml).toContain('Tom &amp; Jerry &lt;phim hoạt hình&gt; rất vui.');
    expect(documentXml).toContain('2. Learning English every day helps you grow.');
    expect(documentXml).toContain('Học tiếng Anh mỗi ngày giúp bạn tiến bộ rõ rệt.');
    // Câu rỗng không được lọt vào tệp.
    expect(documentXml).not.toContain('Câu rỗng — phải bị bỏ khi xuất.');
    // Bản dịch VI mang màu xám 595959 theo hợp đồng.
    expect(documentXml).toContain('595959');
  });
});

describe('generateArticleDocx — B9a câu fallback/rỗng', () => {
  it('in ghi chú "chưa có bản dịch" thay dòng dịch; câu EN chỉ xuất hiện đúng một lần', async () => {
    const fallbackFixture: PracticeData = {
      id: 'article-export-fallback', title: 'Bài fallback', audioUrl: '',
      segments: [
        { id: 's1', startTime: 0, endTime: 2, text: 'The title sentence stays English here.', translation: 'The title sentence stays English here.' },
        { id: 's2', startTime: 2, endTime: 4, text: 'This sentence has no translation at all.', translation: '' },
        { id: 's3', startTime: 4, endTime: 6, text: 'This sentence is translated properly.', translation: 'Câu này được dịch tử tế.' },
      ],
    };
    const buffer = await generateArticleDocx(fallbackFixture);
    const zip = await JSZip.loadAsync(buffer);
    const documentXml = await zip.file('word/document.xml')!.async('string');
    // Hai câu thiếu dịch → hai ghi chú.
    expect(documentXml.split(MISSING_TRANSLATION_NOTE).length - 1).toBe(2);
    expect(documentXml).toContain('chưa có bản dịch');
    // Câu fallback chỉ hiện ở dòng EN (đậm), không lặp lại làm dòng "dịch".
    expect(documentXml.split('The title sentence stays English here.').length - 1).toBe(1);
    expect(documentXml.split('This sentence has no translation at all.').length - 1).toBe(1);
    // Câu dịch thật vẫn in bình thường, không ghi chú thừa.
    expect(documentXml).toContain('Câu này được dịch tử tế.');
  });
});

// ─── 3. PDF ─────────────────────────────────────────────────────

describe('generateArticlePdf', () => {
  const originalEnv = process.env.EXPORT_PDF_FONT_PATH;

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.EXPORT_PDF_FONT_PATH;
    else process.env.EXPORT_PDF_FONT_PATH = originalEnv;
  });

  it('env EXPORT_PDF_FONT_PATH trỏ file có thật → được ưu tiên; trỏ file không có → rơi về ứng viên hệ thống', () => {
    process.env.EXPORT_PDF_FONT_PATH = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
    expect(resolvePdfFontPath()).toBe('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');
    process.env.EXPORT_PDF_FONT_PATH = '/khong/he/co/font-nay.ttf';
    // Không ném, không dùng đường dẫn rác — rơi về dò hệ thống.
    expect(resolvePdfFontPath()).not.toBe('/khong/he/co/font-nay.ttf');
  });

  it('sinh PDF hợp lệ với fixture tiếng Việt đầy đủ dấu (hoặc ném EXPORT_FONT_UNAVAILABLE khi máy không có font)', async () => {
    if (!resolvePdfFontPath()) {
      // Môi trường không font: hợp đồng là lỗi rõ ràng, không PDF vỡ chữ.
      const err = await generateArticlePdf(fixture).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ExportError);
      expect((err as ExportError).code).toBe('EXPORT_FONT_UNAVAILABLE');
      return;
    }
    const buffer = await generateArticlePdf(fixture);
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(1000);
  });

  it('B9a: bài có câu fallback vẫn sinh PDF được (nhánh ghi chú không vỡ font/luồng)', async () => {
    if (!resolvePdfFontPath()) return; // môi trường không font đã có test lỗi riêng ở trên
    const buffer = await generateArticlePdf({
      id: 'x', title: 'Fallback PDF', audioUrl: '',
      segments: [
        { id: 's1', startTime: 0, endTime: 1, text: 'The title sentence stays English here.', translation: 'The title sentence stays English here.' },
      ],
    });
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

// ─── 4. Tên tệp ─────────────────────────────────────────────────

describe('sanitizeExportFilename', () => {
  it('bỏ mọi ký tự cấm tên file và gộp khoảng trắng', () => {
    expect(sanitizeExportFilename('a/b\\c?d%e*f:g|h"i<j>k')).toBe('a b c d e f g h i j k');
    expect(sanitizeExportFilename('  nhiều    khoảng   trắng  ')).toBe('nhiều khoảng trắng');
  });

  it('bỏ ký tự điều khiển', () => {
    expect(sanitizeExportFilename('dòng\u0007một\u0002hai')).toBe('dòng một hai');
  });

  it('cắt tối đa 80 ký tự', () => {
    expect(sanitizeExportFilename('x'.repeat(120))).toHaveLength(80);
  });

  it('rỗng/chỉ ký tự cấm → bai-luyen', () => {
    expect(sanitizeExportFilename('')).toBe('bai-luyen');
    expect(sanitizeExportFilename('???')).toBe('bai-luyen');
    expect(sanitizeExportFilename('   ')).toBe('bai-luyen');
  });
});

// ─── 5. Route GET /:articleId/export ────────────────────────────

const owners = new Map<string, string | null>();

function createFakeQuery() {
  return async (sqlRaw: string, params: unknown[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw);
    if (/SELECT token_version FROM accounts/i.test(sql)) return { rows: [{ token_version: 0 }] };
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) return { rows: [{ id: PROFILE_ID }] };
    if (/SELECT profile_id FROM practice_articles WHERE id/i.test(sql)) {
      const id = params[0] as string;
      return owners.has(id) ? { rows: [{ profile_id: owners.get(id) }] } : { rows: [] };
    }
    return { rows: [] };
  };
}

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: { authorization: `Bearer ${signToken({ accountId: ACCOUNT_ID, email: 'export@example.com', tv: 0 })}` },
    params: { articleId: ARTICLE_ID },
    query: {},
    ip: '203.0.113.9',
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

function headerOf(res: Record<string, any>, name: string): string | undefined {
  const call = (res.setHeader as any).mock.calls.find((c: any[]) => c[0] === name);
  return call?.[1] as string | undefined;
}

function sentBuffer(res: Record<string, any>): Buffer {
  const calls = res.send.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][0] as Buffer;
}

async function invokeRoute(router: any, method: string, path: string, req: Request, res: Response): Promise<void> {
  for (const layer of router.stack) {
    if (layer.route) {
      if (layer.route.path !== path || !layer.route.methods?.[method]) continue;
      for (const entry of layer.route.stack) {
        let advanced = false;
        await entry.handle(req, res, () => { advanced = true; });
        if (!advanced) return;
      }
      return;
    }
    let advanced = false;
    await layer.handle(req, res, () => { advanced = true; });
    if (!advanced) return;
  }
}

let practiceRouter: any;

beforeAll(async () => {
  practiceRouter = (await import('../../routes/practice.route')).default;
});

beforeEach(() => {
  owners.clear();
  owners.set(ARTICLE_ID, PROFILE_ID);
  const fakeQuery = createFakeQuery();
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
  vi.mocked(getArticle).mockReset();
  vi.mocked(getArticle).mockResolvedValue(fixture);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('GET /api/practice/:articleId/export', () => {
  it('format lạ → 422 VALIDATION_ERROR; thiếu format → 422', async () => {
    const bad = makeRes();
    await invokeRoute(practiceRouter, 'get', '/:articleId/export',
      makeReq({ query: { format: 'xml' } }), bad);
    expect(statusOf(bad)).toBe(422);
    expect(bodyOf(bad).error.code).toBe('VALIDATION_ERROR');

    const missing = makeRes();
    await invokeRoute(practiceRouter, 'get', '/:articleId/export', makeReq(), missing);
    expect(statusOf(missing)).toBe(422);
    expect(bodyOf(missing).error.code).toBe('VALIDATION_ERROR');
  });

  it('bài của người khác → 404 ARTICLE_NOT_FOUND và không đọc nội dung bài', async () => {
    owners.set(ARTICLE_ID, 'profile-nguoi-khac');
    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/:articleId/export',
      makeReq({ query: { format: 'pdf' } }), res);
    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error.code).toBe('ARTICLE_NOT_FOUND');
    expect(getArticle).not.toHaveBeenCalled();
  });

  it('bài không tồn tại → 404; getArticle trả null dù quyền ok → 404', async () => {
    owners.clear();
    const notFound = makeRes();
    await invokeRoute(practiceRouter, 'get', '/:articleId/export',
      makeReq({ query: { format: 'docx' } }), notFound);
    expect(statusOf(notFound)).toBe(404);
    expect(bodyOf(notFound).error.code).toBe('ARTICLE_NOT_FOUND');

    owners.set(ARTICLE_ID, PROFILE_ID);
    vi.mocked(getArticle).mockResolvedValue(null);
    const nullArticle = makeRes();
    await invokeRoute(practiceRouter, 'get', '/:articleId/export',
      makeReq({ query: { format: 'docx' } }), nullArticle);
    expect(statusOf(nullArticle)).toBe(404);
    expect(bodyOf(nullArticle).error.code).toBe('ARTICLE_NOT_FOUND');
  });

  it('format=docx → 200 + content-type docx + disposition có .docx và filename* UTF-8 + buffer zip', async () => {
    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/:articleId/export',
      makeReq({ query: { format: 'docx' } }), res);

    expect(statusOf(res)).toBe(200);
    expect(headerOf(res, 'Content-Type'))
      .toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const disposition = headerOf(res, 'Content-Disposition')!;
    expect(disposition).toContain('attachment');
    expect(disposition).toContain('.docx');
    // Tiêu đề có dấu → phải kèm filename* UTF-8 đã encodeURIComponent.
    expect(disposition).toContain("filename*=UTF-8''");
    expect(disposition).toContain(encodeURIComponent('số 1'));
    const buffer = sentBuffer(res);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 2).toString()).toBe('PK');
    expect(Number(headerOf(res, 'Content-Length'))).toBe(buffer.length);
  });

  it('format=pdf → 200 + content-type pdf + buffer %PDF- (hoặc 500 EXPORT_FONT_UNAVAILABLE khi máy không có font)', async () => {
    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/:articleId/export',
      makeReq({ query: { format: 'pdf' } }), res);

    if (!resolvePdfFontPath()) {
      expect(statusOf(res)).toBe(500);
      expect(bodyOf(res).error.code).toBe('EXPORT_FONT_UNAVAILABLE');
      return;
    }
    expect(statusOf(res)).toBe(200);
    expect(headerOf(res, 'Content-Type')).toBe('application/pdf');
    expect(headerOf(res, 'Content-Disposition')).toContain('.pdf');
    const buffer = sentBuffer(res);
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(Number(headerOf(res, 'Content-Length'))).toBe(buffer.length);
  });
});
