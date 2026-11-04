/**
 * Đội 7 — Sửa lỗi tra từ trong bài (tái hiện trên live):
 * token lấy thẳng từ văn bản ("what's", "friends.", "lunch,") từng bị
 * 422 VALIDATION_ERROR, và từ không có trong bộ dữ liệu nội bộ từng
 * ăn 502 UPSTREAM_ERROR khi đường dự phòng ngoài hỏng (kể cả từ phổ
 * biến như "podcast").
 *
 * Kiểm chứng tại handler GET /words/lookup:
 * - normalizeLookupToken nới token thành ứng viên tra lần lượt:
 *   dạng đầy đủ → bảng rút gọn viết tắt → đoạn chữ cái đầu tiên.
 * - Hết ứng viên vẫn miss (kể cả lỗi upstream) → 404, KHÔNG còn 502.
 * - 422 chỉ còn cho: rỗng / không ký tự chữ / quá 64 ký tự.
 * - Hồi quy: từ thường 200 nguyên shape; RATE_LIMITED vẫn 429 +
 *   Retry-After (P2-14/G9).
 *
 * Mẫu mock theo practice-idempotency-ratelimit.test.ts: dictionary
 * service bị stub lookupWord để điều khiển trúng/trượt từng ứng viên;
 * handler lấy từ router.stack (middleware auth bỏ qua, profileId
 * gán thẳng như đã resolve).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { normalizeLookupToken } from '../../routes/wordchain/validation';
import type { LookupResult } from '../../routes/wordchain/dictionary';

vi.mock('../../db', () => ({
  pool: { query: vi.fn(), connect: vi.fn() },
}));

vi.mock('../../routes/wordchain/dictionary', () => ({
  lookupWord: vi.fn(),
  getRateLimitRetryAfterSeconds: vi.fn(() => 42),
}));

// ─── Tiện ích (mẫu idor.test.ts) ─────────────────────────────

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

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

type Handler = (req: Request, res: Response) => Promise<void> | void;

async function lookupHandler(): Promise<Handler> {
  const wordsRoute = await import('../../routes/wordchain/words.route');
  const layer = wordsRoute.default.stack.find(
    (s: any) => s.route?.path === '/lookup' && s.route?.methods?.get,
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) throw new Error('Không tìm thấy handler GET /lookup');
  return handler;
}

function lookupReq(word: unknown): Request {
  return {
    query: word === undefined ? {} : { word },
    headers: {},
    cookies: {},
    ip: '127.0.0.1',
    profileId: 'profile-lookup-norm',
    accountId: 'acc-lookup-norm',
  } as unknown as Request;
}

function fakeResult(word: string): LookupResult {
  return {
    word,
    phonetic: `/${word}/`,
    audioUrl: null,
    audioGain: 1,
    definitions: [
      { pos: 'noun', meaning_en: `${word} meaning`, meaning_vi: `nghĩa của ${word}`, example: null },
    ],
    cached: true,
    cefrLevel: 'A1',
    cefrSuggested: true,
    cefrBasis: 'llm_suggested',
    levelInherited: false,
    familyRoot: null,
    family: null,
    formOf: null,
    formAlternatives: [],
    resolvedFrom: null,
    forms: [],
  };
}

function notFoundError(): Error {
  const err = new Error('NOT_FOUND') as Error & { statusCode?: number };
  err.statusCode = 404;
  return err;
}

async function mockedLookupWord() {
  const dictionary = await import('../../routes/wordchain/dictionary');
  return vi.mocked(dictionary.lookupWord);
}

// ════════════════════════════════════════════════════════════
// normalizeLookupToken — hàm thuần
// ════════════════════════════════════════════════════════════

describe('normalizeLookupToken', () => {
  it('từ thường giữ nguyên, một ứng viên', () => {
    expect(normalizeLookupToken('friends')).toEqual({ ok: true, candidates: ['friends'] });
  });

  it('cắt dấu câu bao quanh + hạ chữ thường', () => {
    expect(normalizeLookupToken('Friends.')).toEqual({ ok: true, candidates: ['friends'] });
    expect(normalizeLookupToken('lunch,')).toEqual({ ok: true, candidates: ['lunch'] });
    expect(normalizeLookupToken('(hello)')).toEqual({ ok: true, candidates: ['hello'] });
  });

  it("what's → [what's, what]", () => {
    expect(normalizeLookupToken("What's")).toEqual({ ok: true, candidates: ["what's", 'what'] });
  });

  it('dấu nháy cong U+2019 cũng khớp bảng rút gọn', () => {
    expect(normalizeLookupToken('What’s')).toEqual({ ok: true, candidates: ["what's", 'what'] });
  });

  it("don't → [don't, do, don]: dạng đầy đủ trước, gốc n't sau", () => {
    expect(normalizeLookupToken("don't")).toEqual({ ok: true, candidates: ["don't", 'do', 'don'] });
  });

  it("won't/can't theo bảng bất quy tắc → will/can", () => {
    expect(normalizeLookupToken("won't")).toEqual({ ok: true, candidates: ["won't", 'will', 'won'] });
    expect(normalizeLookupToken("can't")).toEqual({ ok: true, candidates: ["can't", 'can'] });
  });

  it("it's → [it's, it]; isn't → [isn't, is, isn]", () => {
    expect(normalizeLookupToken("it's")).toEqual({ ok: true, candidates: ["it's", 'it'] });
    expect(normalizeLookupToken("isn't")).toEqual({ ok: true, candidates: ["isn't", 'is', 'isn'] });
  });

  it("o'clock → [o'clock, o]", () => {
    expect(normalizeLookupToken("o'clock")).toEqual({ ok: true, candidates: ["o'clock", 'o'] });
  });

  it('token có ký tự lạ ở giữa → đoạn chữ cái đầu tiên (hello-world → hello)', () => {
    expect(normalizeLookupToken('hello-world')).toEqual({ ok: true, candidates: ['hello'] });
    expect(normalizeLookupToken('abc123')).toEqual({ ok: true, candidates: ['abc'] });
  });

  it('422: rỗng / không phải chuỗi / không ký tự chữ / quá dài', () => {
    expect(normalizeLookupToken('').ok).toBe(false);
    expect(normalizeLookupToken('   ').ok).toBe(false);
    expect(normalizeLookupToken(undefined).ok).toBe(false);
    expect(normalizeLookupToken(123).ok).toBe(false);
    expect(normalizeLookupToken('!!!').ok).toBe(false);
    expect(normalizeLookupToken('123').ok).toBe(false);
    expect(normalizeLookupToken('a'.repeat(65)).ok).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════
// GET /words/lookup — handler
// ════════════════════════════════════════════════════════════

describe('GET /wordchain/words/lookup — chuẩn hoá token + hạ cấp upstream', () => {
  beforeEach(async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockReset();
  });

  it('hồi quy: từ thường 200, đúng shape, gọi lookupWord đúng 1 lần', async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockResolvedValue(fakeResult('friends'));

    const res = makeRes();
    await (await lookupHandler())(lookupReq('friends'), res);

    expect(statusOf(res)).toBe(200);
    expect(lookupWord).toHaveBeenCalledTimes(1);
    expect(lookupWord).toHaveBeenCalledWith('friends', expect.any(String));
    const body = bodyOf(res);
    expect(body.word).toBe('friends');
    expect(body.definitions).toHaveLength(1);
    expect(body.cefr_level).toBe('A1');
    // CEFR GĐ1: route phải phơi cờ cấp ước lượng + truy vết nguồn cấp.
    expect(body.cefr_suggested).toBe(true);
    expect(body.cefr_basis).toBe('llm_suggested');
    expect(body.forms).toEqual([]);
  });

  it('"friends." → tra "friends" → 200 (trước đây 422)', async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockResolvedValue(fakeResult('friends'));

    const res = makeRes();
    await (await lookupHandler())(lookupReq('friends.'), res);

    expect(statusOf(res)).toBe(200);
    expect(lookupWord).toHaveBeenCalledTimes(1);
    expect(lookupWord).toHaveBeenCalledWith('friends', expect.any(String));
    expect(bodyOf(res).word).toBe('friends');
  });

  it('"lunch," → tra "lunch" → 200 (trước đây 422)', async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockResolvedValue(fakeResult('lunch'));

    const res = makeRes();
    await (await lookupHandler())(lookupReq('lunch,'), res);

    expect(statusOf(res)).toBe(200);
    expect(lookupWord).toHaveBeenCalledWith('lunch', expect.any(String));
  });

  it('"What\'s" → trượt dạng đầy đủ thì tra gốc "what" → 200 (trước đây 422)', async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockImplementation(async (w: string) => {
      if (w === 'what') return fakeResult('what');
      throw notFoundError();
    });

    const res = makeRes();
    await (await lookupHandler())(lookupReq("What's"), res);

    expect(statusOf(res)).toBe(200);
    expect(lookupWord.mock.calls.map((c) => c[0])).toEqual(["what's", 'what']);
    expect(bodyOf(res).word).toBe('what');
  });

  it('"don\'t" → tra gốc "do" → 200', async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockImplementation(async (w: string) => {
      if (w === 'do') return fakeResult('do');
      throw notFoundError();
    });

    const res = makeRes();
    await (await lookupHandler())(lookupReq("don't"), res);

    expect(statusOf(res)).toBe(200);
    expect(lookupWord.mock.calls.map((c) => c[0])).toEqual(["don't", 'do']);
    expect(bodyOf(res).word).toBe('do');
  });

  it('"won\'t" → tra gốc bất quy tắc "will" → 200', async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockImplementation(async (w: string) => {
      if (w === 'will') return fakeResult('will');
      throw notFoundError();
    });

    const res = makeRes();
    await (await lookupHandler())(lookupReq("won't"), res);

    expect(statusOf(res)).toBe(200);
    expect(lookupWord.mock.calls.map((c) => c[0])).toEqual(["won't", 'will']);
  });

  it('"podcast" khi upstream hỏng (lỗi lạ) → 404 NOT_FOUND, KHÔNG còn 502', async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockRejectedValue(new Error('Dictionary API returned 500'));

    const res = makeRes();
    await (await lookupHandler())(lookupReq('podcast'), res);

    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error.code).toBe('NOT_FOUND');
  });

  it('mọi ứng viên đều NOT_FOUND → 404', async () => {
    const lookupWord = await mockedLookupWord();
    lookupWord.mockRejectedValue(notFoundError());

    const res = makeRes();
    await (await lookupHandler())(lookupReq("what's"), res);

    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error.code).toBe('NOT_FOUND');
    expect(lookupWord.mock.calls.map((c) => c[0])).toEqual(["what's", 'what']);
  });

  it('422 giữ cho đầu vào thật sự không tra được: "!!!", rỗng, thiếu param, quá dài', async () => {
    const lookupWord = await mockedLookupWord();
    const handler = await lookupHandler();

    for (const bad of ['!!!', '', 'a'.repeat(65), undefined]) {
      const res = makeRes();
      await handler(lookupReq(bad), res);
      expect(statusOf(res)).toBe(422);
      expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    }
    expect(lookupWord).not.toHaveBeenCalled();
  });

  it('RATE_LIMITED → 429 + Retry-After (hồi quy P2-14/G9)', async () => {
    const lookupWord = await mockedLookupWord();
    const rateLimited = new Error('RATE_LIMITED') as Error & { statusCode?: number };
    rateLimited.statusCode = 429;
    lookupWord.mockRejectedValue(rateLimited);

    const res = makeRes();
    await (await lookupHandler())(lookupReq('friends.'), res);

    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RATE_LIMITED');
    const retryAfter = (res.setHeader as any).mock.calls.find((c: any[]) => c[0] === 'Retry-After');
    expect(retryAfter).toBeDefined();
    expect(retryAfter![1]).toBe('42');
  });
});
