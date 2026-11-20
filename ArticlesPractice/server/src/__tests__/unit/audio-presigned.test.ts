import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Kiểm presignStoredAudioUrl (PERF đợt tối ưu 2026-10-26): URL audio đã
// lưu trong DB được ký SigV4 để trình duyệt tải thẳng từ kho lưu trữ
// thay vì qua proxy /api/audio. Mock module 'minio': Client giả chỉ cần
// presignedGetObject — getMinioClient của uploader tạo instance qua
// `new Client(...)` và cache lại, nên mọi lượt gọi dùng chung mock này.
const { presignedGetObjectMock } = vi.hoisted(() => ({
  presignedGetObjectMock: vi.fn(),
}));

vi.mock('minio', () => ({
  Client: class MockMinioClient {
    presignedGetObject = presignedGetObjectMock;
  },
}));

import {
  presignStoredAudioUrl,
  AUDIO_PRESIGN_TTL_SECONDS,
} from '../../pipeline/uploader';

const SIGNED_URL =
  'https://acct.r2.cloudflarestorage.com/dictation-app/art-1/full_audio.wav?X-Amz-Signature=abc';
const STORED_URL =
  'http://acct.r2.cloudflarestorage.com:443/dictation-app/art-1/full_audio.wav';

let warnSpy: ReturnType<typeof vi.spyOn>;
const originalBucket = process.env.MINIO_BUCKET;

beforeEach(() => {
  presignedGetObjectMock.mockReset();
  presignedGetObjectMock.mockResolvedValue(SIGNED_URL);
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  process.env.MINIO_BUCKET = 'dictation-app';
});

afterEach(() => {
  warnSpy.mockRestore();
  if (originalBucket === undefined) delete process.env.MINIO_BUCKET;
  else process.env.MINIO_BUCKET = originalBucket;
});

describe('presignStoredAudioUrl', () => {
  it('hằng TTL là 14400 giây (4 giờ — phủ buổi học dài + treo tab)', () => {
    expect(AUDIO_PRESIGN_TTL_SECONDS).toBe(14400);
  });

  it('URL hợp lệ → gọi presignedGetObject đúng bucket/object/TTL và trả URL ký', async () => {
    const result = await presignStoredAudioUrl(STORED_URL);

    expect(result).toBe(SIGNED_URL);
    expect(presignedGetObjectMock).toHaveBeenCalledTimes(1);
    expect(presignedGetObjectMock).toHaveBeenCalledWith(
      'dictation-app',
      'art-1/full_audio.wav',
      AUDIO_PRESIGN_TTL_SECONDS,
    );
  });

  it('object lồng nhiều tầng sau bucket được giữ nguyên đầy đủ', async () => {
    await presignStoredAudioUrl(
      'https://localhost:9000/dictation-app/art-9/clips/seg-3.mp3',
    );

    expect(presignedGetObjectMock).toHaveBeenCalledWith(
      'dictation-app',
      'art-9/clips/seg-3.mp3',
      14400,
    );
  });

  it('bucket trong URL khớp MINIO_BUCKET tuỳ chỉnh theo env', async () => {
    process.env.MINIO_BUCKET = 'custom-bucket';

    const result = await presignStoredAudioUrl(
      'http://localhost:9000/custom-bucket/art-1/a.wav',
    );

    expect(result).toBe(SIGNED_URL);
    expect(presignedGetObjectMock).toHaveBeenCalledWith(
      'custom-bucket',
      'art-1/a.wav',
      14400,
    );
  });

  it('URL null/undefined/rỗng → null, không gọi SDK', async () => {
    await expect(presignStoredAudioUrl(null)).resolves.toBeNull();
    await expect(presignStoredAudioUrl(undefined)).resolves.toBeNull();
    await expect(presignStoredAudioUrl('')).resolves.toBeNull();
    expect(presignedGetObjectMock).not.toHaveBeenCalled();
  });

  it('URL rác (không đúng dạng http(s)://host/bucket/object) → null, không gọi SDK', async () => {
    await expect(presignStoredAudioUrl('khong-phai-url')).resolves.toBeNull();
    await expect(
      presignStoredAudioUrl('/api/audio/dictation-app/art-1/a.wav'),
    ).resolves.toBeNull();
    await expect(
      presignStoredAudioUrl('http://localhost:9000/dictation-app'),
    ).resolves.toBeNull();
    expect(presignedGetObjectMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('bucket lạ (không khớp MINIO_BUCKET) → null, không gọi SDK', async () => {
    const result = await presignStoredAudioUrl(
      'http://localhost:9000/bucket-khac/art-1/a.wav',
    );

    expect(result).toBeNull();
    expect(presignedGetObjectMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('SDK ném lỗi → null + cảnh báo gọn, không ném ra ngoài', async () => {
    presignedGetObjectMock.mockRejectedValue(new Error('boom ký'));

    await expect(presignStoredAudioUrl(STORED_URL)).resolves.toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });
});
