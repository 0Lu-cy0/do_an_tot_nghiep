// @vitest-environment jsdom
/**
 * Test khoá cho IME-01 — trang luyện gõ tự vô hiệu hoá bộ gõ tiếng Việt
 * ngay tại điểm nhận phím (useTypingEngine + utils/vietnameseIme).
 *
 * Mô hình luồng phím Unikey (Telex) mà các test này bơm vào engine —
 * đúng những gì keydown trên window nhìn thấy khi Unikey/EVKey bơm phím
 * bằng SendInput (không qua composition, isComposing luôn false):
 *  (R1) Phím biến đổi/thanh hoàn tất một tổ hợp trên vùng nguyên âm vừa
 *       gõ → Unikey phát [Backspace × số ký tự vùng tổ hợp đang hiện]
 *       rồi [ký tự đã tổ hợp] (kèm đuôi thô bị viết lại nếu có).
 *  (R2) Phím đã dùng làm dấu thì bị "ăn" — không tới app dạng ký tự thô.
 *  (R3) Bấm lại đúng phím thanh đó (cử chỉ "thoát dấu" quen thuộc của
 *       người dùng Unikey) → Unikey nhả lại đuôi ở dạng thô + ký tự thô.
 *
 * Khẳng định trung tâm: sau khi gõ xong bằng luồng-có-Unikey, trạng thái
 * engine (input/status từng từ + thống kê cuối buổi) BẰNG HỆT trạng thái
 * khi gõ sạch không bộ gõ.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import { parseText, shouldAutoSkip } from '../../utils/textParser';
import type { Segment, Stats } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Engine = ReturnType<typeof useTypingEngine>;

const BS = 'Backspace';

let container: HTMLDivElement;
let root: Root;
let engine: Engine;
let completedStats: Stats | null;
let imeNotified: ReturnType<typeof vi.fn>;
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
  imeNotified = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const segments = makeSegments(texts);
  const articleId = `ime-test-${++articleSeq}`;
  function Harness() {
    engine = useTypingEngine({
      segments,
      articleId,
      onComplete: (s: Stats) => { completedStats = s; },
      onSegmentChange: vi.fn(),
      onCorrectKey: vi.fn(),
      onWrongKey: vi.fn(),
      onImeNormalized: imeNotified,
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

function pressAll(keys: string[]) {
  for (const k of keys) press(k);
}

interface WordSnapshot {
  word: string;
  input: string;
  status: string;
  type: string;
}

function snapshot(): { isEnd: boolean; words: WordSnapshot[] } {
  return {
    isEnd: engine.isEnd,
    words: engine.segments.flatMap(seg =>
      seg.words.map(w => ({ word: w.word, input: w.input, status: w.status, type: w.type }))
    ),
  };
}

/**
 * Chạy một lượt gõ trọn bài theo `streamForWord` (từ đích → dãy sự kiện
 * phím cho từ đó; mặc định là các ký tự thô của từ) rồi trả về ảnh chụp
 * trạng thái + thống kê. Space được bấm theo nextSpace của từng từ, y
 * như người dùng gõ thật.
 */
function runArticle(texts: string[], streamForWord?: (word: string) => string[]) {
  localStorage.clear();
  mountEngine(texts);
  const tokens = texts.flatMap(t => parseText(t));
  for (const token of tokens) {
    if (shouldAutoSkip(token)) continue;
    const stream = streamForWord?.(token.word) ?? [...token.word];
    pressAll(stream);
    if (token.nextSpace) press(' ');
  }
  const snap = snapshot();
  const stats = completedStats;
  unmountEngine();
  localStorage.clear();
  return { snap, stats };
}

function expectStatsEqual(actual: Stats | null, expected: Stats | null) {
  expect(actual).not.toBeNull();
  expect(expected).not.toBeNull();
  const pick = (s: Stats) => ({
    totalWords: s.totalWords,
    correctWords: s.correctWords,
    wrongWords: s.wrongWords,
    accuracy: s.accuracy,
  });
  expect(pick(actual as Stats)).toEqual(pick(expected as Stats));
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

// ─── Luồng Unikey cho từng từ khó (theo R1–R3) ──────────────────────
// Từ không có tổ hợp nào thì giữ nguyên dãy ký tự thô.
const UNIKEY_STREAMS: Record<string, string[]> = {
  // "as"/"ask": 's' làm sắc trên 'a' → BS + 'á'; cửa ngõ mở rộng "as".
  as: ['a', BS, 'á'],
  ask: ['a', BS, 'á', 'k'],
  // Nguyên âm đôi thành mũ: ee→ê, oo→ô.
  see: ['s', 'e', BS, 'ê'],
  week: ['w', 'e', BS, 'ê', 'k'],
  good: ['g', 'o', BS, 'ô', 'd'],
  too: ['t', 'o', BS, 'ô'],
  // 'w' sau 'o' thành ơ ("now"); 'r' sau 'a'/'o' làm hỏi ("are"/"for").
  now: ['n', 'o', BS, 'ơ'],
  are: ['a', BS, 'ả', 'e'],
  for: ['f', 'o', BS, 'ỏ'],
  // "friends": 's' cuối làm sắc trên 'e' → Unikey viết lại cả đuôi
  // (BS×3 + 'é','n','d'), phím 's' bị ăn; người dùng bấm 's' lần nữa để
  // thoát dấu → BS×3 + 'e','n','d','s' thô.
  friends: [
    'f', 'r', 'i', 'e', 'n', 'd',
    BS, BS, BS, 'é', 'n', 'd',
    BS, BS, BS, 'e', 'n', 'd', 's',
  ],
  // "beef": ee→ê, rồi 'f' (huyền) rơi trên ê thành ề (BS + 'ề'), 'f' bị
  // ăn; bấm 'f' lần nữa để thoát dấu → BS + 'ê' + 'f' thô.
  beef: ['b', 'e', BS, 'ê', BS, 'ề', BS, 'ê', 'f'],
  // "delicious": 's' cuối làm sắc trên 'o' trong cặp "ou" → BS×2 +
  // 'ố','u'; thoát dấu bằng 's' lần nữa → BS×2 + 'o','u','s' thô.
  delicious: [
    'd', 'e', 'l', 'i', 'c', 'i', 'o', 'u',
    BS, BS, 'ố', 'u',
    BS, BS, 'o', 'u', 's',
  ],
};

const streamForWord = (word: string) => UNIKEY_STREAMS[word] ?? [...word];

describe('IME-01 — gõ với Unikey bật phải bằng trạng thái gõ sạch', () => {
  it('câu 1: "What\'s up my friends?"', () => {
    const texts = ["What's up my friends?"];
    const clean = runArticle(texts);
    const unikey = runArticle(texts, streamForWord);

    expect(unikey.snap.isEnd).toBe(true);
    expect(unikey.snap).toEqual(clean.snap);
    expectStatsEqual(unikey.stats, clean.stats);
    expect(unikey.stats?.accuracy).toBe(100);
    expect(unikey.stats?.wrongWords).toBe(0);
  });

  it('câu 2: "Right now we are in Hanoi and we are going to go have some delicious beef pho for lunch."', () => {
    const texts = [
      'Right now we are in Hanoi and we are going to go have some delicious beef pho for lunch.',
    ];
    const clean = runArticle(texts);
    const unikey = runArticle(texts, streamForWord);

    expect(unikey.snap.isEnd).toBe(true);
    expect(unikey.snap).toEqual(clean.snap);
    expectStatsEqual(unikey.stats, clean.stats);
    expect(unikey.stats?.totalWords).toBe(19);
    expect(unikey.stats?.correctWords).toBe(19);
    expect(unikey.stats?.accuracy).toBe(100);
  });

  it('cụm từ khó: see, good, as, ask, friends, too, week, add (đ)', () => {
    const texts = ['see good as ask friends too week add'];
    // "add": 'd' thứ hai thành đ → BS + 'đ'; cửa ngõ mở rộng "dd".
    const streams: Record<string, string[]> = {
      ...UNIKEY_STREAMS,
      add: ['a', 'd', BS, 'đ'],
    };
    const clean = runArticle(texts);
    const unikey = runArticle(texts, w => streams[w] ?? [...w]);

    expect(unikey.snap).toEqual(clean.snap);
    expectStatsEqual(unikey.stats, clean.stats);
    expect(unikey.stats?.correctWords).toBe(8);
  });

  it('hai câu liên tiếp (hai segment) vẫn khớp trạng thái', () => {
    const texts = ["What's up my friends?", 'Right now we are in Hanoi.'];
    const clean = runArticle(texts);
    const unikey = runArticle(texts, streamForWord);

    expect(unikey.snap.isEnd).toBe(true);
    expect(unikey.snap).toEqual(clean.snap);
    expectStatsEqual(unikey.stats, clean.stats);
  });
});

describe('IME-01 — ca biên của cửa ngõ', () => {
  it('ký tự tổ hợp tới khi từ vừa chốt điểm (Backspace IME mở lại từ): khôi phục đã chốt, không kẹt', () => {
    // Từ "a" đứng một mình: gõ 'a' là chốt điểm + chờ Space. Luồng
    // Unikey khi người dùng lỡ bấm phím thanh trước Space: BS (mở lại
    // từ) + 'á'. Engine phải quay về đúng trạng thái đã chốt/chờ Space.
    localStorage.clear();
    mountEngine(['a test']);
    press('a');
    expect(engine.isSpace).toBe(true);
    expect(engine.segments[0].words[0].status).toBe('correct');

    press(BS);
    press('á');

    expect(engine.segments[0].words[0].input).toBe('a');
    expect(engine.segments[0].words[0].status).toBe('correct');
    expect(engine.isSpace).toBe(true);

    // Và buổi học đi tiếp bình thường tới hết.
    press(' ');
    pressAll(['t', 'e', 's', 't']);
    expect(engine.isEnd).toBe(true);
    expect(completedStats?.totalWords).toBe(2);
    expect(completedStats?.correctWords).toBe(2);
    expect(completedStats?.wrongWords).toBe(0);
    unmountEngine();
  });

  it('dấu phân rã đứng một mình (U+0301) bị nuốt, không thành ký tự sai', () => {
    localStorage.clear();
    mountEngine(['as']);
    press('a');
    press('\u0301');
    expect(engine.charIndex).toBe(1);
    expect(engine.segments[0].words[0].input).toBe('a');
    expect(engine.segments[0].words[0].status).toBe('pending');
    press('s');
    expect(engine.segments[0].words[0].status).toBe('correct');
    unmountEngine();
  });

  it('sự kiện mang ký tự dạng phân rã (a + U+0301 trong một event) được gộp NFC rồi mở rộng', () => {
    localStorage.clear();
    mountEngine(['as']);
    press('a\u0301'); // 'a' + combining acute — NFC thành 'á'
    expect(engine.segments[0].words[0].input).toBe('as');
    expect(engine.segments[0].words[0].status).toBe('correct');
    expect(engine.isEnd).toBe(true);
    unmountEngine();
  });

  it('ký tự tổ hợp không khớp vị trí: ký tự gốc đi qua như một phím gõ thường (sai)', () => {
    localStorage.clear();
    mountEngine(['sun']);
    press('á'); // gốc 'a' không khớp 's' — vẫn ghi như gõ nhầm phím 'a'
    expect(engine.charIndex).toBe(1);
    expect(engine.segments[0].words[0].input).toBe('a');
    unmountEngine();
  });

  it('từ bắt đầu bằng nguyên âm viết hoa: "Ask" gõ qua Unikey vẫn đúng và giữ chữ hoa của đích', () => {
    const texts = ['Ask me'];
    const clean = runArticle(texts);
    const unikey = runArticle(texts, w =>
      w === 'Ask' ? ['a', BS, 'á', 'k'] : [...w]
    );
    expect(unikey.snap).toEqual(clean.snap);
    expect(unikey.snap.words[0].input).toBe('Ask');
    expectStatsEqual(unikey.stats, clean.stats);
  });

  it('từ đích vốn chứa ký tự có dấu ở giữa từ (cafés) vẫn gõ đúng qua Unikey', () => {
    // 'e' thô → BS + 'é': ký tự tổ hợp trùng khớp ký tự đích tại vị trí
    // gõ nên đi qua nguyên xi, không mở rộng theo dãy phím thô.
    const texts = ['cafés place'];
    const clean = runArticle(texts, w => [...w]);
    const unikey = runArticle(texts, w =>
      w === 'cafés' ? ['c', 'a', 'f', 'e', BS, 'é', 's'] : [...w]
    );
    expect(unikey.snap).toEqual(clean.snap);
    expectStatsEqual(unikey.stats, clean.stats);
    expect(unikey.stats?.correctWords).toBe(2);
  });

  it('từ đích chứa ký tự có dấu ở cuối từ (café, còn Space phía sau): vá ký tự cuối rồi chốt lại đúng', () => {
    // 'e' thô đến trước đã chốt SAI từ (input "cafe"); BS của IME mở
    // lại từ; 'é' tới khi không còn vị trí đích → cửa ngõ nhận ra ký tự
    // cuối vừa được gắn dấu và vá input về đúng từ đích trước khi chốt.
    const texts = ['café ngon'];
    const clean = runArticle(texts, w => [...w]);
    const unikey = runArticle(texts, w =>
      w === 'café' ? ['c', 'a', 'f', 'e', BS, 'é'] : [...w]
    );
    expect(unikey.snap).toEqual(clean.snap);
    expectStatsEqual(unikey.stats, clean.stats);
    expect(unikey.stats?.correctWords).toBe(2);
    expect(unikey.stats?.wrongWords).toBe(0);
  });

  it('onImeNormalized chỉ cháy khi có ký tự tổ hợp thật, không cháy khi gõ sạch', () => {
    localStorage.clear();
    mountEngine(['as ask']);
    pressAll(['a', 's', ' ', 'a', 's', 'k']); // gõ sạch hoàn toàn
    expect(engine.isEnd).toBe(true);
    expect(imeNotified).not.toHaveBeenCalled();
    unmountEngine();

    localStorage.clear();
    mountEngine(['as']);
    pressAll(['a', BS, 'á']); // cùng từ đó qua Unikey
    expect(engine.isEnd).toBe(true);
    expect(imeNotified).toHaveBeenCalled();
    unmountEngine();
  });
});
