/**
 * AuthLayout — Khung dùng chung cho cả 4 trang xác thực (P1-18).
 *
 * Trước đây mỗi trang tự chép lại khung (nền, quầng sáng, thẻ form) và
 * mỗi trang một emoji thương hiệu khác nhau (🎧/🔒/🔑/📧). Nay khung
 * chỉ còn một nguồn duy nhất tại đây: nền trang + một dấu hiệu thương
 * hiệu duy nhất (ô gradient có icon tai nghe — cùng nhận diện với
 * trang chủ) + tiêu đề/phụ đề theo trang + thẻ form dùng chung một
 * nền thẻ `bg-[#111122]` như các panel trong app (AudioPlayer,
 * SettingsPanel, StatsPage…).
 *
 * P2-16 cũng xử lý tại đây: người đã có phiên đăng nhập hợp lệ mở lại
 * bất kỳ trang auth nào (/login, /register, /forgot-password,
 * /reset-password) sẽ được chuyển thẳng về đích điều hướng thay vì
 * thấy lại form — tránh cảm giác "bị đăng xuất" khi bấm nhầm link cũ.
 * Quyết định chỉ đưa ra SAU khi kiểm tra phiên kết thúc (isLoading =
 * false): trong lúc chờ, layout hiện màn hình chờ phiên như phần còn
 * lại của app, tuyệt đối không chớp form rồi mới chuyển hướng. Luồng
 * đặt lại mật khẩu bằng link email khi CHƯA đăng nhập không bị ảnh
 * hưởng: chưa có phiên thì form hiện bình thường.
 */

import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';

/**
 * Đích điều hướng cho người đã đăng nhập: trang người dùng đang dở do
 * nơi gọi truyền qua location.state.from (chuỗi đường dẫn hoặc object
 * location của React Router — RequireAuth gửi dạng object). Không có
 * thì về trang chủ. Dùng chung cho cả cổng P2-16 tại layout này lẫn
 * điều hướng sau khi đăng nhập/đăng ký thành công ở từng trang, để
 * hai đường điều hướng luôn về cùng một đích.
 */
export function getAuthRedirectTarget(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  if (typeof from === 'string' && from) return from;
  if (from && typeof from === 'object') {
    const loc = from as { pathname?: string; search?: string; hash?: string };
    if (loc.pathname) return `${loc.pathname}${loc.search ?? ''}${loc.hash ?? ''}`;
  }
  return '/';
}

/**
 * Màn hình chờ trong lúc phiên đang được kiểm tra — cùng mẫu với màn
 * hình chờ ở HomeRoute/RequireAuth trong App, để trải nghiệm chờ nhất
 * quán toàn app.
 */
function AuthSessionCheckingScreen() {
  return (
    <div
      className="flex min-h-screen items-center justify-center bg-[#0a0a1a] px-4 text-white"
      role="status"
      aria-label="Đang kiểm tra phiên đăng nhập"
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <div
          className="h-11 w-11 animate-spin rounded-full border-2 border-white/15 border-t-violet-400"
          aria-hidden="true"
        />
        <p className="text-sm text-white/60">Đang kiểm tra phiên đăng nhập…</p>
      </div>
    </div>
  );
}

interface AuthLayoutProps {
  /** Tiêu đề trang, ví dụ "Đăng nhập", "Quên mật khẩu". */
  title: string;
  /** Dòng mô tả ngắn dưới tiêu đề. */
  subtitle: string;
  children: ReactNode;
}

export default function AuthLayout({ title, subtitle, children }: AuthLayoutProps) {
  const account = useAuthStore((s) => s.account);
  const isLoading = useAuthStore((s) => s.isLoading);
  const location = useLocation();

  // P2-16: chờ kiểm tra phiên xong mới quyết định; đã đăng nhập thì
  // rời trang auth ngay, không render form.
  if (isLoading) return <AuthSessionCheckingScreen />;
  if (account) {
    return <Navigate to={getAuthRedirectTarget(location.state)} replace />;
  }

  return (
    <div className="min-h-screen bg-[#0a0a1a] flex items-center justify-center px-4">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/5 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/5 rounded-full blur-[128px]" />
      </div>

      <div className="relative z-10 w-full max-w-md">
        <div className="text-center mb-8">
          {/* Dấu hiệu thương hiệu duy nhất cho mọi trang auth (P1-18):
              ô gradient + icon tai nghe, thay cho emoji riêng từng trang. */}
          <div
            className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-lg shadow-violet-600/25"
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
                d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 19v-8a9 9 0 0 1 18 0v8"
              />
            </svg>
          </div>
          <h1 className="text-2xl font-bold bg-gradient-to-r from-violet-400 to-indigo-400 bg-clip-text text-transparent">
            {title}
          </h1>
          {/* Chữ phụ theo sàn --text-muted (white/65 → ≥4.5:1) — giữ
              nguyên giá trị Đội E đã nâng ở Đợt 3 (P1-21). */}
          <p className="text-sm text-white/65 mt-1">{subtitle}</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#111122] p-6">
          {children}
        </div>
      </div>
    </div>
  );
}
