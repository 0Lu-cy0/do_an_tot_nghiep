// @vitest-environment jsdom
/**
 * Test cho PM-01 ở tầng cài đặt — công tắc "Gõ cả dấu câu"
 * (AppSettings.punctuationMode):
 *
 *  1. Mặc định TẮT trong DEFAULT_SETTINGS (giữ hành vi auto-skip cũ
 *     cho mọi người dùng hiện hữu).
 *  2. Đổi qua store dùng chung (useSettingsStore) thì MỌI nơi đọc
 *     (trang Cài đặt, panel chỉnh nhanh, nút gạt ở PracticePage —
 *     tất cả đều qua useSettings()) thấy cùng một giá trị ngay lập
 *     tức, và giá trị được persist xuống localStorage.
 *  3. Settings đã lưu từ TRƯỚC khi có khoá này (client cũ, JSON
 *     thiếu punctuationMode) nạp lại vẫn ra TẮT nhờ merge với
 *     DEFAULT_SETTINGS; settings đã lưu BẬT thì nạp lại vẫn BẬT.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSettings, useSettingsStore, DEFAULT_SETTINGS } from '../../hooks/useSettings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.getState().resetSettings();
  localStorage.clear();
});

describe('PM-01 — cài đặt punctuationMode', () => {
  it('mặc định TẮT', () => {
    expect(DEFAULT_SETTINGS.punctuationMode).toBe(false);
    expect(useSettingsStore.getState().settings.punctuationMode).toBe(false);
  });

  it('đổi ở một nơi → nơi khác đọc cùng giá trị ngay (store dùng chung) + persist localStorage', () => {
    const seen: boolean[] = [];
    const roots: Root[] = [];
    const containers: HTMLDivElement[] = [];

    // Hai "nơi hiển thị" độc lập cùng đọc qua useSettings()
    function mountReader() {
      const container = document.createElement('div');
      document.body.appendChild(container);
      containers.push(container);
      const root = createRoot(container);
      roots.push(root);
      function Reader() {
        const { settings } = useSettings();
        seen.push(settings.punctuationMode);
        return null;
      }
      act(() => {
        root.render(createElement(Reader));
      });
    }

    mountReader();
    mountReader();
    seen.length = 0;

    act(() => {
      useSettingsStore.getState().updateSettings({ punctuationMode: true });
    });

    // Cả hai reader đều re-render với giá trị mới giống hệt nhau
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((v) => v === true)).toBe(true);
    expect(useSettingsStore.getState().settings.punctuationMode).toBe(true);

    const persisted = JSON.parse(localStorage.getItem('app_settings')!);
    expect(persisted.punctuationMode).toBe(true);

    for (const root of roots) act(() => root.unmount());
    for (const c of containers) c.remove();
  });

  it('settings cũ thiếu khoá punctuationMode → nạp lại vẫn TẮT; đã lưu BẬT → nạp lại vẫn BẬT', async () => {
    // Client cũ: JSON chưa từng có punctuationMode
    localStorage.setItem('app_settings', JSON.stringify({ defaultVolume: 55 }));
    vi.resetModules();
    const freshOld = await import('../../hooks/useSettings');
    expect(freshOld.useSettingsStore.getState().settings.punctuationMode).toBe(false);
    expect(freshOld.useSettingsStore.getState().settings.defaultVolume).toBe(55);

    // Đã từng bật và lưu lại
    localStorage.setItem('app_settings', JSON.stringify({ punctuationMode: true }));
    vi.resetModules();
    const freshOn = await import('../../hooks/useSettings');
    expect(freshOn.useSettingsStore.getState().settings.punctuationMode).toBe(true);
  });
});
