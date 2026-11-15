/**
 * EmailVerificationBanner — Dải nhắc xác thực email (XÁC THỰC
 * EMAIL + AUTH-01, 15/11/2026, Mô hình A).
 *
 * Chỉ hiện cho tài khoản ĐÃ đăng nhập mà server báo emailVerified
 * === false tường minh. Nút "Xác thực ngay" mở SettingsModal ở tab
 * Tài khoản (nơi có khối xác thực). Nút tắt (✕) chỉ tắt TRONG
 * PHIÊN trình duyệt (sessionStorage) — không lưu vĩnh viễn, lần mở
 * app sau vẫn nhắc lại vì đây là việc bảo vệ tài khoản chưa xong.
 * Gắn ở đầu khu vực nội dung của các biến thể layout đã đăng nhập
 * trong App.tsx; nhánh khách/auth không gắn.
 */

import { useState } from 'react';
import { useAuthStore } from '../stores/useAuthStore';
import { useSettingsModalStore } from '../stores/useSettingsModalStore';

const DISMISS_KEY = 'app:emailVerificationBannerDismissed';

function readDismissed(): boolean {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export default function EmailVerificationBanner() {
  const account = useAuthStore((s) => s.account);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const openModal = useSettingsModalStore((s) => s.openModal);
  const [dismissed, setDismissed] = useState<boolean>(readDismissed);

  if (!isAuthenticated || !account || account.emailVerified !== false || dismissed) {
    return null;
  }

  const handleDismiss = () => {
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // sessionStorage không khả dụng — vẫn tắt trong phiên React này.
    }
    setDismissed(true);
  };

  return (
    <div
      role="status"
      data-testid="email-verification-banner"
      className="border-b border-[color-mix(in_srgb,var(--accent)_25%,transparent)] bg-[var(--accent-soft)] px-4 py-2.5"
    >
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="min-w-0 flex-1 text-sm text-white/85">
          Bạn chưa xác thực email{' '}
          <span className="font-medium text-white">{account.email}</span> — xác
          thực để bảo vệ tài khoản và dùng được đăng nhập bằng Google.
        </p>
        <button
          type="button"
          onClick={() => openModal('account')}
          className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          Xác thực ngay
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Tắt nhắc xác thực trong phiên này"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          <span aria-hidden="true" className="text-base leading-none">✕</span>
        </button>
      </div>
    </div>
  );
}
