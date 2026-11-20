import { useEffect } from 'react';
import { reportTimezone } from '../services/streak';
import { useAuthStore } from '../stores/useAuthStore';

/**
 * STREAK (2026-11-20): báo múi giờ thiết bị cho server khi app nạp
 * với user đã đăng nhập — server cần múi giờ để bucket "ngày
 * luyện" (03:00 → 03:00) đúng theo nơi người học sống, và để tự
 * chữa khi họ đi du lịch đổi múi giờ.
 *
 * Chỉ gọi khi múi giờ KHÁC lần báo thành công trước (lưu ở
 * localStorage khoá riêng 'app:streakTimezoneReported') — không
 * bắn request mỗi lần mở app. Lỗi (mạng, server) bị nuốt: lần nạp
 * sau sẽ thử lại vì cờ chỉ ghi sau khi báo thành công.
 */
const TZ_REPORTED_KEY = 'app:streakTimezoneReported';

export function useStreakTimezoneReport(): void {
  const account = useAuthStore((s) => s.account);

  useEffect(() => {
    if (!account) return;
    let tz: string | undefined;
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return;
    }
    if (!tz) return;
    try {
      if (localStorage.getItem(TZ_REPORTED_KEY) === tz) return;
    } catch {
      // localStorage không khả dụng — cứ báo (server lưu trùng vô hại).
    }
    let cancelled = false;
    reportTimezone(tz)
      .then(() => {
        if (cancelled) return;
        try {
          localStorage.setItem(TZ_REPORTED_KEY, tz);
        } catch {
          // Không ghi được cờ — lần sau báo lại, server idempotent theo giá trị.
        }
      })
      .catch(() => {
        // Nuốt lỗi: streak không được làm phiền luồng chính.
      });
    return () => {
      cancelled = true;
    };
  }, [account]);
}
