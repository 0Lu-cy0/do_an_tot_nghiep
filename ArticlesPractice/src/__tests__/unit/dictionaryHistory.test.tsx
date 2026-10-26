// @vitest-environment jsdom
/**
 * Test lịch sử tra từ — tầng service local + khối UI (đợt "Từ điển
 * mở cho khách + lịch sử tra từ", 2026-10-26). Khoá hành vi:
 *
 *  1. recordLocalLookup: từ mới count 1; tra lặp → count +1, lastAt
 *     cập nhật, firstAt GIỮ nguyên, ảnh chụp cefr/gloss lấy bản mới;
 *     trần 50 mục (mục cũ nhất theo lastAt bị đẩy ra).
 *  2. readLocalHistory: dữ liệu hỏng/trùng từ được làm sạch, không
 *     ném lỗi.
 *  3. sortHistoryItems: recent = lastAt giảm dần; frequent = count
 *     giảm dần, hoà thì lastAt giảm dần.
 *  4. formatRelativeTime: vừa xong / phút / giờ / ngày / ngày tuyệt
 *     đối sau 30 ngày.
 *  5. Khối DictionaryHistory hai trạng thái: chưa có lịch sử (khách
 *     thấy dòng "lưu trên máy này", đã đăng nhập thì không); đã có
 *     lịch sử (từ + CEFR + nghĩa rút gọn + thời gian + ×N), nút lưu
 *     nhanh CHỈ khi đăng nhập, chuyển sort gọi callback, xoá lịch
 *     sử xác nhận hai bước (Huỷ không xoá), bấm mục gọi tra lại.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  DICTIONARY_HISTORY_STORAGE_KEY,
  clearLocalHistory,
  formatRelativeTime,
  readLocalHistory,
  recordLocalLookup,
  sortHistoryItems,
  type DictHistoryItem,
} from '../../services/dictionaryHistory';
import DictionaryHistory from '../../components/dictionary/DictionaryHistory';

const T0 = 1_700_000_000_000; // mốc cố định cho test local

function item(overrides: Partial<DictHistoryItem> & { word: string }): DictHistoryItem {
  return {
    cefr: null,
    gloss: null,
    count: 1,
    firstAt: T0,
    lastAt: T0,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('recordLocalLookup / readLocalHistory', () => {
  it('từ mới: count 1, firstAt = lastAt = now', () => {
    const items = recordLocalLookup('Resilient', 'B2', 'kiên cường', T0);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      word: 'resilient',
      cefr: 'B2',
      gloss: 'kiên cường',
      count: 1,
      firstAt: T0,
      lastAt: T0,
    });
    expect(readLocalHistory()).toEqual(items);
  });

  it('tra lặp: count +1, firstAt giữ nguyên, lastAt + ảnh chụp lấy bản mới, đẩy lên đầu', () => {
    recordLocalLookup('alpha', 'A1', 'nghĩa cũ', T0);
    recordLocalLookup('beta', 'A2', 'b', T0 + 1_000);
    const items = recordLocalLookup('ALPHA', 'B1', 'nghĩa mới', T0 + 2_000);
    expect(items.map((i) => i.word)).toEqual(['alpha', 'beta']);
    expect(items[0].count).toBe(2);
    expect(items[0].firstAt).toBe(T0);
    expect(items[0].lastAt).toBe(T0 + 2_000);
    expect(items[0].cefr).toBe('B1');
    expect(items[0].gloss).toBe('nghĩa mới');
  });

  it('trần 50 mục: mục có lastAt cũ nhất bị đẩy ra', () => {
    for (let i = 0; i < 55; i += 1) {
      recordLocalLookup(`word${i}`, null, null, T0 + i * 1_000);
    }
    const items = readLocalHistory();
    expect(items).toHaveLength(50);
    expect(items[0].word).toBe('word54');
    expect(items.some((i) => i.word === 'word4')).toBe(false);
    expect(items.some((i) => i.word === 'word5')).toBe(true);
  });

  it('dữ liệu localStorage hỏng → danh sách rỗng, không ném lỗi', () => {
    localStorage.setItem(DICTIONARY_HISTORY_STORAGE_KEY, '{không phải json');
    expect(readLocalHistory()).toEqual([]);
    localStorage.setItem(
      DICTIONARY_HISTORY_STORAGE_KEY,
      JSON.stringify([{ word: '!!!', count: -3 }, { word: 'ok', cefr: 'A1', gloss: null, count: 1, firstAt: 5, lastAt: 5 }]),
    );
    const items = readLocalHistory();
    expect(items.map((i) => i.word)).toEqual(['ok']);
  });

  it('clearLocalHistory xoá sạch khoá lưu', () => {
    recordLocalLookup('alpha', null, null, T0);
    clearLocalHistory();
    expect(localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY)).toBeNull();
    expect(readLocalHistory()).toEqual([]);
  });
});

describe('sortHistoryItems', () => {
  const items = [
    item({ word: 'a', count: 2, firstAt: T0, lastAt: T0 + 3_000 }),
    item({ word: 'b', count: 5, firstAt: T0, lastAt: T0 + 1_000 }),
    item({ word: 'c', count: 5, firstAt: T0, lastAt: T0 + 2_000 }),
  ];

  it('recent: lastAt giảm dần', () => {
    expect(sortHistoryItems(items, 'recent').map((i) => i.word)).toEqual(['a', 'c', 'b']);
  });

  it('frequent: count giảm dần, hoà thì lastAt giảm dần', () => {
    expect(sortHistoryItems(items, 'frequent').map((i) => i.word)).toEqual(['c', 'b', 'a']);
  });

  it('không sửa mảng gốc', () => {
    const before = [...items];
    sortHistoryItems(items, 'frequent');
    expect(items).toEqual(before);
  });
});

describe('formatRelativeTime', () => {
  const now = T0 + 40 * 24 * 3_600_000;

  it('dưới 1 phút → vừa xong', () => {
    expect(formatRelativeTime(now - 30_000, now)).toBe('vừa xong');
  });

  it('phút / giờ / ngày', () => {
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5 phút trước');
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe('3 giờ trước');
    expect(formatRelativeTime(now - 2 * 24 * 3_600_000, now)).toBe('2 ngày trước');
  });

  it('quá 30 ngày → dd/mm/yyyy', () => {
    const ts = new Date(2026, 0, 5, 12, 0, 0).getTime();
    expect(formatRelativeTime(ts, ts + 31 * 24 * 3_600_000)).toBe('05/01/2026');
  });
});

// ─── Khối UI ────────────────────────────────────────────────────

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  // Nút lưu nhanh (khi đăng nhập) nạp trạng thái qua API favorite.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      status: 200,
      ok: true,
      json: async () => ({ saved: false }),
    })),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderHistory(props: React.ComponentProps<typeof DictionaryHistory>) {
  await act(async () => {
    root.render(createElement(DictionaryHistory, props));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function findButton(text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!btn) throw new Error(`Không thấy nút "${text}"`);
  return btn as HTMLButtonElement;
}

const SAMPLE_ITEMS: DictHistoryItem[] = [
  { word: 'resilient', cefr: 'B2', gloss: 'kiên cường', count: 3, firstAt: T0, lastAt: Date.now() },
  { word: 'journey', cefr: 'A2', gloss: 'hành trình', count: 1, firstAt: T0, lastAt: Date.now() },
];

describe('DictionaryHistory — trạng thái chưa có lịch sử', () => {
  it('khách: hiện "Bạn chưa tra từ nào" + dòng đồng bộ tài khoản + chip từ mẫu', async () => {
    const onSearchWord = vi.fn();
    await renderHistory({
      items: [],
      sort: 'recent',
      onSortChange: vi.fn(),
      isLoggedIn: false,
      onSearchWord,
      onClear: vi.fn(),
    });
    expect(container.textContent).toContain('Bạn chưa tra từ nào');
    expect(container.textContent).toContain('Lịch sử lưu trên máy này — đăng nhập để đồng bộ vào tài khoản');
    expect(container.textContent).not.toContain('Lịch sử tra từ"');
    await click(findButton('serendipity'));
    expect(onSearchWord).toHaveBeenCalledWith('serendipity');
  });

  it('đã đăng nhập: KHÔNG hiện dòng đồng bộ', async () => {
    await renderHistory({
      items: [],
      sort: 'recent',
      onSortChange: vi.fn(),
      isLoggedIn: true,
      onSearchWord: vi.fn(),
      onClear: vi.fn(),
    });
    expect(container.textContent).toContain('Bạn chưa tra từ nào');
    expect(container.textContent).not.toContain('Lịch sử lưu trên máy này');
  });
});

describe('DictionaryHistory — trạng thái đã có lịch sử', () => {
  it('hiện từ + CEFR + nghĩa rút gọn + ×N; bấm mục tra lại; chuyển sort gọi callback', async () => {
    const onSearchWord = vi.fn();
    const onSortChange = vi.fn();
    await renderHistory({
      items: SAMPLE_ITEMS,
      sort: 'recent',
      onSortChange,
      isLoggedIn: false,
      onSearchWord,
      onClear: vi.fn(),
    });
    expect(container.textContent).toContain('Lịch sử tra từ');
    expect(container.textContent).toContain('resilient');
    expect(container.textContent).toContain('B2');
    expect(container.textContent).toContain('kiên cường');
    expect(container.textContent).toContain('×3');
    expect(container.textContent).toContain('vừa xong');

    const rowButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === 'Tra lại từ journey',
    );
    expect(rowButton).toBeTruthy();
    await click(rowButton!);
    expect(onSearchWord).toHaveBeenCalledWith('journey');

    await click(findButton('Tra nhiều nhất'));
    expect(onSortChange).toHaveBeenCalledWith('frequent');
  });

  it('nút lưu nhanh CHỈ hiện khi đã đăng nhập', async () => {
    await renderHistory({
      items: SAMPLE_ITEMS,
      sort: 'recent',
      onSortChange: vi.fn(),
      isLoggedIn: false,
      onSearchWord: vi.fn(),
      onClear: vi.fn(),
    });
    expect(container.querySelector('[aria-label^="Lưu nhanh"]')).toBeNull();

    await renderHistory({
      items: SAMPLE_ITEMS,
      sort: 'recent',
      onSortChange: vi.fn(),
      isLoggedIn: true,
      onSearchWord: vi.fn(),
      onClear: vi.fn(),
    });
    expect(container.querySelector('[aria-label="Lưu nhanh từ resilient vào sổ từ"]')).not.toBeNull();
  });

  it('xoá lịch sử: xác nhận hai bước — Huỷ giữ nguyên, Xoá hết mới gọi onClear', async () => {
    const onClear = vi.fn();
    await renderHistory({
      items: SAMPLE_ITEMS,
      sort: 'recent',
      onSortChange: vi.fn(),
      isLoggedIn: false,
      onSearchWord: vi.fn(),
      onClear,
    });
    await click(findButton('Xoá lịch sử'));
    expect(container.textContent).toContain('Xoá toàn bộ lịch sử tra từ?');
    expect(onClear).not.toHaveBeenCalled();

    await click(findButton('Huỷ'));
    expect(container.textContent).not.toContain('Xoá toàn bộ lịch sử tra từ?');
    expect(onClear).not.toHaveBeenCalled();

    await click(findButton('Xoá lịch sử'));
    await click(findButton('Xoá hết'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
