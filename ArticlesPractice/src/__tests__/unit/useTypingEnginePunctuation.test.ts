// @vitest-environment jsdom
/**
 * Test cho PM-01 — công tắc "Gõ cả dấu câu" ở tầng engine:
 *
 *  1. BẬT: từ gộp dấu câu ("exits,") phải gõ đủ dấu mới chốt đúng;
 *     thiếu dấu phẩy thì từ chưa hoàn thành, và ký tự gõ vào vị trí
 *     dấu câu bị tính là ký tự sai theo đúng cơ chế hiện hữu (từ chốt
 *     sai khi đủ độ dài token).
 *  2. TẮT: hành vi cũ nguyên vẹn — gõ hết phần chữ là engine tự bỏ
 *     qua dấu câu (token 'skipped') và từ tính đúng trọn vẹn (kết
 *     luận Đội 24), hoàn thành cả câu không cần gõ dấu câu nào.
 *  3. Hệ quả phụ (cả hai chế độ): Space và dấu "," ở đầu từ mới tinh
 *     (input rỗng) là no-op vô hại — không ghi ký tự sai, không gọi
 *     onWrongKey; nhưng Space GIỮA từ vẫn ghi như ký tự thường. Và
 *     ĐX-1 (user chốt 20/11/2026, THAY FE-08 cũ): gõ chữ đầu của từ
 *     sau trong lúc đang chờ Space thì từ vừa gõ giữ nguyên kết quả
 *     đã chốt, engine tự chuyển từ và nhận phím đó vào từ mới —
 *     khối test ĐX-1 riêng ở dưới khoá trọn hợp đồng này.
 *  4. Tiến độ đã lưu ở chế độ này không khôi phục được ở chế độ kia
 *     (hai cách parse cho dãy token khác nhau) — engine bắt đầu lại
 *     từ đầu thay vì khôi phục sai vị trí; cùng chế độ vẫn khôi phục.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import type { Segment, Stats } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Engine = ReturnType<typeof useTypingEngine>;

const SENTENCE = 'He exits, then returns home.';

let container: HTMLDivElement;
let root: Root;
let engine: Engine;
let completedStats: Stats | null;
let onWrongKey: ReturnType<typeof vi.fn>;
let onCorrectKey: ReturnType<typeof vi.fn>;
let onNeutralKey: ReturnType<typeof vi.fn>;
let articleSeq = 0;

function makeSegments(texts: string[]): Segment[] {
  return texts.map((text, i) => ({
    id: `seg-${i}`,
    startTime: i * 10,
    endTime: i * 10 + 8,
    text,
    translation: '',
    words: [],
  }));
}

function mountEngine(texts: string[], opts: { punctuationMode?: boolean; articleId?: string } = {}) {
  completedStats = null;
  onWrongKey = vi.fn();
  onCorrectKey = vi.fn();
  onNeutralKey = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const segments = makeSegments(texts);
  const articleId = opts.articleId ?? `pm01-test-${++articleSeq}`;
  function Harness() {
    engine = useTypingEngine({
      segments,
      articleId,
      punctuationMode: opts.punctuationMode ?? false,
      onComplete: (s: Stats) => { completedStats = s; },
      onSegmentChange: vi.fn(),
      onCorrectKey,
      onWrongKey,
      onNeutralKey,
    });
    return null;
  }
  act(() => {
    root.render(createElement(Harness));
  });
}

function unmountEngine() {
  act(() => {
    root.unmount();
  });
  container.remove();
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
}

function typeText(text: string) {
  for (const ch of text) press(ch);
}

function wordAt(si: number, wi: number) {
  return engine.segments[si].words[wi];
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  unmountEngine();
  localStorage.clear();
});

describe('PM-01 BẬT — phải gõ đủ dấu câu', () => {
  it('gõ đủ "exits," và cả câu → mọi từ đúng, accuracy 100', () => {
    mountEngine([SENTENCE], { punctuationMode: true });

    typeText('He');
    press(' ');
    typeText('exits,');
    press(' ');
    typeText('then');
    press(' ');
    typeText('returns');
    press(' ');
    typeText('home.');

    expect(engine.isEnd).toBe(true);
    expect(completedStats).not.toBeNull();
    // Chế độ bật: 5 token từ (He / exits, / then / returns / home.)
    expect(completedStats!.totalWords).toBe(5);
    expect(completedStats!.correctWords).toBe(5);
    expect(completedStats!.wrongWords).toBe(0);
    expect(completedStats!.accuracy).toBe(100);
  });

  it('thiếu dấu phẩy: từ chưa hoàn thành sau phần chữ; ký tự lạ vào vị trí dấu câu → từ chốt SAI', () => {
    mountEngine([SENTENCE], { punctuationMode: true });

    typeText('He');
    press(' ');
    typeText('exits');

    // Chưa gõ dấu phẩy: vẫn đứng ở từ "exits,", chưa chốt điểm
    expect(engine.currentWord?.word).toBe('exits,');
    expect(engine.charIndex).toBe(5);
    expect(wordAt(0, 1).status).toBe('pending');

    // Gõ ký tự đầu của từ tiếp theo ('t') vào vị trí dấu phẩy: nó trở
    // thành ký tự sai của CHÍNH từ này và từ chốt sai khi đủ độ dài.
    press('t');
    expect(wordAt(0, 1).status).toBe('wrong');
    expect(wordAt(0, 1).input).toBe('exitst');
    expect(engine.isSpace).toBe(true);

    press(' ');
    typeText('then');
    press(' ');
    typeText('returns');
    press(' ');
    typeText('home.');

    expect(completedStats!.wrongWords).toBe(1);
    expect(completedStats!.correctWords).toBe(4);
  });

  it('gõ sai ký tự ngay tại vị trí dấu câu → từ chốt sai ngay', () => {
    mountEngine([SENTENCE], { punctuationMode: true });

    typeText('He');
    press(' ');
    typeText('exits');
    press('x');

    expect(wordAt(0, 1).status).toBe('wrong');
    expect(wordAt(0, 1).input).toBe('exitsx');
  });
});

describe('PM-01 TẮT — hành vi auto-skip cũ nguyên vẹn', () => {
  it('gõ hết phần chữ là tự sang từ tiếp, dấu phẩy thành skipped, từ tính đúng', () => {
    mountEngine([SENTENCE], { punctuationMode: false });

    typeText('He');
    press(' ');
    typeText('exits');

    expect(engine.currentWord?.word).toBe('then');
    expect(wordAt(0, 1).status).toBe('correct'); // exits
    expect(wordAt(0, 2).status).toBe('skipped'); // ,
  });

  it('hoàn thành cả câu không gõ dấu câu nào → accuracy 100', () => {
    mountEngine([SENTENCE], { punctuationMode: false });

    typeText('He');
    press(' ');
    typeText('exits');
    typeText('then');
    press(' ');
    typeText('returns');
    press(' ');
    typeText('home');

    expect(engine.isEnd).toBe(true);
    // 5 từ loại word (He / exits / then / returns / home); dấu câu là
    // token symbol bị skip nên không vào totalWords.
    expect(completedStats!.totalWords).toBe(5);
    expect(completedStats!.correctWords).toBe(5);
    expect(completedStats!.accuracy).toBe(100);
  });
});

describe('PM-01 hệ quả phụ — Space/dấu phẩy ở đầu từ mới là no-op (cả hai chế độ)', () => {
  it.each([false, true])('punctuationMode=%s: ở từ đầu tiên, Space và "," không ghi gì, gõ chữ sau đó ăn ngay', (punctuationMode) => {
    mountEngine([SENTENCE], { punctuationMode });

    press(' ');
    press(',');
    expect(engine.charIndex).toBe(0);
    expect(engine.currentWord?.input).toBe('');
    expect(onWrongKey).not.toHaveBeenCalled();

    press('H');
    expect(engine.charIndex).toBe(1);
    expect(engine.currentWord?.input).toBe('H');
  });

  it.each([false, true])('punctuationMode=%s: ở đầu từ giữa câu (sau Space chuyển từ), Space và "," vẫn no-op', (punctuationMode) => {
    mountEngine([SENTENCE], { punctuationMode });

    typeText('He');
    press(' ');
    expect(engine.currentWord?.input).toBe('');

    press(' ');
    press(',');
    expect(engine.charIndex).toBe(0);
    expect(engine.currentWord?.input).toBe('');
    expect(onWrongKey).not.toHaveBeenCalled();

    press('e');
    expect(engine.currentWord?.input).toBe('e');
  });

  it('Space GIỮA từ vẫn là ký tự thường (chỉ input rỗng mới được miễn)', () => {
    mountEngine([SENTENCE], { punctuationMode: false });

    typeText('He');
    press(' ');
    typeText('ex');
    press(' ');

    expect(engine.currentWord?.input).toBe('ex ');
    expect(engine.charIndex).toBe(3);
    expect(onWrongKey).toHaveBeenCalled();
  });

  it('ĐX-1 (thay FE-08 cũ): gõ liền ký tự của từ sau lúc chờ Space — từ vừa gõ GIỮ ĐÚNG, phím lọt vào từ mới', () => {
    mountEngine([SENTENCE], { punctuationMode: false });

    typeText('He');
    expect(engine.isSpace).toBe(true);

    // 'x' không phải Space: theo FE-08 cũ nó lật "He" thành sai và
    // vẫn kẹt ở trạng thái chờ Space. Theo ĐX-1: "He" giữ đúng,
    // engine tự sang "exits" và 'x' thành ký tự đầu (sai) của
    // "exits" — lỗi gõ thường ở từ mới, sửa được bằng Backspace.
    press('x');
    expect(wordAt(0, 0).status).toBe('correct');
    expect(engine.wrongWordsSet.has('he')).toBe(false);
    expect(engine.isSpace).toBe(false);
    expect(engine.currentWord?.word).toBe('exits');
    expect(engine.currentWord?.input).toBe('x');
    expect(engine.charIndex).toBe(1);
    // Tiếng phím sai duy nhất lúc này là của ký tự 'x' trong từ MỚI,
    // không phải lỗi trừ điểm trên "He".
    expect(onWrongKey).toHaveBeenCalledTimes(1);

    // Xoá ký tự lạc rồi gõ nốt bài: thống kê cuối sạch — "He" chưa
    // từng bị tính sai ở bất kỳ thời điểm nào.
    press('Backspace');
    expect(engine.currentWord?.input).toBe('');
    typeText('exits');
    typeText('then');
    press(' ');
    typeText('returns');
    press(' ');
    typeText('home');
    expect(engine.isEnd).toBe(true);
    expect(completedStats!.totalWords).toBe(5);
    expect(completedStats!.correctWords).toBe(5);
    expect(completedStats!.wrongWords).toBe(0);
  });
});

describe('ĐX-1 — gõ liền thay Space ở trạng thái chờ Space (user chốt 20/11/2026, thay FE-08)', () => {
  it('từ vừa gõ SAI sẵn: gõ liền giữ nguyên sai, KHÔNG cộng thêm lần sai nào', () => {
    mountEngine([SENTENCE], { punctuationMode: false });

    typeText('Hx'); // "He" gõ sai ký tự cuối → chốt sai, đang chờ Space
    expect(wordAt(0, 0).status).toBe('wrong');
    expect(engine.isSpace).toBe(true);
    onWrongKey.mockClear();

    press('e'); // chữ đầu đúng của "exits"
    expect(wordAt(0, 0).status).toBe('wrong'); // giữ nguyên sai như đã chốt
    expect(engine.currentWord?.word).toBe('exits');
    expect(engine.currentWord?.input).toBe('e');
    // 'e' là phím đúng ở từ mới và không có lần sai nào bị cộng thêm
    expect(onWrongKey).not.toHaveBeenCalled();

    typeText('xits');
    typeText('then');
    press(' ');
    typeText('returns');
    press(' ');
    typeText('home');
    expect(engine.isEnd).toBe(true);
    // Chỉ đúng 1 từ sai duy nhất là "He" — phím gõ liền không tạo thêm.
    expect(completedStats!.totalWords).toBe(5);
    expect(completedStats!.wrongWords).toBe(1);
    expect(completedStats!.correctWords).toBe(4);
  });

  it('chuyển từ qua chuỗi token auto-skip (số): gõ liền vẫn tới đúng từ đích, token bị bỏ qua thành skipped', () => {
    mountEngine(['Room 101 is big.'], { punctuationMode: false });

    typeText('Room');
    expect(engine.isSpace).toBe(true);

    press('i'); // chữ đầu của "is" — ở giữa có token số "101" bị auto-skip
    expect(wordAt(0, 0).status).toBe('correct');
    expect(wordAt(0, 1).status).toBe('skipped'); // "101"
    expect(wordAt(0, 1).input).toBe('101');
    expect(engine.currentWord?.word).toBe('is');
    expect(engine.currentWord?.input).toBe('i');

    press('s');
    press(' ');
    typeText('big');
    expect(engine.isEnd).toBe(true);
    // Chỉ 3 từ loại word được tính (Room / is / big); số không vào tổng.
    expect(completedStats!.totalWords).toBe(3);
    expect(completedStats!.correctWords).toBe(3);
    expect(completedStats!.wrongWords).toBe(0);
  });

  it('phím dấu câu KHÔNG khớp ký tự đầu của từ mới ở trạng thái chờ Space = no-op trung tính, không chuyển từ', () => {
    mountEngine([SENTENCE], { punctuationMode: false });

    typeText('He');
    expect(engine.isSpace).toBe(true);
    onNeutralKey.mockClear();
    onWrongKey.mockClear();
    onCorrectKey.mockClear();

    press(',');
    expect(onNeutralKey).toHaveBeenCalledTimes(1);
    expect(onWrongKey).not.toHaveBeenCalled();
    expect(onCorrectKey).not.toHaveBeenCalled();
    // Vẫn nguyên trạng thái chờ Space ở từ "He", kết quả không đổi
    expect(engine.isSpace).toBe(true);
    expect(engine.wordIndex).toBe(0);
    expect(wordAt(0, 0).status).toBe('correct');
    expect(wordAt(0, 0).input).toBe('He');

    press('.');
    expect(onNeutralKey).toHaveBeenCalledTimes(2);
    expect(engine.isSpace).toBe(true);
    expect(engine.wordIndex).toBe(0);

    // Sau các phím thừa trung tính, gõ liền vẫn hoạt động như thường
    press('e');
    expect(engine.currentWord?.word).toBe('exits');
    expect(engine.currentWord?.input).toBe('e');
  });

  it('Space truyền thống ở trạng thái chờ Space giữ nguyên 100%: chốt từ, sang từ mới trống, tiếng phím đúng', () => {
    mountEngine([SENTENCE], { punctuationMode: false });

    typeText('He');
    expect(engine.isSpace).toBe(true);
    onCorrectKey.mockClear();

    press(' ');
    expect(onCorrectKey).toHaveBeenCalledTimes(1);
    expect(engine.isSpace).toBe(false);
    expect(engine.currentWord?.word).toBe('exits');
    expect(engine.currentWord?.input).toBe('');
    expect(engine.charIndex).toBe(0);
    expect(wordAt(0, 0).status).toBe('correct');
  });

  it('từ mới chỉ có 1 ký tự: phím gõ liền hoàn thành nó rồi dừng ở chờ Space của nó — phím không chảy tiếp sang từ sau', () => {
    mountEngine(['He is a man.'], { punctuationMode: false });

    typeText('He');
    press('i'); // gõ liền sang "is"
    press('s'); // "is" xong → chờ Space
    expect(engine.isSpace).toBe(true);

    press('a'); // gõ liền: chuyển từ + 'a' hoàn thành luôn từ "a"
    expect(engine.currentWord?.word).toBe('a');
    expect(engine.currentWord?.input).toBe('a');
    expect(wordAt(0, 2).status).toBe('correct');
    // Dừng ở chờ Space của "a" — 'a' không bị xử lý lần hai ở "man"
    expect(engine.isSpace).toBe(true);
    expect(wordAt(0, 3).input).toBe('');

    press(' ');
    typeText('man');
    expect(engine.isEnd).toBe(true);
    expect(completedStats!.totalWords).toBe(4);
    expect(completedStats!.correctWords).toBe(4);
    expect(completedStats!.wrongWords).toBe(0);
  });
});

describe('KEY-SOUND-GAPS — Space/dấu phẩy ở input rỗng có tiếng phím trung tính (user báo 2026-11-06)', () => {
  it.each([false, true])('punctuationMode=%s: Space ở đầu từ trống → onNeutralKey 1 lần, onCorrect/onWrong 0 lần, state không đổi', (punctuationMode) => {
    mountEngine([SENTENCE], { punctuationMode });

    press(' ');
    expect(onNeutralKey).toHaveBeenCalledTimes(1);
    expect(onCorrectKey).not.toHaveBeenCalled();
    expect(onWrongKey).not.toHaveBeenCalled();
    expect(engine.wordIndex).toBe(0);
    expect(engine.charIndex).toBe(0);
    expect(engine.currentWord?.input).toBe('');
    expect(engine.isSpace).toBe(false);

    // Dấu phẩy ở input vẫn rỗng: thêm đúng 1 tiếng nữa, state vẫn nguyên.
    press(',');
    expect(onNeutralKey).toHaveBeenCalledTimes(2);
    expect(onCorrectKey).not.toHaveBeenCalled();
    expect(onWrongKey).not.toHaveBeenCalled();
    expect(engine.charIndex).toBe(0);
    expect(engine.currentWord?.input).toBe('');
  });
});

describe('PM-01 tiến độ lưu theo chế độ', () => {
  const ARTICLE_ID = 'pm01-progress-fixed';

  it('tiến độ lưu ở chế độ TẮT không khôi phục khi mở lại ở chế độ BẬT (bắt đầu lại từ đầu)', () => {
    mountEngine([SENTENCE], { punctuationMode: false, articleId: ARTICLE_ID });
    typeText('He');
    press(' ');
    expect(engine.wordIndex).toBe(1);
    unmountEngine(); // unmount = lưu tiến độ ngay

    mountEngine([SENTENCE], { punctuationMode: true, articleId: ARTICLE_ID });
    expect(engine.wordIndex).toBe(0);
    expect(engine.charIndex).toBe(0);
    expect(wordAt(0, 0).status).toBe('pending');
  });

  it('cùng chế độ BẬT: tiến độ vẫn khôi phục bình thường', () => {
    mountEngine([SENTENCE], { punctuationMode: true, articleId: ARTICLE_ID });
    typeText('He');
    press(' ');
    expect(engine.wordIndex).toBe(1);
    unmountEngine();

    mountEngine([SENTENCE], { punctuationMode: true, articleId: ARTICLE_ID });
    expect(engine.wordIndex).toBe(1);
    expect(wordAt(0, 0).status).toBe('correct');
  });
});
