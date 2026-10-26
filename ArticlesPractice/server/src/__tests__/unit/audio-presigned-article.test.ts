import { describe, it, expect, vi, beforeEach } from 'vitest';

// Kiểm getArticle (db/articles.ts) sau đợt presigned (PERF 2026-10-26):
// audioUrl của bài + audioClipUrl của từng segment ưu tiên URL ký sẵn;
// presign trả null thì rơi về proxy /api/audio/* như cũ; clip rỗng giữ ''.
// pool bị mock bằng vi.mock (mẫu chung của repo) và presign bị mock ở
// tầng module uploader để cô lập khỏi MinIO thật.
const { queryMock, presignMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  presignMock: vi.fn(),
}));

vi.mock('../../db', () => ({
  pool: { query: queryMock },
}));

vi.mock('../../pipeline/uploader', () => ({
  presignStoredAudioUrl: presignMock,
  AUDIO_PRESIGN_TTL_SECONDS: 3600,
}));

import { getArticle } from '../../db/articles';

const ARTICLE_ID = 'art-1';
const STORED_AUDIO = 'http://localhost:9000/dictation-app/art-1/full_audio.wav';
const STORED_CLIP = 'http://localhost:9000/dictation-app/art-1/clips/seg-1.mp3';
const SIGNED_AUDIO = 'https://r2.example/dictation-app/art-1/full_audio.wav?sig=a';
const SIGNED_CLIP = 'https://r2.example/dictation-app/art-1/clips/seg-1.mp3?sig=c';

function mockDbRows(segmentRows: unknown[]) {
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM practice_articles')) {
      return {
        rows: [{ id: ARTICLE_ID, title: 'Bài mẫu', audio_url: STORED_AUDIO }],
      };
    }
    if (sql.includes('FROM segments')) {
      return { rows: segmentRows };
    }
    return { rows: [] };
  });
}

function segmentRow(audioClipUrl: string | null) {
  return {
    id: 'seg-1',
    start_time: 0,
    end_time: 2.5,
    text: 'Hello world',
    translation: 'Xin chào',
    audio_clip_url: audioClipUrl,
  };
}

beforeEach(() => {
  queryMock.mockReset();
  presignMock.mockReset();
});

describe('getArticle — URL audio ký sẵn', () => {
  it('audioUrl + clip đều là URL ký sẵn khi presign thành công', async () => {
    mockDbRows([segmentRow(STORED_CLIP)]);
    presignMock.mockImplementation(async (stored: string) =>
      stored === STORED_AUDIO ? SIGNED_AUDIO : SIGNED_CLIP,
    );

    const article = await getArticle(ARTICLE_ID);

    expect(article).not.toBeNull();
    expect(article!.audioUrl).toBe(SIGNED_AUDIO);
    expect(article!.segments).toHaveLength(1);
    expect(article!.segments[0].audioClipUrl).toBe(SIGNED_CLIP);
    expect(presignMock).toHaveBeenCalledWith(STORED_AUDIO);
    expect(presignMock).toHaveBeenCalledWith(STORED_CLIP);
  });

  it('presign trả null → rơi về proxy /api/audio/... như cũ', async () => {
    mockDbRows([segmentRow(STORED_CLIP)]);
    presignMock.mockResolvedValue(null);

    const article = await getArticle(ARTICLE_ID);

    expect(article!.audioUrl).toBe('/api/audio/dictation-app/art-1/full_audio.wav');
    expect(article!.segments[0].audioClipUrl).toBe(
      '/api/audio/dictation-app/art-1/clips/seg-1.mp3',
    );
  });

  it('segment clip rỗng giữ nguyên "" và không gọi presign cho segment đó', async () => {
    mockDbRows([segmentRow(''), segmentRow(null)]);
    presignMock.mockResolvedValue(SIGNED_AUDIO);

    const article = await getArticle(ARTICLE_ID);

    expect(article!.segments[0].audioClipUrl).toBe('');
    expect(article!.segments[1].audioClipUrl).toBe('');
    // Chỉ audioUrl của bài được ký — hai clip rỗng không qua presign.
    expect(presignMock).toHaveBeenCalledTimes(1);
    expect(presignMock).toHaveBeenCalledWith(STORED_AUDIO);
  });

  it('bài không tồn tại → null, không gọi presign', async () => {
    queryMock.mockResolvedValue({ rows: [] });

    await expect(getArticle('khong-ton-tai')).resolves.toBeNull();
    expect(presignMock).not.toHaveBeenCalled();
  });
});
