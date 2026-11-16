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
 *  6. Hiệu ứng lan tròn (runThemeTransition): không có View
 *     Transitions API / không có toạ độ gốc / prefers-reduced-motion
 *     → áp TỨC THÌ; có API → startViewTransition được gọi, biến gốc
 *     --theme-tx/--theme-ty đúng toạ độ, WAAPI chạy clip-path circle
 *     trên ::view-transition-new(root), theme cuối đúng và dọn sạch
 *     class/biến tạm sau khi xong.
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
import {
  normalizeTheme,
  readStoredTheme,
  runThemeTransition,
  themeOriginFromEvent,
} from '../../utils/theme';
import ThemeToggle from '../../components/ThemeToggle';
import SettingsModal from '../../components/SettingsModal';
import Sidebar from '../../components/Sidebar';
import AppTopBar from '../../components/AppTopBar';
import GuestTopBar from '../../components/GuestTopBar';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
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

describe('THEME NEO — vị trí đặt toggle (hồi quy tràn, sửa 2026-11-16)', () => {
  // Kiểm chứng live sau phát hành đo được: pill hai đoạn rộng
  // 225px đặt ở chân sidebar 220px tràn ~62px khỏi mép sidebar —
  // drawer đóng (layout 'top') vẫn ló khúc cuối pill vào viewport
  // ở góc dưới-trái; pill ở AppTopBar làm hàng ngang vượt khung
  // 1280px, nav bị ép và cắt hai mục cuối ở mọi bề rộng desktop.
  // jsdom không đo layout nên ở đây khoá CẤU TRÚC: Sidebar (mọi
  // trạng thái) và AppTopBar chỉ dùng bản compact một nút;
  // GuestTopBar (đủ rộng, đã kiểm chứng) giữ bản hai đoạn.
  const ACCOUNT = { id: 'acc-1', email: 'demo@example.com', displayName: 'Demo User', avatar: '😀' };

  function seedAccount() {
    useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
  }

  it('Sidebar mở rộng: chân sidebar là toggle compact kèm tên theme, không có pill hai đoạn', () => {
    seedAccount();
    const el = mount(
      createElement(MemoryRouter, null, createElement(Sidebar, { collapsed: false, onToggleCollapsed: () => {} })),
    );
    const aside = el.querySelector('aside')!;
    const toggles = aside.querySelectorAll('[data-testid="theme-toggle"]');
    expect(toggles).toHaveLength(1);
    expect(toggles[0].tagName).toBe('BUTTON');
    expect(aside.querySelector('[data-theme-option]')).toBeNull();
    // Tên theme đang dùng hiện cạnh nút compact (mặc định: classic).
    expect(aside.textContent).toContain('Mặc định');
    // Bấm nút compact vẫn đổi theme qua cùng một store.
    act(() => {
      (toggles[0] as HTMLButtonElement).click();
    });
    expect(useSettingsStore.getState().settings.theme).toBe('neo');
    expect(aside.textContent).toContain('Neo-brutalism');
  });

  it('Sidebar drawer (layout top, đang đóng): toggle vẫn là bản compact trong aside', () => {
    seedAccount();
    const el = mount(
      createElement(MemoryRouter, null, createElement(Sidebar, { drawerOnly: true, mobileOpen: false })),
    );
    const aside = el.querySelector('aside')!;
    const toggle = aside.querySelector('[data-testid="theme-toggle"]')!;
    expect(toggle.tagName).toBe('BUTTON');
    expect(aside.querySelector('[data-theme-option]')).toBeNull();
    // aside drawer đóng phải mang lớp trượt ẩn ở mọi breakpoint.
    expect(aside.className).toContain('-translate-x-full');
  });

  it('AppTopBar: toggle compact một nút, nav vẫn đủ 6 mục', () => {
    seedAccount();
    const el = mount(createElement(MemoryRouter, null, createElement(AppTopBar)));
    const header = el.querySelector('[data-testid="app-topbar"]')!;
    const toggle = header.querySelector('[data-testid="theme-toggle"]')!;
    expect(toggle.tagName).toBe('BUTTON');
    expect(header.querySelector('[data-theme-option]')).toBeNull();
    for (const label of ['Danh sách bài', 'Tạo bài mới', 'Học từ', 'Từ điển', 'Thống kê', 'Nối Từ']) {
      expect(header.textContent).toContain(label);
    }
  });

  it('GuestTopBar: giữ pill hai đoạn đầy đủ cho khách', () => {
    const el = mount(createElement(MemoryRouter, null, createElement(GuestTopBar)));
    expect(el.querySelector('[data-theme-option="classic"]')).not.toBeNull();
    expect(el.querySelector('[data-theme-option="neo"]')).not.toBeNull();
  });
});

describe('THEME NEO — hiệu ứng lan tròn khi đổi theme (runThemeTransition)', () => {
  const docRef = () => document as unknown as { startViewTransition?: unknown };
  const rootRef = () => document.documentElement as unknown as { animate?: unknown };
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    delete docRef().startViewTransition;
    window.matchMedia = originalMatchMedia;
    delete rootRef().animate;
    document.documentElement.classList.remove('theme-vt-active');
    document.documentElement.style.removeProperty('--theme-tx');
    document.documentElement.style.removeProperty('--theme-ty');
  });

  function stubViewTransition() {
    const vt = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });
    docRef().startViewTransition = vt;
    return vt;
  }

  function stubReducedMotion() {
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
  }

  it('không có View Transitions API → áp tức thì, data-theme đúng', () => {
    docRef().startViewTransition = undefined;
    const update = vi.fn(() => useSettingsStore.getState().updateSettings({ theme: 'neo' }));
    runThemeTransition(update, { x: 120, y: 60 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().settings.theme).toBe('neo');
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');
    expect(document.documentElement.classList.contains('theme-vt-active')).toBe(false);
  });

  it('không có toạ độ gốc → áp tức thì dù trình duyệt có API', () => {
    const vt = stubViewTransition();
    const update = vi.fn(() => useSettingsStore.getState().updateSettings({ theme: 'neo' }));
    runThemeTransition(update, null);
    expect(vt).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');
  });

  it('prefers-reduced-motion → áp tức thì, không gọi startViewTransition', () => {
    stubReducedMotion();
    const vt = stubViewTransition();
    const update = vi.fn(() => useSettingsStore.getState().updateSettings({ theme: 'neo' }));
    runThemeTransition(update, { x: 10, y: 10 });
    expect(vt).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');
    expect(document.documentElement.classList.contains('theme-vt-active')).toBe(false);
  });

  it('có API → startViewTransition được gọi, biến gốc đúng toạ độ, WAAPI chạy clip-path circle, theme cuối đúng', async () => {
    const vt = stubViewTransition();
    const animateSpy = vi.fn();
    rootRef().animate = animateSpy;
    const update = vi.fn(() => useSettingsStore.getState().updateSettings({ theme: 'neo' }));
    act(() => {
      runThemeTransition(update, { x: 100, y: 50 });
    });
    expect(vt).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().settings.theme).toBe('neo');
    expect(document.documentElement.getAttribute('data-theme')).toBe('neo');
    expect(document.documentElement.style.getPropertyValue('--theme-tx')).toBe('100px');
    expect(document.documentElement.style.getPropertyValue('--theme-ty')).toBe('50px');

    await flush();
    expect(animateSpy).toHaveBeenCalledTimes(1);
    const [keyframes, options] = animateSpy.mock.calls[0] as [
      { clipPath: string[] },
      { duration: number; easing: string; pseudoElement: string },
    ];
    expect(keyframes.clipPath[0]).toBe('circle(0px at 100px 50px)');
    expect(keyframes.clipPath[1]).toMatch(/^circle\([\d.]+px at 100px 50px\)$/);
    expect(options.duration).toBe(500);
    expect(options.easing).toBe('ease-in-out');
    expect(options.pseudoElement).toBe('::view-transition-new(root)');
    // finished đã resolve → cleanup gỡ class + biến tạm.
    expect(document.documentElement.classList.contains('theme-vt-active')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--theme-tx')).toBe('');
  });

  it('themeOriginFromEvent: click chuột lấy clientX/Y; (0,0) do bàn phím lấy tâm phần tử', () => {
    expect(themeOriginFromEvent({ clientX: 33, clientY: 44, currentTarget: null })).toEqual({
      x: 33,
      y: 44,
    });
    const fakeEl = {
      getBoundingClientRect: () => ({ left: 100, top: 200, width: 40, height: 20 }),
    } as unknown as HTMLElement;
    expect(themeOriginFromEvent({ clientX: 0, clientY: 0, currentTarget: fakeEl })).toEqual({
      x: 120,
      y: 210,
    });
  });
});
