/**
 * ForgotPasswordPage — Request password reset email
 * Spec: P22, FR-06, AC-06
 * Always shows the same generic message regardless of whether email exists
 *
 * Khung trang do AuthLayout cung cấp (P1-18); khối thành công dùng
 * cùng một mẫu với ResetPasswordPage: vòng tròn icon emerald + nút
 * chính gradient "Đăng nhập ngay" + link "← Về trang chủ".
 */

import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import AuthLayout from './AuthLayout';

export default function ForgotPasswordPage() {
  const forgotPassword = useAuthStore((s) => s.forgotPassword);

  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const result = await forgotPassword(email);
    setLoading(false);

    if (result.ok) {
      setSubmitted(true);
      setMessage(result.message || 'Nếu email của bạn đã được đăng ký, chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu.');
    } else {
      setError(result.error || 'Yêu cầu thất bại');
    }
  };

  return (
    <AuthLayout title="Quên mật khẩu" subtitle="Nhập email để nhận liên kết đặt lại mật khẩu">
      {submitted ? (
        <div className="text-center space-y-4">
          <div
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-emerald-400/20 bg-emerald-400/10 text-emerald-300"
            aria-hidden="true"
          >
            <svg
              className="h-6 w-6"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75"
              />
            </svg>
          </div>
          <p className="text-white/70 text-sm">{message}</p>
          <Link
            to="/login"
            className="inline-block px-6 py-3 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20"
          >
            Đăng nhập ngay
          </Link>
          <Link to="/" className="text-white/65 hover:text-white/85 transition-colors flex min-h-[40px] items-center justify-center text-xs">
            ← Về trang chủ
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="forgot-email" className="block text-sm text-white/70 mb-1.5">Email</label>
            <input
              id="forgot-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/50 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent transition-all"
              placeholder="ban@vidu.com"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Đang gửi...' : 'Gửi liên kết đặt lại mật khẩu'}
          </button>

          {/* A11y (P1-21): link phụ theo sàn --text-muted (white/65 → ≥4.5:1),
              cao tối thiểu 40px để đủ vùng chạm. P1-18: thêm link về
              trang chủ như Login/Register. */}
          <div className="text-center space-y-2">
            <Link to="/login" className="text-white/65 hover:text-white/85 text-sm transition-colors inline-flex min-h-[40px] items-center justify-center px-2">
              ← Quay lại đăng nhập
            </Link>
            <Link to="/" className="text-white/65 hover:text-white/85 transition-colors flex min-h-[40px] items-center justify-center text-xs">
              ← Về trang chủ
            </Link>
          </div>
        </form>
      )}
    </AuthLayout>
  );
}
