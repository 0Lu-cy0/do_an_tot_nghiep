import { useCallback, useState } from 'react';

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

export function useSidebarPreference(isPracticePage: boolean) {
  const [preference, setPreference] = useState<SidebarCollapsePreference>(() =>
    readSidebarCollapsePreference(),
  );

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
