// @vitest-environment jsdom
/**
 * Test đợt VỊ TRÍ THANH ĐIỀU HƯỚNG (2026-10-27):
 *
 *  1. readNavPosition: vắng/rác → 'top' (mặc định mới); giá trị
 *     hợp lệ 'top'/'left'/'right' giữ nguyên.
 *  2. useNavPositionStore: setPosition đổi state + ghi localStorage
 *     ngay (khóa app:navPosition); store khởi tạo lại tôn trọng giá
 *     trị đã lưu.
 *  3. Sidebar side="right": bản gương — right-0 + border-l, ẩn
 *     translate-x-full, chỉ báo active border-r, chevron thu/mở lật
 *     phía so với bản trái.
 *  4. AppTopBar: đủ 6 mục nav + tên tài khoản; ở /practice/:id mục
 *     "Danh sách bài" có aria-current="page"; bấm Đăng xuất gọi
 *     logout của store.
 *  5. App theo position: 'top' có app-topbar + main không lề ml;
 *     'left' có aside trái + main ml; 'right' main mr.
 *  6. Modal Cài đặt (mở qua shim /settings): thẻ Giao diện ở tab
 *     Hiển thị có 3 lựa chọn, bấm là store đổi ngay + ghi
 *     localStorage.
 *
 * Setup theo tiền lệ sidebarToggle.test.tsx / guestExperience.test.tsx:
 * createRoot + act + MemoryRouter; useAuthStore đặt về trạng thái
 * cần thiết trước mỗi render.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import Sidebar from '../../components/Sidebar';
import AppTopBar from '../../components/AppTopBar';
import { appRoutes } from '../../App';
import SettingsModal from '../../components/SettingsModal';
import SettingsPage from '../../pages/SettingsPage';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';
import {
  NAV_POSITION_STORAGE_KEY,
  readNavPosition,
  useNavPositionStore,
} from '../../hooks/useNavPosition';
import { useAuthStore, ACCOUNT_SESSION_HINT_KEY } from '../../stores/useAuthStore';

const ACCOUNT = { id: 'acc-1', email: 'demo@example.com', displayName: 'Demo User', avatar: '😀' };

let container: HTMLDivElement;
let root: Root;

async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown) => {
      const url = String(rawUrl);
      const respond = (status: number, payload: unknown) => ({
        status,
        ok: status >= 200 && status < 300,
        json: async () => payload,
      });
      if (url === '/api/auth/me') return respond(200, ACCOUNT);
      if (url === '/api/practice' || url.startsWith('/api/practice?')) return respond(200, []);
      if (url.includes('/api/practice/next-suggestion')) return respond(200, { suggestions: [] });
      return respond(404, {});
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  useSettingsModalStore.setState({ open: false, tab: 'account' });
  useNavPositionStore.setState({ position: 'top' });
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
  vi.unstubAllGlobals();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: true });
  useNavPositionStore.setState({ position: 'top' });
});

// ─── 1. readNavPosition ───

describe('readNavPosition — đọc localStorage', () => {
  it('vắng khóa → "top" (mặc định mới)', () => {
    expect(readNavPosition()).toBe('top');
  });

  it('giá trị hợp lệ giữ nguyên', () => {
    for (const value of ['top', 'left', 'right'] as const) {
      localStorage.setItem(NAV_POSITION_STORAGE_KEY, value);
      expect(readNavPosition()).toBe(value);
    }
  });

  it('rác → "top"', () => {
    localStorage.setItem(NAV_POSITION_STORAGE_KEY, 'bottom');
    expect(readNavPosition()).toBe('top');
    localStorage.setItem(NAV_POSITION_STORAGE_KEY, '');
    expect(readNavPosition()).toBe('top');
  });
});

// ─── 2. Store ───

describe('useNavPositionStore — setPosition', () => {
  it('đổi state ngay + ghi localStorage đúng khóa/giá trị', () => {
    useNavPositionStore.getState().setPosition('left');
    expect(useNavPositionStore.getState().position).toBe('left');
    expect(localStorage.getItem(NAV_POSITION_STORAGE_KEY)).toBe('left');

    useNavPositionStore.getState().setPosition('right');
    expect(useNavPositionStore.getState().position).toBe('right');
    expect(localStorage.getItem(NAV_POSITION_STORAGE_KEY)).toBe('right');

    useNavPositionStore.getState().setPosition('top');
    expect(useNavPositionStore.getState().position).toBe('top');
    expect(localStorage.getItem(NAV_POSITION_STORAGE_KEY)).toBe('top');
  });

  it('store khởi tạo lại tôn trọng giá trị đã lưu', async () => {
    localStorage.setItem(NAV_POSITION_STORAGE_KEY, 'right');
    // Đọc trực tiếp: hàm khởi tạo của store đọc đúng giá trị đã lưu.
    expect(readNavPosition()).toBe('right');
    // Khởi tạo lại module (store mới) cũng lấy đúng giá trị đó.
    vi.resetModules();
    const fresh = await import('../../hooks/useNavPosition');
    expect(fresh.useNavPositionStore.getState().position).toBe('right');
  });
});

// ─── 3. Sidebar phía phải ───

describe('Sidebar side="right" — bản gương của phía trái', () => {
  async function renderSidebar(props: Record<string, unknown>) {
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          createElement(Sidebar, props),
        ),
      );
    });
  }

  function togglePathD(): string | null {
    const btn = container.querySelector(
      'button[aria-label="Thu gọn thanh bên"], button[aria-label="Mở rộng thanh bên"]',
    );
    return btn?.querySelector('svg path')?.getAttribute('d') ?? null;
  }

  it('aside neo phải: right-0 + border-l; chưa mở mobile thì translate-x-full', async () => {
    await renderSidebar({ side: 'right', collapsed: false, onToggleCollapsed: () => {} });
    const aside = container.querySelector('aside');
    expect(aside).not.toBeNull();
    expect(aside!.className).toContain('right-0');
    expect(aside!.className).toContain('border-l');
    expect(aside!.className).not.toContain('left-0');
    expect(aside!.className).toContain('translate-x-full');
  });

  it('mục active ở phía phải dùng border-r-2 + pr-[10px] (trái: border-l-2 + pl-[10px])', async () => {
    await renderSidebar({ side: 'right', collapsed: false });
    const activeRight = container.querySelector('button[aria-current="page"]');
    expect(activeRight).not.toBeNull();
    expect(activeRight!.className).toContain('border-r-2');
    expect(activeRight!.className).toContain('pr-[10px]');
    expect(activeRight!.className).not.toContain('border-l-2');

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await renderSidebar({ side: 'left', collapsed: false });
    const activeLeft = container.querySelector('button[aria-current="page"]');
    expect(activeLeft!.className).toContain('border-l-2');
    expect(activeLeft!.className).toContain('pl-[10px]');
  });

  it('chevron thu gọn lật phía: phải đang mở dùng path của trái đang thu và ngược lại', async () => {
    // ĐỢT 1 — BIG UPDATE: chevron đôi tự vẽ đã thay bằng Lucide
    // ChevronsLeft/ChevronsRight; path kỳ vọng là path ĐẦU của icon
    // Lucide tương ứng (helper chỉ đọc path đầu của svg).
    // Trái, đang MỞ (nút Thu gọn): ChevronsLeft « chỉ về mép trái.
    await renderSidebar({ side: 'left', collapsed: false, onToggleCollapsed: () => {} });
    const leftExpandedD = togglePathD();
    expect(leftExpandedD).toBe('m11 17-5-5 5-5');

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    // Phải, đang MỞ (nút Thu gọn — cùng aria-label): ChevronsRight »
    // chỉ về mép phải — path khác hẳn bản trái cùng trạng thái.
    await renderSidebar({ side: 'right', collapsed: false, onToggleCollapsed: () => {} });
    const btn = container.querySelector('button[aria-label="Thu gọn thanh bên"]');
    expect(btn).not.toBeNull();
    expect(btn!.getAttribute('aria-expanded')).toBe('true');
    const rightExpandedD = togglePathD();
    expect(rightExpandedD).toBe('m6 17 5-5-5-5');
    expect(rightExpandedD).not.toBe(leftExpandedD);
  });

  it('drawerOnly: ẩn ở mọi breakpoint khi không mở (không còn md:translate-x-0)', async () => {
    await renderSidebar({ drawerOnly: true, mobileOpen: false });
    const aside = container.querySelector('aside');
    expect(aside!.className).toContain('-translate-x-full');
    expect(aside!.className).not.toContain('md:translate-x-0');
    // Không truyền onToggleCollapsed → không có nút thu/mở.
    expect(
      container.querySelector('button[aria-label="Thu gọn thanh bên"], button[aria-label="Mở rộng thanh bên"]'),
    ).toBeNull();
  });
});

// ─── 4. AppTopBar ───

describe('AppTopBar — thanh ngang đã đăng nhập', () => {
  const logoutSpy = vi.fn(async () => {});

  async function renderTopBar(initialPath: string) {
    useAuthStore.setState({
      account: ACCOUNT,
      isAuthenticated: true,
      isLoading: false,
      logout: logoutSpy,
    });
    await act(async () => {
      root.render(
        createElement(MemoryRouter, { initialEntries: [initialPath] }, createElement(AppTopBar)),
      );
    });
  }

  beforeEach(() => {
    logoutSpy.mockClear();
  });

  it('đủ 6 nhãn mục nav + khối tài khoản hiện tên và email', async () => {
    await renderTopBar('/');
    const topbar = container.querySelector('[data-testid="app-topbar"]');
    expect(topbar).not.toBeNull();
    for (const label of ['Danh sách bài', 'Tạo bài mới', 'Học từ', 'Từ điển', 'Thống kê', 'Nối Từ']) {
      expect(topbar!.textContent).toContain(label);
    }
    expect(topbar!.textContent).toContain('Demo User');
    expect(topbar!.textContent).toContain('demo@example.com');
    expect(topbar!.textContent).toContain('😀');
  });

  it('ở /practice/abc mục "Danh sách bài" có aria-current="page", mục khác thì không', async () => {
    await renderTopBar('/practice/abc');
    const links = Array.from(container.querySelectorAll('nav a'));
    const home = links.find((a) => a.textContent?.trim() === 'Danh sách bài');
    expect(home).toBeDefined();
    expect(home!.getAttribute('aria-current')).toBe('page');
    const create = links.find((a) => a.textContent?.trim() === 'Tạo bài mới');
    expect(create!.getAttribute('aria-current')).toBeNull();
  });

  it('bấm Đăng xuất gọi logout của store', async () => {
    await renderTopBar('/');
    const btn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Đăng xuất'),
    );
    expect(btn).toBeDefined();
    await act(async () => {
      btn!.click();
    });
    await flush(2);
    expect(logoutSpy).toHaveBeenCalledTimes(1);
  });

  it('avatar rỗng → hiện avatar mặc định 👤 như Sidebar', async () => {
    useAuthStore.setState({
      account: { ...ACCOUNT, avatar: '' },
      isAuthenticated: true,
      isLoading: false,
      logout: logoutSpy,
    });
    await act(async () => {
      root.render(
        createElement(MemoryRouter, { initialEntries: ['/'] }, createElement(AppTopBar)),
      );
    });
    expect(container.querySelector('[data-testid="app-topbar"]')!.textContent).toContain('👤');
  });
});

// ─── 5. Layout App theo position ───

describe('App — khung theo vị trí thanh điều hướng', () => {
  function asAccount() {
    localStorage.setItem(ACCOUNT_SESSION_HINT_KEY, '1');
    useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: true });
  }

  async function renderApp() {
    stubFetch();
    asAccount();
    // ĐỢT 2 — BIG UPDATE: App chuyển sang data router — dựng
    // createMemoryRouter trên CÙNG bảng appRoutes thay cho
    // MemoryRouter bọc <App/> như trước.
    await act(async () => {
      root.render(
        createElement(RouterProvider, {
          router: createMemoryRouter(appRoutes, { initialEntries: ['/'] }),
        }),
      );
    });
    await flush(8);
  }

  it("'top': có app-topbar, main không có lề ml sidebar, sidebar chỉ là drawer ẩn", async () => {
    useNavPositionStore.setState({ position: 'top' });
    await renderApp();
    expect(container.querySelector('[data-testid="app-topbar"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="guest-topbar"]')).toBeNull();
    const main = container.querySelector('main');
    expect(main).not.toBeNull();
    expect(main!.className).not.toContain('ml-[var(--sidebar-w)]');
    expect(main!.className).not.toContain('ml-');
    const aside = container.querySelector('aside');
    expect(aside).not.toBeNull();
    expect(aside!.className).toContain('-translate-x-full');
    expect(aside!.className).not.toContain('md:translate-x-0');
  });

  it("'left': aside trái như cũ, main có ml-[var(--sidebar-w)], không có app-topbar", async () => {
    useNavPositionStore.setState({ position: 'left' });
    await renderApp();
    expect(container.querySelector('[data-testid="app-topbar"]')).toBeNull();
    const aside = container.querySelector('aside');
    expect(aside).not.toBeNull();
    expect(aside!.className).toContain('left-0');
    const main = container.querySelector('main');
    expect(main!.className).toContain('ml-[var(--sidebar-w)]');
  });

  it("'right': aside phải, main có mr-[var(--sidebar-w)] và không có ml sidebar", async () => {
    useNavPositionStore.setState({ position: 'right' });
    await renderApp();
    expect(container.querySelector('[data-testid="app-topbar"]')).toBeNull();
    const aside = container.querySelector('aside');
    expect(aside).not.toBeNull();
    expect(aside!.className).toContain('right-0');
    const main = container.querySelector('main');
    expect(main!.className).toContain('mr-[var(--sidebar-w)]');
    expect(main!.className).not.toContain('ml-[var(--sidebar-w)]');
  });
});

// ─── 6. Modal Cài đặt — thẻ Giao diện ở tab Hiển thị ───

describe('SettingsModal — mục Vị trí thanh điều hướng', () => {
  it('3 lựa chọn Trên/Trái/Phải; bấm Trái đổi store ngay + ghi localStorage; mặc định chọn Trên', async () => {
    stubFetch();
    useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement('div', null, createElement(SettingsModal), createElement(SettingsPage)),
        ),
      );
    });
    await flush(3);

    // SETTINGS-MODAL: shim mở modal ở tab Tài khoản; thẻ Giao diện
    // nằm ở tab Hiển thị — chuyển tab trước khi kiểm tra.
    // ĐỢT 3 — BIG UPDATE: modal render qua Portal của Base UI
    // Dialog (cuối <body>) — tìm tab trên document.
    const displayTab = Array.from(document.querySelectorAll('[role="tab"]')).find((b) =>
      b.textContent?.includes('Hiển thị'),
    ) as HTMLButtonElement | undefined;
    expect(displayTab).toBeDefined();
    await act(async () => {
      displayTab!.click();
    });
    await flush(3);

    // ĐỢT 3: nội dung modal nằm ở portal (cuối body) — đọc qua document.
    expect(document.body.textContent).toContain('Giao diện');
    expect(document.body.textContent).toContain('Vị trí thanh điều hướng');
    expect(document.body.textContent).toContain('Chọn nơi đặt thanh điều hướng chính. Thay đổi áp dụng ngay cho mọi trang.');

    const group = document.querySelector('[role="group"][aria-label="Vị trí thanh điều hướng"]');
    expect(group).not.toBeNull();
    const buttons = Array.from(group!.querySelectorAll('button'));
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining('Trên'),
      expect.stringContaining('Trái'),
      expect.stringContaining('Phải'),
    ]);
    // Mặc định 'top' đang được chọn.
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    expect(buttons[1].getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      buttons[1].click();
    });
    expect(useNavPositionStore.getState().position).toBe('left');
    expect(localStorage.getItem(NAV_POSITION_STORAGE_KEY)).toBe('left');
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
    expect(buttons[0].getAttribute('aria-pressed')).toBe('false');
  });
});
