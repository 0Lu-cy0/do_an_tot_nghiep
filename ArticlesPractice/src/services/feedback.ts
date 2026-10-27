/**
 * Service góp ý — phía client (mục 3.6, chương trình "Sửa cả cụm
 * trước 7/11").
 *
 * POST /api/feedback: chỉ tài khoản đã đăng nhập mới gửi được
 * (server chặn 401 ở requireAuth). FE gửi kèm window.location.pathname
 * tại thời điểm gửi để chủ dự án biết góp ý xuất phát từ trang nào;
 * định danh + thời điểm do server tự gắn từ phiên, client không
 * gửi/không chọn được.
 *
 * Quy ước lỗi như services/vocab.ts: ném FeedbackApiError mang
 * message tiếng Việt từ server để hộp thoại hiển thị TRUNG THỰC
 * (gửi thất bại thì báo thất bại, không giả vờ đã gửi).
 */

export class FeedbackApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'FeedbackApiError';
    this.status = status;
    this.code = code;
  }
}

export interface SubmitFeedbackPayload {
  message: string;
  /** Trang đang mở (window.location.pathname tại thời điểm gửi). */
  page: string;
  /** Email liên hệ tuỳ chọn — vắng/rỗng thì không gửi trường này. */
  contactEmail?: string;
}

export interface SubmitFeedbackResult {
  id: string;
  createdAt: string;
}

export async function submitFeedback(
  payload: SubmitFeedbackPayload,
): Promise<SubmitFeedbackResult> {
  const body: Record<string, string> = {
    message: payload.message,
    page: payload.page,
  };
  const contactEmail = payload.contactEmail?.trim();
  if (contactEmail) body.contactEmail = contactEmail;

  const res = await fetch('/api/feedback', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new FeedbackApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Gửi góp ý thất bại (${res.status})`,
    );
  }
  return data as SubmitFeedbackResult;
}
