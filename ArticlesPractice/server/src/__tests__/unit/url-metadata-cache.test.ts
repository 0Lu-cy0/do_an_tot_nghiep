import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Cache metadata url-info (FETCH-INFO-OPT, 2026-10-26): fetchUrlMetadata
// chạy yt-dlp qua promisify(execFile) — mock child_process theo khuôn
// downloader-args.test.ts (cấp cả spawn stub lẫn execFile), trong đó
// execFile giả ĐẾM số lần gọi, trả --dump-json giả bất đồng bộ nhẹ và
// có thể chuyển chế độ lỗi/trì hoãn theo từng ca. Vì module dùng
// promisify(execFile) của Node (bản thật có custom promisify trả
// { stdout, stderr }), mock gắn luôn bản custom tương đương.
// dns/promises cũng được mock trả IP công khai để assertPublicHttpUrl
// không cần mạng thật cho các hostname công khai (youtube/tiktok);
// URL IP nội bộ đi đường net.isIP nên vẫn bị SSRF guard chặn như thật.
const state = vi.hoisted(() => ({
  execFileCalls: [] as { file: string; args: string[] }[],
  shouldFail: false,
  defer: false,
}));

vi.mock('child_process', async () => {
  const { EventEmitter } = await import('events');
  const { promisify } = await import('util');

  const spawn = (_file: string, _args: string[], _options: unknown) => {
    const child: any = new EventEmitter();
    child.pid = 424243;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout.destroy = () => {};
    child.stderr.destroy = () => {};
    child.kill = () => true;
    return child;
  };

  const runFakeExecFile = (file: string, args: string[]): Promise<{ stdout: string; stderr: string }> => {
    state.execFileCalls.push({ file, args: [...args] });
    return new Promise((resolve, reject) => {
      const respond = () => {
        if (state.shouldFail) {
          const err: any = new Error('Command failed: yt-dlp');
          err.stderr = 'ERROR: Video unavailable';
          reject(err);
          return;
        }
        const url = args[args.length - 1];
        resolve({
          stdout: JSON.stringify({
            title: 'Video mẫu',
            duration: 600,
            thumbnail: 'https://example.com/thumb.jpg',
            uploader: 'Uploader mẫu',
            webpage_url: url,
          }),
          stderr: '',
        });
      };
      setTimeout(respond, state.defer ? 10 : 0);
    });
  };

  const execFile = (file: string, args: string[], _options: unknown, callback: unknown) => {
    runFakeExecFile(file, args).then(
      ({ stdout, stderr }) => {
        if (typeof callback === 'function') {
          (callback as (err: null, stdout: string, stderr: string) => void)(null, stdout, stderr);
        }
      },
      (err) => {
        if (typeof callback === 'function') {
          (callback as (err: Error) => void)(err);
        }
      },
    );
  };
  (execFile as any)[promisify.custom] = (file: string, args: string[], _options: unknown) =>
    runFakeExecFile(file, args);

  return { spawn, execFile };
});

vi.mock('dns/promises', async () => {
  const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  return { default: { lookup }, lookup };
});

import {
  fetchUrlMetadata,
  resetUrlMetadataCache,
  urlInfoCacheStatus,
} from '../../pipeline/downloader';

const WATCH_WITH_LIST = 'https://www.youtube.com/watch?v=EM3mBHenjw8&list=PLT5DK123456';
const WATCH_CLEAN = 'https://www.youtube.com/watch?v=EM3mBHenjw8';
const SHORT_LINK = 'https://youtu.be/EM3mBHenjw8';
const OTHER_VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const TIKTOK_USER_A = 'https://www.tiktok.com/@alice/video/7637379001891261717';
const TIKTOK_USER_B = 'https://www.tiktok.com/@bob.something/video/7637379001891261717';

const ORIGINAL_COOKIES = process.env.YTDLP_COOKIES;
const ORIGINAL_JS_RUNTIMES = process.env.YTDLP_JS_RUNTIMES;

describe('downloader — cache metadata url-info (FETCH-INFO-OPT)', () => {
  beforeEach(() => {
    state.execFileCalls.length = 0;
    state.shouldFail = false;
    state.defer = false;
    resetUrlMetadataCache();
    delete process.env.YTDLP_COOKIES;
    delete process.env.YTDLP_JS_RUNTIMES;
  });

  afterEach(() => {
    if (ORIGINAL_COOKIES === undefined) delete process.env.YTDLP_COOKIES;
    else process.env.YTDLP_COOKIES = ORIGINAL_COOKIES;
    if (ORIGINAL_JS_RUNTIMES === undefined) delete process.env.YTDLP_JS_RUNTIMES;
    else process.env.YTDLP_JS_RUNTIMES = ORIGINAL_JS_RUNTIMES;
  });

  it('(1) watch+list rồi watch sạch cùng video → execFile đúng 1 lần, kết quả bằng nhau', async () => {
    const first = await fetchUrlMetadata(WATCH_WITH_LIST);
    expect(state.execFileCalls).toHaveLength(1);
    expect(state.execFileCalls[0].args).toContain('--dump-json');
    expect(state.execFileCalls[0].args).toContain('--no-playlist');
    expect(first.title).toBe('Video mẫu');
    expect(first.duration).toBe(600);

    const second = await fetchUrlMetadata(WATCH_CLEAN);
    expect(state.execFileCalls).toHaveLength(1);
    expect(second).toEqual(first);
    expect(urlInfoCacheStatus()).toEqual({ size: 1, hits: 1, misses: 1 });
  });

  it('(1b) args yt-dlp có extractor-args player_client khớp bước tải (tránh client web bị 429/403)', async () => {
    await fetchUrlMetadata(WATCH_CLEAN);
    expect(state.execFileCalls).toHaveLength(1);
    const args = state.execFileCalls[0].args;
    expect(args.filter((a) => a === '--extractor-args')).toHaveLength(1);
    const idx = args.indexOf('--extractor-args');
    expect(args[idx + 1]).toBe('youtube:player_client=tv,android,ios,web');
  });

  it('(2) youtu.be/<id> sau watch?v=<id> → vẫn 1 lần execFile', async () => {
    const first = await fetchUrlMetadata(WATCH_CLEAN);
    const second = await fetchUrlMetadata(SHORT_LINK);
    expect(state.execFileCalls).toHaveLength(1);
    expect(second).toEqual(first);
  });

  it('(3) video id khác → 2 lần execFile', async () => {
    await fetchUrlMetadata(WATCH_CLEAN);
    await fetchUrlMetadata(OTHER_VIDEO);
    expect(state.execFileCalls).toHaveLength(2);
  });

  it('(4) execFile lỗi → reject; gọi lại chạy yt-dlp lại (lỗi không cache)', async () => {
    state.shouldFail = true;
    await expect(fetchUrlMetadata(WATCH_CLEAN)).rejects.toThrow();
    expect(state.execFileCalls).toHaveLength(1);

    state.shouldFail = false;
    const result = await fetchUrlMetadata(WATCH_CLEAN);
    expect(state.execFileCalls).toHaveLength(2);
    expect(result.title).toBe('Video mẫu');

    // Lượt thứ ba mới là cache hit — lỗi trước đó không để lại mục nào.
    const third = await fetchUrlMetadata(WATCH_CLEAN);
    expect(state.execFileCalls).toHaveLength(2);
    expect(third).toEqual(result);
  });

  it('(5) 2 lời gọi đồng thời cùng URL → 1 lần execFile, cả hai resolve bằng nhau', async () => {
    state.defer = true;
    const [a, b] = await Promise.all([
      fetchUrlMetadata(WATCH_CLEAN),
      fetchUrlMetadata(WATCH_CLEAN),
    ]);
    expect(state.execFileCalls).toHaveLength(1);
    expect(a).toEqual(b);
    expect(urlInfoCacheStatus().misses).toBe(1);
    expect(urlInfoCacheStatus().hits).toBe(1);
  });

  it('(6) hai URL TikTok khác @user nhưng cùng /video/<id> → 1 lần execFile', async () => {
    const first = await fetchUrlMetadata(TIKTOK_USER_A);
    const second = await fetchUrlMetadata(TIKTOK_USER_B);
    expect(state.execFileCalls).toHaveLength(1);
    expect(second).toEqual(first);
  });

  it('(7) sau resetUrlMetadataCache → gọi lại chạy yt-dlp tiếp', async () => {
    await fetchUrlMetadata(WATCH_CLEAN);
    expect(state.execFileCalls).toHaveLength(1);

    resetUrlMetadataCache();
    expect(urlInfoCacheStatus()).toEqual({ size: 0, hits: 0, misses: 0 });

    await fetchUrlMetadata(WATCH_CLEAN);
    expect(state.execFileCalls).toHaveLength(2);
  });

  it('(8) URL nội bộ http://127.0.0.1/x → reject và execFile 0 lần', async () => {
    await expect(fetchUrlMetadata('http://127.0.0.1/x')).rejects.toThrow();
    expect(state.execFileCalls).toHaveLength(0);
  });
});
