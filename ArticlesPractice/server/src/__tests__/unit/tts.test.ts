/**
 * Test TTS (đợt tích hợp TTS, 2026-10-27) — pipeline/tts.ts:
 *
 *  a. Fish OK → buffer đúng, header Authorization Bearer + header
 *     model GHIM 's2.1-pro-free' (khoá chống rơi về bản trả phí),
 *     URL = base mặc định + /v1/tts.
 *  b. Fish 500 → rơi Edge (msedge-tts giả) → provider 'edge'.
 *  c. Không key Fish + Edge hỏng → TtsNotConfiguredError (thông
 *     điệp trung thực "chưa cấu hình giọng đọc").
 *  d. ttsCacheKey: ổn định theo nội dung + khác nhau theo nội dung.
 *  e. synthesizeSentences: câu cache hit không gọi fetch, câu miss
 *     tổng hợp + đẩy cache, onProgress đếm đủ, thứ tự file khớp
 *     thứ tự câu.
 *
 * Mạng bị giả lập hoàn toàn: fetch toàn cục bị stub, msedge-tts và
 * uploader bị mock — test không chạm mạng/kho lưu trữ thật.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';

vi.mock('../../pipeline/uploader', () => ({
  objectExists: vi.fn(),
  downloadBuffer: vi.fn(),
  uploadBuffer: vi.fn(),
}));

// msedge-tts giả: hành vi điều khiển qua cờ tĩnh trên class giả
// ('ok' → stream trả bytes cố định; 'fail' → setMetadata ném lỗi).
vi.mock('msedge-tts', () => {
  class FakeMsEdgeTTS {
    static behavior: 'ok' | 'fail' = 'ok';
    async setMetadata(): Promise<void> {
      if (FakeMsEdgeTTS.behavior === 'fail') throw new Error('edge boom');
    }
    toStream(): { audioStream: Readable; metadataStream: null } {
      if (FakeMsEdgeTTS.behavior === 'fail') throw new Error('edge boom');
      return {
        audioStream: Readable.from([Buffer.from('EDGE-MP3-BYTES')]),
        metadataStream: null,
      };
    }
    close(): void { /* no-op */ }
  }
  return {
    MsEdgeTTS: FakeMsEdgeTTS,
    OUTPUT_FORMAT: { AUDIO_24KHZ_48KBITRATE_MONO_MP3: 'audio-24khz-48kbitrate-mono-mp3' },
  };
});

import {
  FISH_TTS_MODEL,
  TtsNotConfiguredError,
  synthesizeSentences,
  synthesizeSpeech,
  synthesizeWithFish,
  ttsCacheKey,
} from '../../pipeline/tts';
import { downloadBuffer, objectExists, uploadBuffer } from '../../pipeline/uploader';
import { MsEdgeTTS } from 'msedge-tts';

const FISH_BYTES = Buffer.from('FISH-MP3-BYTES');
const TEST_KEY = 'test-fish-key-khong-phai-key-that';

function fishOkResponse(): unknown {
  const bytes = new Uint8Array(FISH_BYTES);
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => bytes.buffer,
  };
}

function fishErrorResponse(status: number): unknown {
  return { ok: false, status, arrayBuffer: async () => new ArrayBuffer(0) };
}

let fetchMock: ReturnType<typeof vi.fn>;
let savedKey: string | undefined;
let savedBase: string | undefined;

beforeEach(() => {
  savedKey = process.env.FISH_API_KEY;
  savedBase = process.env.FISH_API_BASE_URL;
  delete process.env.FISH_API_BASE_URL;
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  (MsEdgeTTS as unknown as { behavior: string }).behavior = 'ok';
  vi.mocked(objectExists).mockReset();
  vi.mocked(downloadBuffer).mockReset();
  vi.mocked(uploadBuffer).mockReset().mockResolvedValue('mock://storage/cache.mp3');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  if (savedKey === undefined) delete process.env.FISH_API_KEY;
  else process.env.FISH_API_KEY = savedKey;
  if (savedBase === undefined) delete process.env.FISH_API_BASE_URL;
  else process.env.FISH_API_BASE_URL = savedBase;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('synthesizeWithFish / synthesizeSpeech — đường Fish chính', () => {
  it('Fish OK: buffer đúng + header Authorization Bearer + header model ghim s2.1-pro-free + URL base mặc định', async () => {
    process.env.FISH_API_KEY = TEST_KEY;
    fetchMock.mockResolvedValue(fishOkResponse());

    const buffer = await synthesizeWithFish('Hello world.');
    expect(buffer.equals(FISH_BYTES)).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe('https://api.fish.audio/v1/tts');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
    // KHOÁ HỢP ĐỒNG: header model phải đúng model miễn phí đã ghim
    // — sai giá trị này Fish âm thầm tính tiền bản trả phí.
    expect(init.headers.model).toBe('s2.1-pro-free');
    expect(FISH_TTS_MODEL).toBe('s2.1-pro-free');
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({ text: 'Hello world.', format: 'mp3', reference_id: null });

    const viaChain = await synthesizeSpeech('Hello world.');
    expect(viaChain.provider).toBe('fish');
    expect(viaChain.buffer.equals(FISH_BYTES)).toBe(true);
  });

  it('chưa có key → synthesizeWithFish ném TtsNotConfiguredError, không gọi fetch', async () => {
    delete process.env.FISH_API_KEY;
    await expect(synthesizeWithFish('Hello.')).rejects.toBeInstanceOf(TtsNotConfiguredError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Fish 500 → rơi sang Edge, provider = edge', async () => {
    process.env.FISH_API_KEY = TEST_KEY;
    fetchMock.mockResolvedValue(fishErrorResponse(500));

    const result = await synthesizeSpeech('Hello world.');
    expect(result.provider).toBe('edge');
    expect(result.buffer.toString()).toBe('EDGE-MP3-BYTES');
    // Fish được thử đúng 1 lần trước khi rơi dự phòng (chưa tới
    // lượt thử lại Fish vì Edge đã thắng).
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('không key Fish + Edge hỏng → TtsNotConfiguredError', async () => {
    delete process.env.FISH_API_KEY;
    (MsEdgeTTS as unknown as { behavior: string }).behavior = 'fail';

    await expect(synthesizeSpeech('Hello world.')).rejects.toBeInstanceOf(TtsNotConfiguredError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('có key nhưng Fish AND Edge đều hỏng → thử lại Fish lần cuối rồi TtsSynthesisError', async () => {
    process.env.FISH_API_KEY = TEST_KEY;
    fetchMock.mockResolvedValue(fishErrorResponse(503));
    (MsEdgeTTS as unknown as { behavior: string }).behavior = 'fail';

    await expect(synthesizeSpeech('Hello world.')).rejects.toMatchObject({
      name: 'TtsSynthesisError',
    });
    // Fish thử lần đầu + thử lại sau khi Edge hỏng = 2 lượt.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('ttsCacheKey', () => {
  it('ổn định theo nội dung và khác nhau khi nội dung khác', () => {
    expect(ttsCacheKey('Same text.')).toBe(ttsCacheKey('Same text.'));
    expect(ttsCacheKey('Same text.')).not.toBe(ttsCacheKey('Other text.'));
    // Tag cảm xúc khác → khoá khác (diễn cảm khác, không dùng chung).
    expect(ttsCacheKey('[laughing] Ha.')).not.toBe(ttsCacheKey('Ha.'));
    expect(ttsCacheKey('Same text.')).toMatch(/^tts-cache\/[0-9a-f]{64}\.mp3$/);
  });
});

describe('synthesizeSentences — cache + song song + tiến độ', () => {
  it('câu hit lấy từ cache (không fetch), câu miss tổng hợp + đẩy cache, thứ tự file khớp thứ tự câu', async () => {
    process.env.FISH_API_KEY = TEST_KEY;
    fetchMock.mockResolvedValue(fishOkResponse());

    const sentences = [{ speechText: 'Cached sentence.' }, { speechText: 'Fresh sentence.' }];
    const cachedKey = ttsCacheKey('Cached sentence.');
    const freshKey = ttsCacheKey('Fresh sentence.');
    vi.mocked(objectExists).mockImplementation(async (name: string) => name === cachedKey);
    vi.mocked(downloadBuffer).mockResolvedValue(Buffer.from('CACHED-MP3-BYTES'));

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-test-'));
    const progress: Array<[number, number]> = [];
    const result = await synthesizeSentences(sentences, workDir, (done, total) => {
      progress.push([done, total]);
    });

    expect(result.mp3Paths).toEqual([
      path.join(workDir, 'tts_000.mp3'),
      path.join(workDir, 'tts_001.mp3'),
    ]);
    expect(fs.readFileSync(result.mp3Paths[0]).toString()).toBe('CACHED-MP3-BYTES');
    expect(fs.readFileSync(result.mp3Paths[1]).equals(FISH_BYTES)).toBe(true);
    expect(result.cacheHits).toBe(1);
    expect(result.synthesized).toBe(1);
    expect(result.providers).toEqual({ fish: 1 });

    // Chỉ câu miss mới gọi Fish + đẩy cache; câu hit không tốn cả hai.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.mocked(uploadBuffer).mock.calls).toEqual([
      [expect.any(Buffer), freshKey, 'audio/mpeg'],
    ]);
    expect(progress).toHaveLength(2);
    expect(progress[progress.length - 1]).toEqual([2, 2]);

    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it('tải cache lỗi → coi như miss và tổng hợp mới, không fail câu', async () => {
    process.env.FISH_API_KEY = TEST_KEY;
    fetchMock.mockResolvedValue(fishOkResponse());
    vi.mocked(objectExists).mockResolvedValue(true);
    vi.mocked(downloadBuffer).mockRejectedValue(new Error('object biến mất'));

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-test-'));
    const result = await synthesizeSentences([{ speechText: 'Only sentence.' }], workDir);
    expect(result.cacheHits).toBe(0);
    expect(result.synthesized).toBe(1);
    expect(fs.readFileSync(result.mp3Paths[0]).equals(FISH_BYTES)).toBe(true);
    fs.rmSync(workDir, { recursive: true, force: true });
  });
});
