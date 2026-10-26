import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Ca aria2c VẮNG MẶT (vá tải YouTube đợt 2, 2026-10-26): downloadUrl
// phải rơi về trình tải tích hợp của yt-dlp — KHÔNG truyền
// --downloader aria2c (yt-dlp sẽ lỗi ngay vì không tìm thấy aria2c)
// — và phải console.warn rõ ràng. File test tách riêng vì kết quả
// kiểm tra aria2c được cache theo vòng đời module trong downloader.ts.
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
    child.pid = 434343;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout.destroy = () => {};
    child.stderr.destroy = () => {};
    child.kill = () => true;
    process.nextTick(() => {
      if (file === 'aria2c') {
        const err: any = new Error('spawn aria2c ENOENT');
        err.code = 'ENOENT';
        child.emit('error', err);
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

  const execFile = (_file: string, _args: string[], _options: unknown, callback: unknown) => {
    if (typeof callback === 'function') {
      (callback as (err: Error) => void)(new Error('execFile không được dùng trong test này'));
    }
  };

  return { spawn, execFile };
});

import { downloadUrl } from '../../pipeline/downloader';

const PUBLIC_IP_URL = 'https://8.8.8.8/video/test';

describe('downloader — aria2c vắng mặt thì rơi về trình tải tích hợp + warn', () => {
  let tempDir: string;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    state.spawnCalls.length = 0;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'downloader-aria2-absent-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('không truyền --downloader/--downloader-args cho yt-dlp và cảnh báo nhắc aria2c', async () => {
    const result = await downloadUrl(PUBLIC_IP_URL, tempDir);
    expect(result).toBe(path.join(tempDir, 'source.m4a'));

    const ytDlpCalls = state.spawnCalls.filter((c) => c.file === 'yt-dlp');
    expect(ytDlpCalls).toHaveLength(1);
    const args = ytDlpCalls[0].args;
    expect(args).not.toContain('--downloader');
    expect(args).not.toContain('--downloader-args');
    expect(args).not.toContain('aria2c');

    const warned = warnSpy.mock.calls.some((call: unknown[]) =>
      call.some((part) => typeof part === 'string' && part.includes('aria2c')),
    );
    expect(warned).toBe(true);
  });
});
