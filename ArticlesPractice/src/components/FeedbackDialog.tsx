import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../stores/useAuthStore';
import { submitFeedback } from '../services/feedback';
import Button from './ui/Button';

/**
 * Kênh góp ý TỐI THIỂU (mục 3.6 — chương trình "Sửa cả cụm trước
 * 7/11"): nút "Góp ý" + hộp thoại gửi ý kiến về POST /api/feedback.
 *
 * Mô hình nút/hộp thoại (giữ nguyên ở GĐ0 bong bóng trợ giúp): nút
 * "Góp ý" ở Sidebar/AppTopBar CHỈ hiện với tài khoản đã đăng nhập.
 * Phần FORM đã tách thành FeedbackForm dùng chung (export ở dưới):
 * hộp thoại này và mục Góp ý của bong bóng trợ giúp dùng cùng một
 * form — validate phía client, đếm ký tự, trạng thái gửi và lời
 * gọi submitFeedback chỉ định nghĩa đúng một lần tại đây. Form tự
 * nó KHÔNG chặn theo trạng thái đăng nhập (server là trọng tài;
 * đường bong bóng mở cho cả khách ở GĐ0).
 *
 * Hộp thoại theo mẫu AuthPrompt (hộp thoại dùng chung của app):
 * đóng bằng nút × / bấm nền mờ / phím Escape, khoá cuộn nền khi
 * mở, focus vào nút đóng lúc mở và trả focus về nút đã mở khi
 * đóng. Thông báo trung thực: gửi thành công mới báo đã gửi; lỗi
 * hiện message từ server và giữ hộp thoại mở để thử lại.
 */

const MESSAGE_MAX_LENGTH = 2000;

type SendState = 'idle' | 'sending' | 'sent' | 'error';

export default function FeedbackButton({ collapsed = false }: { collapsed?: boolean }) {
  const account = useAuthStore((s) => s.account);
  const [open, setOpen] = useState(false);

  // Khách chưa đăng nhập: không render gì — nút Góp ý ở thanh điều
  // hướng chỉ dành cho tài khoản (lối chính cho khách là mục Góp ý
  // trong bong bóng trợ giúp, xem HelpBubble).
  if (!account) return null;

  const chatIcon = (
    <svg className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
    </svg>
  );

  return (
    <>
      {collapsed ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Góp ý"
          aria-label="Góp ý"
          className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-white/5 hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
        >
          {chatIcon}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Góp ý"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-gray-300 transition-colors hover:bg-white/5 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
        >
          {chatIcon}
          <span>Góp ý</span>
        </button>
      )}
      {open && <FeedbackDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Form góp ý DÙNG CHUNG — nguyên form của hộp thoại cũ: giới thiệu,
 * ô nội dung (tối đa 2000 ký tự, có đếm), ô email liên hệ tuỳ chọn,
 * trạng thái sending/sent/error và lời gọi submitFeedback kèm
 * window.location.pathname tại thời điểm gửi.
 *
 * - `onClose`: khi được truyền (hộp thoại), form hiện nút Huỷ và
 *   nút Đóng ở trạng thái đã gửi. Khi không truyền (bong bóng trợ
 *   giúp nhúng thẳng), form chỉ có nút Gửi và thông báo đã gửi.
 * - `idPrefix`: tiền tố id của các ô nhập — hộp thoại giữ mặc định
 *   'feedback' như cũ; nơi nhúng thứ hai truyền tiền tố riêng để
 *   không trùng id khi hai bản cùng tồn tại trong DOM.
 */
export function FeedbackForm({
  onClose,
  idPrefix = 'feedback',
}: {
  onClose?: () => void;
  idPrefix?: string;
}) {
  const [message, setMessage] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [sendState, setSendState] = useState<SendState>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = async () => {
    const trimmed = message.trim();
    if (!trimmed || sendState === 'sending') return;
    setSendState('sending');
    setErrorMessage('');
    try {
      await submitFeedback({
        message: trimmed,
        contactEmail: contactEmail.trim() || undefined,
        page: window.location.pathname,
      });
      setSendState('sent');
    } catch (err) {
      setSendState('error');
      setErrorMessage(
        err instanceof Error ? err.message : 'Gửi góp ý thất bại. Vui lòng thử lại.',
      );
    }
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white placeholder-white/30 transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[var(--ring)]';

  if (sendState === 'sent') {
    return (
      <div>
        <div
          role="status"
          className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm leading-relaxed text-emerald-300"
        >
          Đã gửi góp ý. Cảm ơn bạn — ý kiến của bạn giúp app tốt hơn cho đợt dùng thử sắp tới.
        </div>
        {/* Nút chính dùng Button dùng chung (BẢN SẮC C Da-2:
            mép --accent-lip, một nguồn duy nhất ở ui/Button). */}
        {onClose && (
          <Button type="button" onClick={onClose} className="mt-5 w-full">
            Đóng
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      <p className="text-sm leading-6 text-white/55">
        Bạn thấy điều gì chưa ổn, hoặc muốn app có thêm gì? Cứ viết thẳng — góp ý được
        gửi kèm trang bạn đang mở để chúng tôi tái hiện đúng ngữ cảnh.
      </p>

      <div className="mt-5 space-y-4">
        <div>
          <label htmlFor={`${idPrefix}-message`} className="mb-2 block text-sm text-white/70">
            Nội dung góp ý
          </label>
          <textarea
            id={`${idPrefix}-message`}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={MESSAGE_MAX_LENGTH}
            rows={4}
            placeholder="Ví dụ: trang Thống kê tải chậm khi…"
            className={`${inputClass} resize-y`}
          />
          <p className="mt-1.5 text-right text-xs text-white/35">
            {message.length}/{MESSAGE_MAX_LENGTH}
          </p>
        </div>

        <div>
          <label htmlFor={`${idPrefix}-contact-email`} className="mb-2 block text-sm text-white/70">
            Email liên hệ (tuỳ chọn)
          </label>
          <input
            id={`${idPrefix}-contact-email`}
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            autoComplete="email"
            placeholder="Để lại nếu bạn muốn nhận phản hồi"
            className={inputClass}
          />
        </div>
      </div>

      {sendState === 'error' && (
        <p role="alert" className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {errorMessage || 'Gửi góp ý thất bại. Vui lòng thử lại.'}
        </p>
      )}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!message.trim() || sendState === 'sending'}
          className="flex-1"
        >
          {sendState === 'sending' ? 'Đang gửi...' : 'Gửi góp ý'}
        </Button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/[0.03] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
          >
            Huỷ
          </button>
        )}
      </div>
    </>
  );
}

function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<Element | null>(null);

  // Mẫu AuthPrompt: nhớ phần tử đã mở để trả focus khi đóng; Esc
  // đóng; khoá cuộn nền trong lúc hộp thoại mở.
  useEffect(() => {
    triggerRef.current = document.activeElement;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      const trigger = triggerRef.current;
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-dialog-title"
        className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6 shadow-2xl shadow-black/50"
      >
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-white/5 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
        >
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        <h2 id="feedback-dialog-title" className="pr-10 text-xl font-bold text-white">
          Góp ý cho Articles Practice
        </h2>

        <div className="mt-4">
          <FeedbackForm onClose={onClose} />
        </div>
      </div>
    </div>
  );
}
