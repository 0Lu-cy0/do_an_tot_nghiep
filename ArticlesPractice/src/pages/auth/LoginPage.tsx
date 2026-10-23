/**
 * LoginPage — Email + Password login form
 * Spec: P21, FR-02
 */

import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import PasswordInput from './PasswordInput';

/**
 * Đích điều hướng sau khi đăng nhập thành công: trang người dùng đang
 * dở do nơi gọi truyền qua location.state.from (chuỗi đường dẫn hoặc
 * object location của React Router). Không có thì về trang chủ.
 */
function getRedirectTarget(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  if (typeof from === 'string' && from) return from;
  if (from && typeof from === 'object') {
    const loc = from as { pathname?: string; search?: string; hash?: string };
    if (loc.pathname) return `${loc.pathname}${loc.search ?? ''}${loc.hash ?? ''}`;
  }
  return '/';
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const login = useAuthStore((s) => s.login);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const result = await login(email, password);
    setLoading(false);

    if (result.ok) {
      navigate(getRedirectTarget(location.state), { replace: true });
    } else {
      setError(result.error || 'Đăng nhập thất bại');
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a1a] flex items-center justify-center px-4">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/5 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/5 rounded-full blur-[128px]" />
      </div>

      <div className="relative z-10 w-full max-w-md">
        <div className="text-center mb-8">
          <span className="text-4xl mb-3 block">🎧</span>
          <h1 className="text-2xl font-bold bg-gradient-to-r from-violet-400 to-indigo-400 bg-clip-text text-transparent">
            Đăng nhập
          </h1>
          <p className="text-sm text-white/65 mt-1">Articles Practice</p>
        </div>

        <form onSubmit={handleSubmit} className="rounded-2xl border border-white/10 bg-[#111122] p-6 space-y-5">
          {error && (
            <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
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
      </div>
    </div>
  );
}
