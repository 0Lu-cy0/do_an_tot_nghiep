import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// downloader.ts (vá đợt 2, 2026-10-26) chạy yt-dlp + kiểm tra aria2c
// qua spawn (detached, để timeout giết cả nhóm tiến trình) — mock
// child_process TRƯỚC khi import module để bắt trọn mảng args mà
// downloadUrl truyền cho yt-dlp, đồng thời tạo file kết quả giả theo
// template -o để downloadUrl tìm thấy file sau khi "tải".
// aria2c trong mock LUÔN có mặt (spawn 'aria2c --version' → close 0);
// ca aria2c vắng mặt nằm ở downloader-aria2-absent.test.ts vì kết quả
// kiểm tra được cache theo vòng đời module.
const state = vi.hoisted(() => ({
  spawnCalls: [] as { file: string; args: string[] }[],
}));

vi.mock('child_process', async () => {
  const { EventEmitter } = await import('events');
  const fsMod = await import('fs');
  const pathMod = await import('path');

  const spawn = (file: string, args: string[], _options: unknown) => {
    state.spawnCalls.push({ file, args: [...args] });
    const child: any = new EventEmitter();
    child.pid = 424242;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout.destroy = () => {};
    child.stderr.destroy = () => {};
    child.kill = () => true;
    process.nextTick(() => {
      if (file === 'aria2c') {
        child.emit('close', 0, null);
        return;
      }
      if (file === 'yt-dlp') {
        const oIdx = args.indexOf('-o');
        if (oIdx >= 0) {
          const outPath = args[oIdx + 1].replace('%(ext)s', 'm4a');
          fsMod.mkdirSync(pathMod.dirname(outPath), { recursive: true });
          fsMod.writeFileSync(outPath, 'fake-audio-bytes');
        }
        child.emit('close', 0, null);
      }
    });
    return child;
  };

  // downloader.ts vẫn giữ promisify(execFile) cho fetchUrlMetadata —
  // stub để import module không vỡ; các test ở đây không gọi đường đó.
  const execFile = (_file: string, _args: string[], _options: unknown, callback: unknown) => {
    if (typeof callback === 'function') {
      (callback as (err: Error) => void)(new Error('execFile không được dùng trong test này'));
    }
  };

  return { spawn, execFile };
});

import { downloadUrl } from '../../pipeline/downloader';

// URL dùng IP literal công khai: assertPublicHttpUrl bỏ qua DNS lookup
// (net.isIP) nên test không cần mạng, vẫn qua đủ SSRF guard.
const PUBLIC_IP_URL = 'https://8.8.8.8/video/test';

const ORIGINAL_COOKIES = process.env.YTDLP_COOKIES;
const ORIGINAL_JS_RUNTIMES = process.env.YTDLP_JS_RUNTIMES;

function ytDlpCalls() {
  return state.spawnCalls.filter((c) => c.file === 'yt-dlp');
}

describe('downloader — downloadUrl yt-dlp args (vá throttle YouTube 2026-10-26 + aria2c đợt 2)', () => {
  let tempDir: string;

  beforeEach(() => {
    state.spawnCalls.length = 0;
    delete process.env.YTDLP_COOKIES;
    delete process.env.YTDLP_JS_RUNTIMES;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'downloader-args-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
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
    expect(ytDlpCalls()).toHaveLength(1);
    // Kiểm tra aria2c chạy đúng 1 lần cho cả vòng đời module (cache):
    // test này chạy đầu tiên trong file nên lời gọi --version nằm ở đây.
    const ariaCalls = state.spawnCalls.filter((c) => c.file === 'aria2c');
    expect(ariaCalls).toHaveLength(1);
    expect(ariaCalls[0].args).toEqual(['--version']);
    const args = ytDlpCalls()[0].args;
    expect(args.filter((a) => a === '--extractor-args')).toHaveLength(1);
    const idx = args.indexOf('--extractor-args');
    expect(args[idx + 1]).toBe('youtube:player_client=tv,android,ios,web');
    expect(args).not.toContain('youtube:player_client=web');
    expect(result).toBe(path.join(tempDir, 'source.m4a'));
  });

  it('có --concurrent-fragments 4 đúng 1 lần (giảm từ 8 để nhẹ RAM 512Mi)', async () => {
    await downloadUrl(PUBLIC_IP_URL, tempDir);
    const args = ytDlpCalls()[0].args;
    expect(args.filter((a) => a === '--concurrent-fragments')).toHaveLength(1);
    const idx = args.indexOf('--concurrent-fragments');
    expect(args[idx + 1]).toBe('4');
  });

  it('giữ nguyên format -f và URL đích ở cuối args', async () => {
    await downloadUrl(PUBLIC_IP_URL, tempDir);
    const args = ytDlpCalls()[0].args;
    const fIdx = args.indexOf('-f');
    expect(args[fIdx + 1]).toBe('bestaudio[ext=m4a]/bestaudio/best');
    expect(args[args.length - 1]).toBe(PUBLIC_IP_URL);
  });

  it('aria2c có mặt (đã kiểm tra + cache): truyền --downloader aria2c + args đa kết nối đúng 1 lần', async () => {
    await downloadUrl(PUBLIC_IP_URL, tempDir);
    const args = ytDlpCalls()[0].args;
    expect(args.filter((a) => a === '--downloader')).toHaveLength(1);
    const dIdx = args.indexOf('--downloader');
    expect(args[dIdx + 1]).toBe('aria2c');
    expect(args.filter((a) => a === '--downloader-args')).toHaveLength(1);
    const daIdx = args.indexOf('--downloader-args');
    expect(args[daIdx + 1]).toBe('aria2c:-x 8 -s 8 -k 1M --disk-cache=4M --file-allocation=none');
  });
});
