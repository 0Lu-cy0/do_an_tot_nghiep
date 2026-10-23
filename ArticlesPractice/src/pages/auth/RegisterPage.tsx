/**
 * RegisterPage — Email + Password + DisplayName registration form
 * Spec: P21, FR-01
 */

import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import PasswordInput from './PasswordInput';
import AuthLayout, { getAuthRedirectTarget } from './AuthLayout';

export default function RegisterPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const register = useAuthStore((s) => s.register);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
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

    const result = await register(email, password, displayName);
    setLoading(false);

    if (result.ok) {
      navigate(getAuthRedirectTarget(location.state), { replace: true });
    } else {
      setError(result.error || 'Đăng ký thất bại');
    }
  };

  return (
    <AuthLayout title="Đăng ký tài khoản" subtitle="Tạo tài khoản để lưu tiến độ học tập">
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="register-name" className="block text-sm text-white/70 mb-1.5">Tên hiển thị</label>
          <input
            id="register-name"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
            minLength={2}
            maxLength={20}
            aria-describedby="register-name-hint"
            className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/50 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent transition-all"
            placeholder="Tên bạn muốn hiển thị"
          />
          {/* Helper text cho ràng buộc tên hiển thị (P1-18): trước đây
              minLength/maxLength chỉ nằm trong thuộc tính HTML, người
              dùng không hề biết giới hạn cho tới khi bị chặn gửi form. */}
          <p id="register-name-hint" className="mt-1.5 text-xs leading-5 text-white/65">
            Từ 2 đến 20 ký tự — tên này hiển thị trong hồ sơ và khi bạn chơi Nối Từ.
          </p>
        </div>

        <div>
          <label htmlFor="register-email" className="block text-sm text-white/70 mb-1.5">Email</label>
          <input
            id="register-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/50 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent transition-all"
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
          className="w-full py-3 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? 'Đang tạo tài khoản...' : 'Đăng ký'}
        </button>

        {/* A11y (P1-21): chữ phụ theo sàn --text-muted (white/65 → ≥4.5:1);
            link chữ ở chân form cao tối thiểu 40px để đủ vùng chạm. */}
        <div className="text-center space-y-2 text-sm">
          <p className="text-white/65">
            Đã có tài khoản?{' '}
            <Link to="/login" state={location.state} className="text-violet-400 hover:text-violet-300 transition-colors inline-flex min-h-[40px] items-center px-1">
              Đăng nhập
            </Link>
          </p>
          <Link to="/" className="text-white/65 hover:text-white/85 transition-colors flex min-h-[40px] items-center justify-center text-xs mt-2">
            ← Về trang chủ
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}
