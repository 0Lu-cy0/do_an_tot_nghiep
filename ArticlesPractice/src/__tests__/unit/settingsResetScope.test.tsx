// @vitest-environment jsdom
/**
 * Test B13 — "Khôi phục mặc định" phải reset ĐÚNG phạm vi thẻ
 * chứa nó (chương trình "Sửa cả cụm trước 7/11", thiết kế 3.5):
 *
 *  1. Nút ở chân thẻ Học từ vựng: PUT đúng bộ mặc định của schema
 *     (DEFAULT_VOCAB_SETTINGS) qua /api/vocab/settings, reload giá
 *     trị hiển thị từ phản hồi server, hiện thông báo xác nhận —
 *     và TUYỆT ĐỐI không đụng app_settings/khoá bố cục local.
 *  2. resetSettings (cài đặt app): ngoài app_settings còn đặt lại
 *     app:navPosition (về 'top', xoá khoá) và app:sidebarCollapsed
 *     (xoá lựa chọn → mặc định) — khoá ở mức store.
 *  3. SettingsPanel: nút reset ghi rõ phạm vi + hiện xác nhận sau
 *     khi bấm, và hành động chạm đúng cả ba khoá local.
 *  4. Modal Cài đặt (mở qua shim route /settings): thẻ "Khôi phục
 *     mặc định" riêng của cài đặt app ở tab Phím tắt (không còn nằm
 *     ở chân thẻ Học từ); bấm → xác nhận + ba khoá về mặc định,
 *     KHÔNG gọi PUT vocab settings.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Mock chỉ hai hàm gọi API; DEFAULT_VOCAB_SETTINGS giữ bản THẬT
// từ module gốc để test đối chiếu đúng hằng số production dùng.
vi.mock('../../services/vocab', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/vocab')>();
  return {
    ...actual,
    getVocabSettings: vi.fn(),
    updateVocabSettings: vi.fn(),
  };
});

// ĐỢT 1 — BIG UPDATE: các xác nhận khôi phục/lưu của cụm Cài đặt
// nay là toast Sonner (không còn chip nội tuyến cạnh nút) — mock
// module để assert đúng câu chữ của từng lời gọi toast.
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { toast } from 'sonner';
import { VocabSettingsSection } from '../../components/SettingsSections';
import SettingsPanel from '../../components/SettingsPanel';
import SettingsModal from '../../components/SettingsModal';
import SettingsPage from '../../pages/SettingsPage';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';
import {
  getVocabSettings,
  updateVocabSettings,
  DEFAULT_VOCAB_SETTINGS,
  type VocabSettings,
} from '../../services/vocab';
import { DEFAULT_SETTINGS, useSettingsStore } from '../../hooks/useSettings';
import {
  NAV_POSITION_STORAGE_KEY,
  useNavPositionStore,
} from '../../hooks/useNavPosition';
import {
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  readSidebarCollapsePreference,
} from '../../hooks/useSidebarPreference';
import { useAuthStore } from '../../stores/useAuthStore';

const NON_DEFAULT_VOCAB: VocabSettings = {
  newPerDay: 30,
  reviewRatio: 1,
  easyMaxWrong: 1,
  goodMaxWrong: 5,
  hardMaxWrong: 9,
  cefrLevels: ['B1'],
  currentLevel: 'C1',
  effectiveLevel: 'C1',
  levelSource: 'declared',
  fillReviewEnabled: true,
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

function buttonByText(scope: ParentNode, text: string): HTMLButtonElement {
  const btn = Array.from(scope.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!btn) throw new Error(`Không thấy nút "${text}"`);
  return btn as HTMLButtonElement;
}

function sectionByTitle(title: string): HTMLElement {
  // ĐỢT 3 — BIG UPDATE: thẻ trong Modal Cài đặt render qua Portal
  // của Base UI Dialog (cuối <body>) — quét document để thấy cả
  // thẻ trong panel tại chỗ lẫn thẻ trong modal.
  const section = Array.from(document.querySelectorAll('section')).find(
    (s) => s.querySelector('h3')?.textContent?.trim() === title,
  );
  if (!section) throw new Error(`Không thấy thẻ "${title}"`);
  return section as HTMLElement;
}

/** Gieo trạng thái local "đã tuỳ biến" cho cả ba khoá cài đặt app. */
function seedCustomLocalSettings() {
  localStorage.setItem('app_settings', JSON.stringify({ ...DEFAULT_SETTINGS, fontSize: 'lg' }));
  useNavPositionStore.getState().setPosition('left');
  localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, '1');
}

function expectLocalSettingsUntouched() {
  expect(JSON.parse(localStorage.getItem('app_settings') ?? '{}').fontSize).toBe('lg');
  expect(localStorage.getItem(NAV_POSITION_STORAGE_KEY)).toBe('left');
  expect(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('1');
}

function expectLocalSettingsReset() {
  expect(localStorage.getItem('app_settings')).toBeNull();
  expect(localStorage.getItem(NAV_POSITION_STORAGE_KEY)).toBeNull();
  expect(useNavPositionStore.getState().position).toBe('top');
  expect(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBeNull();
  expect(readSidebarCollapsePreference()).toBeNull();
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(getVocabSettings).mockReset();
  vi.mocked(updateVocabSettings).mockReset();
  vi.mocked(getVocabSettings).mockResolvedValue({ ...NON_DEFAULT_VOCAB });
  vi.mocked(updateVocabSettings).mockImplementation(async (patch) => ({
    ...NON_DEFAULT_VOCAB,
    ...patch,
    effectiveLevel: 'A2',
    levelSource: 'default' as const,
  }));
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
  useSettingsModalStore.setState({ open: false, tab: 'account' });
  useNavPositionStore.setState({ position: 'top' });
  useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  localStorage.clear();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: true });
});

// ─── 1. Thẻ Học từ vựng ─────────────────────────────────────────

describe('B13 — nút Khôi phục mặc định của thẻ Học từ vựng', () => {
  it('PUT đúng bộ mặc định schema, reload hiển thị, báo xác nhận, không đụng cài đặt app', async () => {
    seedCustomLocalSettings();
    await act(async () => {
      root.render(createElement(VocabSettingsSection));
    });
    await flush();

    const card = sectionByTitle('Học từ vựng');
    // Giá trị đang hiển thị là bản KHÔNG mặc định (liều 30).
    const doseInput = card.querySelector('input[type="number"]') as HTMLInputElement;
    expect(doseInput.value).toBe('30');
    // Phạm vi ghi ngay cạnh nút.
    expect(card.textContent).toContain('Đặt lại liều/ngày, tỉ lệ ôn');

    await act(async () => {
      buttonByText(card, 'Khôi phục mặc định').click();
    });
    await flush();

    // PUT đúng bộ mặc định lấy từ schema (DEFAULT_VOCAB_SETTINGS).
    expect(vi.mocked(updateVocabSettings)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(updateVocabSettings).mock.calls[0][0]).toEqual(DEFAULT_VOCAB_SETTINGS);
    // Reload hiển thị: liều về 15 như phản hồi server.
    expect((card.querySelector('input[type="number"]') as HTMLInputElement).value).toBe('15');
    // Thông báo xác nhận của riêng thẻ này (toast Sonner — Đợt 1).
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
      'Đã đặt lại cấu hình học từ vựng về mặc định.',
    );
    // Cài đặt app local NGUYÊN VẸN — nút của thẻ Học từ không reset app.
    expectLocalSettingsUntouched();
  });

  it('PUT thất bại → báo thất bại trung thực, giá trị hiển thị giữ nguyên', async () => {
    vi.mocked(updateVocabSettings).mockRejectedValue(new Error('network'));
    await act(async () => {
      root.render(createElement(VocabSettingsSection));
    });
    await flush();
    const card = sectionByTitle('Học từ vựng');
    await act(async () => {
      buttonByText(card, 'Khôi phục mặc định').click();
    });
    await flush();
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith('Đặt lại thất bại. Vui lòng thử lại.');
    expect((card.querySelector('input[type="number"]') as HTMLInputElement).value).toBe('30');
  });
});

// ─── 2. resetSettings ở mức store ───────────────────────────────

describe('B13 — resetSettings đặt lại đủ phạm vi app', () => {
  it('app_settings + app:navPosition + app:sidebarCollapsed cùng về mặc định', () => {
    seedCustomLocalSettings();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, fontSize: 'lg' } });

    act(() => {
      useSettingsStore.getState().resetSettings();
    });

    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS);
    expectLocalSettingsReset();
  });
});

// ─── 3. SettingsPanel ───────────────────────────────────────────

describe('B13 — SettingsPanel ghi phạm vi + xác nhận', () => {
  it('bấm Khôi phục mặc định → ba khoá local về mặc định và hiện thông báo', async () => {
    seedCustomLocalSettings();
    await act(async () => {
      root.render(
        createElement(SettingsPanel, {
          isOpen: true,
          settings: DEFAULT_SETTINGS,
          onUpdate: vi.fn(),
          onReset: () => useSettingsStore.getState().resetSettings(),
          onClose: vi.fn(),
        }),
      );
    });
    await flush();

    // Phạm vi ghi ngay tại khu vực nút (không còn nút trơ).
    expect(container.textContent).toContain('vị trí thanh điều hướng và');
    expect(container.textContent).toContain('Cấu hình Học từ vựng không bị ảnh hưởng');

    // Nút ở chân panel — phân biệt với nút "Khôi phục mặc định"
    // của mục Phím tắt (nằm trong <section>): nút panel không
    // thuộc section nào.
    const panelResetButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Khôi phục mặc định' && b.closest('section') === null,
    ) as HTMLButtonElement | undefined;
    expect(panelResetButton).toBeDefined();
    await act(async () => {
      panelResetButton!.click();
    });
    await flush();

    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
      'Đã khôi phục cài đặt trên thiết bị này về mặc định.',
    );
    expectLocalSettingsReset();
  });
});

// ─── 4. Modal Cài đặt qua shim /settings ────────────────────────

describe('B13 — Modal Cài đặt có thẻ Khôi phục mặc định riêng cho cài đặt app', () => {
  it('bấm nút ở thẻ app → xác nhận + ba khoá về mặc định + KHÔNG gọi PUT vocab', async () => {
    seedCustomLocalSettings();
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement('div', null, createElement(SettingsModal), createElement(SettingsPage)),
        ),
      );
    });
    await flush();

    // SETTINGS-MODAL: shim mở modal ở tab Tài khoản; thẻ khôi phục
    // của app nằm ở tab Phím tắt — chuyển tab trước khi tìm thẻ.
    // ĐỢT 3 — BIG UPDATE: modal render qua Portal của Base UI
    // Dialog (cuối <body>) — tìm tab trên document.
    const shortcutsTab = Array.from(document.querySelectorAll('[role="tab"]')).find((b) =>
      b.textContent?.includes('Phím tắt'),
    ) as HTMLButtonElement | undefined;
    expect(shortcutsTab).toBeDefined();
    await act(async () => {
      shortcutsTab!.click();
    });
    await flush();

    const appResetCard = sectionByTitle('Khôi phục mặc định');
    expect(appResetCard.textContent).toContain('vị trí thanh điều hướng và trạng thái thu/mở thanh bên');
    expect(appResetCard.textContent).toContain('Cấu hình Học từ vựng (lưu trên tài khoản) không bị ảnh hưởng');

    await act(async () => {
      buttonByText(appResetCard, 'Khôi phục mặc định').click();
    });
    await flush();

    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
      'Đã khôi phục cài đặt trên thiết bị này về mặc định.',
    );
    expectLocalSettingsReset();
    // Phạm vi tách bạch hai chiều: reset app không đụng cấu hình học server.
    expect(vi.mocked(updateVocabSettings)).not.toHaveBeenCalled();
  });
});
