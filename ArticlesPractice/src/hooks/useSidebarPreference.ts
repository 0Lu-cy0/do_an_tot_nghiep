import { useCallback, useEffect, useState } from 'react';

/**
 * Lựa chọn thu/mở sidebar do user tự bấm (nút ở chân sidebar).
 *
 * Quy tắc hiệu lực: `lựaChọnUser ?? đangỞTrangLuyện` — chưa từng bấm
 * thì giữ hành vi cũ (trang luyện tự thu rail, trang khác mở rộng);
 * đã bấm thì lựa chọn áp cho mọi trang, kể cả trang luyện.
 *
 * Lưu trữ: khóa riêng `app:sidebarCollapsed` (tiền lệ khóa `app:*`
 * của App.tsx), giá trị '1' = thu, '0' = mở; vắng khóa = chưa chọn.
 * Không gộp vào `app_settings` vì đây là lựa chọn bố cục của khung
 * app, không phải cài đặt học tập, và cần đọc được ngay khi App
 * dựng layout — trước mọi luồng cài đặt.
 */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'app:sidebarCollapsed';

/** null = user chưa từng bấm nút thu/mở. */
export type SidebarCollapsePreference = boolean | null;

export function readSidebarCollapsePreference(): SidebarCollapsePreference {
  try {
    const raw = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return null;
  } catch {
    // localStorage không khả dụng (bị chặn): coi như chưa chọn.
    return null;
  }
}

export function resolveSidebarCollapsed(
  preference: SidebarCollapsePreference,
  isPracticePage: boolean,
): boolean {
  return preference ?? isPracticePage;
}

function persistSidebarCollapsePreference(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // Không ghi được: lựa chọn chỉ sống trong phiên hiện tại, app vẫn chạy.
  }
}

/**
 * Sự kiện nội bộ báo "lựa chọn thu/mở đã bị đặt lại về mặc định"
 * (B13). Khác các khoá `app:*` còn lại, trạng thái này sống trong
 * useState của App (không phải store dùng chung) nên việc xoá khoá
 * ở nơi khác (nút Khôi phục mặc định) cần một tín hiệu để hook đang
 * mount tự đưa preference về null ngay, không chờ tải lại trang.
 */
export const SIDEBAR_PREFERENCE_RESET_EVENT = 'app:sidebarPreferenceReset';

/**
 * Đặt lại lựa chọn thu/mở sidebar về MẶC ĐỊNH: xoá khoá
 * localStorage (vắng khoá = chưa chọn = quy tắc cũ trang luyện tự
 * thu, trang khác mở) + phát sự kiện để hook đang mount áp dụng
 * ngay. Dùng bởi resetSettings (hooks/useSettings.ts).
 */
export function clearSidebarCollapsePreference(): void {
  try {
    localStorage.removeItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
  } catch {
    // Không xoá được khoá: sự kiện bên dưới vẫn đưa state về mặc định.
  }
  try {
    window.dispatchEvent(new Event(SIDEBAR_PREFERENCE_RESET_EVENT));
  } catch {
    // Môi trường không có window (SSR/test lạ): bỏ qua tín hiệu.
  }
}

export function useSidebarPreference(isPracticePage: boolean) {
  const [preference, setPreference] = useState<SidebarCollapsePreference>(() =>
    readSidebarCollapsePreference(),
  );

  // B13: nút Khôi phục mặc định xoá khoá ở nơi khác — nghe sự kiện
  // đặt lại để preference về null (mặc định) ngay trong phiên.
  useEffect(() => {
    const onReset = () => setPreference(null);
    window.addEventListener(SIDEBAR_PREFERENCE_RESET_EVENT, onReset);
    return () => window.removeEventListener(SIDEBAR_PREFERENCE_RESET_EVENT, onReset);
  }, []);

  const collapsed = resolveSidebarCollapsed(preference, isPracticePage);

  // Bấm nút = đảo trạng thái HIỆU LỰC hiện tại và chốt thành lựa chọn.
  const toggleCollapsed = useCallback(() => {
    setPreference((prev) => {
      const next = !resolveSidebarCollapsed(prev, isPracticePage);
      persistSidebarCollapsePreference(next);
      return next;
    });
  }, [isPracticePage]);

  return { collapsed, toggleCollapsed };
}
