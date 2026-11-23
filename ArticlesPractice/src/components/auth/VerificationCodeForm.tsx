/**
 * VerificationCodeForm — Form nhập mã xác thực email 6 số DÙNG
 * CHUNG (XÁC THỰC EMAIL + AUTH-01, 15/11/2026).
 *
 * Hai nơi dùng: bước 2 của RegisterPage (mã vừa được gửi khi đăng
 * ký) và khối xác thực trong SettingsModal tab Tài khoản (xác
 * thực muộn — Mô hình A cho phép vào app trước, xác thực sau).
 * Form chỉ lo PHẦN NHẬP: một ô input số duy nhất (không phải 6 ô
 * rời — một ô với inputMode="numeric" + autoComplete=
 * "one-time-code" là đủ và thân thiện nhất với bàn phím điện
 * thoại/dán mã), nút gửi, nút Gửi lại kèm đếm ngược 60 giây khớp
 * cooldown phía server. Việc gọi API do nơi dùng truyền vào qua
 * onSubmit/onResend (store useAuthStore) để form không dính chặt
 * vào một luồng cụ thể.
 */

import { useEffect, useId, useState, type FormEvent } from 'react';
import { primaryButtonClassName } from '../ui/Button';

export interface VerificationActionResult {
  ok: boolean;
  error?: string;
  /** Server báo còn phải chờ bao nhiêu giây mới gửi lại được (RESEND_COOLDOWN). */
  retryAfterSeconds?: number;
}

interface VerificationCodeFormProps {
  onSubmit: (code: string) => Promise<VerificationActionResult>;
  onResend: () => Promise<VerificationActionResult>;
  /** Số giây chờ gửi lại ngay khi form hiện (vd 60 khi mã vừa được gửi lúc đăng ký). */
  initialCooldownSeconds?: number;
  submitLabel?: string;
}

export default function VerificationCodeForm({
  onSubmit,
  onResend,
  initialCooldownSeconds = 0,
  submitLabel = 'Xác thực',
}: VerificationCodeFormProps) {
  const inputId = useId();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(initialCooldownSeconds);

  // Đếm ngược gửi lại: chạy khi cooldown > 0, tự dừng ở 0.
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((seconds) => (seconds > 0 ? seconds - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const trimmed = code.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setError('Mã xác thực gồm đúng 6 chữ số.');
      return;
    }
    setSubmitting(true);
    const result = await onSubmit(trimmed);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error || 'Xác thực thất bại. Vui lòng thử lại.');
    }
    // Thành công: nơi dùng tự xử lý tiếp (điều hướng ở RegisterPage,
    // store cập nhật trạng thái ở Cài đặt) — form không tự làm gì thêm.
  };

  const handleResend = async () => {
    if (cooldown > 0 || resending) return;
    setError('');
    setNotice('');
    setResending(true);
    const result = await onResend();
    setResending(false);
    if (result.ok) {
      setCooldown(60);
      setNotice('Đã gửi lại mã xác thực. Vui lòng kiểm tra hộp thư của bạn.');
    } else {
      // Server còn đang cooldown (vd mã đăng ký vừa gửi): đồng bộ
      // đồng hồ theo số giây server báo thay vì báo lỗi khô.
      if (typeof result.retryAfterSeconds === 'number' && result.retryAfterSeconds > 0) {
        setCooldown(result.retryAfterSeconds);
      }
      setError(result.error || 'Gửi lại mã thất bại. Vui lòng thử lại.');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="px-4 py-3 rounded-xl bg-[var(--accent-soft)] border border-[color-mix(in_srgb,var(--accent)_25%,transparent)] text-[var(--accent-bright)] text-sm">
          {notice}
        </div>
      )}

      <div>
        <label htmlFor={inputId} className="block text-sm text-white/70 mb-1.5">
          Mã xác thực 6 số
        </label>
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, ''))}
          placeholder="______"
          className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white text-center text-xl font-semibold tracking-[0.4em] placeholder-white/30 focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className={`w-full py-3 min-h-[44px] rounded-xl font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${primaryButtonClassName}`}
      >
        {submitting ? 'Đang xác thực...' : submitLabel}
      </button>

      <div className="text-center text-sm">
        <span className="text-white/65">Chưa nhận được mã? </span>
        <button
          type="button"
          onClick={() => void handleResend()}
          disabled={cooldown > 0 || resending}
          className="text-[var(--accent)] hover:text-[var(--accent-bright)] transition-colors inline-flex min-h-[40px] items-center px-1 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {resending
            ? 'Đang gửi lại...'
            : cooldown > 0
              ? `Gửi lại (${cooldown}s)`
              : 'Gửi lại mã'}
        </button>
      </div>

      <p className="text-center text-xs text-white/65">
        Không thấy thư trong hộp thư đến? Kiểm tra thêm mục Thư rác (Spam) hoặc Quảng cáo (Promotions) — thư được gửi từ Articles Practice.
      </p>
    </form>
  );
}
