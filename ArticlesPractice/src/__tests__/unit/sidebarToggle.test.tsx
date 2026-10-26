// @vitest-environment jsdom
/**
 * Nút thu/mở sidebar do user tự bấm (yêu cầu user 2026-10-26):
 *  - Chưa từng bấm → hành vi cũ: trang luyện tự thu, trang khác mở.
 *  - Đã bấm → lựa chọn của user áp cho MỌI trang (kể cả trang luyện)
 *    và được lưu localStorage (khóa `app:sidebarCollapsed`) để giữ
 *    qua lần tải lại.
 *  - Nút render ở cả hai trạng thái với aria-label/aria-expanded đúng.
 *
 * Setup theo tiền lệ loginPageBannerGd6.test.tsx: createRoot + act;
 * useAuthStore phải đặt về trạng thái khách đã kiểm tra xong
 * (account null, isLoading false) để Sidebar render khối tài khoản
 * khách thay vì khung chờ phiên.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import Sidebar from '../../components/Sidebar';
import {
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  readSidebarCollapsePreference,
  resolveSidebarCollapsed,
  useSidebarPreference,
} from '../../hooks/useSidebarPreference';
import { useAuthStore } from '../../stores/useAuthStore';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: true });
});

function HookHarness({ isPracticePage }: { isPracticePage: boolean }) {
  const { collapsed, toggleCollapsed } = useSidebarPreference(isPracticePage);
  return createElement(
    'button',
    { type: 'button', onClick: toggleCollapsed, 'data-collapsed': String(collapsed) },
    collapsed ? 'collapsed' : 'expanded',
  );
}

async function renderHarness(isPracticePage: boolean) {
  await act(async () => {
    root.render(createElement(HookHarness, { isPracticePage }));
  });
}

function harnessButton(): HTMLButtonElement {
  return container.querySelector('button') as HTMLButtonElement;
}

async function clickHarness() {
  await act(async () => {
    harnessButton().click();
  });
}

describe('resolveSidebarCollapsed — ma trận hiệu lực', () => {
  it('chưa chọn (null) → theo trang luyện như hành vi cũ', () => {
    expect(resolveSidebarCollapsed(null, true)).toBe(true);
    expect(resolveSidebarCollapsed(null, false)).toBe(false);
  });

  it('đã chọn → lựa chọn user thắng ở mọi trang', () => {
    expect(resolveSidebarCollapsed(true, false)).toBe(true);
    expect(resolveSidebarCollapsed(false, true)).toBe(false);
  });
});

describe('readSidebarCollapsePreference — đọc localStorage', () => {
  it('chưa có khóa → null; "1" → true; "0" → false; rác → null', () => {
    expect(readSidebarCollapsePreference()).toBeNull();
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, '1');
    expect(readSidebarCollapsePreference()).toBe(true);
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, '0');
    expect(readSidebarCollapsePreference()).toBe(false);
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, 'xyz');
    expect(readSidebarCollapsePreference()).toBeNull();
  });
});

describe('useSidebarPreference — trạng thái + lưu trữ', () => {
  it('chưa bấm ở trang thường → mở; bấm → thu và lưu "1"', async () => {
    await renderHarness(false);
    expect(harnessButton().dataset.collapsed).toBe('false');
    await clickHarness();
    expect(harnessButton().dataset.collapsed).toBe('true');
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('1');
  });

  it('chưa bấm ở trang luyện → tự thu như cũ; bấm → mở và lưu "0"', async () => {
    await renderHarness(true);
    expect(harnessButton().dataset.collapsed).toBe('true');
    await clickHarness();
    expect(harnessButton().dataset.collapsed).toBe('false');
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('0');
  });

  it('lựa chọn đã lưu thắng trang luyện và giữ qua lần dựng lại', async () => {
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, '0');
    await renderHarness(true);
    expect(harnessButton().dataset.collapsed).toBe('false');

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await renderHarness(true);
    expect(harnessButton().dataset.collapsed).toBe('false');
  });

  it('lựa chọn thu đã lưu áp cả ở trang thường', async () => {
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, '1');
    await renderHarness(false);
    expect(harnessButton().dataset.collapsed).toBe('true');
  });
});

describe('Sidebar — nút thu/mở ở chân sidebar', () => {
  async function renderSidebar(collapsed: boolean, onToggleCollapsed?: () => void) {
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          createElement(Sidebar, { collapsed, onToggleCollapsed }),
        ),
      );
    });
  }

  function toggleButton(): HTMLButtonElement | null {
    return container.querySelector(
      'button[aria-label="Thu gọn thanh bên"], button[aria-label="Mở rộng thanh bên"]',
    );
  }

  it('trạng thái mở: nút "Thu gọn thanh bên", aria-expanded=true, bấm gọi handler', async () => {
    const handler = vi.fn();
    await renderSidebar(false, handler);
    const btn = toggleButton();
    expect(btn).not.toBeNull();
    expect(btn!.getAttribute('aria-label')).toBe('Thu gọn thanh bên');
    expect(btn!.getAttribute('aria-expanded')).toBe('true');
    expect(btn!.getAttribute('title')).toBe('Thu gọn thanh bên');
    expect(btn!.textContent).toContain('Thu gọn');
    await act(async () => {
      btn!.click();
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('trạng thái thu: nút "Mở rộng thanh bên", aria-expanded=false', async () => {
    const handler = vi.fn();
    await renderSidebar(true, handler);
    const btn = toggleButton();
    expect(btn).not.toBeNull();
    expect(btn!.getAttribute('aria-label')).toBe('Mở rộng thanh bên');
    expect(btn!.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      btn!.click();
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('không truyền onToggleCollapsed → không render nút thu/mở', async () => {
    await renderSidebar(false, undefined);
    expect(toggleButton()).toBeNull();
  });
});
