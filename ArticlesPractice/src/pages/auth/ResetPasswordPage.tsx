/**
 * ResetPasswordPage — Reset password using token from email link
 * Spec: P22, FR-07, AC-07, AC-08
 */

import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import PasswordInput from './PasswordInput';

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  // Giữ token trong state của lần render đầu, rồi xoá ngay khỏi thanh
  // địa chỉ: token đặt lại mật khẩu không nên nằm lại trong URL (lịch
  // sử trình duyệt, ảnh chụp màn hình, log truy cập).
  const [token] = useState(() => searchParams.get('token') || '');

  useEffect(() => {
    if (searchParams.get('token')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [searchParams]);
  const resetPassword = useAuthStore((s) => s.resetPassword);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Lỗi theo trường, kiểm tra ngay phía client trước khi gọi API.
  const passwordError =
    newPassword.length > 0 && newPassword.length < 8
      ? 'Mật khẩu phải có ít nhất 8 ký tự'
      : '';
  const showPasswordError =
    passwordError !== '' &&
    (passwordTouched || confirmPassword.length > 0 || submitAttempted);
  const confirmError =
    confirmPassword.length > 0 && confirmPassword !== newPassword
      ? 'Mật khẩu xác nhận không khớp'
      : '';
  const showConfirmError =
    confirmError !== '' && (confirmTouched || submitAttempted);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitAttempted(true);

    if (newPassword.length < 8) {
      setPasswordTouched(true);
      return;
    }
    if (newPassword !== confirmPassword) {
      setConfirmTouched(true);
      return;
    }

    if (!token) {
      setError('Mã đặt lại mật khẩu không hợp lệ. Vui lòng yêu cầu liên kết mới.');
      return;
    }

    setLoading(true);
    const result = await resetPassword(token, newPassword);
    setLoading(false);

    if (result.ok) {
      setSuccess(true);
    } else {
      setError(result.error || 'Đặt lại mật khẩu thất bại');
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
          <span className="text-4xl mb-3 block">🔑</span>
          <h1 className="text-2xl font-bold bg-gradient-to-r from-violet-400 to-indigo-400 bg-clip-text text-transparent">
            Đặt lại mật khẩu
          </h1>
          <p className="text-sm text-white/65 mt-1">Nhập mật khẩu mới cho tài khoản của bạn</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#111122] p-6">
          {success ? (
            <div className="text-center space-y-4">
              <div className="text-4xl">✅</div>
              <p className="text-white/70 text-sm">Mật khẩu đã được đặt lại thành công!</p>
              <Link
                to="/login"
                className="inline-block px-6 py-3 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20"
              >
                Đăng nhập ngay
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
                  {error}
                </div>
              )}

              {!token && (
                <div className="px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-sm">
                  Không tìm thấy mã đặt lại mật khẩu trong đường dẫn. Vui lòng dùng liên kết trong email của bạn.
                </div>
              )}

              <div>
                <label htmlFor="reset-new-password" className="block text-sm text-white/70 mb-1.5">Mật khẩu mới</label>
                <PasswordInput
                  id="reset-new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  onBlur={() => setPasswordTouched(true)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Tối thiểu 8 ký tự"
                  error={showPasswordError ? passwordError : undefined}
                />
              </div>

              <div>
                <label htmlFor="reset-confirm-password" className="block text-sm text-white/70 mb-1.5">Xác nhận mật khẩu</label>
                <PasswordInput
                  id="reset-confirm-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  onBlur={() => setConfirmTouched(true)}
                  required
                  autoComplete="new-password"
                  placeholder="Nhập lại mật khẩu mới"
                  error={showConfirmError ? confirmError : undefined}
                />
              </div>

              <button
                type="submit"
                disabled={loading || !token}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? 'Đang xử lý...' : 'Đặt lại mật khẩu'}
              </button>

              {/* A11y (P1-21): link phụ theo sàn --text-muted (white/65 → ≥4.5:1),
                  cao tối thiểu 40px để đủ vùng chạm. */}
              <div className="text-center">
                <Link to="/login" className="text-white/65 hover:text-white/85 text-sm transition-colors inline-flex min-h-[40px] items-center justify-center px-2">
                  ← Quay lại đăng nhập
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
