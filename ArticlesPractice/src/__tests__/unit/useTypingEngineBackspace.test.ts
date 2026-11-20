// @vitest-environment jsdom
/**
 * Test hồi quy cho lỗi BS-01 (user báo 2026-10-24) — trang luyện gõ:
 *
 * Với một dòng như `That is why."..."`: gõ xong "That", bấm Space sang
 * chữ "i" của "is", rồi bấm Backspace ở đầu từ mới —
 *  (1) Backspace lần 1 KHÔNG xoá dấu cách, chỉ lùi về trạng thái chờ
 *      Space của từ trước (một "bước ma" không thay đổi gì nhìn thấy);
 *  (2) phải Backspace lần 2 mới "xoá dấu cách" thật;
 *  (3) sau đó bàn phím như bị KHOÁ CỨNG: mọi phím chữ và cả Space bị
 *      nuốt im lặng, chỉ Backspace còn tác dụng; xoá thêm một ký tự
 *      nữa thì các phím mới "mở khoá".
 *
 * Nguyên nhân (truy vết trên code trước khi sửa): Backspace ở đầu từ
 * (charIndex=0) gặp từ trước có nextSpace thì chỉ đặt lại cờ isSpace
 * (từ trước vẫn nguyên trạng thái đã chốt điểm) — đó là bước ma. Lần
 * Backspace thứ hai mới mở lại từ, để engine ở trạng thái "từ đã gõ
 * đầy nhưng chưa chốt" (isSpace=false, charIndex == độ dài từ); ở đó
 * typeChar tính expectedChar = word[charIndex] = undefined và return
 * im lặng cho MỌI phím in được.
 *
 * Hành vi đúng khoá ở đây:
 *  - Một Backspace ở đầu từ mới = xoá dấu cách VÀ mở lại từ trước ngay
 *    (về cuối từ, input giữ nguyên, từ huỷ chốt để chấm lại).
 *  - Ở trạng thái từ-đã-mở-lại: Space xác nhận lại từ và đi tiếp;
 *    phím chữ được báo lỗi (âm thanh) nhưng KHÔNG lật từ thành sai
 *    trong thống kê và không ghi thêm ký tự ma.
 *  - ĐX-1 (user chốt 20/11/2026, thay FE-08 cũ): phím chữ gõ ngay
 *    sau khi vừa gõ xong một từ (đang chờ Space, từ đã chốt) không
 *    còn lật từ đó thành sai — engine tự chuyển từ và nhận phím đó
 *    làm ký tự đầu của từ mới.
 *  - BS-02 (user chốt 2026-11-20): Backspace NGAY tại chờ Space
 *    (từ vừa gõ đủ, chưa bấm Space) cũng không còn bước ma — một
 *    lần bấm vừa mở lại từ (huỷ chốt) vừa xoá luôn ký tự cuối.
 *    Trước BS-02, lần bấm đầu chỉ mở lại với input nguyên vẹn nên
 *    phải bấm hai lần mới xoá được ký tự cuối.
 *  - Sửa lỗi gõ sai THẬT bằng Backspace vẫn nguyên vẹn.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import type { Segment, Stats } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Engine = ReturnType<typeof useTypingEngine>;

const BS = 'Backspace';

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

function mountEngine(texts: string[]) {
  completedStats = null;
  onWrongKey = vi.fn();
  onCorrectKey = vi.fn();
  onNeutralKey = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const segments = makeSegments(texts);
  const articleId = `bs01-test-${++articleSeq}`;
  function Harness() {
    engine = useTypingEngine({
      segments,
      articleId,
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

/** Từ tại vị trí (segment, word) hiện tại của engine. */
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

describe('BS-01 — Backspace ở đầu từ mới sau khi bấm Space', () => {
  it('sau từ + Space: gõ chữ cái đầu của từ mới ăn ngay (không khoá tại điểm này)', () => {
    mountEngine(['That is why.']);
    typeText('That');
    press(' ');
    expect(engine.wordIndex).toBe(1);
    expect(engine.charIndex).toBe(0);
    expect(engine.isSpace).toBe(false);

    press('i');
    expect(engine.charIndex).toBe(1);
    expect(wordAt(0, 1).input).toBe('i');
  });

  it('Backspace MỘT lần ở đầu từ mới xoá luôn dấu cách và mở lại từ trước — không bước ma', () => {
    mountEngine(['That is why.']);
    typeText('That');
    press(' ');
    expect(engine.wordIndex).toBe(1);
    expect(wordAt(0, 0).status).toBe('correct');

    press(BS);

    // Đã về cuối từ trước, dấu cách coi như đã xoá (không còn chờ
    // Space), từ mở lại để chấm điểm lại: input giữ nguyên, trạng
    // thái pending, điểm cũ đã huỷ chốt.
    expect(engine.wordIndex).toBe(0);
    expect(engine.isSpace).toBe(false);
    expect(engine.charIndex).toBe(4);
    expect(wordAt(0, 0).input).toBe('That');
    expect(wordAt(0, 0).status).toBe('pending');
  });

  it('ở trạng thái từ-đã-mở-lại: Space xác nhận lại từ và đi tiếp, điểm tính đúng một lần', () => {
    mountEngine(['That is why.']);
    typeText('That');
    press(' ');
    press(BS); // mở lại "That"
    expect(engine.isSpace).toBe(false);

    press(' ');
    // Space ở đây KHÔNG được bị nuốt: từ chốt lại và con trỏ sang "is".
    expect(engine.wordIndex).toBe(1);
    expect(engine.charIndex).toBe(0);
    expect(wordAt(0, 0).status).toBe('correct');

    // Gõ nốt bài — "That" chỉ được tính đúng một lần.
    typeText('is');
    press(' ');
    typeText('why');
    expect(engine.isEnd).toBe(true);
    expect(completedStats?.totalWords).toBe(3);
    expect(completedStats?.correctWords).toBe(3);
    expect(completedStats?.wrongWords).toBe(0);
  });

  it('ở trạng thái từ-đã-mở-lại: phím chữ KHÔNG lật từ thành sai, không ghi ký tự ma', () => {
    mountEngine(['That is why.']);
    typeText('That');
    press(' ');
    press(BS); // mở lại "That" — từ đang pending, chưa chốt

    onWrongKey.mockClear();
    press('x');

    // Phím thừa được báo lỗi nhưng từ vẫn nguyên: không lật sai,
    // không thêm ký tự, không nhảy vị trí.
    expect(onWrongKey).toHaveBeenCalled();
    expect(wordAt(0, 0).status).toBe('pending');
    expect(wordAt(0, 0).input).toBe('That');
    expect(engine.wordIndex).toBe(0);
    expect(engine.charIndex).toBe(4);

    // Xác nhận lại rồi gõ hết bài: thống kê sạch, "That" không bị
    // tính sai vì phím thừa ở trên.
    press(' ');
    typeText('is');
    press(' ');
    typeText('why');
    expect(engine.isEnd).toBe(true);
    expect(completedStats?.correctWords).toBe(3);
    expect(completedStats?.wrongWords).toBe(0);
  });

  it('hết hiện tượng khoá cứng: mở lại từ, xoá một ký tự rồi gõ lại bình thường', () => {
    mountEngine(['That is why.']);
    typeText('That');
    press(' ');
    press(BS); // mở lại "That" (trước khi sửa: bước ma về chờ Space)
    press(BS); // xoá ký tự cuối 't' (trước khi sửa: bước này mới mở từ
               // và để engine ở trạng thái chết — phím chữ bị nuốt)
    expect(engine.charIndex).toBe(3);
    expect(wordAt(0, 0).input).toBe('Tha');

    press('t'); // phím chữ PHẢI ăn ngay ở đây
    expect(wordAt(0, 0).input).toBe('That');
    expect(wordAt(0, 0).status).toBe('correct');
    expect(engine.isSpace).toBe(true);

    press(' ');
    typeText('is');
    press(' ');
    typeText('why');
    expect(engine.isEnd).toBe(true);
    expect(completedStats?.totalWords).toBe(3);
    expect(completedStats?.correctWords).toBe(3);
    expect(completedStats?.wrongWords).toBe(0);
  });

  it('qua biên câu: Backspace ở đầu câu mới cũng mở lại từ cuối câu trước trong một lần bấm', () => {
    // Câu 1 kết thúc bằng dấu cách (nextSpace của từ cuối = true) để
    // việc qua câu đi qua bước chờ Space như các câu giữa bài thật.
    mountEngine(['That is ', 'Why not']);
    typeText('That');
    press(' ');
    typeText('is');
    press(' ');
    expect(engine.segmentIndex).toBe(1);
    expect(engine.wordIndex).toBe(0);

    press(BS);

    expect(engine.segmentIndex).toBe(0);
    expect(engine.wordIndex).toBe(1);
    expect(engine.isSpace).toBe(false);
    expect(engine.charIndex).toBe(2);
    expect(wordAt(0, 1).input).toBe('is');
    expect(wordAt(0, 1).status).toBe('pending');
  });
});

describe('BS-01 — hành vi cũ đúng ý đồ phải giữ nguyên', () => {
  it('ĐX-1 (thay FE-08 cũ): phím chữ ngay sau khi vừa gõ xong từ (đang chờ Space) KHÔNG lật từ thành sai — nó thành ký tự đầu của từ mới', () => {
    mountEngine(['That is why.']);
    typeText('That');
    expect(engine.isSpace).toBe(true);

    press('x'); // chưa hề Backspace — gõ liền thay cho Space
    // "That" giữ ĐÚNG (FE-08 cũ lật nó thành sai ngay tại đây);
    // 'x' lọt vào "is" thành ký tự đầu sai của từ mới, sửa được
    // như một lỗi gõ thường bằng Backspace.
    expect(wordAt(0, 0).status).toBe('correct');
    expect(engine.isSpace).toBe(false);
    expect(engine.currentWord?.word).toBe('is');
    expect(wordAt(0, 1).input).toBe('x');

    press(BS); // xoá ký tự lạc 'x' khỏi "is"
    expect(wordAt(0, 1).input).toBe('');
    typeText('is');
    press(' ');
    typeText('why');
    expect(engine.isEnd).toBe(true);
    expect(completedStats?.totalWords).toBe(3);
    expect(completedStats?.correctWords).toBe(3);
    expect(completedStats?.wrongWords).toBe(0);
  });

  it('sửa lỗi gõ sai THẬT: Backspace mở lại từ sai, xoá ký tự sai, gõ lại thành đúng', () => {
    mountEngine(['That is why.']);
    typeText('Thax'); // gõ sai ký tự cuối
    expect(wordAt(0, 0).status).toBe('wrong');
    press(' ');
    expect(engine.wordIndex).toBe(1);

    press(BS); // mở lại "Thax"
    expect(wordAt(0, 0).status).toBe('pending');
    expect(wordAt(0, 0).input).toBe('Thax');
    press(BS); // xoá 'x'
    expect(wordAt(0, 0).input).toBe('Tha');

    press('t');
    expect(wordAt(0, 0).status).toBe('correct');
    press(' ');
    typeText('is');
    press(' ');
    typeText('why');
    expect(engine.isEnd).toBe(true);
    // Từ sửa lại được tính ĐÚNG và chỉ tính một lần (điểm sai cũ đã
    // được huỷ chốt khi mở lại từ).
    expect(completedStats?.totalWords).toBe(3);
    expect(completedStats?.correctWords).toBe(3);
    expect(completedStats?.wrongWords).toBe(0);
  });
});

describe('BS-02 — Backspace ngay tại chờ Space (chưa bấm Space) xoá luôn ký tự cuối', () => {
  it('gõ đủ từ đúng: MỘT Backspace xoá ký tự cuối + huỷ chốt, gõ lại chốt đúng một lần', () => {
    mountEngine(['That is why.']);
    typeText('That');
    expect(engine.isSpace).toBe(true);
    expect(wordAt(0, 0).status).toBe('correct');

    press(BS); // BS-02: mở lại VÀ xoá luôn 't' trong cùng một lần bấm
    expect(engine.isSpace).toBe(false);
    expect(wordAt(0, 0).input).toBe('Tha');
    expect(wordAt(0, 0).status).toBe('pending');
    expect(engine.charIndex).toBe(3);

    press(BS); // từ đây xoá tiếp như bình thường
    expect(wordAt(0, 0).input).toBe('Th');

    typeText('at'); // gõ lại đủ từ → chốt lại
    expect(wordAt(0, 0).status).toBe('correct');
    expect(engine.isSpace).toBe(true);

    press(' ');
    typeText('is');
    press(' ');
    typeText('why');
    expect(engine.isEnd).toBe(true);
    // Từ chỉ được tính đúng MỘT lần dù đã chốt → huỷ chốt → chốt lại.
    expect(completedStats?.totalWords).toBe(3);
    expect(completedStats?.correctWords).toBe(3);
    expect(completedStats?.wrongWords).toBe(0);
  });

  it('gõ đủ từ SAI: MỘT Backspace xoá ký tự sai cuối, sửa thành đúng, điểm tính một lần', () => {
    mountEngine(['That is why.']);
    typeText('Thax');
    expect(engine.isSpace).toBe(true);
    expect(wordAt(0, 0).status).toBe('wrong');

    press(BS);
    expect(wordAt(0, 0).input).toBe('Tha');
    expect(wordAt(0, 0).status).toBe('pending');

    press('t');
    expect(wordAt(0, 0).status).toBe('correct');
    press(' ');
    typeText('is');
    press(' ');
    typeText('why');
    expect(engine.isEnd).toBe(true);
    expect(completedStats?.correctWords).toBe(3);
    expect(completedStats?.wrongWords).toBe(0);
  });

  it('từ một ký tự: Backspace ở chờ Space xoá sạch input, con trỏ vẫn ở nguyên từ đó', () => {
    mountEngine(['A b c.']);
    press('a');
    expect(engine.isSpace).toBe(true);
    expect(wordAt(0, 0).status).toBe('correct');

    press(BS);
    expect(wordAt(0, 0).input).toBe('');
    expect(engine.charIndex).toBe(0);
    expect(engine.wordIndex).toBe(0);
    expect(wordAt(0, 0).status).toBe('pending');

    press('a');
    expect(wordAt(0, 0).status).toBe('correct');
    expect(engine.isSpace).toBe(true);
  });
});

describe('KEY-SOUND-GAPS — Backspace phát tiếng phím trung tính (user báo 2026-11-06)', () => {
  it('mỗi lần Backspace gọi onNeutralKey đúng 1 lần — không lẫn onCorrectKey/onWrongKey', () => {
    mountEngine(['That is why.']);
    typeText('Th');
    onNeutralKey.mockClear();
    onCorrectKey.mockClear();
    onWrongKey.mockClear();

    press(BS);
    expect(onNeutralKey).toHaveBeenCalledTimes(1);
    press(BS);
    expect(onNeutralKey).toHaveBeenCalledTimes(2);
    expect(onCorrectKey).not.toHaveBeenCalled();
    expect(onWrongKey).not.toHaveBeenCalled();
  });

  it('Backspace ở đầu bài (chưa có gì để xoá) vẫn phát đúng 1 lần, trạng thái không đổi', () => {
    mountEngine(['That is why.']);

    press(BS);
    expect(onNeutralKey).toHaveBeenCalledTimes(1);
    expect(engine.wordIndex).toBe(0);
    expect(engine.charIndex).toBe(0);
    expect(wordAt(0, 0).input).toBe('');
  });

  it('phiên đã kết thúc (isEnd): Backspace KHÔNG gọi onNeutralKey', () => {
    mountEngine(['That is why.']);
    typeText('That');
    press(' ');
    typeText('is');
    press(' ');
    typeText('why');
    expect(engine.isEnd).toBe(true);

    onNeutralKey.mockClear();
    press(BS);
    expect(onNeutralKey).not.toHaveBeenCalled();
  });
});
