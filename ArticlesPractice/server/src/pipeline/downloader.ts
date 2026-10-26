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

// ─── Phân loại lỗi yt-dlp cho url-info (P1-10) ─────────────
// Trước đây route url-info ép MỌI lỗi yt-dlp thành một code duy nhất
// URL_FETCH_FAILED — video riêng tư, nền tảng đòi cookies, khoá vùng
// hay link chết trông giống hệt nhau, người dùng không tự xử lý được.
// classifyUrlError là hàm THUẦN (chuỗi lỗi → code) để test độc lập;
// route dùng code này (FE map code → hướng dẫn cụ thể) kèm message
// tiếng Việt dựng sẵn trong URL_FETCH_ERROR_MESSAGES. ĐẦU VÀO của
// hàm phải là stderr thật của yt-dlp trích qua extractUrlErrorText
// — không đưa message của lỗi execFile vào (chứa nguyên dòng lệnh,
// xem doc của extractUrlErrorText).
//
// Thứ tự kiểm tra có chủ đích:
//   1. "Unsupported URL" — câu chữ đặc hiệu của yt-dlp, không lẫn.
//   2. Riêng tư TRƯỚC nhóm đăng nhập: thông điệp video riêng tư của
//      YouTube ("This video is private. If you are the owner ... please
//      sign in") chứa cả "sign in" — nếu xét đăng nhập trước sẽ phân
//      loại nhầm video riêng tư thành lỗi cookies.
//   3. Nhóm đăng nhập/cookies: "Sign in to confirm ..." (bot/age
//      gate), "Fresh cookies ... are needed" (Douyin), "login
//      required", nội dung members-only (cần tài khoản có quyền).
//   4. Không khả dụng: "Video unavailable", "has been removed",
//      chặn vùng ("available in your country"), HTTP 404.
//   5. Còn lại → URL_FETCH_FAILED (lỗi mạng/timeout/429/không rõ).

export type UrlFetchErrorCode =
  | 'URL_NEEDS_COOKIES'
  | 'URL_PRIVATE'
  | 'URL_UNSUPPORTED'
  | 'URL_UNAVAILABLE'
  | 'URL_FETCH_FAILED';

export const URL_FETCH_ERROR_MESSAGES: Record<UrlFetchErrorCode, string> = {
  URL_NEEDS_COOKIES:
    'Video này yêu cầu đăng nhập hoặc cookies mới lấy được thông tin (nội dung giới hạn độ tuổi, cần tài khoản, hoặc nền tảng chặn truy cập tự động). Hãy thử một video công khai khác.',
  URL_PRIVATE:
    'Video đang ở chế độ riêng tư nên hệ thống không truy cập được. Hãy chọn video ở chế độ công khai.',
  URL_UNSUPPORTED:
    'Liên kết này chưa được hỗ trợ. Hãy thử liên kết video từ YouTube, TikTok, Facebook, Instagram hoặc SoundCloud.',
  URL_UNAVAILABLE:
    'Video không còn tồn tại hoặc hiện không khả dụng (có thể đã bị xoá, bị tắt hoặc bị giới hạn theo khu vực).',
  URL_FETCH_FAILED:
    'Không thể lấy thông tin từ URL. Hãy đảm bảo URL ở chế độ công khai và được hỗ trợ.',
};

export function classifyUrlError(errorText: string): UrlFetchErrorCode {
  const text = (errorText || '').toLowerCase();
  if (!text) return 'URL_FETCH_FAILED';

  if (/unsupported url/.test(text)) return 'URL_UNSUPPORTED';

  if (/video is private|private video|account is private/.test(text)) return 'URL_PRIVATE';

  if (/sign in|log ?in|cookies|members.only/.test(text)) return 'URL_NEEDS_COOKIES';

  if (
    /video unavailable|not available|no longer available|has been removed|been deleted|available in your country|\b404\b/.test(
      text,
    )
  ) {
    return 'URL_UNAVAILABLE';
  }

  return 'URL_FETCH_FAILED';
}

/**
 * Trích văn bản lỗi THẬT của yt-dlp từ một lỗi execFile để đưa vào
 * classifyUrlError — hàm này là nửa còn lại của hợp đồng P1-10:
 * văn bản phân loại CHỈ được lấy từ stderr, không bao giờ lấy từ
 * dòng lệnh đã chạy.
 *
 * Vì sao: lỗi của promisify(execFile) mang `message` dạng
 * "Command failed: yt-dlp --cookies /tmp/…/cookies.txt …" — nguyên
 * dòng lệnh kèm args vận hành (đường dẫn file cookies khi
 * YTDLP_COOKIES được cấu hình, --js-runtimes…). Đợt 2 kiểm chứng
 * live: route gộp cả message vào văn bản phân loại nên mẫu /cookies/
 * tự khớp trong MỌI lỗi mỗi khi server có cấu hình cookies, và
 * video không tồn tại bị báo thành URL_NEEDS_COOKIES. Output thật
 * của yt-dlp ("ERROR: Video unavailable", "Fresh cookies … are
 * needed") nằm ở thuộc tính `stderr` của lỗi.
 *
 * Thứ tự ưu tiên:
 *   1. `err.stderr` nếu là chuỗi có nội dung — nguồn chuẩn.
 *   2. Phần message SAU dòng đầu tiên: Node gắn stderr vào cuối
 *      message của lỗi execFile sau dòng "Command failed: …", nên
 *      bỏ đúng dòng lệnh ở đầu là lấy lại được stderr khi thuộc
 *      tính stderr vắng mặt.
 *   3. Còn lại (lỗi thường không phải execFile, message một dòng)
 *      → chuỗi rỗng: classifyUrlError trả URL_FETCH_FAILED, an
 *      toàn và không chứa bất kỳ mảnh dòng lệnh nào.
 */
export function extractUrlErrorText(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const e = err as { stderr?: unknown; message?: unknown };
  if (typeof e.stderr === 'string' && e.stderr.trim()) return e.stderr;
  if (typeof e.message === 'string') {
    const firstNewline = e.message.indexOf('\n');
    return firstNewline >= 0 ? e.message.slice(firstNewline + 1) : '';
  }
  return '';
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
      // audio-only). Lưu ý thực tế: client web của YouTube (phương án
      // rơi xuống cuối trong danh sách ưu tiên bên dưới) thường chỉ cấp
      // format gộp (mp4) nên file tải về vẫn có thể chứa hình —
      // dung lượng thật được log ở cuối hàm để đối chiếu.
      '-f', 'bestaudio[ext=m4a]/bestaudio/best',
      '-o', outputTemplate,
      '--no-progress',
      // YouTube: KHÔNG ép riêng web client. Khi thiếu PO token, web
      // client bị YouTube bóp tốc độ tải media cực mạnh (bằng chứng live
      // 2026-10-26: video 7–22 phút bò >35 phút ở bước tải, trong khi
      // url-info không ép client vẫn lấy thông tin bình thường). Ưu tiên
      // lần lượt tv → android → ios → web để yt-dlp rơi xuống client
      // dùng được thay vì chết cứng ở web.
      '--extractor-args', 'youtube:player_client=tv,android,ios,web',
      // Client tv/android trả format DASH phân mảnh — tải 8 mảnh song
      // song để vượt giới hạn tốc độ của từng kết nối đơn lẻ.
      '--concurrent-fragments', '8',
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
