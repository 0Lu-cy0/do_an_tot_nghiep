import fs from 'fs';
import os from 'os';
import path from 'path';

// ─── Cấu hình yt-dlp qua biến môi trường ────────────────────
// YouTube (và một số nền tảng khác) chặn IP máy chủ bằng kiểm tra bot
// ("Sign in to confirm you're not a bot") và nay yêu cầu JS runtime để
// giải JS challenge khi trích xuất. Hai biến dưới đây cho phép phía vận
// hành cấp thêm cho yt-dlp mà KHÔNG đổi hành vi mặc định: không đặt biến
// nào → mảng args bổ sung rỗng, yt-dlp chạy hệt như trước.
//
//   YTDLP_COOKIES      — toàn văn file cookies.txt định dạng Netscape
//                        (đa dòng; một file chứa được cookies của nhiều
//                        domain: YouTube, TikTok, Bilibili...). Đây là
//                        PHIÊN ĐĂNG NHẬP THẬT của tài khoản phụ do vận
//                        hành cấp — không phải cookies trình duyệt của
//                        server (cơ chế --cookies-from-browser cũ đã gỡ).
//   YTDLP_JS_RUNTIMES  — giá trị truyền thẳng cho --js-runtimes của
//                        yt-dlp, vd "node" (image Docker luôn có Node).
//
// Nguyên tắc bảo mật: nội dung cookies CHỈ tồn tại trong biến môi trường
// và trong file quyền 0600 dưới đây. Không bao giờ log nội dung, không
// đưa nội dung vào args (chỉ truyền ĐƯỜNG DẪN file qua --cookies).

export const YTDLP_COOKIES_FILENAME = 'articles-practice-ytdlp-cookies.txt';

/**
 * Trả đường dẫn file cookies đã ghi từ env YTDLP_COOKIES, hoặc null khi
 * chưa cấu hình / ghi thất bại. Ghi idempotent: nội dung env không đổi
 * thì không ghi lại (chỉ đảm bảo lại quyền 0600). `targetDir` cho phép
 * tiêm thư mục đích khác (test) — mặc định os.tmpdir() vì file phải nằm
 * ngoài thư mục temp/<jobId> (bị xoá theo job) và ngoài repo.
 */
export function getYtDlpCookiesFilePath(targetDir: string = os.tmpdir()): string | null {
  const content = process.env.YTDLP_COOKIES;
  if (!content || content.trim() === '') return null;

  const filePath = path.join(targetDir, YTDLP_COOKIES_FILENAME);
  try {
    let existing: string | null = null;
    try {
      existing = fs.readFileSync(filePath, 'utf8');
    } catch {
      existing = null; // chưa có file — sẽ ghi mới ở dưới
    }
    if (existing !== content) {
      fs.writeFileSync(filePath, content, { mode: 0o600 });
    }
    // writeFileSync chỉ áp mode khi tạo mới — chmod lại để chắc chắn
    // file luôn 0600 kể cả khi file đã tồn tại từ trước với quyền khác.
    fs.chmodSync(filePath, 0o600);
    return filePath;
  } catch (err) {
    // Chỉ log tên lỗi, TUYỆT ĐỐI không kèm nội dung cookies.
    console.warn(
      '[ytdlp] WARNING: could not write cookies file; yt-dlp will run without cookies.',
      (err as Error).name,
    );
    return null;
  }
}

/**
 * Mảng args bổ sung dùng chung cho MỌI lần gọi yt-dlp (metadata + tải).
 * Đọc process.env tại thời điểm gọi (không đọc lúc import) để test và
 * vận hành đều dự đoán được. Thứ tự cố định: --cookies trước,
 * --js-runtimes sau. Không cấu hình gì → [] (hành vi cũ nguyên vẹn).
 */
export function buildYtDlpBaseArgs(targetDir: string = os.tmpdir()): string[] {
  const args: string[] = [];

  const cookiesPath = getYtDlpCookiesFilePath(targetDir);
  if (cookiesPath) {
    args.push('--cookies', cookiesPath);
  }

  const jsRuntimes = process.env.YTDLP_JS_RUNTIMES;
  if (jsRuntimes && jsRuntimes.trim() !== '') {
    args.push('--js-runtimes', jsRuntimes.trim());
  }

  return args;
}
