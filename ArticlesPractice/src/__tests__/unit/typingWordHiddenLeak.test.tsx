// @vitest-environment jsdom
/**
 * HIDDEN-WORD-LEAK (user phát hiện trên live 2026-11-06): ở các chế độ
 * ẨN mặt chữ — Nghe chép (dictation) ở trang Practice và listen/spell ở
 * Học từ — mặt chữ chưa gõ được vẽ thành gạch dưới để giấu đáp án,
 * nhưng tooltip native "Bấm để tra từ: <nguyên từ>" (title) và click
 * tra từ trên chính từ đó lại lộ trọn đáp án khi chưa gõ chữ nào
 * (di chuột vào ô gõ là thấy → gian lận được).
 *
 * Vá chốt ở TypingWord: targetHidden = isDictation && !isCompleted →
 * canClick = false → KHÔNG title, KHÔNG onClick, KHÔNG
 * cursor-pointer/hover. Từ đã gõ xong hoặc ngoài chế độ ẩn chữ thì
 * tra từ hoạt động nguyên như cũ.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import TypingWord from '../../components/TypingWord';
import type { Word } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function makeWord(partial: Partial<Word>): Word {
  return {
    id: 'w-leak-1',
    raw: 'strawberry',
    word: 'strawberry',
    type: 'word',
    input: '',
    status: 'pending',
    nextSpace: false,
    ...partial,
  };
}

function renderWord(
  word: Word,
  props: { isDictation?: boolean; onClick?: (word: string, event: React.MouseEvent) => void } = {},
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(TypingWord, {
      word,
      isActive: true,
      isDictation: props.isDictation ?? false,
      onClick: props.onClick,
    }));
  });
  return container;
}

function wordSpan(el: HTMLElement): HTMLElement {
  const span = el.querySelector('.typing-word');
  if (!span) throw new Error('Không tìm thấy span .typing-word');
  return span as HTMLElement;
}

function clickWord(el: HTMLElement) {
  act(() => {
    wordSpan(el).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe('TypingWord — bịt rò đáp án ở chế độ ẩn mặt chữ (HIDDEN-WORD-LEAK)', () => {
  it('ẩn chữ + chưa gõ chữ nào: KHÔNG title, KHÔNG cursor-pointer, click KHÔNG gọi onClick', () => {
    const onClick = vi.fn();
    const el = renderWord(makeWord({ input: '' }), { isDictation: true, onClick });

    const span = wordSpan(el);
    expect(span.getAttribute('title')).toBeNull();
    expect(span.className).not.toContain('cursor-pointer');

    clickWord(el);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('ẩn chữ + mới gõ dở (chưa đủ từ): vẫn KHÔNG title, click KHÔNG gọi onClick', () => {
    const onClick = vi.fn();
    const el = renderWord(makeWord({ input: 'straw' }), { isDictation: true, onClick });

    expect(wordSpan(el).getAttribute('title')).toBeNull();

    clickWord(el);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('ẩn chữ + đã gõ đủ từ: title tra từ trở lại như cũ, click gọi onClick với nguyên từ', () => {
    const onClick = vi.fn();
    const el = renderWord(
      makeWord({ input: 'strawberry', status: 'correct' }),
      { isDictation: true, onClick },
    );

    expect(wordSpan(el).getAttribute('title')).toBe('Bấm để tra từ: strawberry');

    clickWord(el);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0][0]).toBe('strawberry');
  });

  it('ngoài chế độ ẩn chữ + chưa gõ: title có mặt như cũ (khoá hành vi hiện tại), click gọi onClick', () => {
    const onClick = vi.fn();
    const el = renderWord(makeWord({ input: '' }), { isDictation: false, onClick });

    const span = wordSpan(el);
    expect(span.getAttribute('title')).toBe('Bấm để tra từ: strawberry');
    expect(span.className).toContain('cursor-pointer');

    clickWord(el);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0][0]).toBe('strawberry');
  });
});
