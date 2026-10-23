import { useState, useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';

type PageState = 'form' | 'uploading' | 'processing' | 'error';
type InputMode = 'file' | 'url';

const ACCEPTED_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'mp4', 'mov', 'mkv', 'webm'];
const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500 MB

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Số lần poll lỗi liên tiếp tối đa trước khi bỏ cuộc (FE-13: 1 lỗi mạng thoáng qua không huỷ cả job). */
const MAX_POLL_FAILURES = 3;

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
    'Video không còn tồn tại hoặc đã bị xoá. Hãy kiểm tra lại liên kết.',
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

/** Đọc message lỗi từ response XHR — cùng error shape { error: { code, message } } như readErrorMessage, nhưng nguồn là responseText. */
function readXhrErrorMessage(xhr: XMLHttpRequest, fallback: string): string {
  try {
    const data = JSON.parse(xhr.responseText);
    return data?.error?.message || data?.message || `${fallback} (${xhr.status})`;
  } catch {
    return `${fallback} (${xhr.status})`;
  }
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
  onProgress: (loaded: number, total: number) => void,
  // source = XHR của lượt này: caller dùng để đối chiếu trước khi null
  // hoá ref — tránh onabort đến muộn của lượt cũ xoá oan ref của lượt
  // mới khi người dùng huỷ rồi gửi lại gần như tức thì.
  onXhr: (xhr: XMLHttpRequest | null, source: XMLHttpRequest) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onXhr(xhr, xhr);
    xhr.open('POST', '/api/practice/upload');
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
        reject(new Error(readXhrErrorMessage(xhr, 'Tải lên thất bại')));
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
  | 'saving';

interface JobProgress {
  stage: JobStage | null;
  stageIndex: number | null;
  stageTotal: number | null;
  subDone: number | null;
  subTotal: number | null;
}

/** Thứ tự chuẩn của pipeline — khớp key server gửi. */
const STAGE_ORDER: JobStage[] = [
  'downloading',
  'extracting',
  'uploading',
  'transcribing',
  'splitting',
  'translating',
  'saving',
];

const STAGE_LABELS: Record<JobStage, string> = {
  downloading: 'Tải video về',
  extracting: 'Tách âm thanh',
  uploading: 'Lưu âm thanh',
  transcribing: 'Chép lời bằng AI',
  splitting: 'Tách câu',
  translating: 'Dịch sang tiếng Việt',
  saving: 'Hoàn tất & lưu bài',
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
};

/** Chuẩn hoá stage từ response: chỉ nhận đúng 7 key đã biết, còn lại coi như không có. */
function asJobStage(value: unknown): JobStage | null {
  return typeof value === 'string' && (STAGE_ORDER as string[]).includes(value)
    ? (value as JobStage)
    : null;
}

/**
 * Danh sách giai đoạn sẽ hiển thị: đúng stageTotal mục do server quyết
 * (7 = mode URL, có downloading; 6 = mode file, bỏ downloading). Không
 * suy ra từ inputMode phía FE.
 */
function stageListForTotal(stageTotal: number): JobStage[] {
  return stageTotal >= 7 ? STAGE_ORDER : STAGE_ORDER.filter((s) => s !== 'downloading');
}

/**
 * % tổng ước lượng từ tiến độ server báo:
 * - Cộng trọng số của mọi giai đoạn đã xong (đứng trước vị trí hiện tại).
 * - Ở splitting/translating: nội suy tuyến tính theo subDone/subTotal
 *   trong khoảng trọng số của giai đoạn đó.
 * - Các giai đoạn khác: đứng ở đầu khoảng của chúng (không bịa tiến độ con).
 * - Mode file: downloading bị loại khỏi danh sách nên tổng trọng số tự
 *   chuẩn hoá lại (98 thay vì 131).
 * Trần 99%: chỉ rời trang khi job thật sự completed, không hiện 100% sớm.
 */
function computePercent(p: JobProgress): number {
  if (p.stageIndex == null || p.stageTotal == null) return 0;
  const stages = stageListForTotal(p.stageTotal);
  const totalWeight = stages.reduce((sum, s) => sum + STAGE_WEIGHTS[s], 0);
  if (totalWeight <= 0 || stages.length === 0) return 0;
  const currentPos = Math.min(Math.max(p.stageIndex - 1, 0), stages.length - 1);
  let acc = 0;
  for (let i = 0; i < currentPos; i++) acc += STAGE_WEIGHTS[stages[i]];
  const current = stages[currentPos];
  if (
    (current === 'splitting' || current === 'translating') &&
    p.subDone != null &&
    p.subTotal != null &&
    p.subTotal > 0
  ) {
    acc += STAGE_WEIGHTS[current] * Math.min(p.subDone / p.subTotal, 1);
  }
  return Math.min(99, Math.round((acc / totalWeight) * 100));
}

export default function CreatePage() {
  const navigate = useNavigate();

  const [pageState, setPageState] = useState<PageState>('form');
  const [inputMode, setInputMode] = useState<InputMode>('file');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<{ title?: string; file?: string }>({});
  const [errorMessage, setErrorMessage] = useState('');
  // true khi màn hình lỗi là do poll mất kết nối quá ngưỡng: job có thể vẫn
  // đang chạy phía server nên màn hình lỗi cần thêm lối "Đi tới thư viện"
  // thay vì chỉ "quay lại sửa rồi tạo lại" (nguồn cơn trùng bài — B9).
  const [errorCanCheckLibrary, setErrorCanCheckLibrary] = useState(false);
  const [jobId, setJobId] = useState('');
  // Tiến độ job do server báo qua poll (null = chưa nhận được response
  // tiến độ đầu tiên) + số giây đã chờ hiển thị cạnh thanh %.
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [isDragOver, setIsDragOver] = useState(false);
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

  const fileInputRef = useRef<HTMLInputElement>(null);
  // P1-1: XHR đang bay của lượt upload hiện tại — nút Huỷ abort qua ref này.
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval>>();
  const pollingStartRef = useRef<number>(0);
  // FE-13 guards: which job the active poller belongs to, consecutive poll
  // failures, double-submit lock, and URL-info request sequencing.
  const pollingJobRef = useRef<string>('');
  const pollTickBusyRef = useRef<boolean>(false);
  const pollFailuresRef = useRef<number>(0);
  const submittingRef = useRef<boolean>(false);
  const urlInputRef = useRef<string>('');
  const fetchInfoSeqRef = useRef<number>(0);
  const metadataForUrlRef = useRef<string>('');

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

  // Reset state when switching tabs
  const handleModeSwitch = useCallback((mode: InputMode) => {
    setInputMode(mode);
    setErrors({});
    setUrlError('');
    setUrlMetadata(null);
    metadataForUrlRef.current = '';
    fetchInfoSeqRef.current++; // invalidate any in-flight URL-info response
    setIsFetchingInfo(false);
  }, []);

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
      setErrors((prev) => ({ ...prev, file: 'Định dạng tệp không được hỗ trợ' }));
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

  const stopPolling = useCallback(() => {
    if (pollingRef.current) clearInterval(pollingRef.current);
    pollingRef.current = undefined;
    pollingJobRef.current = '';
  }, []);

  // Start polling for job status.
  // FE-13: always stop the previous poller first (no stacked pollers after a
  // double submit), poll once immediately instead of waiting 3s, and let up
  // to MAX_POLL_FAILURES consecutive network errors pass before giving up —
  // a single transient failure must not kill a job that is still running.
  const startPolling = useCallback((id: string) => {
    stopPolling();
    pollingJobRef.current = id;
    pollingStartRef.current = Date.now();
    pollFailuresRef.current = 0;
    // Job mới: xoá tiến độ của job trước, đồng hồ chờ tính lại từ đầu.
    setProgress(null);
    setElapsed(0);
    setErrorCanCheckLibrary(false);

    const tick = async () => {
      // A newer poller (or unmount/retry) replaced this one — stay silent.
      if (pollingJobRef.current !== id) return;
      // Never overlap two status requests for the same job.
      if (pollTickBusyRef.current) return;
      pollTickBusyRef.current = true;
      try {

      // Timeout after 10 minutes
      if (Date.now() - pollingStartRef.current > 10 * 60 * 1000) {
        stopPolling();
        setErrorMessage('Xử lý quá thời gian chờ. Vui lòng thử lại.');
        setPageState('error');
        return;
      }

      try {
        const res = await fetch(`/api/practice/job/${encodeURIComponent(id)}`, {
          credentials: 'include',
        });
        if (!res.ok) throw new Error(await readErrorMessage(res, 'Không kiểm tra được trạng thái xử lý'));

        const data = await res.json();
        pollFailuresRef.current = 0;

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
        pollFailuresRef.current++;
        if (pollFailuresRef.current >= MAX_POLL_FAILURES) {
          stopPolling();
          if (err instanceof TypeError) {
            // Mất kết nối khi đang kiểm tra tiến độ KHÔNG đồng nghĩa job
            // đã hỏng: job chạy độc lập phía server, bài vẫn sẽ xuất hiện
            // trong thư viện. Phải nói rõ điều này, nếu không user tưởng
            // bài hỏng và tạo lại → trùng bài trong thư viện (B9).
            setErrorMessage(
              'Mất kết nối khi đang kiểm tra tiến độ. Bài của bạn có thể vẫn đang được xử lý — hãy kiểm tra lại trong thư viện sau ít phút.'
            );
            setErrorCanCheckLibrary(true);
          } else {
            // HTTP errors carry the server's Vietnamese message (via
            // readErrorMessage) — hiển thị nguyên văn qua helper chung.
            setErrorMessage(toDisplayErrorMessage(err, 'Không kiểm tra được trạng thái xử lý'));
            setErrorCanCheckLibrary(false);
          }
          setPageState('error');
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
      setTitle(data.title);   // auto-fill title field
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

        const id = await uploadFileWithProgress(
          formData,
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
        setJobId(id);
        setPageState('processing');
        startPolling(id);
      } catch (err) {
        // Người dùng bấm Huỷ: handleCancelUpload đã đưa UI về form — bỏ
        // qua lặng lẽ, không bật màn hình lỗi chồng lên trạng thái sửa.
        if (err instanceof UploadAbortedError) return;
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
        const res = await fetch('/api/practice/upload-url', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: urlInput.trim(), title: title.trim() }),
        });
        if (!res.ok) {
          throw new Error(await readErrorMessage(res, 'Tải lên thất bại'));
        }
        const { jobId: id } = await res.json();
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
  }, [inputMode, title, file, urlInput, urlMetadata, startPolling]);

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
  const percent = progress ? computePercent(progress) : 0;
  // P1-1: % tải lên từ sự kiện progress của XHR (total = dung lượng toàn
  // bộ request; chưa có sự kiện đầu tiên thì 0%).
  const uploadPercent =
    uploadProgress && uploadProgress.total > 0
      ? Math.min(100, Math.round((uploadProgress.loaded / uploadProgress.total) * 100))
      : 0;
  const visibleStages =
    progress?.stageTotal != null ? stageListForTotal(progress.stageTotal) : [];

  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      {/* Gradient background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/8 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/8 rounded-full blur-[128px]" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-emerald-600/5 rounded-full blur-[200px]" />
      </div>

      <AppHeader title="Tạo bài mới" showBackButton />

      <div className="relative z-10 min-h-[calc(100vh-73px)] flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-lg">

          {/* ─── Form State ─── */}
          {pageState === 'form' && (
            <div className="animate-fadeIn">
              <div className="text-center mb-8">
                {/* Không h1 ở đây: AppHeader đã là thanh tiêu đề duy nhất
                    của trang ("Tạo bài mới", khớp nhãn Sidebar) — chỉ giữ
                    phụ đề mang thông tin riêng về hai cách tạo bài. */}
                <p className="text-gray-400 text-sm">
                  Tạo bài luyện gõ từ tệp âm thanh/video tải lên, hoặc từ liên kết
                  video (YouTube, TikTok, Facebook...)
                </p>
              </div>

              {/* Tab switcher */}
              <div className="flex flex-wrap gap-1 p-1 bg-white/5 rounded-xl mb-6">
                <button
                  onClick={() => handleModeSwitch('file')}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-all duration-200
                    focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                    inputMode === 'file'
                      ? 'bg-violet-600 text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Tải tệp lên
                </button>
                <button
                  onClick={() => handleModeSwitch('url')}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-all duration-200
                    focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                    inputMode === 'url'
                      ? 'bg-violet-600 text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Từ URL
                </button>
              </div>

              <div className="space-y-6">

                {/* ── File Mode ── */}
                {inputMode === 'file' && (
                  <>
                    {/* Title field */}
                    <div>
                      <label htmlFor="title" className="block text-sm font-medium text-gray-300 mb-2">
                        Tiêu đề
                      </label>
                      <input
                        id="title"
                        type="text"
                        value={title}
                        onChange={(e) => {
                          setTitle(e.target.value);
                          setErrors((prev) => ({ ...prev, title: undefined }));
                        }}
                        placeholder="Ví dụ: CNN 10 — Tin tức hằng ngày"
                        className={`w-full px-4 py-3 rounded-xl bg-[#1a1a2e] border text-white placeholder-gray-500
                          focus:outline-none focus:ring-2 focus:ring-violet-500/50 transition-all
                          ${errors.title ? 'border-red-500/50' : 'border-white/10 hover:border-white/20'}`}
                      />
                      {errors.title && (
                        <p className="mt-1.5 text-xs text-red-400">{errors.title}</p>
                      )}
                    </div>

                    {/* File field */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Tệp nguồn
                      </label>

                      {!file ? (
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label={`Chọn tệp âm thanh hoặc video để tải lên. Định dạng được chấp nhận: ${ACCEPTED_EXTENSIONS.join(', ')}. Dung lượng tối đa 500 MB.`}
                          onDragOver={handleDragOver}
                          onDragLeave={handleDragLeave}
                          onDrop={handleDrop}
                          onClick={() => fileInputRef.current?.click()}
                          onKeyDown={handleDropzoneKeyDown}
                          className={`flex flex-col items-center justify-center px-6 py-10 rounded-xl border-2 border-dashed
                            cursor-pointer transition-all duration-200
                            focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:border-violet-500
                            ${isDragOver
                              ? 'border-violet-500 bg-violet-500/10'
                              : errors.file
                                ? 'border-red-500/50 bg-[#1a1a2e]'
                                : 'border-white/10 bg-[#1a1a2e] hover:border-white/20 hover:bg-[#1a1a2e]/80'
                            }`}
                        >
                          <div className="w-12 h-12 rounded-full bg-violet-500/10 flex items-center justify-center mb-3">
                            <svg className="w-6 h-6 text-violet-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                            </svg>
                          </div>
                          <p className="text-sm text-gray-300 mb-1">
                            Thả tệp vào đây hoặc <span className="text-violet-400 underline">bấm để chọn tệp</span>
                          </p>
                          <p className="text-xs text-gray-500">
                            Định dạng được chấp nhận: {ACCEPTED_EXTENSIONS.join(', ')}
                          </p>
                          <p className="text-xs text-gray-500 mt-0.5">
                            Dung lượng tối đa: 500 MB
                          </p>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[#1a1a2e] border border-white/10">
                          <div className="w-10 h-10 rounded-lg bg-violet-500/10 flex items-center justify-center flex-shrink-0">
                            <svg className="w-5 h-5 text-violet-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                            </svg>
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-white truncate">{file.name}</p>
                            <p className="text-xs text-gray-500">{formatSize(file.size)}</p>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveFile();
                            }}
                            className="w-8 h-8 rounded-lg bg-white/5 hover:bg-red-500/20 flex items-center justify-center
                              text-gray-400 hover:text-red-400 transition-all flex-shrink-0"
                            title="Xóa tệp"
                          >
                            ✕
                          </button>
                        </div>
                      )}

                      <input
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
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        URL
                      </label>
                      <div className="flex gap-2">
                        <input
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
                          className="flex-1 bg-[#1a1a2e] border border-white/10 rounded-xl px-4 py-3
                                     text-white placeholder-gray-500 text-sm
                                     focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500
                                     hover:border-white/20 transition-all"
                        />
                        <button
                          onClick={handleFetchInfo}
                          disabled={isFetchingInfo}
                          className="px-4 py-3 bg-white/10 hover:bg-white/15 border border-white/10
                                     rounded-xl text-white text-sm font-medium transition-all duration-200
                                     disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap
                                     focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                        >
                          {isFetchingInfo ? (
                            <span className="flex items-center gap-2">
                              <span className="w-3 h-3 border border-white/40 border-t-white rounded-full animate-spin" />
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
                            className="w-24 h-16 object-cover rounded-lg flex-shrink-0"
                          />
                        )}
                        <div className="flex flex-col justify-center gap-1 min-w-0">
                          <p className="text-white text-sm font-medium truncate">{urlMetadata.title}</p>
                          {urlMetadata.duration > 0 && (
                            <p className="text-gray-400 text-xs">
                              Thời lượng: {formatDuration(urlMetadata.duration)}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Title field (appears after metadata fetched) */}
                    {urlMetadata && (
                      <div>
                        <label htmlFor="url-title" className="block text-sm font-medium text-gray-300 mb-2">
                          Tiêu đề
                        </label>
                        <input
                          id="url-title"
                          type="text"
                          value={title}
                          onChange={(e) => {
                            setTitle(e.target.value);
                            setErrors((prev) => ({ ...prev, title: undefined }));
                          }}
                          placeholder="Chỉnh sửa tiêu đề nếu cần"
                          className={`w-full px-4 py-3 rounded-xl bg-[#1a1a2e] border text-white placeholder-gray-500
                            focus:outline-none focus:ring-2 focus:ring-violet-500/50 transition-all
                            ${errors.title ? 'border-red-500/50' : 'border-white/10 hover:border-white/20'}`}
                        />
                        {errors.title && (
                          <p className="mt-1.5 text-xs text-red-400">{errors.title}</p>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Submit button — shown for file mode always, for URL mode only after metadata */}
                {(inputMode === 'file' || urlMetadata) && (
                  <button
                    onClick={handleSubmit}
                    className="w-full py-3 px-6 rounded-xl font-semibold text-white
                      bg-gradient-to-r from-violet-600 to-indigo-600
                      hover:from-violet-500 hover:to-indigo-500
                      transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed
                      shadow-lg shadow-violet-500/20 hover:shadow-violet-500/30
                      focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300
                      focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a1a]"
                  >
                    Tạo bài luyện tập
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ─── Uploading State ─── */}
          {pageState === 'uploading' && (
            <div className="animate-fadeIn text-center">
              <div className="w-12 h-12 border-2 border-violet-500 border-t-transparent rounded-full animate-spin mx-auto mb-6" />
              <h2 className="text-xl font-semibold text-white mb-2">{uploadLabel}</h2>
              {inputMode === 'file' && file && (
                <p className="text-gray-400 text-sm">{file.name}</p>
              )}
              {inputMode === 'url' && (
                <p className="text-gray-400 text-sm truncate max-w-sm mx-auto">{urlInput}</p>
              )}
              {/* P1-1: tiến độ tải tệp thật từ XHR — % + dung lượng đã
                  tải/tổng + nút Huỷ. Chỉ file mode mới có giai đoạn tải
                  lên phía client; URL mode giữ hiển thị như cũ. */}
              {inputMode === 'file' && (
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
                      className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500 transition-[width] duration-200"
                      style={{ width: `${uploadPercent}%` }}
                    />
                  </div>
                  <button
                    onClick={handleCancelUpload}
                    className="mt-5 w-full py-2.5 px-6 rounded-xl font-medium text-gray-200
                      bg-white/5 hover:bg-red-500/20 hover:text-red-300 border border-white/10
                      transition-all duration-200
                      focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                  >
                    Huỷ tải lên
                  </button>
                </div>
              )}
              {/* Khác trạng thái processing: job chưa tồn tại phía server
                  cho tới khi phần tải lên này hoàn tất, nên đóng tab lúc này
                  là mất phần đang tải — không hứa "rời đi an toàn". */}
              <p className="text-gray-500 text-xs mt-4">
                Bạn có thể chuyển sang trang khác trong ứng dụng, nhưng đừng đóng tab trong lúc đang tải lên — đóng tab sẽ làm mất phần tải lên này.
              </p>
            </div>
          )}

          {/* ─── Processing State ─── */}
          {pageState === 'processing' && (
            <div className="animate-fadeIn text-center">
              {/* Animated spinner */}
              <div className="relative w-16 h-16 mx-auto mb-6">
                <div className="absolute inset-0 rounded-full border-2 border-violet-500/20" />
                <div className="absolute inset-0 rounded-full border-2 border-violet-500 border-t-transparent animate-spin" />
                <div className="absolute inset-2 rounded-full border-2 border-indigo-500/20" />
                <div className="absolute inset-2 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin"
                  style={{ animationDirection: 'reverse', animationDuration: '1.5s' }} />
              </div>

              <h2 className="text-xl font-semibold text-white mb-3">Đang tạo bài luyện tập...</h2>
              {/* Chỉ giữ phần giải thích vì sao bước tải lâu — phần liệt kê
                  quy trình đã có stepper ngay bên dưới hiển thị từng bước,
                  kể lại bằng văn là trùng thông tin (B7). */}
              <p className="text-gray-400 text-sm leading-relaxed max-w-sm mx-auto">
                Bước tải thường là bước lâu nhất: một số nền tảng (như YouTube)
                không cung cấp bản âm thanh riêng cho video, nên hệ thống phải
                tải toàn bộ tệp video — thường vài chục MB — rồi mới tách tiếng
                để xử lý tiếp; nền tảng nào cấp sẵn âm thanh thì bước này nhanh
                hơn nhiều. Video càng dài, thời gian xử lý càng lâu.
              </p>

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
                      className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500 transition-[width] duration-500"
                      style={{ width: `${percent}%` }}
                    />
                  </div>

                  {/* Stepper các giai đoạn theo stageIndex server báo */}
                  <ol className="mt-6 space-y-2.5">
                    {visibleStages.map((stage, i) => {
                      const idx = i + 1;
                      const currentIndex = progress.stageIndex ?? 0;
                      const state =
                        idx < currentIndex ? 'done' : idx === currentIndex ? 'current' : 'todo';
                      return (
                        <li key={stage} className="flex items-start gap-3">
                          <span
                            className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                              state === 'done'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : state === 'current'
                                  ? 'bg-violet-500/25 text-violet-200'
                                  : 'bg-white/5 text-gray-500'
                            }`}
                          >
                            {state === 'done' ? (
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                              </svg>
                            ) : state === 'current' ? (
                              <span className="w-2 h-2 rounded-full bg-violet-300 animate-pulse" />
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
                            </p>
                            {/* Tiến độ con — chỉ splitting/translating mới có
                                số liệu thật; các phần chạy song song nên diễn
                                đạt theo số ĐÃ HOÀN THÀNH, không theo thứ tự. */}
                            {state === 'current' &&
                              progress.subDone != null &&
                              progress.subTotal != null && (
                                <p className="text-xs text-gray-400 mt-0.5">
                                  {stage === 'splitting' &&
                                    `Đã tách ${progress.subDone}/${progress.subTotal} đoạn`}
                                  {stage === 'translating' &&
                                    `Đã dịch ${progress.subDone}/${progress.subTotal} phần`}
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
                  <div className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" style={{ animationDelay: '0ms' }} />
                  <div className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" style={{ animationDelay: '300ms' }} />
                  <div className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" style={{ animationDelay: '600ms' }} />
                </div>
              )}

              <p className="text-gray-500 text-xs mt-6">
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
                    className="px-6 py-2.5 rounded-xl font-semibold text-white
                      bg-gradient-to-r from-violet-600 to-indigo-600
                      hover:from-violet-500 hover:to-indigo-500
                      transition-all duration-200"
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
                      : `px-6 py-2.5 rounded-xl font-semibold text-white
                         bg-gradient-to-r from-violet-600 to-indigo-600
                         hover:from-violet-500 hover:to-indigo-500
                         transition-all duration-200`
                  }
                >
                  Quay lại chỉnh sửa
                </button>
              </div>
              <p className="text-gray-500 text-xs mt-4">Dữ liệu bạn đã nhập vẫn được giữ.</p>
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
