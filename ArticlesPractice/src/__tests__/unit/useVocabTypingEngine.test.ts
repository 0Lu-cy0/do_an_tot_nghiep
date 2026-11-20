// @vitest-environment jsdom
/**
 * Test khoá: engine gõ NGHIÊM KHẮC của Học từ (thiết kế 2026-11-21).
 *
 * Khác engine khoan dung của trang Practice: ký tự sai KHÔNG vào
 * input, khoá nhập 500 ms sau mỗi phím sai, Backspace là đường mở
 * khoá duy nhất, và từ CHỈ hoàn thành khi gõ khớp toàn bộ — không
 * còn đường "đủ độ dài là qua". So khớp theo vị trí qua luật gập
 * dấu phụ (cafe = café) và không phân biệt hoa/thường.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  useVocabTypingEngine,
  VOCAB_WRONG_LOCK_MS,
  type VocabTypingEngine,
} from '../../hooks/useVocabTypingEngine';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let engine: VocabTypingEngine;
let target = 'simmer';
let onCorrectKey: ReturnType<typeof vi.fn>;
let onWrongKey: ReturnType<typeof vi.fn>;
let onComplete: ReturnType<typeof vi.fn>;
let onNeutralKey: ReturnType<typeof vi.fn>;

function Harness() {
  engine = useVocabTypingEngine({
    target,
    onCorrectKey,
    onWrongKey,
    onComplete,
    onNeutralKey,
  });
  return null;
}

function typeKey(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
}

function typeWord(text: string) {
  for (const ch of text) typeKey(ch);
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  target = 'simmer';
  onCorrectKey = vi.fn();
  onWrongKey = vi.fn();
  onComplete = vi.fn();
  onNeutralKey = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(Harness));
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useVocabTypingEngine — gõ nghiêm khắc', () => {
  it('1. phím đúng nối ký tự đích vào input và bắn onCorrectKey theo phím', () => {
    typeKey('s');
    typeKey('i');
    expect(engine.word.input).toBe('si');
    expect(engine.word.word).toBe('simmer');
    expect(onCorrectKey).toHaveBeenCalledTimes(2);
    expect(onWrongKey).not.toHaveBeenCalled();
    expect(engine.isComplete).toBe(false);
  });

  it('2. phím sai KHÔNG vào input, chớp ký tự sai và bắn onWrongKey đúng một lần', () => {
    typeKey('s');
    typeKey('x');
    expect(engine.word.input).toBe('s');
    expect(engine.wrongFlash).toBe('x');
    expect(engine.locked).toBe(true);
    expect(onWrongKey).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('3. đang khoá: mọi phím ký tự bị nuốt — kể cả phím đúng và key-repeat phím sai', async () => {
    typeKey('x'); // sai ngay ký tự đầu → khoá
    typeKey('s'); // phím đúng cũng bị nuốt khi đang khoá
    typeKey('x'); // giữ phím sai (repeat) không đếm thêm
    typeKey('x');
    expect(engine.word.input).toBe('');
    expect(onCorrectKey).not.toHaveBeenCalled();
    expect(onWrongKey).toHaveBeenCalledTimes(1);
    await advance(VOCAB_WRONG_LOCK_MS);
    typeKey('s');
    expect(engine.word.input).toBe('s');
  });

  it('4. khoá tự mở sau 500 ms và ký tự sai tự xoá', async () => {
    typeKey('x');
    expect(engine.locked).toBe(true);
    expect(engine.wrongFlash).toBe('x');
    await advance(VOCAB_WRONG_LOCK_MS - 1);
    expect(engine.locked).toBe(true);
    await advance(1);
    expect(engine.locked).toBe(false);
    expect(engine.wrongFlash).toBeNull();
  });

  it('5. Backspace khi đang khoá: mở khoá NGAY và xoá ký tự đúng cuối', async () => {
    typeKey('s');
    typeKey('i');
    typeKey('x'); // sai ở vị trí 2 → khoá
    expect(engine.locked).toBe(true);
    typeKey('Backspace');
    expect(engine.locked).toBe(false);
    expect(engine.wrongFlash).toBeNull();
    expect(engine.word.input).toBe('s');
    // Hẹn giờ khoá cũ không được mở/đóng lại trạng thái về sau.
    await advance(VOCAB_WRONG_LOCK_MS + 100);
    expect(engine.word.input).toBe('s');
    expect(engine.locked).toBe(false);
  });

  it('6. Backspace thường chỉ xoá ký tự đúng cuối, không giảm số sai đã đếm', async () => {
    typeKey('x'); // 1 lần sai
    await advance(VOCAB_WRONG_LOCK_MS);
    typeKey('s');
    typeKey('Backspace');
    expect(engine.word.input).toBe('');
    expect(onWrongKey).toHaveBeenCalledTimes(1);
  });

  it('7. hoàn thành CHỈ khi khớp toàn bộ từ; onComplete bắn đúng một lần rồi câm phím', () => {
    typeWord('simme');
    expect(onComplete).not.toHaveBeenCalled();
    expect(engine.isComplete).toBe(false);
    typeKey('r');
    expect(engine.isComplete).toBe(true);
    expect(onComplete).toHaveBeenCalledTimes(1);
    // Sau hoàn thành: gõ thêm (kể cả Backspace) không đổi gì nữa.
    typeKey('x');
    typeKey('Backspace');
    expect(engine.word.input).toBe('simmer');
    expect(onWrongKey).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('8. gõ sai không tốn vị trí: hết khoá gõ đúng ký tự đó vẫn qua', async () => {
    typeKey('x'); // sai vị trí 0
    await advance(VOCAB_WRONG_LOCK_MS);
    typeWord('simmer');
    expect(engine.isComplete).toBe(true);
    expect(onWrongKey).toHaveBeenCalledTimes(1);
    expect(onCorrectKey).toHaveBeenCalledTimes(6);
  });

  it('9. gập dấu phụ: gõ "cafe" cho từ "café" là đúng trọn vẹn', () => {
    target = 'café';
    act(() => {
      root.render(createElement(Harness));
    });
    typeWord('cafe');
    expect(engine.isComplete).toBe(true);
    expect(onWrongKey).not.toHaveBeenCalled();
    // Input giữ nguyên dạng đích có dấu.
    expect(engine.word.input).toBe('café');
  });

  it('10. hoa/thường: gõ thường cho từ viết hoa vẫn đúng, không tính sai', () => {
    target = 'Apple';
    act(() => {
      root.render(createElement(Harness));
    });
    typeWord('apple');
    expect(engine.isComplete).toBe(true);
    expect(onWrongKey).not.toHaveBeenCalled();
    expect(engine.word.input).toBe('Apple');
  });

  it('11. từ có gạch nối: dấu "-" chấm theo vị trí như ký tự thường', async () => {
    target = 'well-known';
    act(() => {
      root.render(createElement(Harness));
    });
    typeWord('well');
    typeKey('x'); // vị trí gạch nối mà gõ chữ → sai
    expect(onWrongKey).toHaveBeenCalledTimes(1);
    expect(engine.word.input).toBe('well');
    await advance(VOCAB_WRONG_LOCK_MS);
    typeWord('-known');
    expect(engine.isComplete).toBe(true);
  });

  it('12. Space giữa chừng là no-op trung tính: không qua từ, không tính sai', () => {
    typeKey('s');
    typeKey(' ');
    expect(engine.word.input).toBe('s');
    expect(onWrongKey).not.toHaveBeenCalled();
    expect(onCorrectKey).toHaveBeenCalledTimes(1);
    expect(onNeutralKey).toHaveBeenCalled();
    expect(engine.isComplete).toBe(false);
  });

  it('13. phím điều khiển (Enter, Tab, mũi tên) bị bỏ qua hoàn toàn', () => {
    typeKey('Enter');
    typeKey('Tab');
    typeKey('ArrowLeft');
    expect(engine.word.input).toBe('');
    expect(onCorrectKey).not.toHaveBeenCalled();
    expect(onWrongKey).not.toHaveBeenCalled();
  });
});
