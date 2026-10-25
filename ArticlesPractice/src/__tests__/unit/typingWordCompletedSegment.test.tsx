// @vitest-environment jsdom
/**
 * Test tái hiện (tầng hiển thị) cho báo lỗi của user 2026-10-25: ký tự
 * cuối của từ cuối câu gõ sai nhưng "không báo sai, sang câu mới ngay".
 *
 * Tầng engine chấm ĐÚNG từ này là 'wrong' (xem
 * useTypingEngineLastChar.test.ts) — nhưng TypingWord render câu ĐÃ
 * hoàn thành theo nhánh C-02: hiển thị sạch bằng văn bản gốc, vứt bỏ
 * mọi dấu vết ký tự sai. Với từ cuối câu, lần gõ chốt từ và lần chuyển
 * câu xảy ra trong CÙNG một commit state, nên ký tự sai không bao giờ
 * được vẽ đỏ dù chỉ một khung hình — người học không nhận được bất kỳ
 * phản hồi trực quan nào, trong khi từ giữa câu vẫn hiện đỏ bình
 * thường cho tới khi câu kết thúc.
 *
 * Hành vi đúng phải có: câu đã hoàn thành vẫn hiển thị văn bản gốc
 * sạch (giữ ý đồ C-02), NHƯNG các vị trí ký tự đã gõ sai phải được
 * đánh dấu đỏ để người học nhìn thấy lỗi của mình.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import TypingWord from '../../components/TypingWord';
import type { Word } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function makeWord(partial: Partial<Word>): Word {
  return {
    id: 'w-seg-7',
    raw: 'fruit',
    word: 'fruit',
    type: 'word',
    input: '',
    status: 'pending',
    nextSpace: false,
    ...partial,
  };
}

function renderWord(word: Word, props: { isActive?: boolean; isDictation?: boolean; isSegmentCompleted?: boolean } = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(TypingWord, {
      word,
      isActive: props.isActive ?? false,
      isDictation: props.isDictation ?? false,
      isSegmentCompleted: props.isSegmentCompleted ?? false,
    }));
  });
  return container;
}

/** Các span đang mang lớp đánh dấu ký tự sai (đỏ) và nội dung của chúng. */
function wrongSpans(el: HTMLElement): string[] {
  return Array.from(el.querySelectorAll('span'))
    .filter(s => s.className.includes('text-red-400'))
    .map(s => s.textContent ?? '');
}

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe('TypingWord — câu đã hoàn thành (nhánh C-02)', () => {
  it('từ cuối câu gõ sai ký tự cuối ("fruix"): văn bản gốc vẫn sạch NHƯNG vị trí sai phải được đánh dấu đỏ', () => {
    const el = renderWord(
      makeWord({ input: 'fruix', status: 'wrong' }),
      { isSegmentCompleted: true },
    );

    // Văn bản hiển thị vẫn là văn bản gốc (ý đồ C-02 được giữ)
    expect(el.textContent).toBe('fruit');
    // Vị trí ký tự sai (chữ 't' cuối) phải mang dấu đỏ
    expect(wrongSpans(el)).toEqual(['t']);
  });

  it('từ giữa câu đã xong, sai ở giữa ("frxit" không có — dùng "fxuit"): mọi vị trí sai đều được đánh dấu', () => {
    const el = renderWord(
      makeWord({ input: 'fxuit', status: 'wrong' }),
      { isSegmentCompleted: true },
    );

    expect(el.textContent).toBe('fruit');
    expect(wrongSpans(el)).toEqual(['r']);
  });

  it('đối chứng: từ gõ đúng trọn vẹn trong câu đã hoàn thành → không có dấu đỏ nào', () => {
    const el = renderWord(
      makeWord({ input: 'fruit', status: 'correct' }),
      { isSegmentCompleted: true },
    );

    expect(el.textContent).toBe('fruit');
    expect(wrongSpans(el)).toEqual([]);
  });

  it('chế độ Nghe chép: câu đã hoàn thành vẫn lộ đáp án gốc và đánh dấu vị trí sai', () => {
    const el = renderWord(
      makeWord({ input: 'fruix', status: 'wrong' }),
      { isSegmentCompleted: true, isDictation: true },
    );

    expect(el.textContent).toBe('fruit');
    expect(wrongSpans(el)).toEqual(['t']);
  });

  it('đối chứng hành vi cũ giữ nguyên: từ sai trong câu ĐANG gõ hiện ký tự đã gõ với dấu đỏ', () => {
    const el = renderWord(
      makeWord({ input: 'fruix', status: 'wrong' }),
      { isSegmentCompleted: false },
    );

    expect(el.textContent).toBe('fruix');
    expect(wrongSpans(el)).toEqual(['x']);
  });
});
