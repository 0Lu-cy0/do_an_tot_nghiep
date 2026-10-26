/**
 * LoginPage — Email + Password login form
 * Spec: P21, FR-02
 */

import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import PasswordInput from './PasswordInput';
import AuthLayout, { getAuthRedirectTarget } from './AuthLayout';

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const login = useAuthStore((s) => s.login);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // GĐ6: người dùng bị đẩy về /login từ một route cần đăng nhập
  // (RequireAuth/Sidebar truyền location.state.from) thì thấy ngay
  // lý do ở đây — trước đây trang im lặng, không giải thích vì sao
  // phải đăng nhập. Chỉ hiện khi có from; vào thẳng /login thì không
  // hiện. Không đổi logic điều hướng hay việc forward state sang
  // /forgot-password và /register (đã có sẵn ở chân form).
  const loginNoticeFrom = (location.state as { from?: unknown } | null)?.from;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const result = await login(email, password);
    setLoading(false);

    if (result.ok) {
      navigate(getAuthRedirectTarget(location.state), { replace: true });
    } else {
      setError(result.error || 'Đăng nhập thất bại');
    }
  };

  return (
    <AuthLayout title="Đăng nhập" subtitle="Articles Practice">
      <form onSubmit={handleSubmit} className="space-y-5">
        {loginNoticeFrom ? (
          <div role="status" className="px-4 py-3 rounded-xl bg-violet-500/10 border border-violet-500/20 text-violet-200 text-sm">
            Bạn cần đăng nhập để tiếp tục — đăng nhập xong bạn sẽ quay lại trang vừa mở.
          </div>
        ) : null}
        {error && (
          <div role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="login-email" className="block text-sm text-white/70 mb-1.5">Email</label>
          <input
            id="login-email"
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
          <label htmlFor="login-password" className="block text-sm text-white/70 mb-1.5">Mật khẩu</label>
          <PasswordInput
            id="login-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
            placeholder="Nhập mật khẩu"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
        </button>

        {/* A11y (P1-21): chữ phụ theo sàn --text-muted (white/65 → ≥4.5:1);
            link chữ ở chân form cao tối thiểu 40px để đủ vùng chạm. */}
        <div className="text-center space-y-2 text-sm">
          <Link to="/forgot-password" state={location.state} className="text-violet-400 hover:text-violet-300 transition-colors flex min-h-[40px] items-center justify-center">
            Quên mật khẩu?
          </Link>
          <p className="text-white/65">
            Chưa có tài khoản?{' '}
            <Link to="/register" state={location.state} className="text-violet-400 hover:text-violet-300 transition-colors inline-flex min-h-[40px] items-center px-1">
              Đăng ký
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
