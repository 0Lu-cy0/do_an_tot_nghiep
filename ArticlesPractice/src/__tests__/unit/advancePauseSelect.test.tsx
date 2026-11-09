// @vitest-environment jsdom
/**
 * Test FE cho AdvancePauseSelect (ADVANCE-PAUSE, 2026-11-09) —
 * điều khiển "Sau khi gõ xong một bước" dùng chung ở Cài đặt
 * (mục Học từ vựng) và panel Cài đặt nhanh của trang Học từ:
 *
 *  1. Giá trị hiển thị suy đúng từ settings của store (mốc giây /
 *     bấm tay).
 *  2. Chọn "Bấm tay để chuyển" → updateSettings({ advanceManual: true }).
 *  3. Chọn một mốc giây → updateSettings({ advanceManual: false,
 *     advanceDelayMs: <mốc> }).
 *  4. Settings chưa tải → select disabled.
 * API vocab được mock ở tầng service; store dùng thật, theo khuôn
 * vocabSettingsFillToggle.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/vocab', () => {
  class VocabApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.name = 'VocabApiError';
      this.status = status;
      this.code = code;
    }
  }
  return {
    VocabApiError,
    getToday: vi.fn(),
    getStats: vi.fn(),
    getProgress: vi.fn(),
    getTags: vi.fn(),
    getVocabSettings: vi.fn(),
    updateVocabSettings: vi.fn(),
    createSession: vi.fn(),
    getSession: vi.fn(),
    submitItemResult: vi.fn(),
    completeSession: vi.fn(),
    abandonSession: vi.fn(),
  };
});

import AdvancePauseSelect from '../../components/vocab/AdvancePauseSelect';
import { useVocabStore } from '../../stores/useVocabStore';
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
  advanceDelayMs: 1000,
  advanceManual: false,
};

let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function selectEl(): HTMLSelectElement {
  const el = container.querySelector('select[aria-label="Sau khi gõ xong một bước"]');
  if (!el) throw new Error('Không tìm thấy select nhịp dừng');
  return el as HTMLSelectElement;
}

async function choose(value: string) {
  const select = selectEl();
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLSelectElement.prototype,
    'value'
  )!.set!;
  await act(async () => {
    setter.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}

beforeEach(() => {
  vi.mocked(getVocabSettings).mockReset();
  vi.mocked(updateVocabSettings).mockReset();
  vi.mocked(getVocabSettings).mockResolvedValue({ ...SETTINGS });
  vi.mocked(updateVocabSettings).mockImplementation(async (patch) => ({
    ...SETTINGS,
    ...patch,
  }));
  useVocabStore.setState({ settings: { ...SETTINGS }, error: null });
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

describe('AdvancePauseSelect — nhịp dừng sau khi gõ xong', () => {
  it('hiện đúng mốc đang cấu hình: mặc định 1 giây; đủ 6 lựa chọn theo thứ tự', async () => {
    await act(async () => {
      root.render(createElement(AdvancePauseSelect));
    });
    await flush();

    const select = selectEl();
    expect(select.value).toBe('1000');
    expect(select.disabled).toBe(false);
    const labels = [...select.querySelectorAll('option')].map((o) => o.textContent);
    expect(labels).toEqual([
      'Bấm tay để chuyển',
      'Ngay lập tức',
      '0,5 giây',
      '1 giây',
      '1,5 giây',
      '2 giây',
    ]);
    expect(container.textContent).toContain('Sau khi gõ xong một bước');
  });

  it('chế độ bấm tay đang bật → hiển thị "Bấm tay để chuyển"', async () => {
    useVocabStore.setState({
      settings: { ...SETTINGS, advanceManual: true, advanceDelayMs: 2000 },
    });
    await act(async () => {
      root.render(createElement(AdvancePauseSelect));
    });
    await flush();
    expect(selectEl().value).toBe('manual');
  });

  it('chọn "Bấm tay để chuyển" → updateSettings({ advanceManual: true }) và store cập nhật', async () => {
    await act(async () => {
      root.render(createElement(AdvancePauseSelect));
    });
    await flush();

    await choose('manual');

    expect(vi.mocked(updateVocabSettings).mock.calls).toHaveLength(1);
    expect(vi.mocked(updateVocabSettings).mock.calls[0][0]).toEqual({
      advanceManual: true,
    });
    expect(useVocabStore.getState().settings?.advanceManual).toBe(true);
    expect(selectEl().value).toBe('manual');
  });

  it('chọn "2 giây" → updateSettings({ advanceManual: false, advanceDelayMs: 2000 })', async () => {
    useVocabStore.setState({ settings: { ...SETTINGS, advanceManual: true } });
    await act(async () => {
      root.render(createElement(AdvancePauseSelect));
    });
    await flush();

    await choose('2000');

    expect(vi.mocked(updateVocabSettings).mock.calls).toHaveLength(1);
    expect(vi.mocked(updateVocabSettings).mock.calls[0][0]).toEqual({
      advanceManual: false,
      advanceDelayMs: 2000,
    });
    expect(useVocabStore.getState().settings?.advanceDelayMs).toBe(2000);
    expect(useVocabStore.getState().settings?.advanceManual).toBe(false);
  });

  it('settings chưa tải xong → select disabled', async () => {
    useVocabStore.setState({ settings: null });
    // GET settings treo (chưa trả) để giữ trạng thái chưa tải:
    vi.mocked(getVocabSettings).mockReturnValue(new Promise(() => {}));
    await act(async () => {
      root.render(createElement(AdvancePauseSelect));
    });
    await flush();
    expect(selectEl().disabled).toBe(true);
  });
});
