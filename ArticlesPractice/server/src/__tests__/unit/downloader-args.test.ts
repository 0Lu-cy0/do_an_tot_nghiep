import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// downloader.ts chạy promisify(execFile) ngay lúc import — mock
// child_process TRƯỚC khi import module để bắt trọn mảng args mà
// downloadUrl truyền cho yt-dlp, đồng thời tạo file kết quả giả theo
// template -o để downloadUrl tìm thấy file sau khi "tải".
const execFileCalls: { file: string; args: string[] }[] = [];

vi.mock('child_process', () => ({
  execFile: (
    file: string,
    args: string[],
    _options: unknown,
    callback: (err: Error | null, result: { stdout: string; stderr: string }) => void,
  ) => {
    execFileCalls.push({ file, args: [...args] });
    const oIdx = args.indexOf('-o');
    if (oIdx >= 0) {
      const outPath = args[oIdx + 1].replace('%(ext)s', 'm4a');
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, 'fake-audio-bytes');
    }
    callback(null, { stdout: '', stderr: '' });
  },
}));

import { downloadUrl } from '../../pipeline/downloader';

// URL dùng IP literal công khai: assertPublicHttpUrl bỏ qua DNS lookup
// (net.isIP) nên test không cần mạng, vẫn qua đủ SSRF guard.
const PUBLIC_IP_URL = 'https://8.8.8.8/video/test';

const ORIGINAL_COOKIES = process.env.YTDLP_COOKIES;
const ORIGINAL_JS_RUNTIMES = process.env.YTDLP_JS_RUNTIMES;

describe('downloader — downloadUrl yt-dlp args (vá throttle YouTube 2026-10-26)', () => {
  let tempDir: string;

  beforeEach(() => {
    execFileCalls.length = 0;
    delete process.env.YTDLP_COOKIES;
    delete process.env.YTDLP_JS_RUNTIMES;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'downloader-args-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    if (ORIGINAL_COOKIES === undefined) delete process.env.YTDLP_COOKIES;
    else process.env.YTDLP_COOKIES = ORIGINAL_COOKIES;
    if (ORIGINAL_JS_RUNTIMES === undefined) delete process.env.YTDLP_JS_RUNTIMES;
    else process.env.YTDLP_JS_RUNTIMES = ORIGINAL_JS_RUNTIMES;
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('gọi yt-dlp đúng 1 lần, extractor-args là danh sách client tv,android,ios,web (không còn web-only)', async () => {
    const result = await downloadUrl(PUBLIC_IP_URL, tempDir);
    expect(execFileCalls).toHaveLength(1);
    expect(execFileCalls[0].file).toBe('yt-dlp');
    const args = execFileCalls[0].args;
    expect(args.filter((a) => a === '--extractor-args')).toHaveLength(1);
    const idx = args.indexOf('--extractor-args');
    expect(args[idx + 1]).toBe('youtube:player_client=tv,android,ios,web');
    expect(args).not.toContain('youtube:player_client=web');
    expect(result).toBe(path.join(tempDir, 'source.m4a'));
  });

  it('có --concurrent-fragments 8 đúng 1 lần', async () => {
    await downloadUrl(PUBLIC_IP_URL, tempDir);
    const args = execFileCalls[0].args;
    expect(args.filter((a) => a === '--concurrent-fragments')).toHaveLength(1);
    const idx = args.indexOf('--concurrent-fragments');
    expect(args[idx + 1]).toBe('8');
  });

  it('giữ nguyên format -f và URL đích ở cuối args', async () => {
    await downloadUrl(PUBLIC_IP_URL, tempDir);
    const args = execFileCalls[0].args;
    const fIdx = args.indexOf('-f');
    expect(args[fIdx + 1]).toBe('bestaudio[ext=m4a]/bestaudio/best');
    expect(args[args.length - 1]).toBe(PUBLIC_IP_URL);
  });
});
