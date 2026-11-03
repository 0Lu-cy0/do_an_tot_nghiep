import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';
import fs from 'fs';
import { buildYtDlpBaseArgs } from './ytdlp';
import { LruCache } from '../services/lruCache';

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
//   3. Giới hạn tốc độ (HTTP 429) TRƯỚC nhóm đăng nhập và TRƯỚC nhóm
//      không khả dụng: khi YouTube bóp yêu cầu từ IP máy chủ, các
//      dòng "Video unavailable" / "Sign in to confirm" phía sau
//      thường chỉ là hệ quả rơi xuống của việc bị giới hạn, không
//      phải bản chất của video (kiểm chứng live: video bình thường
//      bị báo "đã bị xoá" oan). Máy chủ ĐÃ có cookies nên hướng xử
//      lý đúng là chờ ít phút rồi thử lại. Chỉ khớp 429/"too many
//      requests" — KHÔNG khớp 403 trần vì quá mơ hồ.
//   4. Nhóm đăng nhập/cookies: "Sign in to confirm ..." (bot/age
//      gate), "Fresh cookies ... are needed" (Douyin), "login
//      required", nội dung members-only (cần tài khoản có quyền).
//   5. Không khả dụng: "Video unavailable", "has been removed",
//      chặn vùng ("available in your country"), HTTP 404.
//   6. Còn lại → URL_FETCH_FAILED (lỗi mạng/timeout/không rõ).

export type UrlFetchErrorCode =
  | 'URL_NEEDS_COOKIES'
  | 'URL_PRIVATE'
  | 'URL_UNSUPPORTED'
  | 'URL_UNAVAILABLE'
  | 'URL_RATE_LIMITED'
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
  URL_RATE_LIMITED:
    'YouTube đang tạm giới hạn truy cập từ máy chủ vì quá nhiều yêu cầu trong thời gian ngắn. Hãy đợi ít phút rồi thử lại — liên kết và video của bạn không có vấn đề gì.',
  URL_FETCH_FAILED:
    'Không thể lấy thông tin từ URL. Hãy đảm bảo URL ở chế độ công khai và được hỗ trợ.',
};

export function classifyUrlError(errorText: string): UrlFetchErrorCode {
  const text = (errorText || '').toLowerCase();
  if (!text) return 'URL_FETCH_FAILED';

  if (/unsupported url/.test(text)) return 'URL_UNSUPPORTED';

  if (/video is private|private video|account is private/.test(text)) return 'URL_PRIVATE';

  if (/\b429\b|too many requests/.test(text)) return 'URL_RATE_LIMITED';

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

// ─── Cache metadata url-info trong tiến trình (FETCH-INFO-OPT, 2026-10-26) ────
//
// Một lượt trích xuất yt-dlp cho YouTube từ IP máy chủ mất ~38–45s
// (chi phí chống bot phía nền tảng — xem FETCH-INFO-OPT-CHECKPOINT.md),
// trong khi metadata của một video gần như bất biến. Cache theo ĐỊNH
// DANH CHUẨN HOÁ của video (không phải theo chuỗi URL thô) để mọi
// dạng link của cùng một video — watch kèm list, watch sạch, youtu.be,
// shorts... — dùng chung một mục: lượt lặp trong TTL trả ngay, không
// sinh thêm tiến trình yt-dlp. CHỈ cache thành công — lỗi không bao
// giờ được cache, lượt gọi sau lỗi luôn chạy lại yt-dlp thật.
// Khử trùng lặp in-flight: hai request đồng thời cùng khoá dùng chung
// một promise yt-dlp (chống bấm đúp/dán lại trong lúc đang chờ sinh
// hai tiến trình ~40s).

const urlMetadataCache = new LruCache<UrlMetadata>({ maxEntries: 500, ttlMs: 30 * 60 * 1000 });
const urlMetadataInflight = new Map<string, Promise<UrlMetadata>>();

let urlInfoCacheHits = 0;
let urlInfoCacheMisses = 0;

/** Trạng thái cache metadata url-info (phơi qua /health cạnh dictionaryCache). */
export function urlInfoCacheStatus(): { size: number; hits: number; misses: number } {
  return { size: urlMetadataCache.size, hits: urlInfoCacheHits, misses: urlInfoCacheMisses };
}

/** Xoá cache + in-flight + zero bộ đếm — dùng cho test cô lập trạng thái. */
export function resetUrlMetadataCache(): void {
  urlMetadataCache.clear();
  urlMetadataInflight.clear();
  urlInfoCacheHits = 0;
  urlInfoCacheMisses = 0;
}

const VIDEO_ID_PATTERN = /^[\w-]{6,}$/;

/**
 * Khoá cache chuẩn hoá cho một URL (đã qua assertPublicHttpUrl):
 * trích định danh video của các nền tảng có dạng link đa dạng về
 * một khoá duy nhất; nền tảng/dạng không trích được thì rơi xuống
 * khoá URL đầy đủ (bỏ hash — fragment không đổi nội dung video).
 */
export function canonicalMetadataKey(u: URL): string {
  const host = u.hostname.toLowerCase();
  const segments = u.pathname.split('/').filter((s) => s !== '');

  if (/(^|\.)youtube\.com$/.test(host)) {
    let id: string | null = null;
    if (u.pathname === '/watch') {
      id = u.searchParams.get('v');
    } else if (
      segments.length >= 2 &&
      (segments[0] === 'shorts' || segments[0] === 'live' || segments[0] === 'embed' || segments[0] === 'v')
    ) {
      id = segments[1];
    }
    if (id && VIDEO_ID_PATTERN.test(id)) return `youtube:${id}`;
  } else if (host === 'youtu.be') {
    const id = segments[0];
    if (id && VIDEO_ID_PATTERN.test(id)) return `youtube:${id}`;
  } else if (/(^|\.)tiktok\.com$/.test(host)) {
    const m = /\/video\/(\d+)/.exec(u.pathname);
    if (m) return `tiktok:${m[1]}`;
  } else if (host === 'vimeo.com' || /(^|\.)vimeo\.com$/.test(host)) {
    const id = segments[0];
    if (id && /^\d+$/.test(id)) return `vimeo:${id}`;
  }

  return `url:${u.protocol}//${u.host}${u.pathname}${u.search}`;
}

/**
 * Fetch metadata only — no download.
 * Throws if URL is unsupported or unreachable.
 */
export async function fetchUrlMetadata(rawUrl: string): Promise<UrlMetadata> {
  const u = await assertPublicHttpUrl(rawUrl);

  // Cache/in-flight xét SAU SSRF guard: URL nội bộ luôn bị từ chối
  // trước mọi đường tắt, không bao giờ chạm yt-dlp hay cache.
  const cacheKey = canonicalMetadataKey(u);
  const cached = urlMetadataCache.get(cacheKey);
  if (cached !== undefined) {
    urlInfoCacheHits++;
    return cached;
  }
  const inflight = urlMetadataInflight.get(cacheKey);
  if (inflight) {
    // Lượt chờ chung một trích xuất đang chạy cũng tính là hit:
    // không sinh thêm tiến trình yt-dlp nào.
    urlInfoCacheHits++;
    return inflight;
  }
  urlInfoCacheMisses++;

  const promise = (async (): Promise<UrlMetadata> => {
    // execFile + mảng args: URL là MỘT argv riêng, shell không hề tham gia —
    // hết hẳn command injection qua dấu ngoặc kép/$()/backtick trong URL (B-01).
    // buildYtDlpBaseArgs(): args bổ sung từ env (xem pipeline/ytdlp.ts) —
    // --cookies <file> + --js-runtimes khi vận hành có cấu hình. Cơ chế này
    // KHÁC hẳn --cookies-from-browser đã gỡ trước đây: không đọc cookies
    // trình duyệt của server (server không có), mà dùng cookies của tài
    // khoản phụ do phía vận hành cấp qua biến môi trường, ghi ra file 0600.
    // Chưa cấu hình env → mảng rỗng, hành vi như cũ.
    // --extractor-args player_client phải KHỚP bước tải (downloadUrl):
    // rơi vào client web mặc định là bị YouTube bóp 429/403 ở khâu tải
    // webpage/API page, rồi yt-dlp kết luận lạc hướng "Video
    // unavailable" cho video hoàn toàn bình thường (kiểm chứng live).
    const { stdout } = await execFileAsync(
      'yt-dlp',
      [
        ...buildYtDlpBaseArgs(),
        '--dump-json',
        '--no-playlist',
        '--extractor-args',
        'youtube:player_client=tv,android,ios,web',
        '--',
        u.toString(),
      ],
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
  })();

  urlMetadataInflight.set(cacheKey, promise);
  try {
    const result = await promise;
    urlMetadataCache.set(cacheKey, result);
    return result;
  } finally {
    // Lỗi thì không có gì được cache ở trên — chỉ luôn dọn in-flight
    // để lượt gọi sau chạy lại yt-dlp thật.
    urlMetadataInflight.delete(cacheKey);
  }
}

// ─── Chạy tiến trình con với timeout giết CẢ cây tiến trình ─
// promisify(execFile) + option `timeout` của Node CHỈ gửi SIGTERM cho
// tiến trình con trực tiếp (yt-dlp), và promise chỉ settle khi các pipe
// stdout/stderr đóng hẳn. yt-dlp đẻ tiến trình cháu (trình tải ngoài,
// ffmpeg...) thừa hưởng các pipe đó — cháu còn sống giữ pipe thì promise
// treo vĩnh viễn dù tiến trình cha đã chết hoặc đã bị timeout giết.
// Bằng chứng live 2026-10-26: job YouTube kẹt ở stage downloading
// >23 phút, không hề chuyển failed dù timeout đặt 10 phút.
//
// Runner dưới đây spawn với detached:true (tiến trình con làm trưởng
// một nhóm tiến trình riêng) — khi vượt thời hạn, kill(-pid, SIGKILL)
// giết TOÀN BỘ nhóm (cha + mọi cháu trong nhóm), đồng thời destroy các
// pipe và có timer dự phòng ép settle sau 1 giây, nên promise CHẮC
// CHẮN reject trong khoảng thời hạn + ~1 giây.

export interface CommandRunResult {
  stdout: string;
  stderr: string;
}

export function runCommandWithGroupTimeout(
  file: string,
  args: string[],
  options: { timeoutMs: number; maxBuffer?: number },
): Promise<CommandRunResult> {
  const maxBuffer = options.maxBuffer ?? MAX_BUFFER;
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let bufferedBytes = 0;
    let settled = false;
    let timedOut = false;
    let exceededBuffer = false;
    let forceTimer: ReturnType<typeof setTimeout> | undefined;

    const killProcessGroup = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // Nhóm đã tan (mọi tiến trình trong nhóm đã thoát) — bỏ qua.
        }
      }
      try {
        child.kill('SIGKILL');
      } catch {
        // Tiến trình con đã chết — bỏ qua.
      }
      child.stdout?.destroy();
      child.stderr?.destroy();
    };

    const settle = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      action();
    };

    const timeoutError = () =>
      Object.assign(
        new Error(
          `${file} vượt quá thời hạn ${options.timeoutMs}ms — đã huỷ toàn bộ cây tiến trình con`,
        ),
        {
          timedOut: true,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
        },
      );

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup();
      // Dự phòng: nếu sự kiện 'close' vẫn không bắn (cháu thoát nhóm còn
      // giữ pipe), ép reject sau 1 giây để promise không treo lần nữa.
      forceTimer = setTimeout(() => settle(() => reject(timeoutError())), 1000);
    }, options.timeoutMs);

    const onData = (chunks: Buffer[]) => (data: Buffer) => {
      bufferedBytes += data.length;
      if (bufferedBytes > maxBuffer) {
        if (!exceededBuffer) {
          exceededBuffer = true;
          killProcessGroup();
        }
        return;
      }
      chunks.push(data);
    };
    child.stdout?.on('data', onData(stdoutChunks));
    child.stderr?.on('data', onData(stderrChunks));

    child.on('error', (err) => {
      settle(() => reject(err));
    });

    child.on('close', (code, signal) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (timedOut) {
        settle(() => reject(timeoutError()));
        return;
      }
      if (exceededBuffer) {
        settle(() =>
          reject(
            Object.assign(new Error(`${file} vượt quá giới hạn output ${maxBuffer} bytes`), {
              stdout,
              stderr,
            }),
          ),
        );
        return;
      }
      if (code === 0) {
        settle(() => resolve({ stdout, stderr }));
        return;
      }
      settle(() =>
        reject(
          Object.assign(new Error(`Command failed: ${file} ${args.join(' ')}\n${stderr}`), {
            stdout,
            stderr,
            code,
            signal,
          }),
        ),
      );
    });
  });
}

// ─── aria2c: trình tải ngoài đa kết nối cho yt-dlp ──────────
// YouTube bóp tốc độ tải media theo TỪNG kết nối với IP máy chủ:
// file nhỏ (Shorts 36 giây) qua được, file lớn bò vô hạn (bằng chứng
// live 2026-10-26 ở mục trên). aria2c mở nhiều kết nối song song cho
// cùng một file nên tổng tốc độ vượt trần của từng kết nối đơn lẻ.
// Số kết nối + disk-cache giữ THẤP có chủ đích: instance production
// chỉ có 512Mi RAM và yt-dlp + aria2c -x 16 -s 16 (disk-cache mặc
// định 16M) đã góp phần làm tiến trình bị oomKilled ngay ở bước tải
// (bằng chứng live 2026-11-03) — 8 kết nối + cache 4M vẫn đủ vượt
// trần từng kết nối mà nhẹ RAM hơn hẳn.
// Kiểm tra hiện diện MỘT LẦN rồi cache cho cả vòng đời tiến trình:
// image Docker có aria2 (cài qua apt trong Dockerfile); môi trường
// thiếu aria2c mà vẫn truyền --downloader aria2c thì yt-dlp lỗi
// ngay — vì vậy thiếu thì chạy đường cũ + console.warn rõ ràng.

export const ARIA2C_DOWNLOADER_ARGS = 'aria2c:-x 8 -s 8 -k 1M --disk-cache=4M --file-allocation=none';

let aria2cAvailablePromise: Promise<boolean> | null = null;

export function isAria2cAvailable(): Promise<boolean> {
  if (!aria2cAvailablePromise) {
    aria2cAvailablePromise = runCommandWithGroupTimeout('aria2c', ['--version'], {
      timeoutMs: 5000,
    })
      .then(() => true)
      .catch(() => false);
  }
  return aria2cAvailablePromise;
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

  // Thời hạn tải: mặc định 10 phút như trước. Env YTDLP_DOWNLOAD_TIMEOUT_MS
  // cho phép vận hành/test tiêm giá trị khác mà không sửa code.
  const timeoutMs = (() => {
    const fromEnv = Number(process.env.YTDLP_DOWNLOAD_TIMEOUT_MS);
    return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 10 * 60 * 1000;
  })();

  const useAria2c = await isAria2cAvailable();
  if (!useAria2c) {
    console.warn(
      '[Downloader] WARNING: aria2c not found — yt-dlp dùng trình tải tích hợp (đơn kết nối, có thể rất chậm với file YouTube lớn). Cài gói aria2 để tải đa kết nối.',
    );
  }

  await runCommandWithGroupTimeout(
    'yt-dlp',
    [
      // Args bổ sung từ env (--cookies/--js-runtimes) — xem pipeline/ytdlp.ts
      ...buildYtDlpBaseArgs(),
      '--no-playlist',
      // Trình tải ngoài đa kết nối (chỉ khi aria2c thật sự có mặt —
      // xem isAria2cAvailable ở trên).
      ...(useAria2c
        ? ['--downloader', 'aria2c', '--downloader-args', ARIA2C_DOWNLOADER_ARGS]
        : []),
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
      // Client tv/android trả format DASH phân mảnh — tải 4 mảnh song
      // song để vượt giới hạn tốc độ của từng kết nối đơn lẻ (giữ thấp
      // vì RAM instance chỉ 512Mi — xem ghi chú aria2c ở trên).
      '--concurrent-fragments', '4',
      '--',
      u.toString(),
    ],
    // Timeout qua runCommandWithGroupTimeout: vượt hạn là SIGKILL cả
    // nhóm tiến trình (yt-dlp + trình tải con) và job failed đúng thiết
    // kế, thay cho timeout execFile cũ không kết thúc được job.
    { timeoutMs, maxBuffer: MAX_BUFFER }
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
