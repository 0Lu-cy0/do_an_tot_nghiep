/**
 * LoginScreen — Word Chain module
 * Màn hình dự phòng khi chưa có phiên tài khoản: chính sách mức chặt —
 * Nối Từ chỉ dành cho tài khoản, không còn tạo hồ sơ khách tại đây.
 * Điều hướng sang /login hoặc /register (mang state from để quay lại
 * /word-chain sau khi đăng nhập), cộng nút thử lại nạp hồ sơ phòng khi
 * phiên đã có nhưng lần nạp trước lỗi mạng.
 * Spec: Section 8.1, screen 1
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useWordChainStore } from '../../stores/wordChainStore';

export default function LoginScreen() {
  const navigate = useNavigate();
  const loadUser = useWordChainStore((s) => s.loadUser);
  const [retrying, setRetrying] = useState(false);

  const goLogin = () => navigate('/login', { state: { from: '/word-chain' } });
  const goRegister = () => navigate('/register', { state: { from: '/word-chain' } });

  const handleRetry = async () => {
    setRetrying(true);
    await loadUser();
    setRetrying(false);
  };

  return (
    <div className="flex items-center justify-center min-h-[80vh] p-4">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="text-5xl mb-4">🔗</div>
          <h1 className="text-3xl font-bold bg-gradient-to-r from-emerald-400 to-teal-400 bg-clip-text text-transparent">
            Nối Từ cần có tài khoản
          </h1>
          <p className="text-gray-400 mt-2 text-sm">
            Đăng nhập để vào sảnh Nối Từ và giữ điểm RP, thứ hạng của bạn trên mọi thiết bị.
          </p>
        </div>

        {/* Actions */}
        <div className="bg-white/[0.03] backdrop-blur-xl border border-white/10 rounded-2xl p-6 space-y-3">
          <button
            type="button"
            onClick={goLogin}
            className="w-full py-3 px-6 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-semibold rounded-xl transition-all hover:shadow-lg hover:shadow-emerald-500/25"
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={goRegister}
            className="w-full py-3 px-6 bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold rounded-xl transition-all"
          >
            Đăng ký
          </button>
          <button
            type="button"
            onClick={handleRetry}
            disabled={retrying}
            className="w-full py-2.5 px-6 text-gray-400 hover:text-white text-sm font-medium rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {retrying ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Đang thử lại...
              </span>
            ) : (
              'Đã đăng nhập rồi? Thử tải lại hồ sơ'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
