/**
 * RegisterPage — Email + Password registration form
 * Spec: P21, FR-01
 *
 * Đợt GOOGLE-AUTH / tên ngẫu nhiên 2026-10-27 (GOOGLE-AUTH-DESIGN mục 1):
 * bỏ hẳn ô "Tên hiển thị" — server tự cấp tên ngẫu nhiên cho tài khoản
 * mới; người dùng đổi tên sau ở trang Cài đặt.
 */

import { useState, type FormEvent } from 'react';
import { primaryButtonClassName } from '../../components/ui/Button';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import PasswordInput from './PasswordInput';
import AuthLayout, { getAuthRedirectTarget } from './AuthLayout';
import GoogleSignInButton from '../../components/auth/GoogleSignInButton';
import { getGoogleClientId } from '../../services/googleIdentity';

export default function RegisterPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const register = useAuthStore((s) => s.register);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Lỗi theo trường, kiểm tra ngay phía client trước khi gọi API.
  const passwordError =
    password.length > 0 && password.length < 8
      ? 'Mật khẩu phải có ít nhất 8 ký tự'
      : '';
  const showPasswordError =
    passwordError !== '' &&
    (passwordTouched || confirmPassword.length > 0 || submitAttempted);
  const confirmError =
    confirmPassword.length > 0 && confirmPassword !== password
      ? 'Mật khẩu nhập lại không khớp'
      : '';
  const showConfirmError =
    confirmError !== '' && (confirmTouched || submitAttempted);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitAttempted(true);

    if (password.length < 8) {
      setPasswordTouched(true);
      return;
    }
    if (password !== confirmPassword) {
      setConfirmTouched(true);
      return;
    }

    setLoading(true);

    const result = await register(email, password);
    setLoading(false);

    if (result.ok) {
      navigate(getAuthRedirectTarget(location.state), { replace: true });
    } else {
      setError(result.error || 'Đăng ký thất bại');
    }
  };

  return (
    <AuthLayout title="Đăng ký tài khoản" subtitle="Tạo tài khoản để lưu tiến độ học tập">
      {/* Lựa chọn hiển thị lỗi (đợt GOOGLE-AUTH 2026-10-27): CHUYỂN khối
          alert role="alert" ra NGOÀI/trên form — cùng state `error` nhận
          cả lỗi submit lẫn lỗi Google (nút Google nằm dưới form), để lỗi
          Google hiện ngay đầu thẻ, luôn thấy rõ mà không cần nhân bản
          khối alert. */}
      {error && (
        <div role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm mb-5">
          {error}
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="register-email" className="block text-sm text-white/70 mb-1.5">Email</label>
          <input
            id="register-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/50 focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all"
            placeholder="ban@vidu.com"
          />
        </div>

        <div>
          <label htmlFor="register-password" className="block text-sm text-white/70 mb-1.5">Mật khẩu</label>
          <PasswordInput
            id="register-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => setPasswordTouched(true)}
            required
            minLength={8}
            autoComplete="new-password"
            placeholder="Tối thiểu 8 ký tự"
            error={showPasswordError ? passwordError : undefined}
          />
        </div>

        <div>
          <label htmlFor="register-confirm-password" className="block text-sm text-white/70 mb-1.5">Nhập lại mật khẩu</label>
          <PasswordInput
            id="register-confirm-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            onBlur={() => setConfirmTouched(true)}
            required
            autoComplete="new-password"
            placeholder="Nhập lại mật khẩu"
            error={showConfirmError ? confirmError : undefined}
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className={`w-full py-3 rounded-xl font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${primaryButtonClassName}`}
        >
          {loading ? 'Đang tạo tài khoản...' : 'Đăng ký'}
        </button>

        {/* A11y (P1-21): chữ phụ theo sàn --text-muted (white/65 → ≥4.5:1);
            link chữ ở chân form cao tối thiểu 40px để đủ vùng chạm.
            ĐỢT 2 — RÀ SOÁT UI/UX (P4): hover của link nhấn dưới đây dùng
            token --accent-bright thay hex tint sáng chép tay. */}
        <div className="text-center space-y-2 text-sm">
          <p className="text-white/65">
            Đã có tài khoản?{' '}
            <Link to="/login" state={location.state} className="text-[var(--accent)] hover:text-[var(--accent-bright)] transition-colors inline-flex min-h-[40px] items-center px-1">
              Đăng nhập
            </Link>
          </p>
          <Link to="/" className="text-white/65 hover:text-white/85 transition-colors flex min-h-[40px] items-center justify-center text-xs mt-2">
            ← Về trang chủ
          </Link>
        </div>
      </form>

      {/* Đợt GOOGLE-AUTH 2026-10-27: vạch "hoặc" + nút Google dưới form.
          Cả khối chỉ hiện khi có VITE_GOOGLE_CLIENT_ID (fail-soft). */}
      {getGoogleClientId() ? (
        <>
          <div className="mt-6 flex items-center gap-3" aria-hidden="true">
            <span className="h-px flex-1 bg-white/10" />
            <span className="text-xs text-white/40">hoặc</span>
            <span className="h-px flex-1 bg-white/10" />
          </div>
          <div className="mt-4">
            <GoogleSignInButton
              onSuccess={() => navigate(getAuthRedirectTarget(location.state), { replace: true })}
              onError={setError}
            />
          </div>
        </>
      ) : null}
    </AuthLayout>
  );
}
