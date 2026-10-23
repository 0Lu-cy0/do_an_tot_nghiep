import { execFile } from 'child_process';
import { promisify } from 'util';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';
import fs from 'fs';
import { buildYtDlpBaseArgs } from './ytdlp';

const execFileAsync = promisify(execFile);

/** yt-dlp --dump-json thường vượt 1MB (mặc định của exec) — nới lên 32MB (B-10). */
const MAX_BUFFER = 32 * 1024 * 1024;
const MAX_URL_LENGTH = 2048;

export interface UrlMetadata {
  title: string;
  duration: number;          // seconds
  thumbnail: string | null;  // URL or null
  uploader: string | null;
  webpage_url: string;
}

// ─── SSRF guard (B-01) ──────────────────────────────────────
// URL do user nhập được đưa cho yt-dlp chạy trên server. Ngoài việc không
// nối chuỗi vào shell (dùng execFile + mảng args), phải chặn URL trỏ vào
// mạng nội bộ: chỉ cho http/https công khai, từ chối hostname phân giải
// tới IP private/loopback/link-local.
// Lưu ý giới hạn: vẫn tồn tại rủi ro DNS-rebinding hẹp (hostname phân giải
// lại giữa lúc kiểm tra và lúc yt-dlp kết nối). Muốn đóng hẳn cần egress
// proxy/pin IP — ghi nhận là việc cứng hoá tiếp theo, không thuộc đợt này.

function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    return (
      a === 0 ||                                    // 0.0.0.0/8 "this host"
      a === 10 ||                                   // 10.0.0.0/8 private
      a === 127 ||                                  // loopback
      (a === 172 && b >= 16 && b <= 31) ||          // 172.16.0.0/12 private
      (a === 192 && b === 168) ||                   // 192.168.0.0/16 private
      (a === 169 && b === 254) ||                   // link-local (cloud metadata)
      (a === 100 && b >= 64 && b <= 127) ||         // CGNAT 100.64.0.0/10
      a >= 224                                      // multicast + reserved
    );
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('::ffff:')) {
      // IPv4-mapped — kiểm tra phần IPv4 phía sau
      return isPrivateOrReservedIp(lower.slice('::ffff:'.length));
    }
    // fc00::/7 unique-local (fc.. / fd..), fe80::/10 link-local
    return /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
  }
  return true; // Không parse được → từ chối cho an toàn
}

export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  if (!raw || raw.length > MAX_URL_LENGTH) {
    throw new Error('URL không hợp lệ hoặc quá dài');
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('Định dạng URL không hợp lệ');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Chỉ hỗ trợ URL http/https');
  }
  if (u.username || u.password) {
    throw new Error('URL không được chứa thông tin đăng nhập');
  }

  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('URL trỏ tới địa chỉ nội bộ, bị từ chối');
  }

  let addresses: string[];
  if (net.isIP(host)) {
    addresses = [host];
  } else {
    const records = await dns.lookup(host, { all: true });
    addresses = records.map((r) => r.address);
    if (addresses.length === 0) {
      throw new Error('Không phân giải được tên miền của URL');
    }
  }
  if (addresses.some(isPrivateOrReservedIp)) {
    throw new Error('URL trỏ tới địa chỉ nội bộ, bị từ chối');
  }
  return u;
}

/**
 * Fetch metadata only — no download.
 * Throws if URL is unsupported or unreachable.
 */
export async function fetchUrlMetadata(rawUrl: string): Promise<UrlMetadata> {
  const u = await assertPublicHttpUrl(rawUrl);

  // execFile + mảng args: URL là MỘT argv riêng, shell không hề tham gia —
  // hết hẳn command injection qua dấu ngoặc kép/$()/backtick trong URL (B-01).
  // buildYtDlpBaseArgs(): args bổ sung từ env (xem pipeline/ytdlp.ts) —
  // --cookies <file> + --js-runtimes khi vận hành có cấu hình. Cơ chế này
  // KHÁC hẳn --cookies-from-browser đã gỡ trước đây: không đọc cookies
  // trình duyệt của server (server không có), mà dùng cookies của tài
  // khoản phụ do phía vận hành cấp qua biến môi trường, ghi ra file 0600.
  // Chưa cấu hình env → mảng rỗng, hành vi như cũ.
  const { stdout } = await execFileAsync(
    'yt-dlp',
    [...buildYtDlpBaseArgs(), '--dump-json', '--no-playlist', '--', u.toString()],
    // 90 giây: khi có cookies + JS runtime (Deno), yt-dlp phải giải JS
    // challenge và thử nhiều player client — lúc YouTube giới hạn tốc độ
    // IP máy chủ (HTTP 429) quá trình này vượt 30 giây cũ và bị timeout
    // giết giữa chừng (kiểm chứng live 2026-10-23: request chết ở 30,6s,
    // log yt-dlp bị cắt cụt ngay sau cảnh báo 429). Frontend gọi bằng
    // fetch thường, không đặt timeout riêng, nên chờ được trọn 90 giây.
    { timeout: 90000, maxBuffer: MAX_BUFFER }
  );

  const info = JSON.parse(stdout);
  return {
    title: info.title || 'Bài chưa có tiêu đề',
    duration: info.duration || 0,
    thumbnail: info.thumbnail || null,
    uploader: info.uploader || null,
    webpage_url: info.webpage_url || u.toString(),
  };
}

/**
 * Download media to tempDir.
 * Returns absolute path to downloaded file.
 * Downloads best audio quality available.
 */
export async function downloadUrl(rawUrl: string, tempDir: string): Promise<string> {
  const u = await assertPublicHttpUrl(rawUrl);
  fs.mkdirSync(tempDir, { recursive: true });

  const outputTemplate = path.join(tempDir, 'source.%(ext)s');

  await execFileAsync(
    'yt-dlp',
    [
      // Args bổ sung từ env (--cookies/--js-runtimes) — xem pipeline/ytdlp.ts
      ...buildYtDlpBaseArgs(),
      '--no-playlist',
      // Chỉ cần audio cho pipeline: ưu tiên audio m4a (nhẹ, ffmpeg giải mã
      // native) → audio-only bất kỳ → format gộp tốt nhất (site không có
      // audio-only). Lưu ý thực tế: player_client=web của YouTube thường
      // chỉ cấp format gộp (mp4) nên file tải về vẫn có thể chứa hình —
      // dung lượng thật được log ở cuối hàm để đối chiếu.
      '-f', 'bestaudio[ext=m4a]/bestaudio/best',
      '-o', outputTemplate,
      '--no-progress',
      // YouTube-specific: use web client which is more stable
      '--extractor-args', 'youtube:player_client=web',
      '--',
      u.toString(),
    ],
    { timeout: 10 * 60 * 1000, maxBuffer: MAX_BUFFER }
  );

  // Chọn file kết quả: bỏ file tạm (.part/.ytdl/.temp), ưu tiên file lớn nhất
  // (trước đây lấy files[0] theo thứ tự thư mục — không xác định, B-10).
  const candidates = fs.readdirSync(tempDir)
    .filter((f) => f.startsWith('source.') && !/\.(part|ytdl|temp)$/i.test(f))
    .map((f) => {
      const full = path.join(tempDir, f);
      return { full, size: fs.statSync(full).size };
    })
    .filter((c) => c.size > 0)
    .sort((a, b) => b.size - a.size);

  if (candidates.length === 0) throw new Error('Tải xuống thất bại: không tìm thấy file kết quả');

  const downloadedPath = candidates[0].full;
  console.log(
    `[Downloader] Downloaded: ${downloadedPath} (${(candidates[0].size / (1024 * 1024)).toFixed(1)} MB)`,
  );
  return downloadedPath;
}
