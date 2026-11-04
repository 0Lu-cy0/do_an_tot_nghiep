// @vitest-environment jsdom
/**
 * Test bố cục Cài đặt:
 *
 * A. Panel chỉnh nhanh (SettingsSections mặc định) — giữ nguyên từ
 *    đợt sắp xếp lại 2026-10-26:
 *     1. Thứ tự section THỐNG NHẤT: Luyện tập → Âm thanh → Phím tắt;
 *        "Hiển thị" không còn là section riêng (chỉ còn nhãn phụ
 *        trong thẻ Luyện tập) nhưng điều khiển "Cỡ chữ văn bản" vẫn
 *        còn và vẫn gọi onUpdate đúng khóa.
 *     2. Hộp giải thích "Gõ cả dấu câu": mặc định chỉ hiện tóm tắt —
 *        toàn văn 3 đoạn nằm trong "Tìm hiểu thêm" thu/mở.
 *
 * B. Modal Cài đặt (SETTINGS-MODAL 2026-11-04, thay variant 'page'
 *    hai cột của trang Cài đặt cũ):
 *     3. Đóng mặc định không render; mở qua store thì hiện dialog 5
 *        tab, panel Tài khoản hiện, 4 panel còn lại vẫn mount nhưng
 *        ẩn (hidden).
 *     4. Ánh xạ nội dung theo tab: Học tập có Học từ vựng + Chế độ
 *        luyện tập nhưng KHÔNG có điều khiển hiển thị gõ; Hiển thị
 *        có hiển thị gõ + Vị trí thanh điều hướng; Phím tắt có mục
 *        Phím tắt + thẻ Khôi phục mặc định.
 *     5. Chuyển tab giữ nguyên draft đang gõ dở (panel không
 *        unmount); đóng bằng Esc, nút X và bấm backdrop.
 *     6. Route /settings là shim: mount mở modal; đóng modal khi
 *        không có lịch sử trong app thì về /articles.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Mock hai hàm gọi API của cấu hình học; hằng số giữ bản thật.
vi.mock('../../services/vocab', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/vocab')>();
  return {
    ...actual,
    getVocabSettings: vi.fn(),
    updateVocabSettings: vi.fn(),
  };
});

import SettingsSections from '../../components/SettingsSections';
import SettingsModal from '../../components/SettingsModal';
import SettingsPage from '../../pages/SettingsPage';
import { DEFAULT_SETTINGS, useSettingsStore } from '../../hooks/useSettings';
import { getVocabSettings, type VocabSettings } from '../../services/vocab';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';

const VOCAB: VocabSettings = {
  newPerDay: 10,
  reviewRatio: 2,
  easyMaxWrong: 0,
  goodMaxWrong: 2,
  hardMaxWrong: 5,
  cefrLevels: ['A1', 'A2'],
  currentLevel: null,
  effectiveLevel: 'A2',
  levelSource: 'default',
  fillReviewEnabled: false,
};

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

beforeEach(() => {
  localStorage.clear();
  vi.mocked(getVocabSettings).mockReset();
  vi.mocked(getVocabSettings).mockResolvedValue({ ...VOCAB });
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
  useSettingsModalStore.setState({ open: false, tab: 'account' });
  useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useSettingsModalStore.setState({ open: false, tab: 'account' });
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: true });
});

function render(node: React.ReactNode) {
  act(() => {
    root.render(createElement(() => node));
  });
}

function sectionTitles(scope: ParentNode = container): string[] {
  return Array.from(scope.querySelectorAll('section > h3')).map((h) => h.textContent ?? '');
}

function findButton(text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!btn) throw new Error(`Không thấy nút "${text}"`);
  return btn as HTMLButtonElement;
}

function tabButton(label: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('[role="tab"]')).find((b) =>
    b.textContent?.includes(label),
  );
  if (!btn) throw new Error(`Không thấy tab "${label}"`);
  return btn as HTMLButtonElement;
}

function panel(id: string): HTMLElement {
  const el = container.querySelector(`[data-settings-panel="${id}"]`);
  if (!el) throw new Error(`Không thấy panel "${id}"`);
  return el as HTMLElement;
}

// ─── A. Panel chỉnh nhanh ───────────────────────────────────────

describe('SettingsSections — bố cục panel sau sắp xếp lại', () => {
  it('panel: thứ tự Luyện tập → Âm thanh → Phím tắt, không còn section Hiển thị riêng', () => {
    render(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate: vi.fn() }));
    expect(sectionTitles()).toEqual(['Chế độ luyện tập', 'Âm thanh', 'Phím tắt']);
    // Nhãn phụ "Hiển thị" vẫn còn trong thẻ Luyện tập để tìm theo thói quen cũ.
    const subLabels = Array.from(container.querySelectorAll('h4')).map((h) => h.textContent);
    expect(subLabels).toContain('Hiển thị');
    // Điều khiển cỡ chữ vẫn còn nguyên.
    expect(container.textContent).toContain('Cỡ chữ văn bản');
  });

  it('cỡ chữ vẫn cập nhật đúng khóa fontSize', () => {
    const onUpdate = vi.fn();
    render(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate }));
    act(() => {
      findButton('Lớn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onUpdate).toHaveBeenCalledWith({ fontSize: 'lg' });
  });

  it('hộp dấu câu: mặc định thu gọn, bấm "Tìm hiểu thêm" mới hiện toàn văn', () => {
    render(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate: vi.fn() }));
    // Tóm tắt luôn hiện; chi tiết riêng của đoạn 2 (chỉ có trong toàn văn) thì chưa.
    expect(container.textContent).toContain('điểm chỉ tính phần chữ');
    expect(container.textContent).not.toContain('dấu ngoặc kép đóng');
    const toggle = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tìm hiểu thêm'),
    );
    if (!toggle) throw new Error('Không thấy nút "Tìm hiểu thêm"');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('dấu ngoặc kép đóng');
    expect(container.textContent).toContain('Số và ký hiệu như $, %');
  });
});

// ─── B. Modal Cài đặt ───────────────────────────────────────────

describe('SettingsModal — vỏ modal 5 tab', () => {
  it('đóng mặc định không render; mở qua store hiện dialog, panel Tài khoản hiện, các panel khác mount nhưng ẩn', async () => {
    render(createElement(SettingsModal));
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    act(() => {
      useSettingsModalStore.getState().openModal();
    });
    await flush();

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute('aria-modal')).toBe('true');
    expect(container.querySelector('h2')?.textContent).toBe('Cài đặt');

    const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
    expect(tabs.map((t) => t.textContent)).toEqual([
      expect.stringContaining('Tài khoản'),
      expect.stringContaining('Học tập'),
      expect.stringContaining('Hiển thị'),
      expect.stringContaining('Âm thanh'),
      expect.stringContaining('Phím tắt'),
    ]);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    // Cả 5 panel đều mount; chỉ Tài khoản hiện.
    expect(panel('account').classList.contains('hidden')).toBe(false);
    for (const id of ['learning', 'display', 'audio', 'shortcuts']) {
      expect(panel(id).classList.contains('hidden')).toBe(true);
    }
    expect(sectionTitles(panel('account'))).toEqual(['Tài khoản', 'Hồ sơ', 'Đổi mật khẩu']);
    // Khoá cuộn body khi mở.
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('ánh xạ nội dung: Học tập không chứa hiển thị gõ; Hiển thị có hiển thị gõ + vị trí thanh; Phím tắt có thẻ Khôi phục mặc định', async () => {
    render(createElement(SettingsModal));
    act(() => {
      useSettingsModalStore.getState().openModal();
    });
    await flush();

    expect(sectionTitles(panel('learning'))).toEqual(['Học từ vựng', 'Chế độ luyện tập']);
    expect(panel('learning').textContent).not.toContain('Cỡ chữ văn bản');

    expect(sectionTitles(panel('display'))).toEqual(['Hiển thị', 'Giao diện']);
    expect(panel('display').textContent).toContain('Cỡ chữ văn bản');
    expect(panel('display').textContent).toContain('Vị trí thanh điều hướng');

    expect(sectionTitles(panel('audio'))).toEqual(['Âm thanh']);

    expect(sectionTitles(panel('shortcuts'))).toEqual(['Phím tắt', 'Khôi phục mặc định']);
  });

  it('chuyển tab giữ nguyên draft đang gõ ở Hồ sơ', async () => {
    render(createElement(SettingsModal));
    act(() => {
      useSettingsModalStore.getState().openModal();
    });
    await flush();

    const input = container.querySelector('#account-display-name') as HTMLInputElement;
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(input, 'Tên Đang Gõ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.value).toBe('Tên Đang Gõ');

    act(() => {
      tabButton('Âm thanh').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(useSettingsModalStore.getState().tab).toBe('audio');
    expect(panel('audio').classList.contains('hidden')).toBe(false);
    expect(panel('account').classList.contains('hidden')).toBe(true);

    act(() => {
      tabButton('Tài khoản').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    // Panel không unmount → draft còn nguyên.
    expect((container.querySelector('#account-display-name') as HTMLInputElement).value).toBe('Tên Đang Gõ');
  });

  it('đóng bằng Esc, nút X và bấm ra ngoài backdrop', async () => {
    render(createElement(SettingsModal));

    // Esc
    act(() => {
      useSettingsModalStore.getState().openModal();
    });
    await flush();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(useSettingsModalStore.getState().open).toBe(false);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');

    // Nút X
    act(() => {
      useSettingsModalStore.getState().openModal();
    });
    await flush();
    const closeBtn = container.querySelector('[aria-label="Đóng cài đặt"]') as HTMLButtonElement;
    expect(closeBtn).not.toBeNull();
    act(() => {
      closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(useSettingsModalStore.getState().open).toBe(false);

    // Backdrop: bấm đúng lớp phủ (target = chính nó).
    act(() => {
      useSettingsModalStore.getState().openModal();
    });
    await flush();
    const overlay = container.firstElementChild as HTMLElement;
    act(() => {
      overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(useSettingsModalStore.getState().open).toBe(false);
  });
});

// ─── C. Route /settings dạng shim ───────────────────────────────

function LocationProbe() {
  const location = useLocation();
  return createElement('div', { 'data-testid': 'location-probe' }, location.pathname);
}

describe('SettingsPage shim — route /settings mở modal', () => {
  it('mount ở /settings → modal mở; đóng modal (không có lịch sử trong app) → về /articles', async () => {
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ['/settings'] },
        createElement(
          'div',
          null,
          createElement(SettingsModal),
          createElement(
            Routes,
            null,
            createElement(Route, { path: '/settings', element: createElement(SettingsPage) }),
            createElement(Route, { path: '/articles', element: createElement(LocationProbe) }),
          ),
        ),
      ),
    );
    await flush();

    expect(useSettingsModalStore.getState().open).toBe(true);
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();

    act(() => {
      useSettingsModalStore.getState().closeModal();
    });
    await flush();

    expect(container.querySelector('[data-testid="location-probe"]')?.textContent).toBe('/articles');
  });
});
