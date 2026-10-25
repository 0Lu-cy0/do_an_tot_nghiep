// @vitest-environment jsdom
/**
 * Test Đợt C (danh sách bài + tiêu đề + điểm vào tra từ):
 * - C-04: tiêu đề dài phải xem đủ được qua thuộc tính title ở 3 nơi —
 *   (a) header trang luyện tập (AppHeader nhận title của bài),
 *   (b) thẻ bài ở danh sách (ListPage, h2 bị line-clamp-2),
 *   (c) ô tiêu đề lúc tạo bài (TitleField dùng chung của CreatePage).
 * - C-05: nút xoá bài KHÔNG còn nằm cùng hàng với nút Luyện tập trên
 *   thẻ bài, nhưng luồng xác nhận tại chỗ dưới thẻ (Hủy giữ bài)
 *   giữ nguyên.
 * - C-06: điểm vào tra từ trên trang luyện tập — dòng gợi ý hiện
 *   trong TypingArea, từ có tooltip "Bấm để tra từ", và cú bấm vào
 *   một từ thật sự gọi onWordClick kèm ngữ cảnh câu (đường nối tới
 *   WordLookup ở PracticePage); token symbol thì không tra được.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import AppHeader from '../../components/AppHeader';
import ListPage from '../../pages/ListPage';
import CreatePage from '../../pages/CreatePage';
import TypingArea from '../../components/TypingArea';
import { parseText } from '../../utils/textParser';
import type { Segment } from '../../types';

const LONG_TITLE =
  'The Safe Box: A Very Long Podcast Episode Title About Vocabulary, Listening Practice And Everything Else That Follows';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  // jsdom không cài scrollIntoView — TypingArea gọi nó cho từ active.
  (window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView =
    () => {};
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
});

function buttonByText(text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find(
    (b) => (b.textContent ?? '').trim() === text,
  );
  if (!btn) throw new Error(`Không tìm thấy nút "${text}"`);
  return btn as HTMLButtonElement;
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('C-04a — AppHeader (tiêu đề trang luyện tập)', () => {
  it('tiêu đề dài bị truncate vẫn mang title đầy đủ để xem khi di chuột', async () => {
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(AppHeader, { title: LONG_TITLE })));
    });
    const titleDiv = Array.from(container.querySelectorAll('div')).find(
      (d) => d.textContent === LONG_TITLE && d.classList.contains('truncate'),
    );
    expect(titleDiv).toBeTruthy();
    expect(titleDiv!.getAttribute('title')).toBe(LONG_TITLE);
  });
});

describe('C-04b + C-05 — thẻ bài ở danh sách (ListPage)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => [
          {
            id: 'a1',
            title: LONG_TITLE,
            created_at: '2026-10-20T00:00:00.000Z',
            segment_count: 10,
            duration_seconds: 65,
          },
        ],
      })),
    );
  });

  async function renderList() {
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(ListPage)));
    });
    // fetch danh sách là bất đồng bộ — chờ thẻ bài xuất hiện.
    await act(async () => {});
    expect(container.querySelector('article')).not.toBeNull();
  }

  it('C-04b: h2 bị line-clamp vẫn mang title đầy đủ', async () => {
    await renderList();
    const h2 = container.querySelector('article h2');
    expect(h2).not.toBeNull();
    expect(h2!.textContent).toBe(LONG_TITLE);
    expect(h2!.getAttribute('title')).toBe(LONG_TITLE);
  });

  it('C-05: nút xoá tách khỏi hàng của nút Luyện tập, có nhãn chữ rõ ràng', async () => {
    await renderList();
    const practiceBtn = buttonByText('Luyện tập');
    const deleteBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === `Xóa bài: ${LONG_TITLE}`,
    ) as HTMLButtonElement | undefined;
    expect(deleteBtn).toBeTruthy();
    // Không còn chung hàng flex với nút luyện tập — bấm nhầm là không thể
    // do kề nhau nữa.
    expect(practiceBtn.parentElement!.contains(deleteBtn!)).toBe(false);
    expect(deleteBtn!.closest('article')!.contains(practiceBtn)).toBe(true);
    // Nút xoá nay có chữ đi kèm, không chỉ là biểu tượng thùng rác câm.
    expect(deleteBtn!.textContent).toContain('Xoá bài');
  });

  it('C-05: luồng xác nhận tại chỗ dưới thẻ giữ nguyên — bấm xoá hiện xác nhận, Hủy thì bài còn', async () => {
    await renderList();
    const deleteBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === `Xóa bài: ${LONG_TITLE}`,
    )!;
    await click(deleteBtn);

    expect(container.textContent).toContain('Xoá vĩnh viễn bài này?');
    expect(container.textContent).toContain('không thể hoàn tác');

    await click(buttonByText('Hủy'));
    expect(container.querySelector('article')).not.toBeNull();
    expect(container.querySelector('article h2')!.textContent).toBe(LONG_TITLE);
    expect(container.textContent).not.toContain('Xoá vĩnh viễn bài này?');
  });
});

describe('C-04c — ô tiêu đề lúc tạo bài (CreatePage / TitleField)', () => {
  it('input tiêu đề mang title đầy đủ theo giá trị hiện tại (kể cả tiêu đề dài tự điền)', async () => {
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(CreatePage)));
    });
    const input = container.querySelector<HTMLInputElement>('#title');
    expect(input).not.toBeNull();

    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(input, LONG_TITLE);
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(input!.value).toBe(LONG_TITLE);
    expect(input!.getAttribute('title')).toBe(LONG_TITLE);
  });
});

describe('C-06 — điểm vào tra từ trên trang luyện tập (TypingArea)', () => {
  const SENTENCE = 'The safe box holds words.';

  function makeSegment(): Segment {
    return {
      id: 'seg-0',
      startTime: 0,
      endTime: 1,
      text: SENTENCE,
      translation: '',
      words: parseText(SENTENCE, 'seg-0'),
    };
  }

  async function renderArea(onWordClick: ReturnType<typeof vi.fn>) {
    await act(async () => {
      root.render(
        createElement(TypingArea, {
          segments: [makeSegment()],
          segmentIndex: 0,
          wordIndex: 0,
          charIndex: 0,
          isSpace: false,
          isEnd: false,
          mode: 'follow' as const,
          showTranslation: false,
          onWordClick,
          allowHoverTip: false,
        }),
      );
    });
  }

  function wordSpan(text: string): HTMLSpanElement {
    const span = Array.from(container.querySelectorAll<HTMLElement>('.typing-word')).find(
      (s) => s.textContent === text,
    );
    if (!span) throw new Error(`Không tìm thấy từ "${text}"`);
    return span as HTMLSpanElement;
  }

  it('hiện dòng gợi ý bấm-vào-từ-để-tra ngay trên vùng câu luyện', async () => {
    await renderArea(vi.fn());
    expect(container.textContent).toContain('Bấm vào một từ trong câu để tra nghĩa');
  });

  it('từ có tooltip tra từ; bấm vào từ gọi onWordClick kèm ngữ cảnh câu', async () => {
    const onWordClick = vi.fn();
    await renderArea(onWordClick);

    const safe = wordSpan('safe');
    expect(safe.getAttribute('title')).toBe('Bấm để tra từ: safe');
    expect(safe.classList.contains('cursor-pointer')).toBe(true);

    safe.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onWordClick).toHaveBeenCalledTimes(1);
    const [word, , context] = onWordClick.mock.calls[0];
    expect(word).toBe('safe');
    expect(context).toEqual({ segmentIndex: 0, sentence: SENTENCE });
  });

  it('token symbol (dấu câu) không phải điểm tra từ: không tooltip, bấm không gọi gì', async () => {
    const onWordClick = vi.fn();
    await renderArea(onWordClick);

    const dot = wordSpan('.');
    expect(dot.getAttribute('title')).toBeNull();
    dot.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onWordClick).not.toHaveBeenCalled();
  });
});
