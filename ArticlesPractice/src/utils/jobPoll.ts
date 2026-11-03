/**
 * Chính sách chịu lỗi cho vòng poll trạng thái job tạo bài (CreatePage).
 *
 * Bối cảnh: backend chạy trên instance nhỏ (512Mi) — khi bị OOM hoặc
 * deploy lại, server mất 15–40 giây mới trả lời. Chính sách cũ bỏ cuộc
 * sau 3 lần poll lỗi LIÊN TIẾP bất kể loại lỗi (≈9 giây) nên một lần
 * server khởi động lại là người dùng bị văng màn hình lỗi "(503)" dù
 * job vẫn đang chạy bình thường phía server.
 *
 * Chính sách mới — phân loại lỗi poll thành hai nhóm:
 * - TẠM THỜI (transient): mất mạng phía client (TypeError của fetch)
 *   và HTTP 5xx (server bận/sập tạm/khởi động lại). Nhóm này TỰ KHỎI
 *   nên chịu đựng lâu: tối đa MAX_TRANSIENT_POLL_FAILURES lần lỗi
 *   thuộc nhóm (≈90 giây ở nhịp poll 3 giây) mới bỏ cuộc.
 * - CỐ ĐỊNH (permanent): HTTP 4xx (job không tồn tại, hết phiên đăng
 *   nhập…) — không tự khỏi nên giữ ngưỡng nhanh cũ: 3 lần.
 *
 * Hai nhóm đếm RIÊNG (mỗi nhóm một bộ đếm) để một lỗi 4xx chen giữa
 * chuỗi 5xx không làm đặt lại hay rút ngắn oan thời gian chịu đựng
 * của nhóm còn lại. Poll thành công đặt lại cả hai bộ đếm về 0.
 *
 * Module này thuần (không React, không fetch) để unit test trực tiếp.
 */

/** Số lần lỗi poll TẠM THỜI tối đa trước khi bỏ cuộc: 30 lần × nhịp 3 giây ≈ 90 giây. */
export const MAX_TRANSIENT_POLL_FAILURES = 30;

/** Số lần lỗi poll CỐ ĐỊNH (HTTP 4xx) tối đa trước khi bỏ cuộc — giữ nguyên ngưỡng cũ. */
export const MAX_PERMANENT_POLL_FAILURES = 3;

/** Lỗi HTTP khi poll trạng thái job — mang theo status để phân loại (Error thường làm mất status). */
export class JobPollHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'JobPollHttpError';
    this.status = status;
  }
}

export type PollErrorKind = 'transient' | 'permanent';

/**
 * Phân loại một lỗi poll:
 * - TypeError (fetch mất mạng / server chưa kịp mở cổng) → tạm thời.
 * - JobPollHttpError: 5xx → tạm thời; 4xx → cố định.
 * - Lỗi lạ còn lại (ví dụ parse JSON hỏng trên đường truyền) → tạm
 *   thời: không có bằng chứng là lỗi cố định, và job phía server
 *   không hề bị ảnh hưởng bởi lỗi ở lượt poll này.
 */
export function classifyPollError(err: unknown): PollErrorKind {
  if (err instanceof JobPollHttpError) {
    return err.status >= 500 ? 'transient' : 'permanent';
  }
  if (err instanceof TypeError) return 'transient';
  return 'transient';
}

/** Bộ đếm lỗi poll liên tiếp, tách theo nhóm lỗi. */
export interface PollFailureState {
  transient: number;
  permanent: number;
}

export const INITIAL_POLL_FAILURE_STATE: PollFailureState = {
  transient: 0,
  permanent: 0,
};

/** Ghi nhận thêm một lần poll lỗi thuộc nhóm `kind` (không sửa state cũ). */
export function nextPollFailureState(
  state: PollFailureState,
  kind: PollErrorKind,
): PollFailureState {
  return kind === 'transient'
    ? { ...state, transient: state.transient + 1 }
    : { ...state, permanent: state.permanent + 1 };
}

/** Đã chạm ngưỡng bỏ cuộc của một trong hai nhóm hay chưa. */
export function shouldGiveUpPolling(state: PollFailureState): boolean {
  return (
    state.transient >= MAX_TRANSIENT_POLL_FAILURES ||
    state.permanent >= MAX_PERMANENT_POLL_FAILURES
  );
}

/**
 * Thông điệp khi bỏ cuộc vì lỗi TẠM THỜI kéo dài — tiếng Việt rõ
 * nghĩa trước, mã HTTP (nếu có) chỉ là thông tin phụ kèm trong ngoặc
 * cùng câu giải thích, không bao giờ để người dùng nhìn thấy độc một
 * mã số. Job chạy độc lập phía server nên thông điệp phải mở đường
 * kiểm tra thư viện (nơi bật đường đó ở CreatePage).
 */
export function transientPollGiveUpMessage(status?: number): string {
  const codeNote = status != null ? ` (mã lỗi ${status})` : '';
  return (
    `Không kết nối lại được với máy chủ sau nhiều lần thử${codeNote} — ` +
    'máy chủ có thể đang bận hoặc đang khởi động lại. ' +
    'Bài của bạn có thể vẫn đang được xử lý ở phía máy chủ, ' +
    'hãy kiểm tra lại trong thư viện sau ít phút.'
  );
}

/** Ghi chú hiện trên màn hình đang-xử-lý trong lúc dính chuỗi lỗi tạm thời. */
export const POLL_RECONNECTING_NOTE =
  'Máy chủ đang bận hoặc đang khởi động lại — bài vẫn đang được xử lý ở phía máy chủ, trang đang tự kết nối lại…';
