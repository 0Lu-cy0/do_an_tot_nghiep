// @vitest-environment jsdom
/**
 * Test khối "Duyệt theo cấp độ" của trang Từ điển
 * (DICTIONARY-BROWSE-DESIGN mục 5 + 7). Khoá hành vi:
 *
 *  1. Chip cấp render kèm facet count; chọn chip → browseWords
 *     được gọi với level đúng.
 *  2. Bật công tắc "Gồm cả cấp ước lượng" → includeEstimated=true;
 *     dòng có cefrSuggested hiện huy hiệu ~.
 *  3. Chip thẻ (từ response.tags) và chip "Có audio" áp đúng tham số.
 *  4. Ô tìm trong tập debounce 200ms mới gọi service.
 *  5. Phân trang Sau/Trước đi theo ngăn xếp cursor (nextCursor).
 *  6. Mount với ?level=B1&tag=ielts → request đầu mang đúng tham số.
 *  7. Khách bấm "+ Học từ" → onGuestSaveAttempt; đã đăng nhập →
 *     setWordSaved và nút đổi "Đã lưu ✓"; từ đã có trong sổ Đã lưu
 *     hiện "Đã lưu ✓" ngay từ đầu.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/dictionary', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/dictionary')>();
  return { ...original, browseWords: vi.fn(async () => null) };
});

vi.mock('../../services/vocab', () => ({
  getWords: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 100 })),
  setWordSaved: vi.fn(async () => true),
}));

vi.mock('../../services/wordLists', () => ({
  getWordLists: vi.fn(async () => []),
  createWordList: vi.fn(),
  addFilterToList: vi.fn(async () => ({ added: 0, matched: 0, total: 0 })),
  WordListApiError: class WordListApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.name = 'WordListApiError';
      this.status = status;
      this.code = code;
    }
  },
}));

import DictionaryBrowse from '../../components/dictionary/DictionaryBrowse';
import { browseWords, type BrowseResult } from '../../services/dictionary';
import { getWords, setWordSaved, type VocabWordsPage } from '../../services/vocab';
import { addFilterToList, getWordLists } from '../../services/wordLists';
import { useAuthStore } from '../../stores/useAuthStore';

const browseMock = vi.mocked(browseWords);
const getWordsMock = vi.mocked(getWords);
const setWordSavedMock = vi.mocked(setWordSaved);
const getWordListsMock = vi.mocked(getWordLists);
const addFilterToListMock = vi.mocked(addFilterToList);

function makeResult(overrides: Partial<BrowseResult> = {}): BrowseResult {
  return {
    items: [
      {
        word: 'apple',
        phonetic: '/ˈæp.əl/',
        audioUrl: 'https://example.org/apple.mp3',
        audioGain: 1,
        meaningVi: 'quả táo',
        cefrLevel: 'A1',
        cefrSuggested: false,
        levelInherited: false,
      },
      {
        word: 'apply',
        phonetic: null,
        audioUrl: null,
        audioGain: 1,
        meaningVi: 'áp dụng',
        cefrLevel: 'A2',
        cefrSuggested: true,
        levelInherited: false,
      },
    ],
    total: 42,
    nextCursor: 'apply',
    facets: {
      levels: [
        { level: 'A1', count: 1112 },
        { level: 'A2', count: 1348 },
        { level: 'B1', count: 2372 },
      ],
    },
    tags: [
      { key: 'ielts', label: 'IELTS', description: 'Từ vựng cho kỳ thi IELTS', wordCount: 523 },
      { key: 'ngsl-1', label: 'NGSL băng 1', description: '560 từ thông dụng nhất của NGSL', wordCount: 560 },
    ],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let onSearchWord: ReturnType<typeof vi.fn>;
let onGuestSaveAttempt: ReturnType<typeof vi.fn>;

async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function renderBrowse(url = '/dictionary') {
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [url] },
        createElement(DictionaryBrowse, { onSearchWord, onGuestSaveAttempt }),
      ),
    );
  });
  await flush();
}

function buttonContaining(text: string): HTMLButtonElement {
  // ĐỢT 3 — BIG UPDATE: bộ chọn danh sách nay render qua Portal
  // của Base UI Dialog (cuối <body>) — quét cả document để thấy
  // cả nút trong trang lẫn nút trong bộ chọn; container của test
  // nằm trong body nên các nút trong trang vẫn được tìm thấy.
  const btn = Array.from(document.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  );
  if (!btn) throw new Error(`Không thấy nút chứa "${text}"`);
  return btn as HTMLButtonElement;
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

// ĐỢT 3 — BIG UPDATE: công tắc "Gồm cả cấp ước lượng" nay là
// Base UI Switch — nó uỷ quyền thao tác bật/tắt cho input
// checkbox ẩn đi kèm (click vào nút được chuyển tiếp tới input).
// jsdom không chạy activation behavior cho click chuyển tiếp đó
// nên test bấm thẳng vào input ẩn của công tắc (đúng cơ chế
// người dùng thật kích hoạt qua trình duyệt); khẳng định về
// hiệu ứng (browseWords được gọi lại với includeEstimated) giữ
// nguyên. Trạng thái vô hiệu của Switch thể hiện qua
// aria-disabled trên nút + disabled trên input (Base UI không
// đặt thuộc tính disabled lên nút render).
function switchInput(): HTMLInputElement {
  const btn = buttonContaining('Gồm cả cấp ước lượng');
  const input = btn.parentElement?.querySelector('input[type="checkbox"]');
  if (!input) throw new Error('Không thấy input ẩn của công tắc cấp ước lượng');
  return input as HTMLInputElement;
}

async function clickEstimatedSwitch() {
  await act(async () => {
    switchInput().click();
  });
  await flush();
}

function estimatedSwitchDisabled(): boolean {
  const btn = buttonContaining('Gồm cả cấp ước lượng');
  return btn.getAttribute('aria-disabled') === 'true' && switchInput().disabled;
}

function setFieldValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function asGuest() {
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
}

function asLoggedIn() {
  useAuthStore.setState({
    account: { id: 'acc-browse-test', email: 'demo@example.com', displayName: 'Demo' },
    isAuthenticated: true,
    isLoading: false,
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  onSearchWord = vi.fn();
  onGuestSaveAttempt = vi.fn();
  browseMock.mockReset();
  browseMock.mockImplementation(async () => makeResult());
  getWordsMock.mockReset();
  getWordsMock.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 100 });
  setWordSavedMock.mockReset();
  setWordSavedMock.mockResolvedValue(true);
  getWordListsMock.mockReset();
  getWordListsMock.mockResolvedValue([
    {
      id: 'list-1',
      name: 'Từ vựng IELTS',
      wordCount: 8,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-03T00:00:00.000Z',
    },
  ]);
  addFilterToListMock.mockReset();
  addFilterToListMock.mockResolvedValue({ added: 5, matched: 8, total: 13 });
  asGuest();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('DictionaryBrowse — lọc', () => {
  it('render chip cấp kèm facet count; chọn chip → gọi browseWords với level', async () => {
    await renderBrowse();
    // Facet count hiển thị theo định dạng nhóm số vi-VN (1.112).
    expect(container.textContent).toContain('1.112');
    expect(container.textContent).toContain('2.372');
    expect(container.textContent).toContain('Phòng cấp B1 dùng được mọi từ A1 đến B1');
    expect(container.textContent).toContain('Tổng 42 từ');

    browseMock.mockClear();
    await click(buttonContaining('B1'));
    expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ level: 'B1' }));

    // Bấm lại chip đang chọn → bỏ chọn cấp.
    browseMock.mockClear();
    await click(buttonContaining('B1'));
    expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ level: null }));
  });

  it('bật cấp ước lượng → includeEstimated=true và dòng ước lượng hiện huy hiệu ~', async () => {
    await renderBrowse();
    // Dòng "apply" có cefrSuggested=true → CefrBadge hiện ~A2.
    expect(container.textContent).toContain('~A2');

    browseMock.mockClear();
    await clickEstimatedSwitch();
    expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ includeEstimated: true }));
  });

  it('đang chọn thẻ → công tắc cấp ước lượng bị vô hiệu kèm ghi chú; bỏ chọn thẻ → sống lại', async () => {
    await renderBrowse();
    expect(estimatedSwitchDisabled()).toBe(false);
    expect(container.textContent).not.toContain('không áp dụng khi đang chọn thẻ');

    await click(buttonContaining('IELTS'));
    expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ tag: 'ielts' }));
    // Server quyết định tập theo thẻ nên công tắc không còn tác dụng:
    // disabled + mờ + ghi chú giải thích, không để bấm mà không đổi gì.
    expect(estimatedSwitchDisabled()).toBe(true);
    expect(container.textContent).toContain('không áp dụng khi đang chọn thẻ');

    // Bỏ chọn thẻ → công tắc sống lại (giữ nguyên giá trị trước đó).
    await click(buttonContaining('IELTS'));
    expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ tag: null }));
    expect(estimatedSwitchDisabled()).toBe(false);
  });

  it('chip thẻ và chip Có audio áp đúng tham số', async () => {
    await renderBrowse();
    expect(container.textContent).toContain('NGSL băng 1');

    browseMock.mockClear();
    await click(buttonContaining('IELTS'));
    expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ tag: 'ielts' }));

    browseMock.mockClear();
    await click(buttonContaining('Có audio'));
    expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ hasAudio: true }));
  });

  it('ô tìm trong tập debounce 200ms', async () => {
    await renderBrowse();
    vi.useFakeTimers();
    try {
      browseMock.mockClear();
      const input = container.querySelector<HTMLInputElement>('#dictionary-browse-search');
      expect(input).not.toBeNull();
      await act(async () => {
        setFieldValue(input!, 'ap');
      });
      await act(async () => {
        vi.advanceTimersByTime(199);
      });
      expect(browseMock).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      await act(async () => {});
      expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ q: 'ap' }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('mount với ?level=B1&tag=ielts → request đầu mang đúng tham số', async () => {
    await renderBrowse('/dictionary?level=B1&tag=ielts');
    expect(browseMock).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'B1', tag: 'ielts' }),
    );
    expect(buttonContaining('B1').getAttribute('aria-pressed')).toBe('true');
    expect(buttonContaining('IELTS').getAttribute('aria-pressed')).toBe('true');
  });

  it('bấm vào từ của dòng → onSearchWord', async () => {
    await renderBrowse();
    await click(buttonContaining('apple'));
    expect(onSearchWord).toHaveBeenCalledWith('apple');
  });
});

describe('DictionaryBrowse — phân trang cursor', () => {
  it('Trang sau dùng nextCursor, Trang trước quay lại trang đầu', async () => {
    browseMock.mockImplementation(async (params) =>
      params.cursor === 'apply'
        ? makeResult({
            items: [
              {
                word: 'apricot',
                phonetic: null,
                audioUrl: null,
                audioGain: 1,
                meaningVi: 'quả mơ',
                cefrLevel: 'B1',
                cefrSuggested: false,
                levelInherited: false,
              },
            ],
            nextCursor: null,
          })
        : makeResult(),
    );
    await renderBrowse();
    expect(container.textContent).toContain('Đang xem 1–2');

    await click(buttonContaining('Trang sau'));
    expect(browseMock).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'apply' }));
    expect(container.textContent).toContain('apricot');
    expect(container.textContent).toContain('Đang xem 21–21');

    await click(buttonContaining('Trang trước'));
    expect(container.textContent).toContain('apple');
    expect(container.textContent).toContain('Đang xem 1–2');
  });
});

describe('DictionaryBrowse — nút Học từ', () => {
  // ĐỢT 1 — BIG UPDATE: nhãn nút nay là icon Lucide (Plus/Check) +
  // chữ — textContent của nút chỉ còn phần chữ 'Học từ'/'Đã lưu'.
  it('khách bấm "+ Học từ" → onGuestSaveAttempt, KHÔNG gọi setWordSaved', async () => {
    asGuest();
    await renderBrowse();
    const saveButtons = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Học từ',
    );
    expect(saveButtons.length).toBeGreaterThan(0);
    await click(saveButtons[0] as HTMLButtonElement);
    expect(onGuestSaveAttempt).toHaveBeenCalledWith('apple');
    expect(setWordSavedMock).not.toHaveBeenCalled();
  });

  it('đã đăng nhập: từ trong sổ hiện "Đã lưu ✓"; bấm từ chưa lưu → setWordSaved và đổi nhãn', async () => {
    asLoggedIn();
    getWordsMock.mockResolvedValue({
      items: [{ word: 'apply' }],
      total: 1,
      page: 1,
      pageSize: 100,
    } as unknown as VocabWordsPage);
    await renderBrowse();
    expect(getWordsMock).toHaveBeenCalledWith('saved', 1, 100);
    expect(container.textContent).toContain('Đã lưu');

    const saveButtons = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Học từ',
    );
    expect(saveButtons).toHaveLength(1);
    await click(saveButtons[0] as HTMLButtonElement);
    expect(setWordSavedMock).toHaveBeenCalledWith('apple', true);
    // Cả hai dòng đều đã lưu sau khi bấm.
    const savedButtons = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Đã lưu',
    );
    expect(savedButtons).toHaveLength(2);
  });
});

describe('DictionaryBrowse — thêm tập vào Từ điển của tôi (MY-DICTIONARY)', () => {
  it('khách: KHÔNG hiện nút thêm tập', async () => {
    asGuest();
    await renderBrowse();
    expect(container.textContent).not.toContain('Thêm tập này vào từ điển của tôi');
  });

  it('đã đăng nhập: chọn danh sách → addFilterToList với ĐÚNG bộ lọc đang hiển thị + báo kết quả', async () => {
    asLoggedIn();
    await renderBrowse();
    // Đặt bộ lọc: cấp B1 + Có audio.
    await click(buttonContaining('B1'));
    await click(buttonContaining('Có audio'));

    await click(buttonContaining('Thêm tập này vào từ điển của tôi'));
    // Bộ chọn danh sách mở và nạp danh sách của user.
    expect(getWordListsMock).toHaveBeenCalled();
    await click(buttonContaining('Từ vựng IELTS'));

    expect(addFilterToListMock).toHaveBeenCalledTimes(1);
    expect(addFilterToListMock).toHaveBeenCalledWith(
      'list-1',
      expect.objectContaining({ level: 'B1', hasAudio: true, tag: null }),
    );
    expect(container.textContent).toContain('Đã thêm 5 từ vào danh sách “Từ vựng IELTS”');
    expect(container.textContent).toContain('danh sách nay có 13 từ');
  });
});
