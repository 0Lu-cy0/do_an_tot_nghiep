// @vitest-environment jsdom
/**
 * Test mục "Từ điển của tôi" + WordListPicker (MY-DICTIONARY, Cách 1).
 * Khoá hành vi:
 *
 *  1. Khách: chỉ thấy thẻ mời đăng nhập, KHÔNG gọi API word-lists.
 *  2. Đã đăng nhập: lưới thẻ danh sách (tên + số từ); danh sách
 *     trống thì nút Học bị khoá.
 *  3. Tạo danh sách từ form inline → createWordList đúng tên, thẻ
 *     mới hiện ngay.
 *  4. Chi tiết: hàng từ (phiên âm/nghĩa/chip cấp), "Tải thêm" nối
 *     trang theo cursor; gỡ từ gọi removeWordFromList và mất hàng.
 *  5. Thêm từ qua gợi ý: chọn gợi ý → addWordToList; thêm mới hiện
 *     phản hồi "Đã thêm", trùng hiện "đã có trong danh sách".
 *  6. Đổi tên (renameWordList) và xoá hai bước (deleteWordList →
 *     quay về lưới).
 *  7. Học: createSession với { wordListId } → phiên đúng nguồn thì
 *     điều hướng /learn/session/:id; server trả phiên mở của nguồn
 *     khác → KHÔNG điều hướng, hiện lối "Vào phiên đang mở".
 *  8. WordListPicker: chọn danh sách có sẵn → onSelect + onClose;
 *     tạo mới tại chỗ → createWordList rồi onSelect danh sách mới.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }));

vi.mock('react-router-dom', async (importOriginal) => {
  const original = await importOriginal<typeof import('react-router-dom')>();
  return { ...original, useNavigate: () => navigateMock };
});

vi.mock('../../services/wordLists', () => ({
  getWordLists: vi.fn(),
  createWordList: vi.fn(),
  renameWordList: vi.fn(),
  deleteWordList: vi.fn(),
  getWordListWords: vi.fn(),
  addWordToList: vi.fn(),
  addFilterToList: vi.fn(),
  removeWordFromList: vi.fn(),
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

vi.mock('../../services/vocab', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/vocab')>();
  return { ...original, createSession: vi.fn() };
});

vi.mock('../../services/dictionary', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/dictionary')>();
  return { ...original, searchWordSuggestions: vi.fn(async () => []) };
});

// ĐỢT 1 — BIG UPDATE: phản hồi thêm/gỡ từ của chi tiết danh sách
// nay là toast Sonner (không còn dòng feedback nội tuyến) — mock
// module để assert đúng câu chữ của từng lời gọi toast.
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { toast } from 'sonner';
import MyDictionary from '../../components/dictionary/MyDictionary';
import WordListPicker from '../../components/dictionary/WordListPicker';
import {
  addWordToList,
  createWordList,
  deleteWordList,
  getWordListWords,
  getWordLists,
  removeWordFromList,
  renameWordList,
  type WordListSummary,
  type WordListWordsPage,
} from '../../services/wordLists';
import { createSession } from '../../services/vocab';
import { searchWordSuggestions } from '../../services/dictionary';
import { useAuthStore } from '../../stores/useAuthStore';

const getWordListsMock = vi.mocked(getWordLists);
const createWordListMock = vi.mocked(createWordList);
const renameWordListMock = vi.mocked(renameWordList);
const deleteWordListMock = vi.mocked(deleteWordList);
const getWordListWordsMock = vi.mocked(getWordListWords);
const addWordToListMock = vi.mocked(addWordToList);
const removeWordFromListMock = vi.mocked(removeWordFromList);
const createSessionMock = vi.mocked(createSession);
const suggestionsMock = vi.mocked(searchWordSuggestions);

const LIST_A: WordListSummary = {
  id: 'list-1',
  name: 'Từ vựng IELTS',
  wordCount: 2,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-03T00:00:00.000Z',
};
const LIST_B: WordListSummary = {
  id: 'list-2',
  name: 'Danh sách trống',
  wordCount: 0,
  createdAt: '2026-11-02T00:00:00.000Z',
  updatedAt: '2026-11-02T00:00:00.000Z',
};

function wordsPage1(): WordListWordsPage {
  return {
    words: [
      {
        word: 'apple',
        phonetic: '/ˈæp.əl/',
        glossVi: 'quả táo',
        cefrLevel: 'A1',
        audioUrl: 'https://example.org/apple.mp3',
        audioGain: 0.64,
      },
      {
        word: 'resilient',
        phonetic: '/rɪˈzɪl.jənt/',
        glossVi: 'kiên cường',
        cefrLevel: 'B2',
        audioUrl: null,
        audioGain: 1,
      },
    ],
    nextCursor: 'resilient',
  };
}

let container: HTMLDivElement;
let root: Root;

async function flush(times = 6) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function renderMyDictionary() {
  await act(async () => {
    root.render(createElement(MyDictionary, { onSearchWord: vi.fn() }));
  });
  await flush();
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

function buttonContaining(text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  );
  if (!btn) throw new Error(`Không thấy nút chứa "${text}"`);
  return btn as HTMLButtonElement;
}

function buttonByLabel(label: string): HTMLButtonElement {
  const btn = container.querySelector(`button[aria-label="${label}"]`);
  if (!btn) throw new Error(`Không thấy nút aria-label "${label}"`);
  return btn as HTMLButtonElement;
}

function setFieldValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function typeInto(el: HTMLInputElement, value: string) {
  await act(async () => {
    setFieldValue(el, value);
  });
  await flush();
}

function asGuest() {
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
}

function asLoggedIn() {
  useAuthStore.setState({
    account: { id: 'acc-md-test', email: 'demo@example.com', displayName: 'Demo' },
    isAuthenticated: true,
    isLoading: false,
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sessionPayload(sourceConfig: Record<string, unknown> | null, id = 'sess-1'): any {
  return {
    session: {
      id,
      studyDate: '2026-11-04',
      status: 'in_progress',
      newQuota: 0,
      reviewQuota: 0,
      totalItems: 2,
      currentPosition: 0,
      sourceConfig,
    },
    items: [],
  };
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(toast.info).mockReset();
  navigateMock.mockReset();
  getWordListsMock.mockReset();
  getWordListsMock.mockResolvedValue([LIST_A, LIST_B]);
  createWordListMock.mockReset();
  createWordListMock.mockImplementation(async (name: string) => ({
    id: 'list-new',
    name,
    wordCount: 0,
    createdAt: '2026-11-04T00:00:00.000Z',
    updatedAt: '2026-11-04T00:00:00.000Z',
  }));
  renameWordListMock.mockReset();
  renameWordListMock.mockImplementation(async (id: string, name: string) => ({
    ...LIST_A,
    id,
    name,
  }));
  deleteWordListMock.mockReset();
  deleteWordListMock.mockResolvedValue(undefined);
  getWordListWordsMock.mockReset();
  getWordListWordsMock.mockImplementation(async (_id: string, cursor?: string | null) =>
    cursor
      ? {
          words: [
            {
              word: 'zebra',
              phonetic: null,
              glossVi: 'ngựa vằn',
              cefrLevel: 'B1' as const,
              audioUrl: null,
              audioGain: 1,
            },
          ],
          nextCursor: null,
        }
      : wordsPage1(),
  );
  addWordToListMock.mockReset();
  addWordToListMock.mockResolvedValue({ added: true, word: 'resilient' });
  removeWordFromListMock.mockReset();
  removeWordFromListMock.mockResolvedValue(undefined);
  createSessionMock.mockReset();
  suggestionsMock.mockReset();
  suggestionsMock.mockResolvedValue([]);
  asLoggedIn();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('MyDictionary — trạng thái theo đăng nhập', () => {
  it('khách: thẻ mời đăng nhập, không gọi API word-lists', async () => {
    asGuest();
    await renderMyDictionary();
    expect(container.textContent).toContain('Từ điển của tôi');
    expect(container.textContent).toContain('Đăng nhập để tạo từ điển riêng');
    expect(getWordListsMock).not.toHaveBeenCalled();
  });

  it('đã đăng nhập: lưới thẻ tên + số từ; danh sách trống khoá nút Học', async () => {
    await renderMyDictionary();
    expect(getWordListsMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Từ vựng IELTS');
    expect(container.textContent).toContain('2 từ');
    expect(container.textContent).toContain('Danh sách trống');
    expect(container.textContent).toContain('0 từ');
    const studyButtons = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Học',
    );
    expect(studyButtons).toHaveLength(2);
    expect((studyButtons[0] as HTMLButtonElement).disabled).toBe(false);
    expect((studyButtons[1] as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('MyDictionary — tạo danh sách', () => {
  it('form inline: tạo xong thẻ mới hiện ngay', async () => {
    await renderMyDictionary();
    await click(buttonContaining('Tạo danh sách'));
    const input = container.querySelector('#my-dictionary-new-name') as HTMLInputElement;
    expect(input).not.toBeNull();
    await typeInto(input, 'Từ cho kỳ thi');
    await act(async () => {
      input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(createWordListMock).toHaveBeenCalledWith('Từ cho kỳ thi');
    expect(container.textContent).toContain('Từ cho kỳ thi');
  });
});

describe('MyDictionary — chi tiết danh sách', () => {
  async function openDetail() {
    await renderMyDictionary();
    await click(buttonContaining('Mở'));
    await flush();
  }

  it('hàng từ đủ phiên âm/nghĩa/chip cấp; Tải thêm nối trang theo cursor', async () => {
    await openDetail();
    expect(container.textContent).toContain('apple');
    expect(container.textContent).toContain('/ˈæp.əl/');
    expect(container.textContent).toContain('quả táo');
    expect(container.textContent).toContain('resilient');
    expect(getWordListWordsMock).toHaveBeenCalledWith('list-1');
    await click(buttonContaining('Tải thêm'));
    expect(getWordListWordsMock).toHaveBeenCalledWith('list-1', 'resilient');
    expect(container.textContent).toContain('zebra');
    expect(container.textContent).toContain('ngựa vằn');
    // Hết trang: nút Tải thêm biến mất.
    expect(
      Array.from(container.querySelectorAll('button')).some((b) =>
        b.textContent?.includes('Tải thêm'),
      ),
    ).toBe(false);
  });

  it('gỡ từ: removeWordFromList đúng từ, hàng biến mất', async () => {
    await openDetail();
    await click(buttonByLabel('Gỡ từ apple khỏi danh sách'));
    expect(removeWordFromListMock).toHaveBeenCalledWith('list-1', 'apple');
    expect(container.textContent).not.toContain('quả táo');
    expect(container.textContent).toContain('resilient');
  });

  it('thêm từ qua gợi ý: chọn gợi ý → addWordToList + phản hồi Đã thêm', async () => {
    suggestionsMock.mockResolvedValue([{ word: 'resilient', cefr_level: 'B2' }]);
    await openDetail();
    const input = container.querySelector('#word-list-add-input') as HTMLInputElement;
    await typeInto(input, 'res');
    // Debounce gợi ý 200ms.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
    });
    await flush();
    const suggestion = container.querySelector(
      'ul[aria-label="Gợi ý từ để thêm"] button',
    ) as HTMLButtonElement | null;
    expect(suggestion).toBeTruthy();
    expect(suggestion!.textContent).toContain('resilient');
    await act(async () => {
      suggestion!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await flush();
    expect(addWordToListMock).toHaveBeenCalledWith('list-1', 'resilient');
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Đã thêm “resilient” vào danh sách.');
  });

  it('thêm từ đã có: phản hồi "đã có trong danh sách"', async () => {
    addWordToListMock.mockResolvedValue({ added: false, word: 'apple' });
    await openDetail();
    const input = container.querySelector('#word-list-add-input') as HTMLInputElement;
    await typeInto(input, 'apple');
    await act(async () => {
      input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(addWordToListMock).toHaveBeenCalledWith('list-1', 'apple');
    expect(vi.mocked(toast.info)).toHaveBeenCalledWith('“apple” đã có trong danh sách rồi.');
  });

  it('đổi tên: renameWordList và tiêu đề cập nhật', async () => {
    await openDetail();
    await click(buttonContaining('Đổi tên'));
    const input = container.querySelector('#word-list-rename-input') as HTMLInputElement;
    await typeInto(input, 'IELTS nâng cao');
    await act(async () => {
      input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(renameWordListMock).toHaveBeenCalledWith('list-1', 'IELTS nâng cao');
    expect(container.textContent).toContain('IELTS nâng cao');
  });

  it('xoá hai bước: xác nhận lần hai mới gọi deleteWordList và quay về lưới', async () => {
    await openDetail();
    await click(buttonContaining('Xoá danh sách'));
    expect(deleteWordListMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Bấm lần nữa để xác nhận xoá');
    await click(buttonContaining('Bấm lần nữa để xác nhận xoá'));
    expect(deleteWordListMock).toHaveBeenCalledWith('list-1');
    expect(container.textContent).toContain('Danh sách trống');
  });
});

describe('MyDictionary — học theo danh sách', () => {
  it('phiên đúng nguồn word_list → điều hướng vào phiên', async () => {
    createSessionMock.mockResolvedValue(
      sessionPayload({ source: 'word_list', listId: 'list-1', listName: 'Từ vựng IELTS' }),
    );
    await renderMyDictionary();
    const studyButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Học',
    )!;
    await click(studyButton);
    expect(createSessionMock).toHaveBeenCalledWith({ wordListId: 'list-1' });
    expect(navigateMock).toHaveBeenCalledWith('/learn/session/sess-1');
  });

  it('server trả phiên mở của nguồn khác → không nhảy nhầm, hiện lối vào phiên đang mở', async () => {
    createSessionMock.mockResolvedValue(
      sessionPayload({ kind: 'daily' }, 'sess-open-9'),
    );
    await renderMyDictionary();
    const studyButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Học',
    )!;
    await click(studyButton);
    expect(createSessionMock).toHaveBeenCalledWith({ wordListId: 'list-1' });
    expect(navigateMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('phiên học chưa xong');
    await click(buttonContaining('Vào phiên đang mở'));
    expect(navigateMock).toHaveBeenCalledWith('/learn/session/sess-open-9');
  });
});

describe('WordListPicker', () => {
  async function renderPicker(onSelect = vi.fn(), onClose = vi.fn()) {
    await act(async () => {
      root.render(createElement(WordListPicker, { onSelect, onClose }));
    });
    await flush();
    return { onSelect, onClose };
  }

  // ĐỢT 3 — BIG UPDATE: biến thể modal của WordListPicker nay là
  // Base UI Dialog (Portal bắt buộc) — nội dung render ở cuối
  // <body>, nên hai test này truy vấn qua document thay vì
  // container của test; mọi khẳng định giữ nguyên.
  it('chọn danh sách có sẵn → onSelect(list) + onClose', async () => {
    const { onSelect, onClose } = await renderPicker();
    expect(document.body.textContent).toContain('Từ vựng IELTS');
    const pickButton = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Từ vựng IELTS'),
    );
    if (!pickButton) throw new Error('Không thấy nút danh sách "Từ vựng IELTS"');
    await click(pickButton as HTMLButtonElement);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'list-1' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('tạo mới tại chỗ → createWordList rồi onSelect danh sách mới', async () => {
    const { onSelect } = await renderPicker();
    const input = document.querySelector('#word-list-picker-new-name') as HTMLInputElement;
    await typeInto(input, 'Danh sách mới toanh');
    const form = input.closest('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(createWordListMock).toHaveBeenCalledWith('Danh sách mới toanh');
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'list-new', name: 'Danh sách mới toanh' }),
    );
  });
});
