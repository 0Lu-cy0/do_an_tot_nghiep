import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Mock groq-sdk như translator.test.ts / sentence-splitter.test.ts:
// transcriber tạo client lười qua getGroq() và gọi
// groq.audio.transcriptions.create. Phân biệt lời gọi NHẬN DIỆN (không
// có language/prompt) với lời gọi CHÉP CHÍNH (language 'en' + prompt)
// bằng chính params — đó cũng là một phần của hợp đồng cổng.
const { createMock, cutSliceMock, splitAudioMock } = vi.hoisted(() => ({
  createMock: vi.fn(),
  cutSliceMock: vi.fn(),
  splitAudioMock: vi.fn(),
}));

vi.mock('groq-sdk', () => ({
  default: class MockGroq {
    audio = { transcriptions: { create: createMock } };
  },
}));

// audioExtractor được mock: cutAudioSlice chỉ "tạo" file lát rỗng để
// createReadStream hợp lệ; splitAudio không dùng trong các ca này
// (file test nhỏ — đường transcribe trực tiếp).
vi.mock('../../pipeline/audioExtractor', () => ({
  splitAudio: splitAudioMock,
  cutAudioSlice: cutSliceMock,
}));

import { transcribe, assertAudioIsEnglish, NonEnglishVideoError } from '../../pipeline/transcriber';

const ORIGINAL_KEY = process.env.GROQ_API_KEY;

const EN_WORDS = [
  { word: 'Hello', start: 0, end: 0.4 },
  { word: 'world.', start: 0.4, end: 0.9 },
];

/** Response của lời gọi nhận diện: có language + words như Whisper thật. */
function detectionResponse(language: string, words: unknown[] = [{ word: 'x', start: 0, end: 0.3 }]) {
  return { text: 'lời nói', language, words };
}

/** Response của lời gọi chép chính (ép 'en'). */
function mainResponse() {
  return { text: 'Hello world.', language: 'english', words: EN_WORDS };
}

/** Tiêu thụ stream file như SDK thật (đọc đến hết hoặc lỗi thì thôi). */
async function drainStream(params: any): Promise<void> {
  const file = params?.file;
  if (file && typeof file.resume === 'function') {
    await new Promise<void>((resolve) => {
      file.on('error', () => resolve());
      file.on('end', () => resolve());
      file.resume();
    });
  }
}

describe('transcriber — cổng chặn ngôn ngữ (mock Groq)', () => {
  let tmpDir: string;
  let audioPath: string;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  // Hành vi Whisper giả cho từng test; createMock luôn drain stream
  // trước rồi mới uỷ thác cho handler này.
  let handler: (params: any) => Promise<any>;

  beforeEach(() => {
    createMock.mockReset();
    cutSliceMock.mockReset();
    splitAudioMock.mockReset();
    process.env.GROQ_API_KEY = 'test-key';
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langgate-'));
    audioPath = path.join(tmpDir, 'audio.mp3');
    fs.writeFileSync(audioPath, 'fake-audio-bytes');

    handler = async () => mainResponse();
    createMock.mockImplementation(async (params: any) => {
      await drainStream(params);
      return handler(params);
    });
    cutSliceMock.mockImplementation(async (_input: string, output: string) => {
      fs.writeFileSync(output, 'fake-slice');
    });
    splitAudioMock.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (ORIGINAL_KEY === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = ORIGINAL_KEY;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it.each([
    ['vietnamese', 'tiếng Việt'],
    ['russian', 'tiếng Nga'],
    ['german', 'tiếng Đức'],
  ])('chặn khi nhận diện là %s (%s): job fail ngay, KHÔNG gọi chép chính', async (language) => {
    handler = async () => detectionResponse(language);

    const err = await transcribe(audioPath).catch((e) => e);
    expect(err).toBeInstanceOf(NonEnglishVideoError);
    expect(err).toMatchObject({ code: 'NON_ENGLISH_VIDEO' });

    // Chỉ đúng 1 lời gọi — chính là lời gọi nhận diện; chép chính
    // (và mọi LLM phía sau) không bao giờ chạy.
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0].language).toBeUndefined();
    expect(createMock.mock.calls[0][0].prompt).toBeUndefined();
  });

  it('thông điệp lỗi là tiếng Việt thân thiện, nói rõ chỉ hỗ trợ tiếng Anh', async () => {
    handler = async () => detectionResponse('vietnamese');
    const err = await transcribe(audioPath).catch((e) => e);
    expect(err).toBeInstanceOf(NonEnglishVideoError);
    expect(err.message).toContain('không phải tiếng Anh');
    expect(err.message).toContain('chỉ hỗ trợ video tiếng Anh');
  });

  it("tiếng Anh (language 'english') → qua cổng, chép chính giữ nguyên ép 'en' + prompt cũ", async () => {
    handler = async (params: any) =>
      params.language === 'en' ? mainResponse() : detectionResponse('english');

    const out = await transcribe(audioPath);
    expect(out.words).toHaveLength(2);
    expect(out.text).toBe('Hello world.');

    expect(createMock).toHaveBeenCalledTimes(2);
    const mainParams = createMock.mock.calls[1][0];
    expect(mainParams.language).toBe('en');
    expect(mainParams.prompt).toContain('Transcribe with proper punctuation');
  });

  it("tiếng Anh dạng mã 'en' cũng qua cổng", async () => {
    handler = async (params: any) =>
      params.language === 'en' ? mainResponse() : detectionResponse('en');
    const out = await transcribe(audioPath);
    expect(out.words).toHaveLength(2);
  });

  it('lát đầu toàn nhạc/im lặng (words rỗng) → thử lát kế; lát kế tiếng Việt → chặn', async () => {
    let detectionCalls = 0;
    handler = async (params: any) => {
      if (params.language === 'en') return mainResponse();
      detectionCalls++;
      // Lát 1: Whisper vẫn trả trường language nhưng words rỗng = không
      // có lời nói để tin — không được quyết định dựa trên lát này.
      if (detectionCalls === 1) return { text: '', language: 'vietnamese', words: [] };
      return detectionResponse('vietnamese');
    };

    await expect(transcribe(audioPath)).rejects.toBeInstanceOf(NonEnglishVideoError);
    expect(detectionCalls).toBe(2);
    // Hai lát được cắt ở mốc 0s và 60s.
    expect(cutSliceMock).toHaveBeenCalledTimes(2);
    expect(cutSliceMock.mock.calls[0][2]).toBe(0);
    expect(cutSliceMock.mock.calls[1][2]).toBe(60);
  });

  it('mọi lát đều không quyết định được → QUA cổng, chép chính vẫn chạy (không chặn nhầm)', async () => {
    handler = async (params: any) =>
      params.language === 'en' ? mainResponse() : { text: '', language: 'english', words: [] };

    const out = await transcribe(audioPath);
    expect(out.words).toHaveLength(2);
    expect(cutSliceMock).toHaveBeenCalledTimes(3); // thử đủ 3 lát 0/60/120s
  });

  it('lời gọi nhận diện NÉM LỖI → log rõ ràng rồi qua cổng (không im lặng, không giết job)', async () => {
    handler = async (params: any) => {
      if (params.language === 'en') return mainResponse();
      throw Object.assign(new Error('429 rate limited'), { status: 429 });
    };

    const out = await transcribe(audioPath);
    expect(out.words).toHaveLength(2);
    const logged = errorSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('\n');
    expect(logged).toContain('[LanguageGate]');
  });

  it('assertAudioIsEnglish độc lập: tiếng Anh qua cổng không ném lỗi', async () => {
    handler = async () => detectionResponse('english');
    await expect(assertAudioIsEnglish(audioPath)).resolves.toBeUndefined();
    expect(createMock).toHaveBeenCalledTimes(1);
  });
});
