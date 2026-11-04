// @vitest-environment jsdom
/**
 * CASE-WARNING (user duyệt Cách 1, 2026-11-04): ký tự ĐÚNG chữ nhưng lệch
 * hoa/thường (gõ "h" cho "H") phải hiện VÀNG NHẸ (text-amber-300) để nhắc
 * người học — vẫn tính đúng, KHÔNG phải lỗi đỏ.
 *
 * Engine chấm không phân biệt hoa/thường từ trước (xem useTypingEngine:
 * isCorrect + wordHadError đều so hạ thường) nên điểm số/âm thanh/danh
 * sách từ sai không đổi; đợt này chỉ thêm trạng thái hiển thị thứ ba
 * 'caseWarning' trong TypingWord, phủ cả 3 đường render:
 *  1. per-char (đang gõ dở) — vàng trên ký tự ĐÃ GÕ;
 *  2. từ gõ đủ — đường tắt block 'complete' chỉ còn dùng khi khớp TUYỆT
 *     ĐỐI; lệch hoa/thường thì rơi xuống per-char để ký tự lệch hiện vàng;
 *  3. câu đã hoàn thành — run cảnh báo nằm lại sau khi gõ qua và hiện
 *     ký tự ĐÃ GÕ (user chốt 4/11: giữ "bằng chứng" chữ thường đã gõ);
 *     riêng run 'wrong'/'complete' vẫn hiện ký tự đích theo C-02.
 * Caret micro-feedback chỉ nhìn segment 'wrong' nên cảnh báo vàng KHÔNG
 * được kích hoạt rung/màu lỗi của caret.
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
    id: 'w-case-1',
    raw: 'Hello',
    word: 'Hello',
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

/** Các span mang lớp cảnh báo hoa/thường (vàng) và nội dung của chúng. */
function amberSpans(el: HTMLElement): string[] {
  return Array.from(el.querySelectorAll('span'))
    .filter(s => s.className.includes('text-amber-300'))
    .map(s => s.textContent ?? '');
}

/** Các span mang lớp ký tự sai (đỏ) và nội dung của chúng. */
function wrongSpans(el: HTMLElement): string[] {
  return Array.from(el.querySelectorAll('span'))
    .filter(s => s.className.includes('text-red-400'))
    .map(s => s.textContent ?? '');
}

/** Các span mang lớp ký tự đúng (xanh) và nội dung của chúng. */
function correctSpans(el: HTMLElement): string[] {
  return Array.from(el.querySelectorAll('span'))
    .filter(s => s.className.includes('text-emerald-400'))
    .map(s => s.textContent ?? '');
}

/** Các span segment con trực tiếp của .typing-word (bỏ qua span bọc ngoài). */
function childSegmentSpans(el: HTMLElement): HTMLSpanElement[] {
  return Array.from(el.querySelectorAll('.typing-word > span')) as HTMLSpanElement[];
}

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe('TypingWord — cảnh báo hoa/thường (CASE-WARN)', () => {
  it('đang gõ dở: đích "Hello", input "h" → ký tự "h" vàng, không đỏ, caret không báo lỗi', () => {
    const el = renderWord(
      makeWord({ input: 'h' }),
      { isActive: true },
    );

    expect(amberSpans(el)).toEqual(['h']);
    expect(wrongSpans(el)).toEqual([]);
    // caseWarning không phải 'wrong' → caret không mang phản hồi lỗi
    expect(el.querySelector('.caret-fb-error')).toBeNull();
  });

  it('đang gõ dở: input "hel" → chỉ ký tự đầu vàng, "el" đúng, không ký tự nào sai', () => {
    const el = renderWord(
      makeWord({ input: 'hel' }),
      { isActive: true },
    );

    expect(amberSpans(el)).toEqual(['h']);
    expect(correctSpans(el)).toEqual(['el']);
    expect(wrongSpans(el)).toEqual([]);
  });

  it('từ gõ đủ lệch hoa/thường: đích "Hello", input "hello" → KHÔNG còn một block complete; ký tự đầu vàng, còn lại đúng', () => {
    const el = renderWord(
      makeWord({ input: 'hello', status: 'correct' }),
      { isActive: false, isSegmentCompleted: false },
    );

    // Đường per-char hiện ký tự ĐÃ GÕ
    expect(el.textContent).toBe('hello');
    expect(amberSpans(el)).toEqual(['h']);
    expect(correctSpans(el)).toEqual(['ello']);
    expect(wrongSpans(el)).toEqual([]);
    // Không tồn tại block duy nhất chứa trọn từ (hành vi đường tắt cũ)
    const blocks = childSegmentSpans(el).map(s => s.textContent ?? '');
    expect(blocks).toEqual(['h', 'ello']);
  });

  it('câu đã hoàn thành: đích "Hello", input "hello" → cảnh báo còn nguyên trên ký tự ĐÃ GÕ "h" (user chốt 4/11)', () => {
    const el = renderWord(
      makeWord({ input: 'hello', status: 'correct' }),
      { isSegmentCompleted: true },
    );

    // Riêng run cảnh báo hiện chữ ĐÃ GÕ để giữ "bằng chứng" lệch
    // hoa/thường; các run còn lại vẫn hiện văn bản đích theo C-02
    expect(el.textContent).toBe('hello');
    expect(amberSpans(el)).toEqual(['h']);
    expect(wrongSpans(el)).toEqual([]);
    expect(childSegmentSpans(el).map(s => s.textContent ?? '')).toEqual(['h', 'ello']);
  });

  it('khớp tuyệt đối: đích "Hello", input "Hello" → hành vi cũ: một block complete duy nhất, không vàng', () => {
    const el = renderWord(
      makeWord({ input: 'Hello', status: 'correct' }),
      { isActive: false, isSegmentCompleted: false },
    );

    expect(el.textContent).toBe('Hello');
    expect(amberSpans(el)).toEqual([]);
    expect(wrongSpans(el)).toEqual([]);
    const blocks = childSegmentSpans(el);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].textContent).toBe('Hello');
    expect(blocks[0].className).toBe('');
  });

  it('nghe chép, đang gõ dở: ký tự lệch hoa/thường hiện ký tự ĐÃ GÕ màu vàng (không lộ đáp án), phần chưa gõ vẫn ẩn', () => {
    const el = renderWord(
      makeWord({ input: 'h' }),
      { isActive: true, isDictation: true },
    );

    // Ký tự đã gõ hiện vàng như các ký tự đã gõ khác — không bị opacity-0
    expect(amberSpans(el)).toEqual(['h']);
    expect(wrongSpans(el)).toEqual([]);
    // Phần chưa gõ ("ello") vẫn là các ô ẩn của chế độ nghe chép
    expect(el.querySelectorAll('.dictation-char-hidden')).toHaveLength(4);
  });
});
