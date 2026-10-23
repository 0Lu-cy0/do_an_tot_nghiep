import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  buildYtDlpBaseArgs,
  getYtDlpCookiesFilePath,
  YTDLP_COOKIES_FILENAME,
} from '../../pipeline/ytdlp';

// ytdlp.ts đọc env tại thời điểm GỌI (không đọc lúc import) nên import
// tĩnh được — chỉ cần đặt/xoá process.env quanh mỗi ca, không cần
// resetModules như db-ssl.test.ts.
const ORIGINAL_COOKIES = process.env.YTDLP_COOKIES;
const ORIGINAL_JS_RUNTIMES = process.env.YTDLP_JS_RUNTIMES;

// Nội dung cookies GIẢ theo định dạng Netscape (không phải phiên thật).
const SAMPLE_COOKIES = [
  '# Netscape HTTP Cookie File',
  '.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tgia-tri-gia',
  '.tiktok.com\tTRUE\t/\tFALSE\t1893456000\tsessionid\tgia-tri-gia-2',
  '',
].join('\n');

describe('ytdlp — buildYtDlpBaseArgs / getYtDlpCookiesFilePath', () => {
  let tmpDir: string;

  beforeEach(() => {
    delete process.env.YTDLP_COOKIES;
    delete process.env.YTDLP_JS_RUNTIMES;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytdlp-args-'));
  });

  afterEach(() => {
    if (ORIGINAL_COOKIES === undefined) delete process.env.YTDLP_COOKIES;
    else process.env.YTDLP_COOKIES = ORIGINAL_COOKIES;
    if (ORIGINAL_JS_RUNTIMES === undefined) delete process.env.YTDLP_JS_RUNTIMES;
    else process.env.YTDLP_JS_RUNTIMES = ORIGINAL_JS_RUNTIMES;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('không đặt biến nào → args rỗng, không có file cookies', () => {
    expect(buildYtDlpBaseArgs(tmpDir)).toEqual([]);
    expect(getYtDlpCookiesFilePath(tmpDir)).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, YTDLP_COOKIES_FILENAME))).toBe(false);
  });

  it("chỉ YTDLP_JS_RUNTIMES=node → ['--js-runtimes', 'node'], không cookies", () => {
    process.env.YTDLP_JS_RUNTIMES = 'node';
    const args = buildYtDlpBaseArgs(tmpDir);
    expect(args).toEqual(['--js-runtimes', 'node']);
    expect(args).not.toContain('--cookies');
  });

  it('chỉ YTDLP_COOKIES → ghi file 0600 nội dung nguyên văn, args có --cookies', () => {
    process.env.YTDLP_COOKIES = SAMPLE_COOKIES;
    const args = buildYtDlpBaseArgs(tmpDir);
    const expectedPath = path.join(tmpDir, YTDLP_COOKIES_FILENAME);
    expect(args).toEqual(['--cookies', expectedPath]);
    expect(fs.existsSync(expectedPath)).toBe(true);
    expect(fs.readFileSync(expectedPath, 'utf8')).toBe(SAMPLE_COOKIES);
    expect(fs.statSync(expectedPath).mode & 0o777).toBe(0o600);
  });

  it('cả hai biến → thứ tự cố định: --cookies trước, --js-runtimes sau', () => {
    process.env.YTDLP_COOKIES = SAMPLE_COOKIES;
    process.env.YTDLP_JS_RUNTIMES = 'node';
    const expectedPath = path.join(tmpDir, YTDLP_COOKIES_FILENAME);
    expect(buildYtDlpBaseArgs(tmpDir)).toEqual([
      '--cookies', expectedPath,
      '--js-runtimes', 'node',
    ]);
  });

  it('YTDLP_COOKIES chỉ khoảng trắng/xuống dòng → coi như chưa đặt', () => {
    process.env.YTDLP_COOKIES = '   \n  \n';
    expect(getYtDlpCookiesFilePath(tmpDir)).toBeNull();
    expect(buildYtDlpBaseArgs(tmpDir)).toEqual([]);
    expect(fs.existsSync(path.join(tmpDir, YTDLP_COOKIES_FILENAME))).toBe(false);
  });

  it('gọi getYtDlpCookiesFilePath hai lần → idempotent, cùng path, nội dung không đổi', () => {
    process.env.YTDLP_COOKIES = SAMPLE_COOKIES;
    const first = getYtDlpCookiesFilePath(tmpDir);
    const second = getYtDlpCookiesFilePath(tmpDir);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(fs.readFileSync(first!, 'utf8')).toBe(SAMPLE_COOKIES);
  });

  it('env đổi nội dung → gọi lại ghi đè file theo nội dung mới', () => {
    process.env.YTDLP_COOKIES = SAMPLE_COOKIES;
    const filePath = getYtDlpCookiesFilePath(tmpDir)!;
    const updated = SAMPLE_COOKIES + '.bilibili.com\tTRUE\t/\tFALSE\t1893456000\tSESSDATA\tgia-tri-gia-3\n';
    process.env.YTDLP_COOKIES = updated;
    expect(getYtDlpCookiesFilePath(tmpDir)).toBe(filePath);
    expect(fs.readFileSync(filePath, 'utf8')).toBe(updated);
  });

  it('thư mục đích không ghi được → trả null, không ném ngoại lệ', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.YTDLP_COOKIES = SAMPLE_COOKIES;
    // Dùng một FILE thường làm "thư mục đích" — ghi vào trong nó sẽ lỗi.
    const notADir = path.join(tmpDir, 'not-a-dir');
    fs.writeFileSync(notADir, 'x');
    let result: string | null = 'chưa gọi';
    expect(() => {
      result = getYtDlpCookiesFilePath(notADir);
    }).not.toThrow();
    expect(result).toBeNull();
  });
});
