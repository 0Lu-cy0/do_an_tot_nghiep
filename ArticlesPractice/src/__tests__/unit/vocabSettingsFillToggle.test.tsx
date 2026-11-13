// @vitest-environment jsdom
/**
 * Test FE cho công tắc "Ôn bù khi không có từ đến hạn" trong mục
 * Học từ vựng của Cài đặt (đợt TypeWords vòng 2 — 2026-10-26):
 *
 *  1. Công tắc hiện đúng trạng thái server trả (mặc định tắt).
 *  2. Bấm công tắc + nút "Lưu cấu hình học" → PUT settings mang
 *     fillReviewEnabled = true (lưu qua cùng đường với mọi trường
 *     khác của mục, không auto-save riêng).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/vocab', () => ({
  getVocabSettings: vi.fn(),
  updateVocabSettings: vi.fn(),
}));

// ĐỢT 1 — BIG UPDATE: xác nhận "Đã lưu cấu hình học." nay là toast
// Sonner (không còn chip nội tuyến) — mock module để assert lời gọi.
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { toast } from 'sonner';
import { VocabSettingsSection } from '../../components/SettingsSections';
import {
  getVocabSettings,
  updateVocabSettings,
  type VocabSettings,
} from '../../services/vocab';

const SETTINGS: VocabSettings = {
  newPerDay: 15,
  reviewRatio: 2,
  easyMaxWrong: 0,
  goodMaxWrong: 3,
  hardMaxWrong: 6,
  cefrLevels: ['A1', 'A2'],
  currentLevel: null,
  effectiveLevel: 'A2',
  levelSource: 'default',
  fillReviewEnabled: false,
};

let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(getVocabSettings).mockReset();
  vi.mocked(updateVocabSettings).mockReset();
  vi.mocked(getVocabSettings).mockResolvedValue({ ...SETTINGS });
  vi.mocked(updateVocabSettings).mockImplementation(async (patch) => ({
    ...SETTINGS,
    ...patch,
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe('VocabSettingsSection — công tắc ôn bù', () => {
  it('hiện công tắc theo trạng thái server (đang tắt) kèm mô tả', async () => {
    await act(async () => {
      root.render(createElement(VocabSettingsSection));
    });
    await flush();
    const toggle = container.querySelector(
      'button[aria-label="Ôn bù khi không có từ đến hạn"]'
    ) as HTMLButtonElement | null;
    expect(toggle).not.toBeNull();
    expect(toggle!.getAttribute('aria-pressed')).toBe('false');
    expect(container.textContent).toContain('ngày trống không bị phí');
  });

  it('bật công tắc rồi Lưu → PUT mang fillReviewEnabled = true', async () => {
    await act(async () => {
      root.render(createElement(VocabSettingsSection));
    });
    await flush();
    const toggle = container.querySelector(
      'button[aria-label="Ôn bù khi không có từ đến hạn"]'
    ) as HTMLButtonElement;
    await act(async () => {
      toggle.click();
    });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    // Chưa lưu thì chưa gọi PUT (nhất quán với cả mục: lưu bằng nút).
    expect(vi.mocked(updateVocabSettings).mock.calls).toHaveLength(0);

    const saveButton = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Lưu cấu hình học')
    ) as HTMLButtonElement;
    await act(async () => {
      saveButton.click();
    });
    await flush();
    expect(vi.mocked(updateVocabSettings).mock.calls).toHaveLength(1);
    expect(vi.mocked(updateVocabSettings).mock.calls[0][0]).toMatchObject({
      fillReviewEnabled: true,
    });
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Đã lưu cấu hình học.');
  });
});

describe('VocabSettingsSection — nút Khôi phục mặc định nằm trong thẻ (B13)', () => {
  // Hợp đồng cũ (footerExtra do trang truyền vào) đã bị B13 thay
  // thế: thẻ tự mang nút đặt lại của CHÍNH nó. Bộ khoá chi tiết
  // (PUT đúng bộ mặc định, không đụng app_settings, reload giá
  // trị) nằm ở settingsResetScope.test.tsx; ở đây chỉ giữ khoá
  // cấu trúc: nút thuộc đúng thẻ Học từ vựng kèm ghi phạm vi.
  it('nút Khôi phục mặc định render BÊN TRONG thẻ Học từ vựng kèm dòng ghi phạm vi', async () => {
    await act(async () => {
      root.render(createElement(VocabSettingsSection));
    });
    await flush();
    const card = [...container.querySelectorAll('section')].find((s) =>
      s.querySelector('h3')?.textContent?.includes('Học từ vựng')
    );
    expect(card).toBeDefined();
    const btn = [...card!.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Khôi phục mặc định')
    ) as HTMLButtonElement | undefined;
    expect(btn).toBeDefined();
    expect(card!.textContent).toContain('Đặt lại liều/ngày, tỉ lệ ôn');
  });
});
