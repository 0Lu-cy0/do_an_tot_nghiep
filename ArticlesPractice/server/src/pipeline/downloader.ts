import { exec } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs';

const execAsync = promisify(exec);

export interface UrlMetadata {
  title: string;
  duration: number;          // seconds
  thumbnail: string | null;  // URL or null
  uploader: string | null;
  webpage_url: string;
}

/**
 * Detect which browsers are likely available on this system.
 * Returns the first browser name that yt-dlp can use for cookies.
 */
function detectBrowser(): string {
  // On Windows, Chrome and Edge are most common
  return 'chrome';
}

/**
 * Fetch metadata only — no download.
 * Throws if URL is unsupported or unreachable.
 */
export async function fetchUrlMetadata(url: string): Promise<UrlMetadata> {
  const baseCmd = `yt-dlp --dump-json --no-playlist "${url}"`;

  let stdout: string;
  try {
    // First try without cookies
    const result = await execAsync(baseCmd, { timeout: 30000 });
    stdout = result.stdout;
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.warn('[Downloader] Metadata fetch failed, retrying with browser cookies:', errMsg);

    // Retry with browser cookies
    const browser = detectBrowser();
    const cookieCmd = `yt-dlp --dump-json --no-playlist --cookies-from-browser ${browser} "${url}"`;
    const result = await execAsync(cookieCmd, { timeout: 30000 });
    stdout = result.stdout;
  }

  const info = JSON.parse(stdout);
  return {
    title: info.title || 'Untitled',
    duration: info.duration || 0,
    thumbnail: info.thumbnail || null,
    uploader: info.uploader || null,
    webpage_url: info.webpage_url || url,
  };
}

/**
 * Download media to tempDir.
 * Returns absolute path to downloaded file.
 * Downloads best audio quality available.
 *
 * Strategy:
 * 1. Try without cookies first
 * 2. If fails (403), retry with --cookies-from-browser
 * 3. Use YouTube-specific extractor args for stability
 */
export async function downloadUrl(url: string, tempDir: string): Promise<string> {
  fs.mkdirSync(tempDir, { recursive: true });

  const outputTemplate = path.join(tempDir, 'source.%(ext)s');

  // Build base args (shared between attempts)
  const baseArgs = [
    'yt-dlp',
    '--no-playlist',
    '-f', '"bestaudio/best"',
    '-o', `"${outputTemplate}"`,
    '--no-progress',
    // YouTube-specific: use web client which is more stable
    '--extractor-args', '"youtube:player_client=web"',
  ];

  // Attempt 1: without cookies
  const cmd1 = [...baseArgs, `"${url}"`].join(' ');

  try {
    console.log('[Downloader] Attempt 1: downloading without cookies...');
    await execAsync(cmd1, { timeout: 10 * 60 * 1000 });
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.warn('[Downloader] Attempt 1 failed:', errMsg);

    // Clean up any partial downloads before retry
    const partialFiles = fs.existsSync(tempDir)
      ? fs.readdirSync(tempDir).filter(f => f.startsWith('source.'))
      : [];
    for (const f of partialFiles) {
      try { fs.unlinkSync(path.join(tempDir, f)); } catch { /* ignore */ }
    }

    // Attempt 2: with browser cookies
    const browser = detectBrowser();
    console.log(`[Downloader] Attempt 2: retrying with --cookies-from-browser ${browser}...`);
    const cmd2 = [...baseArgs, '--cookies-from-browser', browser, `"${url}"`].join(' ');

    await execAsync(cmd2, { timeout: 10 * 60 * 1000 });
  }

  // Find the downloaded file (extension varies)
  const files = fs.readdirSync(tempDir).filter(f => f.startsWith('source.'));
  if (files.length === 0) throw new Error('Download failed: no output file found');

  const downloadedPath = path.join(tempDir, files[0]);
  console.log(`[Downloader] Downloaded: ${downloadedPath}`);
  return downloadedPath;
}
