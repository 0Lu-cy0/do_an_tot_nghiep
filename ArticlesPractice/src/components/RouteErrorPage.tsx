/**
 * RouteErrorPage — trang lỗi gốc của data router (errorElement ở
 * route cha trong App.tsx), thay cho màn hình vỡ mặc định của
 * React Router. Hai trường hợp:
 * - Lỗi chunk do tab cũ lệch phiên bản sau deploy: tự tải lại trang
 *   một lần (qua reloadOnceForNewVersion) để lấy bản mới; nếu vẫn
 *   lỗi thì hiện nút tải lại bằng tay.
 * - Mọi lỗi khác: thông báo thân thiện + nút Tải lại trang / Về
 *   trang chủ. Không phụ thuộc store hay dữ liệu nào khác — trang
 *   này phải dựng được ngay cả khi phần còn lại của app đã vỡ.
 */

import { useEffect } from 'react';
import { useRouteError } from 'react-router-dom';
import { isChunkLoadError, reloadOnceForNewVersion } from '../utils/chunkReload';
// ĐỢT 2 — RÀ SOÁT UI/UX (P8): chỉ import HẰNG SỐ class của nút chính
// (module ui/Button không kéo theo store/dữ liệu nào) — trang lỗi vẫn
// dựng được khi phần còn lại của app đã vỡ, như ràng buộc ở đầu file.
import { primaryButtonClassName } from './ui/Button';

export default function RouteErrorPage() {
  const error = useRouteError();
  const chunkError = isChunkLoadError(error);

  useEffect(() => {
    if (chunkError) reloadOnceForNewVersion();
  }, [chunkError]);

  return (
    // ĐỢT 2 — RÀ SOÁT UI/UX (P8): nền trang về token --bg của app
    // (trước là hex nền riêng của module game, lệch hệ app)
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 text-white">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
        <p className="text-4xl" aria-hidden="true">
          {chunkError ? '🔄' : '⚠️'}
        </p>
        <h1 className="mt-4 text-xl font-bold">
          {chunkError ? 'Ứng dụng vừa có bản mới' : 'Đã xảy ra lỗi ngoài ý muốn'}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-400">
          {chunkError
            ? 'Trang bạn đang mở thuộc phiên bản cũ nên không tải được phần mới nhất. Hãy tải lại trang để dùng bản mới — tiến độ học của bạn đã được lưu an toàn.'
            : 'Có lỗi khi mở trang này. Bạn thử tải lại trang, hoặc quay về trang chủ và mở lại sau.'}
        </p>
        <div className="mt-6 flex flex-col gap-2">
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P8): nút thử lại dùng bề mặt nút chính
              dùng chung primaryButtonClassName (nền --accent + chữ
              --on-accent + mép --accent-lip) thay cặp hex accent
              chép tay — đồng thời hết chữ trắng trên nền accent. */}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={`min-h-[44px] w-full rounded-xl font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
          >
            Tải lại trang
          </button>
          <a
            href="/"
            className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/15 font-medium text-gray-200 transition-colors hover:bg-white/5"
          >
            Về trang chủ
          </a>
        </div>
      </div>
    </div>
  );
}
