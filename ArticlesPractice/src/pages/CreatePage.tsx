import { useState, useCallback, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
import { primaryButtonClassName } from '../components/ui/Button';
import { useAuthStore } from '../stores/useAuthStore';
import { useGuestSession } from '../hooks/useGuestSession';
import { useAuthPrompt } from '../components/authprompt/AuthPrompt';
import { getLatestOwnArticle, type LatestOwnArticle } from '../services/practiceArticles';
import {
  classifyPollError,
  JobPollHttpError,
  nextPollFailureState,
  shouldGiveUpPolling,
  transientPollGiveUpMessage,
  INITIAL_POLL_FAILURE_STATE,
  POLL_RECONNECTING_NOTE,
  type PollFailureState,
} from '../utils/jobPoll';

/** Mã lỗi server khi khách cố tạo bài thứ 2 (checkpoint quyết định 0/4). */
const GUEST_FREE_LIMIT_CODE = 'GUEST_FREE_ARTICLE_LIMIT';

type PageState = 'form' | 'uploading' | 'processing' | 'error';
type InputMode = 'file' | 'url' | 'document';

// PHẢI khớp với allowlist MIME phía server (ALLOWED_UPLOAD_MIME_TYPES
// trong server/src/pipeline/uploadGate.ts): FE kiểm theo đuôi file,
// server kiểm theo MIME — sửa một phía thì sửa luôn phía còn lại.
const ACCEPTED_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'mp4', 'mov', 'mkv', 'webm'];
const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500 MB

// Mode văn bản (đợt TTS): PHẢI khớp cổng văn bản phía server
// (ALLOWED_DOCUMENT_EXTENSIONS / DOC_MAX_FILE_MB trong
// server/src/pipeline/documentGate.ts) — FE kiểm theo đuôi + dung
// lượng, server kiểm lại bằng MIME + magic bytes khi nhận tệp.
export const DOC_ACCEPTED_EXTENSIONS = ['txt', 'md', 'docx', 'pdf'];
export const DOC_MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/* Ngưỡng bỏ cuộc của vòng poll trạng thái job nằm ở utils/jobPoll.ts:
   lỗi tạm thời (mất mạng + HTTP 5xx) chịu ~90 giây, lỗi HTTP 4xx bỏ
   cuộc nhanh sau 3 lần — xem giải thích ở module đó. */

/** Backend error shape is { error: { code, message } } — read .message, never the object itself (FE-11). */
async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  return data?.error?.message || data?.message || `${fallback} (${res.status})`;
}

/**
 * P1-10 (phần FE): riêng bước lấy thông tin URL — backend phân loại lỗi
 * url-info bằng `code` trong cùng error shape. Với các code đã biết, FE
 * đổi sang hướng dẫn cụ thể để người dùng tự xử lý được thay vì một câu
 * chung cho mọi nguyên nhân. Code lạ/thiếu code thì giữ message server.
 * Các bước khác vẫn dùng readErrorMessage như cũ.
 */
const URL_INFO_ERROR_GUIDES: Record<string, string> = {
  URL_NEEDS_COOKIES:
    'Nền tảng này yêu cầu đăng nhập mới lấy được nội dung. Hãy thử một video hoặc audio công khai khác.',
  URL_PRIVATE:
    'Nội dung đang ở chế độ riêng tư nên hệ thống không truy cập được. Hãy kiểm tra lại quyền truy cập của liên kết.',
  URL_UNSUPPORTED:
    'Liên kết này chưa được hỗ trợ. Hãy thử video từ YouTube, TikTok, Facebook, Instagram, SoundCloud hoặc một URL âm thanh trực tiếp.',
  URL_UNAVAILABLE:
    'Video không còn tồn tại, đã bị xoá hoặc hiện không khả dụng. Hãy kiểm tra lại liên kết.',
  URL_RATE_LIMITED:
    'YouTube đang tạm giới hạn máy chủ vì quá nhiều yêu cầu. Hãy đợi ít phút rồi bấm "Lấy thông tin" lại.',
};

async function readUrlInfoErrorMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  const code = data?.error?.code as string | undefined;
  if (code && URL_INFO_ERROR_GUIDES[code]) return URL_INFO_ERROR_GUIDES[code];
  return data?.error?.message || data?.message || `${fallback} (${res.status})`;
}

/**
 * Chuẩn hoá lỗi trước khi hiển thị: lỗi mạng của fetch là TypeError với
 * message kỹ thuật tiếng Anh ("Failed to fetch") — phải đổi thành thông
 * điệp tiếng Việt, không để nguyên văn lọt ra UI. Các Error khác (đã mang
 * message tiếng Việt từ readErrorMessage) giữ nguyên. Dùng chung cho
 * submit (cả hai mode) và poll (B5).
 */
function toDisplayErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return 'Mất kết nối tới máy chủ';
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/**
 * P1-1: lỗi riêng cho trường hợp người dùng chủ động bấm Huỷ tải lên —
 * catch của submit phải phân biệt được với lỗi thật để không bật màn
 * hình lỗi (nút Huỷ đã tự đưa UI về trạng thái chỉnh sửa).
 */
class UploadAbortedError extends Error {
  constructor() {
    super('Tải lên đã bị huỷ');
    this.name = 'UploadAbortedError';
  }
}

/**
 * P2-14 (phần FE): sinh khoá idempotency cho một lần tạo bài. Backend
 * dùng header Idempotency-Key để nhận diện lần tạo bị gửi lại (response
 * 202 mất giữa đường, người dùng bấm thử lại) và trả về job gốc thay vì
 * tạo bài đôi. Ưu tiên crypto.randomUUID; fallback tự sinh cho trình
 * duyệt rất cũ.
 */
function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Đọc message lỗi từ response XHR — cùng error shape { error: { code, message } } như readErrorMessage, nhưng nguồn là responseText. */
function readXhrErrorMessage(xhr: XMLHttpRequest, fallback: string): string {
  try {
    const data = JSON.parse(xhr.responseText);
    return data?.error?.message || data?.message || `${fallback} (${xhr.status})`;
  } catch {
    return `${fallback} (${xhr.status})`;
  }
}

/** Đọc code lỗi từ response XHR (kèm message) — CreatePage cần code
 *  để nhận diện riêng GUEST_FREE_ARTICLE_LIMIT của khách. */
function readXhrError(xhr: XMLHttpRequest, fallback: string): Error & { code?: string } {
  const err = new Error(readXhrErrorMessage(xhr, fallback)) as Error & { code?: string };
  try {
    const data = JSON.parse(xhr.responseText);
    if (typeof data?.error?.code === 'string') err.code = data.error.code;
  } catch {
    // responseText không phải JSON: chỉ có message dự phòng.
  }
  return err;
}

/**
 * P1-1: tải tệp lên bằng XMLHttpRequest — fetch/FormData không phát sự
 * kiện tiến độ tải lên, nên đây là cơ chế duy nhất lấy được % + abort.
 * Hợp đồng API giữ nguyên tuyệt đối: POST /api/practice/upload,
 * credentials include, body FormData (title + file), lỗi đọc theo cùng
 * error shape. Resolve bằng jobId server trả về; sau đó luồng poll job
 * chạy như cũ.
 */
function uploadFileWithProgress(
  formData: FormData,
  // P2-14 (FE): khoá idempotency của lần tạo này — gửi kèm header để
  // lần gửi lại cùng nội dung không tạo job đôi phía server.
  idempotencyKey: string,
  onProgress: (loaded: number, total: number) => void,
  // source = XHR của lượt này: caller dùng để đối chiếu trước khi null
  // hoá ref — tránh onabort đến muộn của lượt cũ xoá oan ref của lượt
  // mới khi người dùng huỷ rồi gửi lại gần như tức thì.
  onXhr: (xhr: XMLHttpRequest | null, source: XMLHttpRequest) => void,
  // Endpoint đích: mode tệp dùng mặc định /api/practice/upload; mode
  // văn bản truyền /api/practice/upload-document (cùng hợp đồng XHR:
  // multipart title+file, 202 { jobId }, lỗi { error: { code, message } }).
  endpoint: string = '/api/practice/upload',
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onXhr(xhr, xhr);
    xhr.open('POST', endpoint);
    xhr.setRequestHeader('Idempotency-Key', idempotencyKey);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded, e.total);
    };
    xhr.onload = () => {
      onXhr(null, xhr);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText).jobId as string);
        } catch {
          reject(new Error('Phản hồi từ máy chủ không hợp lệ'));
        }
      } else {
        reject(readXhrError(xhr, 'Tải lên thất bại'));
      }
    };
    xhr.onerror = () => {
      onXhr(null, xhr);
      // Reject bằng TypeError để toDisplayErrorMessage chuẩn hoá thành
      // "Mất kết nối tới máy chủ" như nhánh fetch trước đây — không để
      // chữ kỹ thuật của trình duyệt lọt ra UI.
      reject(new TypeError('Network request failed'));
    };
    xhr.onabort = () => {
      onXhr(null, xhr);
      reject(new UploadAbortedError());
    };
    xhr.send(formData);
  });
}

// ─── Tiến độ tạo bài (job progress) ───
// Hợp đồng với backend: GET /api/practice/job/:jobId khi đang xử lý trả thêm
// { stage, stageIndex, stageTotal, subDone, subTotal }; khi failed trả thêm
// stage = giai đoạn cuối cùng trước khi hỏng. Server là nguồn sự thật duy
// nhất về tiến độ — FE chỉ hiển thị, không tự suy đoán.

type JobStage =
  | 'downloading'
  | 'extracting'
  | 'uploading'
  | 'transcribing'
  | 'splitting'
  | 'translating'
  | 'saving'
  // Hai stage riêng của job văn bản (đợt TTS): đọc văn bản ở đầu
  // pipeline và tổng hợp giọng đọc sau bước dịch.
  | 'reading'
  | 'synthesizing';

interface JobProgress {
  stage: JobStage | null;
  stageIndex: number | null;
  stageTotal: number | null;
  subDone: number | null;
  subTotal: number | null;
}

/** Thứ tự chuẩn của pipeline MEDIA — khớp key server gửi. Danh sách
 *  này CHỈ dùng để hiển thị stage của job media (xem stageListForTotal);
 *  danh sách NHẬN DIỆN stage hợp lệ tách riêng ở KNOWN_STAGES bên dưới
 *  để cộng stage văn bản không làm vỡ hai mode media cũ. */
const STAGE_ORDER: JobStage[] = [
  'downloading',
  'extracting',
  'uploading',
  'transcribing',
  'splitting',
  'translating',
  'saving',
];

/** Thứ tự stage của job VĂN BẢN (đợt TTS, hợp đồng backend):
 *  reading → splitting → translating → synthesizing → uploading → saving. */
export const DOC_STAGE_LIST: JobStage[] = [
  'reading',
  'splitting',
  'translating',
  'synthesizing',
  'uploading',
  'saving',
];

/** Mọi stage FE nhận diện được từ response job — gồm cả stage media
 *  lẫn stage văn bản. asJobStage dựa vào danh sách này (không dựa vào
 *  STAGE_ORDER nữa) để thông điệp lỗi "xảy ra ở bước ..." đúng cho cả
 *  job văn bản. */
const KNOWN_STAGES: JobStage[] = [...STAGE_ORDER, 'reading', 'synthesizing'];

const STAGE_LABELS: Record<JobStage, string> = {
  downloading: 'Tải video về',
  extracting: 'Tách âm thanh',
  uploading: 'Lưu âm thanh',
  transcribing: 'Chép lời bằng AI',
  splitting: 'Tách câu',
  translating: 'Dịch sang tiếng Việt',
  saving: 'Hoàn tất & lưu bài',
  reading: 'Đọc văn bản',
  synthesizing: 'Tổng hợp giọng đọc',
};

/**
 * Trọng số thời lượng (giây) của từng giai đoạn, lấy từ số đo thật của các
 * job production (mode URL, tổng 131s). Thanh % tổng chạy theo các trọng số
 * này nên tăng nhanh ở bước tải/tách tiếng (lâu thật) và chậm ở bước dịch —
 * đúng cảm nhận chờ đợi — thay vì chia đều 7 phần bằng nhau.
 */
const STAGE_WEIGHTS: Record<JobStage, number> = {
  downloading: 33,
  extracting: 41,
  uploading: 5,
  transcribing: 9,
  splitting: 15,
  translating: 27,
  saving: 1,
  // Stage văn bản: đọc văn bản rất nhanh (3); tổng hợp giọng đọc là
  // bước lâu nhất của job văn bản nên giữ phần trọng số áp đảo (55).
  reading: 3,
  synthesizing: 55,
};

/** Chuẩn hoá stage từ response: chỉ nhận đúng các key đã biết (media
 *  + văn bản, xem KNOWN_STAGES), còn lại coi như không có. */
function asJobStage(value: unknown): JobStage | null {
  return typeof value === 'string' && (KNOWN_STAGES as string[]).includes(value)
    ? (value as JobStage)
    : null;
}

/**
 * Danh sách giai đoạn sẽ hiển thị: đúng stageTotal mục do server quyết
 * (7 = mode URL, có downloading; 6 = mode file, bỏ downloading). Không
 * suy ra từ inputMode phía FE.
 * LƯU Ý: hàm này CHỈ dành cho job media — job văn bản cũng có 6 stage
 * nhưng là hệ stage khác (DOC_STAGE_LIST), phải chọn theo mode đã nộp
 * qua stageListForMode / submittedModeRef, không qua hàm này.
 */
export function stageListForTotal(stageTotal: number): JobStage[] {
  return stageTotal >= 7 ? STAGE_ORDER : STAGE_ORDER.filter((s) => s !== 'downloading');
}

/**
 * Danh sách stage hiển thị theo MODE tạo bài: url → 7 stage media,
 * file → 6 stage media, document → 6 stage văn bản (DOC_STAGE_LIST).
 * Dùng cho cột phụ "Các bước xử lý" ở trạng thái form (theo tab đang
 * chọn) và làm cơ sở tính trọng số khi biết mode của job đang chạy.
 */
export function stageListForMode(mode: InputMode): JobStage[] {
  if (mode === 'document') return DOC_STAGE_LIST;
  return stageListForTotal(mode === 'url' ? 7 : 6);
}

/**
 * Trọng lượng thời gian ĐÃ QUA và TỔNG trọng lượng theo tiến độ server
 * báo — dùng chung cho thanh % (computePercent) và ước lượng còn lại
 * (P2-10):
 * - Cộng trọng số của mọi giai đoạn đã xong (đứng trước vị trí hiện tại).
 * - Ở splitting/translating: nội suy tuyến tính theo subDone/subTotal
 *   trong khoảng trọng số của giai đoạn đó.
 * - Các giai đoạn khác: đứng ở đầu khoảng của chúng (không bịa tiến độ con).
 * - Mode file: downloading bị loại khỏi danh sách nên tổng trọng số tự
 *   chuẩn hoá lại (98 thay vì 131).
 */
export function weightedProgress(
  p: JobProgress,
  // Mode của job đang chạy (mode đã nộp — xem submittedModeRef ở
  // component): job văn bản phải tính theo DOC_STAGE_LIST, vì
  // stageTotal=6 của nó KHÔNG phải 6 stage media của stageListForTotal.
  // Không truyền mode (undefined) thì giữ hành vi media cũ nguyên vẹn.
  mode?: InputMode,
): { elapsedWeight: number; totalWeight: number } | null {
  if (p.stageIndex == null || p.stageTotal == null) return null;
  const stages = mode === 'document' ? DOC_STAGE_LIST : stageListForTotal(p.stageTotal);
  const totalWeight = stages.reduce((sum, s) => sum + STAGE_WEIGHTS[s], 0);
  if (totalWeight <= 0 || stages.length === 0) return null;
  const currentPos = Math.min(Math.max(p.stageIndex - 1, 0), stages.length - 1);
  let acc = 0;
  for (let i = 0; i < currentPos; i++) acc += STAGE_WEIGHTS[stages[i]];
  const current = stages[currentPos];
  if (
    // synthesizing (văn bản) cũng nội suy theo subDone/subTotal như
    // splitting/translating: server báo số câu đã đọc / tổng số câu.
    (current === 'splitting' || current === 'translating' || current === 'synthesizing') &&
    p.subDone != null &&
    p.subTotal != null &&
    p.subTotal > 0
  ) {
    acc += STAGE_WEIGHTS[current] * Math.min(p.subDone / p.subTotal, 1);
  }
  return { elapsedWeight: acc, totalWeight };
}

/**
 * % tổng ước lượng từ tiến độ server báo. Trần 99%: chỉ rời trang khi
 * job thật sự completed, không hiện 100% sớm.
 */
export function computePercent(p: JobProgress, mode?: InputMode): number {
  const w = weightedProgress(p, mode);
  if (!w) return 0;
  return Math.min(99, Math.round((w.elapsedWeight / w.totalWeight) * 100));
}

/**
 * P2-10: ước lượng giây còn lại, suy từ giai đoạn hiện tại + thời gian
 * đã chờ — KHÔNG thay cơ chế % trung thực, chỉ bổ sung con số định
 * hướng bên cạnh:
 * - Phần còn lại điển hình = tổng trọng số − trọng số đã qua (trọng số
 *   chính là thời lượng điển hình từng giai đoạn đo từ production).
 * - Nếu job đang chạy chậm hơn điển hình (đã chờ lâu hơn nhiều so với
 *   phần việc điển hình đã qua — mạng chậm, video dài), phóng to phần
 *   còn lại theo đúng tỉ lệ đó, tối đa 3 lần. Không bao giờ thu nhỏ:
 *   ước lượng thà dư còn hơn hứa sớm.
 * - Chưa qua xong ít nhất một giai đoạn (stageIndex < 2) thì chưa có
 *   mốc nào để suy — trả null để UI không hiện, tránh bịa số.
 */
function estimateRemainingSeconds(
  p: JobProgress,
  elapsedSeconds: number,
  // Mode đã nộp — truyền xuống weightedProgress để job văn bản dùng
  // đúng hệ trọng số của DOC_STAGE_LIST (xem weightedProgress).
  mode?: InputMode,
): number | null {
  if (p.stageIndex == null || p.stageIndex < 2) return null;
  const w = weightedProgress(p, mode);
  if (!w) return null;
  const typicalRemaining = w.totalWeight - w.elapsedWeight;
  if (typicalRemaining <= 0) return 0;
  const slowFactor =
    w.elapsedWeight > 0 && elapsedSeconds > 0
      ? Math.min(3, Math.max(1, elapsedSeconds / w.elapsedWeight))
      : 1;
  return typicalRemaining * slowFactor;
}

/**
 * P2-10: diễn đạt ước lượng dạng KHOẢNG, không bao giờ là một con số
 * chính xác giả: khoảng = [0,7×, 1,5×] giá trị suy ra, làm tròn theo
 * bậc phút. Phần còn lại rất nhỏ thì nói "sắp xong" thay vì đếm giây.
 */
function formatRemainingEstimate(remainingSeconds: number): string {
  if (remainingSeconds <= 20) return 'sắp xong';
  const low = remainingSeconds * 0.7;
  const high = remainingSeconds * 1.5;
  if (high <= 60) return 'còn chưa đầy 1 phút';
  const lowMin = Math.max(1, Math.floor(low / 60));
  const highMin = Math.max(lowMin + 1, Math.ceil(high / 60));
  return `còn khoảng ${lowMin}–${highMin} phút`;
}

/**
 * P2-11: trường Tiêu đề dùng chung cho cả hai mode tạo bài. Trước đây
 * hai bản markup song sinh (mode tệp và mode URL) đã lệch nhau; nay một
 * component duy nhất — hai mode chỉ khác id, placeholder và hint.
 * `hint` chỉ hiện khi không có lỗi (lỗi luôn được ưu tiên chỗ hiển thị).
 */
function TitleField({
  id,
  value,
  error,
  placeholder,
  hint,
  onChange,
}: {
  id: string;
  value: string;
  error?: string;
  placeholder: string;
  hint?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-300 mb-2">
        Tiêu đề
      </label>
      <input
        id={id}
        type="text"
        value={value}
        // C-04 (Đợt C): ô một dòng cắt mất phần cuối của tiêu đề dài
        // (nhất là tiêu đề tự điền từ link) — title đầy đủ để di chuột
        // xem được toàn bộ mà không đổi bản chất ô nhập một dòng.
        title={value ? value : undefined}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full px-4 py-3 rounded-xl bg-[var(--surface-raised)] border text-white placeholder-gray-500
          focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)] transition-all
          ${error ? 'border-red-500/50' : 'border-white/10 hover:border-white/20'}`}
      />
      {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): hint dưới ô nhập là nội dung hướng
          dẫn người dùng đọc — nâng từ gray-500 lên sàn --text-muted */}
      {error ? (
        <p className="mt-1.5 text-xs text-red-400">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-[var(--text-muted)]">{hint}</p>
      ) : null}
    </div>
  );
}

export default function CreatePage() {
  const navigate = useNavigate();
  // Nhánh khách (đợt TRẢI NGHIỆM KHÁCH): không tài khoản → danh
  // tính khách ẩn danh quyết định trạng thái "đã dùng bài free";
  // người đăng nhập không qua hook này (hook tự tắt khi có account)
  // và hành vi giữ nguyên trạng.
  const account = useAuthStore((s) => s.account);
  const { session: guestSession } = useGuestSession();
  const { openAuthPrompt } = useAuthPrompt();
  const guestUsedFreeArticle = !account && guestSession?.hasArticle === true;
  // Thông điệp inline khi server từ chối tạo bài vì giới hạn khách
  // — hiện ngay trên trang cùng hộp thoại, không dùng màn hình lỗi.
  const [guestLimitMessage, setGuestLimitMessage] = useState('');

  const [pageState, setPageState] = useState<PageState>('form');
  const [inputMode, setInputMode] = useState<InputMode>('file');
  const [title, setTitle] = useState('');
  // P2-11: true khi tiêu đề hiện tại do HỆ THỐNG tự điền từ metadata URL
  // (không phải người dùng gõ/sửa). Dùng để: hiện hint ở mode URL, và
  // chặn tiêu đề tự điền lặng lẽ chảy sang mode tệp khi chuyển tab.
  const [titleFromUrl, setTitleFromUrl] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  // Mode văn bản: tệp văn bản đã chọn — state RIÊNG khỏi `file` của
  // mode media để hai mode không bao giờ lẫn tệp của nhau khi chuyển tab.
  const [docFile, setDocFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<{ title?: string; file?: string }>({});
  const [errorMessage, setErrorMessage] = useState('');
  // true khi màn hình lỗi là do poll mất kết nối quá ngưỡng: job có thể vẫn
  // đang chạy phía server nên màn hình lỗi cần thêm lối "Đi tới thư viện"
  // thay vì chỉ "quay lại sửa rồi tạo lại" (nguồn cơn trùng bài — B9).
  const [errorCanCheckLibrary, setErrorCanCheckLibrary] = useState(false);
  // true trong lúc vòng poll đang dính chuỗi lỗi TẠM THỜI (mất mạng /
  // HTTP 5xx) nhưng chưa tới ngưỡng bỏ cuộc: màn hình processing hiện
  // ghi chú "đang tự kết nối lại" trung thực thay vì im lặng quay tiếp.
  const [pollReconnecting, setPollReconnecting] = useState(false);
  const [jobId, setJobId] = useState('');
  // Tiến độ job do server báo qua poll (null = chưa nhận được response
  // tiến độ đầu tiên) + số giây đã chờ hiển thị cạnh thanh %.
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [elapsed, setElapsed] = useState(0);
  // Da-4 chặng 6: bài mới nhất của người dùng cho thẻ "Bài bạn
  // vừa tạo" dưới biểu mẫu (fail-soft: null = ẩn thẻ). Nạp
  // một lần khi mở trang — trang này mount mới mỗi lần ghé, và khi
  // một job chạy xong trang điều hướng đi nơi khác nên không cần
  // nạp lại trong phiên.
  const [latestArticle, setLatestArticle] = useState<LatestOwnArticle | null>(null);
  useEffect(() => {
    let cancelled = false;
    void getLatestOwnArticle().then((article) => {
      if (!cancelled) setLatestArticle(article);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [isDragOver, setIsDragOver] = useState(false);
  // Trạng thái kéo-thả riêng của dropzone văn bản (không dùng chung
  // isDragOver với dropzone media — hai vùng thả không hiện cùng lúc
  // nhưng giữ riêng cho rõ ràng và tránh nhấp nháy chéo khi chuyển tab).
  const [isDocDragOver, setIsDocDragOver] = useState(false);
  const [uploadLabel, setUploadLabel] = useState('Đang tải lên...');
  // P1-1: tiến độ tải tệp lên do XHR báo (null = chưa có sự kiện progress
  // đầu tiên / không ở trạng thái uploading của file mode).
  const [uploadProgress, setUploadProgress] = useState<{ loaded: number; total: number } | null>(null);

  // URL mode state
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState('');
  const [isFetchingInfo, setIsFetchingInfo] = useState(false);
  const [urlMetadata, setUrlMetadata] = useState<{
    title: string;
    duration: number;
    thumbnail: string | null;
  } | null>(null);

  // Server trả 403 GUEST_FREE_ARTICLE_LIMIT: đưa UI về form, hiện
  // thông điệp inline và mở hộp thoại mời đăng nhập — đây là giới
  // hạn theo thiết kế cho khách, không phải lỗi hệ thống.
  const handleGuestFreeLimit = useCallback(
    (serverMessage?: string) => {
      setGuestLimitMessage(
        serverMessage ||
          'Bạn đã dùng bài miễn phí dành cho khách. Đăng nhập hoặc đăng ký để tạo thêm bài không giới hạn.',
      );
      setPageState('form');
      openAuthPrompt('free-article-limit');
    },
    [openAuthPrompt],
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const docFileInputRef = useRef<HTMLInputElement>(null);
  // Mode của job VỪA NỘP THÀNH CÔNG (ghi ngay trước startPolling):
  // trạng thái processing phải biết job thuộc mode nào để chọn danh
  // sách stage (văn bản ≠ media), văn giải thích, trần chờ poll và
  // cách tính % — inputMode hiện tại không đáng tin ở thời điểm đó
  // vì poll chạy bất đồng bộ, dài hơn vòng đời của tab đang chọn.
  const submittedModeRef = useRef<InputMode>('file');
  // P1-1: XHR đang bay của lượt upload hiện tại — nút Huỷ abort qua ref này.
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval>>();
  const pollingStartRef = useRef<number>(0);
  // FE-13 guards: which job the active poller belongs to, consecutive poll
  // failures, double-submit lock, and URL-info request sequencing.
  const pollingJobRef = useRef<string>('');
  const pollTickBusyRef = useRef<boolean>(false);
  const pollFailuresRef = useRef<PollFailureState>({ ...INITIAL_POLL_FAILURE_STATE });
  const submittingRef = useRef<boolean>(false);
  const urlInputRef = useRef<string>('');
  const fetchInfoSeqRef = useRef<number>(0);
  const metadataForUrlRef = useRef<string>('');
  // P2-11: bản ref của inputMode để các callback bất đồng bộ (response
  // url-info về muộn) biết người dùng ĐANG ở tab nào.
  const inputModeRef = useRef<InputMode>('file');
  // P2-14 (FE): khoá idempotency của lần tạo hiện tại + dấu vân nội
  // dung nó gắn với (mode + tiêu đề + tệp/URL). Vòng đời: một lần bấm
  // tạo = một khoá; lần gửi đó thất bại (mạng/HTTP) mà người dùng thử
  // lại với nội dung CHƯA đổi → dùng lại khoá cũ để server trả job gốc;
  // nội dung đổi (tiêu đề/tệp/URL khác) hoặc đã tạo thành công → khoá mới.
  const idempotencyRef = useRef<{ key: string; fingerprint: string } | null>(null);

  const getIdempotencyKey = (fingerprint: string): string => {
    const current = idempotencyRef.current;
    if (current && current.fingerprint === fingerprint) return current.key;
    const key = newIdempotencyKey();
    idempotencyRef.current = { key, fingerprint };
    return key;
  };

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
      pollingJobRef.current = '';
      // Đang tải lên dở mà rời trang: huỷ hẳn request thay vì để nó chạy
      // ngầm rồi resolve vào component đã unmount.
      xhrRef.current?.abort();
      xhrRef.current = null;
    };
  }, []);

  // Đồng hồ "Đã chờ M:SS": tick 1s/lần chỉ khi đang ở màn hình processing,
  // tính từ mốc pollingStartRef (gán lúc bắt đầu poll); rời state là dọn.
  useEffect(() => {
    if (pageState !== 'processing') return;
    const update = () =>
      setElapsed(Math.max(0, Math.floor((Date.now() - pollingStartRef.current) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [pageState]);

  // Chuyển tab: chỉ dọn lỗi hiển thị — KHÔNG xoá dữ kiện đã nhập/lấy
  // được (P2-11):
  // - Metadata URL đã lấy được GIỮ NGUYÊN qua lại giữa hai tab; nó chỉ
  //   mất hiệu lực khi URL thật sự thay đổi (xem onChange của ô URL).
  //   Một request lấy thông tin đang bay cũng không bị huỷ: response về
  //   vẫn áp cho URL của nó (guard FE-13), spinner tự tắt ở finally.
  // - Tiêu đề TỰ ĐIỀN từ metadata URL không được lặng lẽ chảy sang mode
  //   tệp: chuyển sang tệp thì xoá tiêu đề tự điền (người dùng tự đặt
  //   cho tệp của mình); quay lại tab URL mà ô tiêu đề đang trống thì
  //   điền lại từ metadata còn giữ. Tiêu đề do người dùng tự gõ/sửa thì
  //   giữ nguyên ở cả hai mode — đó là chữ của họ, không phải rò rỉ.
  const handleModeSwitch = (mode: InputMode) => {
    inputModeRef.current = mode;
    setInputMode(mode);
    setErrors({});
    setUrlError('');
    if (mode !== 'url') {
      // Cả file lẫn document: tiêu đề tự điền từ URL không chảy sang
      // hai mode này (người dùng tự đặt tiêu đề cho tệp của mình).
      if (titleFromUrl) {
        setTitle('');
        setTitleFromUrl(false);
      }
    } else if (
      urlMetadata &&
      metadataForUrlRef.current === urlInput.trim() &&
      title.trim() === ''
    ) {
      setTitle(urlMetadata.title);
      setTitleFromUrl(true);
    }
  };

  // Người dùng gõ/sửa tiêu đề: từ đây tiêu đề là của họ (không còn là
  // bản tự điền từ URL nữa) và lỗi tiêu đề cũ được dọn.
  const handleTitleChange = (value: string) => {
    setTitle(value);
    setTitleFromUrl(false);
    setErrors((prev) => ({ ...prev, title: undefined }));
  };

  // Validate file extension
  const isValidFileType = (f: File): boolean => {
    const ext = f.name.split('.').pop()?.toLowerCase() || '';
    return ACCEPTED_EXTENSIONS.includes(ext);
  };

  // Format file size
  const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  // Handle file selection
  const handleFileSelect = useCallback((f: File) => {
    setErrors((prev) => ({ ...prev, file: undefined }));

    if (!isValidFileType(f)) {
      setErrors((prev) => ({
        ...prev,
        file: `Định dạng tệp không được hỗ trợ. Hệ thống chỉ nhận các định dạng: ${ACCEPTED_EXTENSIONS.join(', ')}`,
      }));
      return;
    }
    if (f.size > MAX_FILE_SIZE) {
      setErrors((prev) => ({ ...prev, file: 'Dung lượng tệp phải dưới 500 MB' }));
      return;
    }

    setFile(f);
  }, []);

  // Drag & drop handlers
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) handleFileSelect(droppedFile);
  }, [handleFileSelect]);

  // Remove selected file
  const handleRemoveFile = useCallback(() => {
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  // P1-2: dropzone là div gắn click — bổ sung đường bàn phím để nó vận
  // hành như một nút bấm thật: Enter/Space mở hộp chọn tệp.
  const handleDropzoneKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault(); // Space cuộn trang nếu không chặn
      fileInputRef.current?.click();
    }
  }, []);

  // ── Mode văn bản: chọn/kéo-thả tệp văn bản (cùng khuôn dropzone
  // media ở trên, state riêng — hành vi mode file giữ nguyên vẹn) ──
  const isValidDocFileType = (f: File): boolean => {
    const ext = f.name.split('.').pop()?.toLowerCase() || '';
    return DOC_ACCEPTED_EXTENSIONS.includes(ext);
  };

  const handleDocFileSelect = useCallback((f: File) => {
    setErrors((prev) => ({ ...prev, file: undefined }));

    if (!isValidDocFileType(f)) {
      setErrors((prev) => ({
        ...prev,
        file: `Định dạng tệp không được hỗ trợ. Hệ thống chỉ nhận tệp văn bản: ${DOC_ACCEPTED_EXTENSIONS.join(', ')}`,
      }));
      return;
    }
    if (f.size > DOC_MAX_FILE_SIZE) {
      setErrors((prev) => ({ ...prev, file: 'Dung lượng tệp văn bản phải dưới 10 MB' }));
      return;
    }

    setDocFile(f);
  }, []);

  const handleDocDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDocDragOver(true);
  }, []);

  const handleDocDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDocDragOver(false);
  }, []);

  const handleDocDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDocDragOver(false);
      const droppedFile = e.dataTransfer.files[0];
      if (droppedFile) handleDocFileSelect(droppedFile);
    },
    [handleDocFileSelect],
  );

  const handleRemoveDocFile = useCallback(() => {
    setDocFile(null);
    if (docFileInputRef.current) docFileInputRef.current.value = '';
  }, []);

  const handleDocDropzoneKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      docFileInputRef.current?.click();
    }
  }, []);

  // P1-1: huỷ tải lên giữa chừng — abort XHR (promise phía submit tự bỏ
  // qua nhờ UploadAbortedError, không bật màn hình lỗi) và đưa UI về
  // trạng thái chỉnh sửa sạch, giữ nguyên tiêu đề + tệp đã chọn để người
  // dùng thử lại ngay nếu muốn.
  const handleCancelUpload = useCallback(() => {
    xhrRef.current?.abort();
    submittingRef.current = false;
    setUploadProgress(null);
    setPageState('form');
  }, []);

  // Validate form (file mode)
  const validate = (): boolean => {
    const newErrors: { title?: string; file?: string } = {};

    const trimmedTitle = title.trim();
    if (!trimmedTitle || trimmedTitle.length < 3) {
      newErrors.title = 'Tiêu đề phải có ít nhất 3 ký tự';
    }

    if (!file) {
      newErrors.file = 'Vui lòng chọn một tệp';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // Validate form (document mode) — cùng khuôn validate() của file
  // mode, chỉ khác tệp nguồn là docFile và thông điệp chọn tệp văn bản.
  const validateDocument = (): boolean => {
    const newErrors: { title?: string; file?: string } = {};

    const trimmedTitle = title.trim();
    if (!trimmedTitle || trimmedTitle.length < 3) {
      newErrors.title = 'Tiêu đề phải có ít nhất 3 ký tự';
    }

    if (!docFile) {
      newErrors.file = 'Vui lòng chọn một tệp văn bản';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const stopPolling = useCallback(() => {
    if (pollingRef.current) clearInterval(pollingRef.current);
    pollingRef.current = undefined;
    pollingJobRef.current = '';
  }, []);

  // Start polling for job status.
  // FE-13: always stop the previous poller first (no stacked pollers after a
  // double submit), poll once immediately instead of waiting 3s, and let a
  // streak of poll errors pass before giving up — a single transient failure
  // must not kill a job that is still running. Ngưỡng theo NHÓM lỗi
  // (utils/jobPoll.ts): lỗi tạm thời (mất mạng, HTTP 5xx — server bận
  // hoặc khởi động lại) chịu ~90 giây; HTTP 4xx bỏ cuộc sau 3 lần.
  const startPolling = useCallback((id: string) => {
    stopPolling();
    pollingJobRef.current = id;
    pollingStartRef.current = Date.now();
    pollFailuresRef.current = { ...INITIAL_POLL_FAILURE_STATE };
    // Job mới: xoá tiến độ của job trước, đồng hồ chờ tính lại từ đầu.
    setProgress(null);
    setElapsed(0);
    setErrorCanCheckLibrary(false);
    setPollReconnecting(false);

    const tick = async () => {
      // A newer poller (or unmount/retry) replaced this one — stay silent.
      if (pollingJobRef.current !== id) return;
      // Never overlap two status requests for the same job.
      if (pollTickBusyRef.current) return;
      pollTickBusyRef.current = true;
      try {

      // Trần chờ poll: 10 phút cho job media; job VĂN BẢN nâng lên
      // 20 phút — tổng hợp giọng đọc Fish ~9,5 giây/câu, chạy song
      // song 5 câu, trần 200 câu ≈ 6–7 phút, cộng dịch + lắp ráp +
      // biên an toàn cho máy chủ bận (message timeout giữ nguyên).
      const pollTimeoutMs =
        submittedModeRef.current === 'document' ? 20 * 60 * 1000 : 10 * 60 * 1000;
      if (Date.now() - pollingStartRef.current > pollTimeoutMs) {
        stopPolling();
        setErrorMessage('Xử lý quá thời gian chờ. Vui lòng thử lại.');
        setPageState('error');
        return;
      }

      try {
        const res = await fetch(`/api/practice/job/${encodeURIComponent(id)}`, {
          credentials: 'include',
        });
        // Giữ lại status trong lỗi (JobPollHttpError) để nhánh catch
        // phân loại được tạm thời (5xx) vs cố định (4xx); message vẫn
        // là văn tiếng Việt của server qua readErrorMessage như cũ.
        if (!res.ok) {
          throw new JobPollHttpError(
            res.status,
            await readErrorMessage(res, 'Không kiểm tra được trạng thái xử lý'),
          );
        }

        const data = await res.json();
        // Poll thành công: đặt lại cả hai bộ đếm lỗi + tắt ghi chú
        // "đang kết nối lại" nếu đang hiện.
        pollFailuresRef.current = { ...INITIAL_POLL_FAILURE_STATE };
        setPollReconnecting(false);

        if (data.status === 'processing') {
          // Lưu tiến độ server báo để vẽ stepper + thanh % (chỉ nhận số/
          // stage hợp lệ; trường thiếu hoặc lạ thì để null, không suy đoán).
          setProgress({
            stage: asJobStage(data.stage),
            stageIndex: typeof data.stageIndex === 'number' ? data.stageIndex : null,
            stageTotal: typeof data.stageTotal === 'number' ? data.stageTotal : null,
            subDone: typeof data.subDone === 'number' ? data.subDone : null,
            subTotal: typeof data.subTotal === 'number' ? data.subTotal : null,
          });
        } else if (data.status === 'completed' && data.articleId) {
          stopPolling();
          navigate(`/practice/${data.articleId}`);
        } else if (data.status === 'failed') {
          stopPolling();
          // Job-status responses keep their own shape: { status, message }
          // Nếu server báo kèm giai đoạn cuối cùng, nêu rõ lỗi xảy ra ở
          // bước nào để người dùng (và người hỗ trợ) định vị được nguyên nhân.
          const failedStage = asJobStage(data.stage);
          const baseMessage = data.message || 'Quá trình xử lý thất bại';
          setErrorMessage(
            failedStage
              ? `${baseMessage} — xảy ra ở bước ${STAGE_LABELS[failedStage]}`
              : baseMessage,
          );
          setPageState('error');
        }
        // If 'processing', continue polling
      } catch (err) {
        const kind = classifyPollError(err);
        pollFailuresRef.current = nextPollFailureState(pollFailuresRef.current, kind);
        if (shouldGiveUpPolling(pollFailuresRef.current)) {
          stopPolling();
          if (kind === 'transient') {
            // Lỗi tạm thời (mất mạng / HTTP 5xx) kéo dài quá ~90 giây:
            // KHÔNG đồng nghĩa job đã hỏng — job chạy độc lập phía
            // server, bài vẫn sẽ xuất hiện trong thư viện. Phải nói rõ
            // điều này (tiếng Việt rõ nghĩa, mã lỗi chỉ kèm theo như
            // thông tin phụ), nếu không user tưởng bài hỏng và tạo lại
            // → trùng bài trong thư viện (B9).
            setErrorMessage(
              transientPollGiveUpMessage(err instanceof JobPollHttpError ? err.status : undefined),
            );
            setErrorCanCheckLibrary(true);
          } else {
            // HTTP 4xx: lỗi cố định, không tự khỏi — hiển thị thông
            // điệp tiếng Việt của server (qua readErrorMessage) nguyên
            // văn qua helper chung, như hành vi trước đây.
            setErrorMessage(toDisplayErrorMessage(err, 'Không kiểm tra được trạng thái xử lý'));
            setErrorCanCheckLibrary(false);
          }
          setPageState('error');
        } else if (kind === 'transient') {
          // Chưa tới ngưỡng và lỗi thuộc nhóm tự khỏi: hiện ghi chú
          // trung thực trên màn hình processing để người dùng biết
          // trang đang tự kết nối lại, thay vì im lặng quay vòng.
          setPollReconnecting(true);
        }
        // Below the limit: keep polling — the job may still be running fine.
      }
      } finally {
        pollTickBusyRef.current = false;
      }
    };

    void tick();
    pollingRef.current = setInterval(tick, 3000);
  }, [navigate, stopPolling]);

  // Fetch URL metadata.
  // FE-13 race: a response is applied ONLY if it is still the latest request
  // AND the URL in the input is still the URL it was requested for — otherwise
  // a slow response for URL A could overwrite the metadata/title of URL B.
  const handleFetchInfo = useCallback(async () => {
    const requestedUrl = urlInput.trim();
    const seq = ++fetchInfoSeqRef.current;
    const isCurrent = () =>
      seq === fetchInfoSeqRef.current && urlInputRef.current.trim() === requestedUrl;

    setUrlError('');
    setUrlMetadata(null);
    metadataForUrlRef.current = '';

    if (!requestedUrl) {
      setUrlError('Vui lòng nhập URL');
      return;
    }
    try {
      new URL(requestedUrl);
    } catch {
      setUrlError('Định dạng URL không hợp lệ');
      return;
    }

    setIsFetchingInfo(true);
    try {
      const res = await fetch(`/api/practice/url-info?url=${encodeURIComponent(requestedUrl)}`, {
        credentials: 'include',
      });
      if (!isCurrent()) return; // stale response — a newer URL/request owns the UI now
      if (!res.ok) {
        setUrlError(await readUrlInfoErrorMessage(res, 'Không lấy được thông tin từ URL'));
        return;
      }
      const data = await res.json();
      if (!isCurrent()) return;
      metadataForUrlRef.current = requestedUrl;
      setUrlMetadata(data);
      // Tự điền tiêu đề CHỈ khi người dùng đang ở tab URL (P2-11): nếu
      // họ đã chuyển sang tab tệp trong lúc chờ, tiêu đề của video
      // không được chảy sang ô tiêu đề của tệp. Metadata vẫn được giữ —
      // quay lại tab URL, handleModeSwitch sẽ điền lại từ metadata này.
      if (inputModeRef.current === 'url') {
        setTitle(data.title); // auto-fill title field
        setTitleFromUrl(true);
      }
    } catch {
      if (isCurrent()) setUrlError('Lỗi mạng. Vui lòng thử lại.');
    } finally {
      // Only the latest request may clear the spinner; a stale one must not
      // hide the fact that a newer fetch is still running.
      if (seq === fetchInfoSeqRef.current) setIsFetchingInfo(false);
    }
  }, [urlInput]);

  // Handle form submission.
  // FE-13: submittingRef locks re-entry, so a double click / double submit
  // cannot create two jobs with two pollers racing each other.
  const handleSubmit = useCallback(async () => {
    if (submittingRef.current) return;

    if (inputMode === 'file') {
      // ── File upload: XMLHttpRequest để có tiến độ % + huỷ (P1-1) ──
      if (!validate()) return;

      submittingRef.current = true;
      setUploadLabel('Đang tải lên...');
      setUploadProgress(null);
      setPageState('uploading');

      try {
        const formData = new FormData();
        formData.append('title', title.trim());
        formData.append('file', file!);

        // P2-14 (FE): khoá idempotency gắn với đúng nội dung lần tạo
        // này (tiêu đề + danh tính tệp). validate() ở trên đã bảo đảm
        // file tồn tại.
        const idempotencyKey = getIdempotencyKey(
          `file|${title.trim()}|${file!.name}|${file!.size}|${file!.lastModified}`,
        );

        const id = await uploadFileWithProgress(
          formData,
          idempotencyKey,
          (loaded, total) => setUploadProgress({ loaded, total }),
          (xhr, source) => {
            if (xhr) {
              xhrRef.current = xhr;
            } else if (xhrRef.current === source) {
              // Chỉ lượt sở hữu ref hiện tại mới được null hoá nó.
              xhrRef.current = null;
            }
          },
        );
        // Đã tạo thành công: khoá này hết nhiệm vụ — lần tạo sau (kể cả
        // cùng nội dung) phải là một job mới với khoá mới.
        idempotencyRef.current = null;
        submittedModeRef.current = 'file';
        setJobId(id);
        setPageState('processing');
        startPolling(id);
      } catch (err) {
        // Người dùng bấm Huỷ: handleCancelUpload đã đưa UI về form — bỏ
        // qua lặng lẽ, không bật màn hình lỗi chồng lên trạng thái sửa.
        if (err instanceof UploadAbortedError) return;
        // Khách tạo bài thứ 2: server 403 kèm code riêng — mở hộp
        // thoại + thông điệp inline thay cho màn hình lỗi chung.
        if ((err as { code?: string })?.code === GUEST_FREE_LIMIT_CODE) {
          handleGuestFreeLimit(err instanceof Error ? err.message : undefined);
          return;
        }
        setErrorMessage(toDisplayErrorMessage(err, 'Tải lên thất bại'));
        setPageState('error');
      } finally {
        submittingRef.current = false;
        setUploadProgress(null);
      }
    } else if (inputMode === 'document') {
      // ── Document mode: XHR như file mode, endpoint riêng
      // /api/practice/upload-document (hợp đồng TTS đã chốt) ──
      if (!validateDocument()) return;

      submittingRef.current = true;
      setUploadLabel('Đang tải lên...');
      setUploadProgress(null);
      setPageState('uploading');

      try {
        const formData = new FormData();
        formData.append('title', title.trim());
        formData.append('file', docFile!);

        const idempotencyKey = getIdempotencyKey(
          `document|${title.trim()}|${docFile!.name}|${docFile!.size}|${docFile!.lastModified}`,
        );

        const id = await uploadFileWithProgress(
          formData,
          idempotencyKey,
          (loaded, total) => setUploadProgress({ loaded, total }),
          (xhr, source) => {
            if (xhr) {
              xhrRef.current = xhr;
            } else if (xhrRef.current === source) {
              xhrRef.current = null;
            }
          },
          '/api/practice/upload-document',
        );
        idempotencyRef.current = null;
        // Ghi mode đã nộp TRƯỚC startPolling để poll + trạng thái
        // processing dùng đúng hệ stage văn bản và trần chờ 20 phút.
        submittedModeRef.current = 'document';
        setJobId(id);
        setPageState('processing');
        startPolling(id);
      } catch (err) {
        if (err instanceof UploadAbortedError) return;
        if ((err as { code?: string })?.code === GUEST_FREE_LIMIT_CODE) {
          handleGuestFreeLimit(err instanceof Error ? err.message : undefined);
          return;
        }
        setErrorMessage(toDisplayErrorMessage(err, 'Tải lên thất bại'));
        setPageState('error');
      } finally {
        submittingRef.current = false;
        setUploadProgress(null);
      }
    } else {
      // ── URL mode ──
      if (!urlMetadata) {
        setUrlError('Vui lòng lấy thông tin URL trước');
        return;
      }
      // The fetched metadata must belong to the URL currently in the input —
      // never submit URL B with URL A's title/metadata (FE-13).
      if (metadataForUrlRef.current !== urlInput.trim()) {
        setUrlMetadata(null);
        metadataForUrlRef.current = '';
        setUrlError('URL đã thay đổi. Vui lòng lấy lại thông tin cho URL hiện tại.');
        return;
      }
      if (!title.trim() || title.trim().length < 3) {
        setErrors({ title: 'Tiêu đề phải có ít nhất 3 ký tự' });
        return;
      }

      submittingRef.current = true;
      setUploadLabel('Đang tải xuống...');
      setPageState('uploading');

      try {
        // P2-14 (FE): khoá idempotency gắn với đúng nội dung lần tạo
        // này (URL + tiêu đề) — cùng vòng đời như nhánh tệp.
        const idempotencyKey = getIdempotencyKey(
          `url|${urlInput.trim()}|${title.trim()}`,
        );
        const res = await fetch('/api/practice/upload-url', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify({ url: urlInput.trim(), title: title.trim() }),
        });
        if (!res.ok) {
          // Đọc body MỘT lần để lấy cả code lẫn message: khách tạo
          // bài thứ 2 → 403 GUEST_FREE_ARTICLE_LIMIT, xử lý riêng
          // bằng hộp thoại + thông điệp inline (không qua màn lỗi).
          const errorData = await res.json().catch(() => null);
          if (errorData?.error?.code === GUEST_FREE_LIMIT_CODE) {
            handleGuestFreeLimit(errorData?.error?.message);
            return;
          }
          throw new Error(
            errorData?.error?.message || errorData?.message || `Tải lên thất bại (${res.status})`,
          );
        }
        const { jobId: id } = await res.json();
        // Đã tạo thành công: khoá hết nhiệm vụ, lần tạo sau dùng khoá mới.
        idempotencyRef.current = null;
        submittedModeRef.current = 'url';
        setJobId(id);
        setPageState('processing');
        startPolling(id);
      } catch (err) {
        setErrorMessage(toDisplayErrorMessage(err, 'Tải lên thất bại'));
        setPageState('error');
      } finally {
        submittingRef.current = false;
      }
    }
  }, [inputMode, title, file, docFile, urlInput, urlMetadata, startPolling, handleGuestFreeLimit]);

  // Reset to form state
  const handleRetry = useCallback(() => {
    stopPolling();
    submittingRef.current = false;
    setPageState('form');
    setErrorMessage('');
    setErrorCanCheckLibrary(false);
    setJobId('');
    setProgress(null);
    setElapsed(0);
  }, [stopPolling]);

  // Giá trị suy ra cho block processing: % tổng + danh sách giai đoạn hiển
  // thị (chỉ tính khi đã có dữ liệu tiến độ thật từ server).
  // % + ước lượng tính theo MODE ĐÃ NỘP (submittedModeRef): job văn
  // bản dùng hệ stage/trọng số riêng, không dùng stageListForTotal.
  const percent = progress ? computePercent(progress, submittedModeRef.current) : 0;
  // P2-10: ước lượng thời gian còn lại (giây) suy từ giai đoạn hiện tại
  // + thời gian đã chờ; null = chưa qua xong giai đoạn nào nên chưa có
  // cơ sở ước lượng — UI không hiện gì thay vì bịa số.
  const remainingSeconds = progress
    ? estimateRemainingSeconds(progress, elapsed, submittedModeRef.current)
    : null;
  // P1-1: % tải lên từ sự kiện progress của XHR (total = dung lượng toàn
  // bộ request; chưa có sự kiện đầu tiên thì 0%).
  const uploadPercent =
    uploadProgress && uploadProgress.total > 0
      ? Math.min(100, Math.round((uploadProgress.loaded / uploadProgress.total) * 100))
      : 0;
  // Danh sách stage ở trạng thái processing: job VĂN BẢN lấy thẳng
  // DOC_STAGE_LIST theo mode đã nộp (stageTotal=6 của nó sẽ bị
  // stageListForTotal hiểu nhầm thành 6 stage media); job media giữ
  // nguyên cách suy từ stageTotal như cũ.
  const visibleStages =
    progress?.stageTotal != null
      ? submittedModeRef.current === 'document'
        ? DOC_STAGE_LIST
        : stageListForTotal(progress.stageTotal)
      : [];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      {/* Gradient background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-white/[0.04] rounded-full blur-[128px]" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-white/[0.03] rounded-full blur-[200px]" />
      </div>

      <AppHeader title="Tạo bài mới" showBackButton />

      <div className="relative z-10 min-h-[calc(100vh-73px)] flex items-center justify-center px-4 py-12">
        {/* Đợt APP-LAYOUT 2026-10-26: ở trạng thái form và màn
            rộng, khung nới lên để chia 2 cột (biểu mẫu + cột phụ
            thông tin sẵn có của trang); các trạng thái đang
            tải/xử lý/lỗi giữ cột hẹp căn giữa như cũ. Vá nối tiếp
            cùng ngày: đợt chính ghim max-w-5xl (64rem) khiến khối
            2 cột chỉ ~1.020px, hẹp hơn khung chung ~215px — nay
            dùng thẳng token --container-wide (80rem) như mọi
            trang khác; cột phụ 300px và gap giữ nguyên.
            Dàn lại 2026-10-27 (user 21:34): BỎ cột phụ 300px —
            trạng thái form thành MỘT cột theo bề ngang
            --container-wide: biểu mẫu trên cùng, dưới là hàng 2
            thẻ thông tin cạnh nhau, cuối là thẻ "Bài bạn vừa tạo"
            trải ngang (xem các khối dưới). Token không đổi. */}
        <div className={pageState === 'form' ? 'w-full max-w-lg lg:max-w-[var(--container-wide)]' : 'w-full max-w-lg'}>

          {/* ─── Khách đã dùng bài free (đợt TRẢI NGHIỆM KHÁCH) ───
              Thay cho form: dẫn về bài free đang có + lối tạo tiếp
              qua hộp thoại giới hạn. Người đăng nhập không bao giờ
              thấy trạng thái này (guestUsedFreeArticle chỉ đúng khi
              không có account và session khách báo hasArticle). */}
          {pageState === 'form' && guestUsedFreeArticle && (
            <div className="animate-fadeIn text-center">
              <div className="mx-auto mb-6 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-2xl" aria-hidden="true">
                🎧
              </div>
              <h2 className="text-xl font-semibold text-white mb-2">Bạn đã dùng bài miễn phí</h2>
              <p className="mx-auto max-w-md text-sm leading-6 text-gray-400">
                Mỗi khách được tạo 1 bài miễn phí — bài của bạn đã sẵn sàng để luyện.
                Muốn tạo thêm bài, hãy đăng nhập hoặc đăng ký (bài free và tiến độ sẽ tự
                nhận về tài khoản của bạn).
              </p>
              {guestLimitMessage && (
                <p role="alert" className="mx-auto mt-4 max-w-md rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                  {guestLimitMessage}
                </p>
              )}
              <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
                {guestSession?.articleId && (
                  <Link
                    to={`/practice/${guestSession.articleId}`}
                    className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-6 py-3 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
                  >
                    Đi tới bài miễn phí của bạn
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => openAuthPrompt('free-article-limit')}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/[0.03] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/[0.08] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  Tạo thêm bài
                </button>
              </div>
            </div>
          )}

          {/* ─── Form State ─── */}
          {pageState === 'form' && !guestUsedFreeArticle && (
            <div className="animate-fadeIn">
              <div className="min-w-0">
              {guestLimitMessage && (
                <p role="alert" className="mb-6 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm leading-6 text-amber-200">
                  {guestLimitMessage}
                </p>
              )}
              <div className="text-center mb-8 lg:text-left">
                {/* Không h1 ở đây: AppHeader đã là thanh tiêu đề duy nhất
                    của trang ("Tạo bài mới", khớp nhãn Sidebar) — chỉ giữ
                    phụ đề mang thông tin riêng về hai cách tạo bài. */}
                <p className="text-gray-400 text-sm">
                  Tạo bài luyện gõ từ tệp âm thanh/video tải lên, từ liên kết
                  video (YouTube, TikTok, Facebook...), hoặc từ tệp văn bản
                  được đọc bằng giọng đọc AI
                </p>
              </div>

              {/* Tab switcher */}
              <div className="flex flex-wrap gap-1 p-1 bg-white/5 rounded-xl mb-6">
                <button
                  onClick={() => handleModeSwitch('file')}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-all duration-200
                    focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                    inputMode === 'file'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Tải tệp lên
                </button>
                <button
                  onClick={() => handleModeSwitch('url')}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-all duration-200
                    focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                    inputMode === 'url'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Từ URL
                </button>
                <button
                  onClick={() => handleModeSwitch('document')}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-all duration-200
                    focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                    inputMode === 'document'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Từ văn bản
                </button>
              </div>

              <div className="space-y-6">

                {/* ── File Mode ── */}
                {inputMode === 'file' && (
                  <>
                    {/* Title field — component chung P2-11 */}
                    <TitleField
                      id="title"
                      value={title}
                      error={errors.title}
                      placeholder="Ví dụ: CNN 10 — Tin tức hằng ngày"
                      onChange={handleTitleChange}
                    />

                    {/* File field */}
                    <div>
                      <label htmlFor="create-file-input" className="block text-sm font-medium text-gray-300 mb-2">
                        Tệp nguồn
                      </label>

                      {!file ? (
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label={`Chọn tệp âm thanh hoặc video để tải lên. Định dạng được chấp nhận: ${ACCEPTED_EXTENSIONS.join(', ')}. Dung lượng tối đa 500 MB, thời lượng tối đa 90 phút.`}
                          onDragOver={handleDragOver}
                          onDragLeave={handleDragLeave}
                          onDrop={handleDrop}
                          onClick={() => fileInputRef.current?.click()}
                          onKeyDown={handleDropzoneKeyDown}
                          className={`flex flex-col items-center justify-center px-6 py-10 rounded-xl border-2 border-dashed
                            cursor-pointer transition-all duration-200
                            focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:border-[var(--accent)]
                            ${isDragOver
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                              : errors.file
                                ? 'border-red-500/50 bg-[var(--surface-raised)]'
                                : 'border-white/10 bg-[var(--surface-raised)] hover:border-white/20 hover:bg-[var(--surface-raised)]/80'
                            }`}
                        >
                          <div className="w-12 h-12 rounded-full bg-[var(--accent-soft)] flex items-center justify-center mb-3">
                            <svg className="w-6 h-6 text-[var(--accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                            </svg>
                          </div>
                          <p className="text-sm text-gray-300 mb-1">
                            Thả tệp vào đây hoặc <span className="text-[var(--accent)] underline">bấm để chọn tệp</span>
                          </p>
                          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): ghi chú định dạng/giới
                              hạn và dung lượng tệp đã chọn là nội dung đọc
                              thật — nâng từ gray-500 lên sàn --text-muted */}
                          <p className="text-xs text-[var(--text-muted)]">
                            Định dạng được chấp nhận: {ACCEPTED_EXTENSIONS.join(', ')}
                          </p>
                          <p className="text-xs text-[var(--text-muted)] mt-0.5">
                            Dung lượng tối đa: 500 MB · Thời lượng tối đa: 90 phút
                          </p>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--surface-raised)] border border-white/10">
                          <div className="w-10 h-10 rounded-lg bg-[var(--accent-soft)] flex items-center justify-center shrink-0">
                            <svg className="w-5 h-5 text-[var(--accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                            </svg>
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-white truncate">{file.name}</p>
                            <p className="text-xs text-[var(--text-muted)]">{formatSize(file.size)}</p>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveFile();
                            }}
                            className="w-8 h-8 rounded-lg bg-white/5 hover:bg-red-500/20 flex items-center justify-center
                              text-gray-400 hover:text-red-400 transition-all shrink-0"
                            title="Xóa tệp"
                          >
                            ✕
                          </button>
                        </div>
                      )}

                      <input
                        id="create-file-input"
                        ref={fileInputRef}
                        type="file"
                        accept={ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleFileSelect(f);
                        }}
                        className="hidden"
                      />

                      {errors.file && (
                        <p className="mt-1.5 text-xs text-red-400">{errors.file}</p>
                      )}
                    </div>
                  </>
                )}

                {/* ── URL Mode ── */}
                {inputMode === 'url' && (
                  <>
                    {/* URL input */}
                    <div>
                      <label htmlFor="create-url-input" className="block text-sm font-medium text-gray-300 mb-2">
                        URL
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="create-url-input"
                          type="url"
                          value={urlInput}
                          onChange={e => {
                            urlInputRef.current = e.target.value;
                            setUrlInput(e.target.value);
                            setUrlError('');
                            // Editing the URL invalidates metadata fetched for
                            // the previous URL — it must never be submitted
                            // with the new URL (FE-13).
                            if (metadataForUrlRef.current !== e.target.value.trim()) {
                              setUrlMetadata(null);
                              metadataForUrlRef.current = '';
                            }
                          }}
                          onKeyDown={e => e.key === 'Enter' && handleFetchInfo()}
                          placeholder="Dán liên kết video (YouTube, TikTok, Facebook...) hoặc URL âm thanh trực tiếp"
                          className="flex-1 bg-[var(--surface-raised)] border border-white/10 rounded-xl px-4 py-3
                                     text-white placeholder-gray-500 text-sm
                                     focus:outline-hidden focus:border-[var(--accent)] focus:ring-1 focus:ring-[var(--ring)]
                                     hover:border-white/20 transition-all"
                        />
                        <button
                          onClick={handleFetchInfo}
                          disabled={isFetchingInfo}
                          className="px-4 py-3 bg-white/10 hover:bg-white/15 border border-white/10
                                     rounded-xl text-white text-sm font-medium transition-all duration-200
                                     disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap
                                     focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                        >
                          {isFetchingInfo ? (
                            <span className="flex items-center gap-2">
                              <span className="w-3.5 h-3.5 border-2 border-white/15 border-t-[var(--accent)] rounded-full animate-spin" />
                              Đang lấy thông tin...
                            </span>
                          ) : 'Lấy thông tin'}
                        </button>
                      </div>
                      {/* P1-3: bước lấy thông tin có thể chờ 25–90 giây
                          (timeout server) — đặt kỳ vọng ngay khi đang chờ
                          thay vì để người dùng đoán với một spinner bé. */}
                      {isFetchingInfo && (
                        <p role="status" className="text-gray-400 text-xs mt-2">
                          Đang đọc thông tin từ nền tảng nguồn — thường mất 10–40 giây
                        </p>
                      )}
                      {urlError && <p className="text-red-400 text-xs mt-1.5">{urlError}</p>}
                    </div>

                    {/* URL metadata preview */}
                    {urlMetadata && (
                      <div className="flex gap-3 p-3 bg-white/5 rounded-xl border border-white/10">
                        {urlMetadata.thumbnail && (
                          <img
                            src={urlMetadata.thumbnail}
                            alt="Ảnh thu nhỏ"
                            className="w-24 h-16 object-cover rounded-lg shrink-0"
                          />
                        )}
                        <div className="flex flex-col justify-center gap-1 min-w-0">
                          <p className="text-white text-sm font-medium truncate" title={urlMetadata.title}>{urlMetadata.title}</p>
                          {urlMetadata.duration > 0 && (
                            <p className="text-gray-400 text-xs">
                              Thời lượng: {formatDuration(urlMetadata.duration)}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Title field (appears after metadata fetched) —
                        component chung P2-11; hint nói rõ khi tiêu đề là
                        bản tự điền từ metadata để không có gì "lặng lẽ". */}
                    {urlMetadata && (
                      <TitleField
                        id="url-title"
                        value={title}
                        error={errors.title}
                        placeholder="Chỉnh sửa tiêu đề nếu cần"
                        hint={
                          titleFromUrl
                            ? 'Tiêu đề tự điền từ thông tin của liên kết — bạn có thể sửa lại.'
                            : undefined
                        }
                        onChange={handleTitleChange}
                      />
                    )}
                  </>
                )}

                {/* ── Document Mode (đợt TTS) ── */}
                {inputMode === 'document' && (
                  <>
                    <TitleField
                      id="document-title"
                      value={title}
                      error={errors.title}
                      placeholder="Ví dụ: Truyện ngắn tiếng Anh — The Gift"
                      onChange={handleTitleChange}
                    />

                    <div>
                      <label htmlFor="create-document-input" className="block text-sm font-medium text-gray-300 mb-2">
                        Tệp văn bản
                      </label>

                      {!docFile ? (
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label={`Chọn tệp văn bản để tải lên. Định dạng được chấp nhận: ${DOC_ACCEPTED_EXTENSIONS.join(', ')}. Dung lượng tối đa 10 MB.`}
                          onDragOver={handleDocDragOver}
                          onDragLeave={handleDocDragLeave}
                          onDrop={handleDocDrop}
                          onClick={() => docFileInputRef.current?.click()}
                          onKeyDown={handleDocDropzoneKeyDown}
                          className={`flex flex-col items-center justify-center px-6 py-10 rounded-xl border-2 border-dashed
                            cursor-pointer transition-all duration-200
                            focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:border-[var(--accent)]
                            ${isDocDragOver
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                              : errors.file
                                ? 'border-red-500/50 bg-[var(--surface-raised)]'
                                : 'border-white/10 bg-[var(--surface-raised)] hover:border-white/20 hover:bg-[var(--surface-raised)]/80'
                            }`}
                        >
                          <div className="w-12 h-12 rounded-full bg-[var(--accent-soft)] flex items-center justify-center mb-3">
                            <svg className="w-6 h-6 text-[var(--accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                d="M9 12h6m-6 4h6M9 8h1m4-5H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z" />
                            </svg>
                          </div>
                          <p className="text-sm text-gray-300 mb-1">
                            Thả tệp vào đây hoặc <span className="text-[var(--accent)] underline">bấm để chọn tệp</span>
                          </p>
                          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): như khối tải audio —
                              ghi chú định dạng/giới hạn và dung lượng tệp
                              nâng từ gray-500 lên sàn --text-muted */}
                          <p className="text-xs text-[var(--text-muted)]">
                            Định dạng được chấp nhận: {DOC_ACCEPTED_EXTENSIONS.join(', ')}
                          </p>
                          <p className="text-xs text-[var(--text-muted)] mt-0.5">
                            Dung lượng tối đa: 10 MB
                          </p>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--surface-raised)] border border-white/10">
                          <div className="w-10 h-10 rounded-lg bg-[var(--accent-soft)] flex items-center justify-center shrink-0">
                            <svg className="w-5 h-5 text-[var(--accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                d="M9 12h6m-6 4h6M9 8h1m4-5H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z" />
                            </svg>
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-white truncate">{docFile.name}</p>
                            <p className="text-xs text-[var(--text-muted)]">{formatSize(docFile.size)}</p>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveDocFile();
                            }}
                            className="w-8 h-8 rounded-lg bg-white/5 hover:bg-red-500/20 flex items-center justify-center
                              text-gray-400 hover:text-red-400 transition-all shrink-0
                              focus:outline-hidden focus-visible:ring-2 focus-visible:ring-red-400"
                            title="Xóa tệp"
                            aria-label="Xóa tệp văn bản đã chọn"
                          >
                            ✕
                          </button>
                        </div>
                      )}

                      <input
                        id="create-document-input"
                        ref={docFileInputRef}
                        type="file"
                        data-testid="document-file-input"
                        accept={DOC_ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleDocFileSelect(f);
                        }}
                        className="hidden"
                      />

                      {errors.file && (
                        <p className="mt-1.5 text-xs text-red-400">{errors.file}</p>
                      )}

                      {/* Mô tả trung thực: bài văn bản KHÔNG có giọng
                          người thật — audio do AI đọc, nói rõ ngay từ
                          lúc chọn tệp để người dùng đặt kỳ vọng đúng. */}
                      <p className="mt-3 text-xs leading-relaxed text-gray-400">
                        Bài sẽ được đọc bằng giọng đọc AI (text-to-speech) — phù hợp với bài đọc, truyện, tài liệu tiếng Anh.
                      </p>
                      {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): dòng tóm tắt định dạng
                          là nội dung đọc thật — nâng từ gray-500 lên sàn
                          --text-muted */}
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        Định dạng: {DOC_ACCEPTED_EXTENSIONS.join(', ')} · Dung lượng tối đa: 10 MB · Văn bản cần là tiếng Anh và có lớp chữ (PDF scan ảnh sẽ không đọc được).
                      </p>
                    </div>
                  </>
                )}

                {/* Submit button — shown for file/document mode always, for URL mode only after metadata */}
                {(inputMode === 'file' || inputMode === 'document' || urlMetadata) && (
                  <button
                    onClick={handleSubmit}
                    className={`w-full py-3 px-6 rounded-xl font-semibold
                      disabled:opacity-50 disabled:cursor-not-allowed
                      focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]
                      focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] ${primaryButtonClassName}`}
                  >
                    Tạo bài luyện tập
                  </button>
                )}
              </div>
              </div>

              {/* Hàng thẻ thông tin dưới biểu mẫu (dàn lại
                  2026-10-27, user 21:34 — trước đây là cột phụ hẹp
                  300px xếp chồng dọc): vẫn chỉ gồm thông tin ĐÃ CÓ
                  trên trang — các bước xử lý (cùng nhãn STAGE_LABELS
                  mà trạng thái processing hiển thị) và định dạng/
                  giới hạn (vốn là chữ trong vùng thả tệp); nội dung
                  giữ nguyên từng chữ, nay nằm CẠNH NHAU thành một
                  hàng 2 cột ở ≥lg (xếp chồng ở mobile), hai thẻ cân
                  chiều cao theo lưới. */}
              <section aria-label="Thông tin hỗ trợ tạo bài" className="mt-10 grid gap-4 lg:grid-cols-2">
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                    Các bước xử lý
                  </h2>
                  <ol className="mt-3 space-y-2">
                    {stageListForMode(inputMode).map((stage, i) => (
                      <li key={stage} className="flex items-start gap-2.5 text-sm text-gray-300">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/5 text-[10px] font-semibold text-gray-400">
                          {i + 1}
                        </span>
                        <span>{STAGE_LABELS[stage]}</span>
                      </li>
                    ))}
                  </ol>
                  {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): ghi chú hành vi sau khi
                      gửi là nội dung đọc thật — nâng từ gray-500 lên sàn
                      --text-muted */}
                  <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">
                    Sau khi gửi, bạn có thể rời trang — bài sẽ tự xuất hiện trong thư viện khi xử lý xong.
                  </p>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                    Định dạng &amp; giới hạn
                  </h2>
                  {inputMode === 'document' ? (
                    <ul className="mt-3 space-y-2 text-sm text-gray-300">
                      <li>Tệp văn bản: {DOC_ACCEPTED_EXTENSIONS.join(', ')}</li>
                      <li>Dung lượng tối đa: 10 MB</li>
                      <li>Âm thanh do giọng đọc AI (text-to-speech) tạo một lần và lưu vĩnh viễn cho bài</li>
                      <li>Văn bản tiếng Anh, có lớp chữ (không hỗ trợ PDF scan ảnh)</li>
                    </ul>
                  ) : (
                    <ul className="mt-3 space-y-2 text-sm text-gray-300">
                      <li>Tệp âm thanh/video: {ACCEPTED_EXTENSIONS.join(', ')}</li>
                      <li>Dung lượng tối đa: 500 MB</li>
                      <li>Thời lượng tối đa: 90 phút</li>
                      <li>Liên kết video (YouTube, TikTok, Facebook...) hoặc URL âm thanh trực tiếp</li>
                    </ul>
                  )}
                </div>
              </section>

              {/* Da-4 chặng 6 (7.3c): khối "Bài bạn vừa tạo" —
                  lấy từ danh sách bài của chính người dùng (GET
                  /api/practice qua getLatestOwnArticle, fail-soft:
                  lỗi/rỗng → ẩn khối). Đây là BÀI ĐÃ TẠO XONG mới
                  nhất, không phải trạng thái job — không có
                  endpoint liệt kê job nên không nói gì về job.
                  Dàn lại 2026-10-27 (user 21:34): thẻ trải NGANG
                  hết bề ngang dưới hàng 2 thẻ thông tin — nhãn +
                  tiêu đề (serif, clamp 2 dòng) + meta ở phía trái,
                  link "Mở bài này" ở phía phải giữa thẻ; logic
                  fail-soft giữ nguyên tuyệt đối. */}
              {latestArticle && (
                <div className="mt-4 flex flex-col gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                      Bài bạn vừa tạo
                    </h2>
                    <p className="font-serif mt-2 line-clamp-2 text-base font-semibold leading-snug text-white">
                      {latestArticle.title}
                    </p>
                    <p className="mt-1.5 text-xs text-gray-400">
                      {latestArticle.segmentCount} câu
                      {latestArticle.createdAt &&
                        ` · tạo ngày ${new Date(latestArticle.createdAt).toLocaleDateString('vi-VN', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                        })}`}
                    </p>
                  </div>
                  {/* ĐỢT 2 — RÀ SOÁT UI/UX (P4): hover liên kết nhấn dùng token --accent-bright thay hex tint sáng chép tay */}
                  <Link
                    to={`/practice/${latestArticle.id}`}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 self-start rounded-lg text-sm font-medium text-[var(--accent)] transition-colors hover:text-[var(--accent-bright)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] sm:self-center"
                  >
                    Mở bài này
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* ─── Uploading State ─── */}
          {pageState === 'uploading' && (
            <div className="animate-fadeIn text-center">
              <div className="w-12 h-12 border-2 border-[var(--accent)] border-t-transparent rounded-full animate-spin mx-auto mb-6" />
              <h2 className="text-xl font-semibold text-white mb-2">{uploadLabel}</h2>
              {inputMode === 'file' && file && (
                <p className="text-gray-400 text-sm">{file.name}</p>
              )}
              {inputMode === 'document' && docFile && (
                <p className="text-gray-400 text-sm">{docFile.name}</p>
              )}
              {inputMode === 'url' && (
                <p className="text-gray-400 text-sm truncate max-w-sm mx-auto">{urlInput}</p>
              )}
              {/* P1-1: tiến độ tải tệp thật từ XHR — % + dung lượng đã
                  tải/tổng + nút Huỷ. File mode và document mode đều tải
                  lên phía client bằng XHR nên dùng chung khối này
                  (huỷ qua handleCancelUpload dùng chung); URL mode giữ
                  hiển thị như cũ. */}
              {(inputMode === 'file' || inputMode === 'document') && (
                <div className="mt-6 max-w-sm mx-auto text-left">
                  <div className="flex items-baseline justify-between mb-2">
                    <span className="text-sm font-semibold text-white">{uploadPercent}%</span>
                    <span className="text-xs text-gray-400 tabular-nums">
                      {uploadProgress
                        ? `${formatSize(uploadProgress.loaded)} / ${formatSize(uploadProgress.total)}`
                        : 'Đang kết nối...'}
                    </span>
                  </div>
                  <div
                    className="h-2 rounded-full bg-white/10 overflow-hidden"
                    role="progressbar"
                    aria-valuenow={uploadPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Tiến độ tải tệp lên"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
                      style={{ width: `${uploadPercent}%` }}
                    />
                  </div>
                  <button
                    onClick={handleCancelUpload}
                    className="mt-5 w-full py-2.5 px-6 rounded-xl font-medium text-gray-200
                      bg-white/5 hover:bg-red-500/20 hover:text-red-300 border border-white/10
                      transition-all duration-200
                      focus:outline-hidden focus-visible:ring-2 focus-visible:ring-red-400"
                  >
                    Huỷ tải lên
                  </button>
                </div>
              )}
              {/* Khác trạng thái processing: job chưa tồn tại phía server
                  cho tới khi phần tải lên này hoàn tất, nên đóng tab lúc này
                  là mất phần đang tải — không hứa "rời đi an toàn".
                  ĐỢT 2 — RÀ SOÁT UI/UX (P5): cảnh báo này là nội dung phải
                  đọc — nâng từ gray-500 lên sàn --text-muted. */}
              <p className="text-[var(--text-muted)] text-xs mt-4">
                Bạn có thể chuyển sang trang khác trong ứng dụng, nhưng đừng đóng tab trong lúc đang tải lên — đóng tab sẽ làm mất phần tải lên này.
              </p>
            </div>
          )}

          {/* ─── Processing State ─── */}
          {pageState === 'processing' && (
            <div className="animate-fadeIn text-center">
              {/* Animated spinner */}
              <div className="relative w-16 h-16 mx-auto mb-6">
                <div className="absolute inset-0 rounded-full border-2 border-[var(--accent)]/20" />
                <div className="absolute inset-0 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin" />
                <div className="absolute inset-2 rounded-full border-2 border-white/15" />
                <div className="absolute inset-2 rounded-full border-2 border-white/50 border-t-transparent animate-spin"
                  style={{ animationDirection: 'reverse', animationDuration: '1.5s' }} />
              </div>

              <h2 className="text-xl font-semibold text-white mb-3">Đang tạo bài luyện tập...</h2>
              {/* Văn giải thích theo MODE ĐÃ NỘP: media giải thích vì
                  sao bước tải lâu; văn bản giải thích vì sao bước tổng
                  hợp giọng lâu — hai lý do khác hẳn nhau, không dùng
                  chung một đoạn văn cho cả hai (trung thực với người chờ). */}
              {submittedModeRef.current === 'document' ? (
                <p className="text-gray-400 text-sm leading-relaxed max-w-sm mx-auto">
                  Bài của bạn đang được tạo giọng đọc bằng AI: hệ thống đọc từng câu rồi ghép thành một file audio hoàn chỉnh. Bước tổng hợp giọng là bước lâu nhất (mỗi câu khoảng 10 giây, hệ thống đọc nhiều câu song song) — audio chỉ tạo MỘT LẦN và được lưu vĩnh viễn cho bài này.
                </p>
              ) : (
                <p className="text-gray-400 text-sm leading-relaxed max-w-sm mx-auto">
                  Bước tải thường là bước lâu nhất: một số nền tảng (như YouTube)
                  không cung cấp bản âm thanh riêng cho video, nên hệ thống phải
                  tải toàn bộ tệp video — thường vài chục MB — rồi mới tách tiếng
                  để xử lý tiếp; nền tảng nào cấp sẵn âm thanh thì bước này nhanh
                  hơn nhiều. Video càng dài, thời gian xử lý càng lâu.
                </p>
              )}

              {/* Đang dính chuỗi lỗi poll TẠM THỜI (server bận/khởi
                  động lại): ghi chú trung thực ngay trong vùng tiến độ
                  để người dùng không tưởng job đã chết. Poll thành
                  công trở lại thì ghi chú tự biến mất. */}
              {pollReconnecting && (
                <p
                  className="mt-6 max-w-sm mx-auto rounded-xl border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-amber-200 text-xs leading-relaxed"
                  role="status"
                  aria-live="polite"
                >
                  {POLL_RECONNECTING_NOTE}
                </p>
              )}

              {progress ? (
                <div
                  className="mt-8 text-left max-w-sm mx-auto"
                  role="status"
                  aria-live="polite"
                >
                  {/* Thanh % tổng + thời gian đã chờ */}
                  <div className="flex items-baseline justify-between mb-2">
                    <span className="text-sm font-semibold text-white">{percent}%</span>
                    {/* aria-hidden: đồng hồ tick mỗi giây — nếu để SR đọc
                        sẽ thành thông báo liên tục, che mất thay đổi bước. */}
                    <span className="text-xs text-gray-400 tabular-nums" aria-hidden="true">
                      Đã chờ {formatDuration(elapsed)}
                    </span>
                  </div>
                  <div
                    className="h-2 rounded-full bg-white/10 overflow-hidden"
                    role="progressbar"
                    aria-valuenow={percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Tiến độ tạo bài"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500"
                      style={{ width: `${percent}%` }}
                    />
                  </div>

                  {/* P2-10: ước lượng còn lại dạng khoảng, đặt cạnh cơ
                      chế % trung thực (không thay thế nó). Chỉ hiện khi
                      đã qua ít nhất một giai đoạn — xem
                      estimateRemainingSeconds. */}
                  {remainingSeconds != null && (
                    <p className="text-xs text-gray-400 mt-2">
                      Ước lượng: {formatRemainingEstimate(remainingSeconds)}
                    </p>
                  )}

                  {/* Stepper các giai đoạn theo stageIndex server báo.
                      ĐỢT 2 — RÀ SOÁT UI/UX (P5): trạng thái "todo" (vòng số
                      + nhãn giai đoạn chưa tới) GIỮ gray-500 có chủ đích —
                      đó là mã hoá trạng thái chờ tương tự disabled, nâng
                      lên --text-muted sẽ làm mờ ranh giới done/current/todo. */}
                  <ol className="mt-6 space-y-2.5">
                    {visibleStages.map((stage, i) => {
                      const idx = i + 1;
                      const currentIndex = progress.stageIndex ?? 0;
                      const state =
                        idx < currentIndex ? 'done' : idx === currentIndex ? 'current' : 'todo';
                      return (
                        <li key={stage} className="flex items-start gap-3">
                          <span
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                              state === 'done'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : state === 'current'
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'bg-white/5 text-gray-500'
                            }`}
                          >
                            {state === 'done' ? (
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                              </svg>
                            ) : state === 'current' ? (
                              <span className="w-2 h-2 rounded-full bg-[var(--accent)] animate-pulse" />
                            ) : (
                              idx
                            )}
                          </span>
                          <div className="min-w-0">
                            <p
                              className={`text-sm leading-5 ${
                                state === 'current'
                                  ? 'text-white font-medium'
                                  : state === 'done'
                                    ? 'text-gray-300'
                                    : 'text-gray-500'
                              }`}
                            >
                              {STAGE_LABELS[stage]}
                              {state === 'current' && (
                                <span className="caret-mark" aria-hidden="true" />
                              )}
                            </p>
                            {/* Tiến độ con — splitting/translating/
                                synthesizing mới có số liệu thật; các phần
                                chạy song song nên diễn đạt theo số ĐÃ
                                HOÀN THÀNH, không theo thứ tự. */}
                            {state === 'current' &&
                              progress.subDone != null &&
                              progress.subTotal != null && (
                                <p className="text-xs text-gray-400 mt-0.5">
                                  {stage === 'splitting' &&
                                    `Đã tách ${progress.subDone}/${progress.subTotal} đoạn`}
                                  {stage === 'translating' &&
                                    `Đã dịch ${progress.subDone}/${progress.subTotal} phần`}
                                  {stage === 'synthesizing' &&
                                    `Đã đọc ${progress.subDone}/${progress.subTotal} câu`}
                                </p>
                              )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ) : (
                /* Chưa nhận được response tiến độ đầu tiên — giữ trạng thái
                   chờ trung thực như cũ, không bịa số liệu. */
                <div className="flex items-center justify-center gap-1.5 mt-6">
                  <div className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" style={{ animationDelay: '0ms' }} />
                  <div className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" style={{ animationDelay: '300ms' }} />
                  <div className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" style={{ animationDelay: '600ms' }} />
                </div>
              )}

              {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): ghi chú dưới trạng thái xử lý
                  là nội dung đọc thật — nâng từ gray-500 lên --text-muted */}
              <p className="text-[var(--text-muted)] text-xs mt-6">
                Bạn có thể rời trang — bài sẽ tự xuất hiện trong thư viện khi xử lý xong.
              </p>
            </div>
          )}

          {/* ─── Error State ─── */}
          {pageState === 'error' && (
            <div className="animate-fadeIn text-center">
              <div className="w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center mx-auto mb-6">
                <svg className="w-6 h-6 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
                </svg>
              </div>

              <h2 className="text-xl font-semibold text-white mb-2">Đã xảy ra lỗi</h2>
              <p className="text-red-400 text-sm mb-6">{errorMessage}</p>

              <div className="flex flex-col items-center gap-3">
                {errorCanCheckLibrary && (
                  <button
                    onClick={() => navigate('/')}
                    className={`px-6 py-2.5 rounded-xl font-semibold ${primaryButtonClassName}`}
                  >
                    Đi tới thư viện
                  </button>
                )}
                <button
                  onClick={handleRetry}
                  className={
                    errorCanCheckLibrary
                      ? `px-6 py-2.5 rounded-xl font-medium text-gray-300
                         bg-white/5 hover:bg-white/10 border border-white/10
                         transition-all duration-200`
                      : `px-6 py-2.5 rounded-xl font-semibold ${primaryButtonClassName}`
                  }
                >
                  Quay lại chỉnh sửa
                </button>
              </div>
              {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): dòng trấn an ở màn lỗi là nội
                  dung đọc thật — nâng từ gray-500 lên --text-muted */}
              <p className="text-[var(--text-muted)] text-xs mt-4">Dữ liệu bạn đã nhập vẫn được giữ.</p>
            </div>
          )}

        </div>
      </div>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/5 py-4">
        <div className="max-w-4xl mx-auto px-6 text-center text-xs text-white/20">
          Articles Practice • Luyện gõ bài viết tiếng Anh
        </div>
      </footer>
    </div>
  );
}
