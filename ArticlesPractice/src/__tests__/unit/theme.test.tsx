// @vitest-environment jsdom
/**
 * Test THEME NEO (2026-11-16) — hệ hai theme giao diện:
 *
 *  1. Mặc định 'classic' trong DEFAULT_SETTINGS (theme hiện hành là
 *     mặc định cho mọi người dùng hiện hữu).
 *  2. Nạp từ localStorage: đã lưu 'neo' → neo; giá trị lạ/thiếu →
 *     'classic' (chuẩn hoá ở loadInitialSettings, rác không lọt
 *     vào store).
 *  3. Đổi theme qua store: thuộc tính data-theme trên <html> đổi
 *     NGAY (áp bởi subscription ở useSettings) + persist xuống
 *     app_settings; về 'classic' thì GỠ thuộc tính. Khôi phục mặc
 *     định cũng đưa theme về 'classic'.
 *  4. ThemeToggle: render hai lựa chọn với aria-pressed đúng trạng
 *     thái; bấm là đổi store + data-theme ngay (không reload).
 *  5. Thẻ Theme trong SettingsModal (tab Hiển thị): bấm thẻ
 *     "Neo-brutalism" đổi cùng một nguồn sự thật với toggle.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Mock hai hàm gọi API của cấu hình học (như settingsLayout) —
// SettingsModal mount VocabSettingsSection ở tab Học tập.
vi.mock('../../services/vocab', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/vocab')>();
  return {
    ...actual,
    getVocabSettings: vi.fn().mockResolvedValue(null),
    updateVocabSettings: vi.fn(),
  };
});

import { DEFAULT_SETTINGS, useSettingsStore } from '../../hooks/useSettings';
import { normalizeTheme, readStoredTheme } from '../../utils/theme';
import ThemeToggle from '../../components/ThemeToggle';
import SettingsModal from '../../components/SettingsModal';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  useSettingsStore.getState().resetSettings();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
  useSettingsModalStore.getState().closeModal();
});

function mount(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(() => <>{node}</>));
  });
  return container;
}

async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('THEME NEO — store + lưu trữ', () => {
  it('mặc định classic trong DEFAULT_SETTINGS và trong store', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('classic');
    expect(useSettingsStore.getState().settings.theme).toBe('classic');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('normalizeTheme: chỉ neo là neo, mọi giá trị lạ về classic', () => {
    expect(normalizeTheme('neo')).toBe('neo');
    expect(normalizeTheme('classic')).toBe('classic');
    expect(normalizeTheme('dark')).toBe('classic');
    expect(normalizeTheme('NEO')).toBe('classic');
    expect(normalizeTheme(undefined)).toBe('classic');
    expect(normalizeTheme(null)).toBe('classic');
    expect(normalizeTheme(42)).toBe('classic');
  });

  it('nạp từ localStorage: neo giữ neo; giá trị lạ và JSON hỏng về classic', async () => {
    localStorage.setItem('app_settings', JSON.stringify({ theme: 'neo' }));
    expect(readStoredTheme()).toBe('neo');
    vi.resetModules();
    const freshNeo = await import('../../hooks/useSettings');
    expect(freshNeo.useSettingsStore.getState().settings.theme).toBe('neo');
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');

    localStorage.setItem('app_settings', JSON.stringify({ theme: 'solarized' }));
    expect(readStoredTheme()).toBe('classic');
    vi.resetModules();
    const freshJunk = await import('../../hooks/useSettings');
    expect(freshJunk.useSettingsStore.getState().settings.theme).toBe('classic');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);

    localStorage.setItem('app_settings', '{không phải json');
    expect(readStoredTheme()).toBe('classic');
  });

  it('đổi qua store: data-theme áp ngay + persist; về classic thì gỡ thuộc tính', () => {
    act(() => {
      useSettingsStore.getState().updateSettings({ theme: 'neo' });
    });
    expect(useSettingsStore.getState().settings.theme).toBe('neo');
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');
    expect(JSON.parse(localStorage.getItem('app_settings')!).theme).toBe('neo');

    act(() => {
      useSettingsStore.getState().updateSettings({ theme: 'classic' });
    });
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(JSON.parse(localStorage.getItem('app_settings')!).theme).toBe('classic');
  });

  it('khôi phục mặc định đưa theme về classic và gỡ data-theme', () => {
    act(() => {
      useSettingsStore.getState().updateSettings({ theme: 'neo' });
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');
    act(() => {
      useSettingsStore.getState().resetSettings();
    });
    expect(useSettingsStore.getState().settings.theme).toBe('classic');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('THEME NEO — ThemeToggle', () => {
  it('render hai lựa chọn, aria-pressed khớp theme hiện tại', () => {
    const el = mount(createElement(ThemeToggle));
    const classicBtn = el.querySelector('[data-theme-option="classic"]') as HTMLButtonElement;
    const neoBtn = el.querySelector('[data-theme-option="neo"]') as HTMLButtonElement;
    expect(classicBtn).not.toBeNull();
    expect(neoBtn).not.toBeNull();
    expect(classicBtn.textContent).toContain('Mặc định');
    expect(neoBtn.textContent).toContain('Neo-brutalism');
    expect(classicBtn.getAttribute('aria-pressed')).toBe('true');
    expect(neoBtn.getAttribute('aria-pressed')).toBe('false');
    expect(el.querySelector('[data-testid="theme-toggle"]')?.getAttribute('aria-label')).toBe(
      'Đổi theme giao diện',
    );
  });

  it('bấm Neo-brutalism → store + data-theme đổi ngay; bấm Mặc định → quay lại', () => {
    const el = mount(createElement(ThemeToggle));
    const neoBtn = el.querySelector('[data-theme-option="neo"]') as HTMLButtonElement;
    act(() => {
      neoBtn.click();
    });
    expect(useSettingsStore.getState().settings.theme).toBe('neo');
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');
    expect(neoBtn.getAttribute('aria-pressed')).toBe('true');

    const classicBtn = el.querySelector('[data-theme-option="classic"]') as HTMLButtonElement;
    act(() => {
      classicBtn.click();
    });
    expect(useSettingsStore.getState().settings.theme).toBe('classic');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('THEME NEO — thẻ Theme trong SettingsModal', () => {
  it('hai thẻ lựa chọn ở panel Hiển thị; bấm Neo-brutalism đổi cùng nguồn với toggle', async () => {
    mount(createElement(SettingsModal));
    act(() => {
      useSettingsModalStore.getState().openModal('display');
    });
    await flush();

    const panel = document.querySelector('[data-settings-panel="display"]')!;
    const neoCard = panel.querySelector('[data-theme-option="neo"]') as HTMLButtonElement;
    const classicCard = panel.querySelector('[data-theme-option="classic"]') as HTMLButtonElement;
    expect(neoCard).not.toBeNull();
    expect(classicCard).not.toBeNull();
    expect(classicCard.getAttribute('aria-pressed')).toBe('true');
    expect(neoCard.getAttribute('aria-pressed')).toBe('false');

    act(() => {
      neoCard.click();
    });
    expect(useSettingsStore.getState().settings.theme).toBe('neo');
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');
    expect(neoCard.getAttribute('aria-pressed')).toBe('true');
  });
});
