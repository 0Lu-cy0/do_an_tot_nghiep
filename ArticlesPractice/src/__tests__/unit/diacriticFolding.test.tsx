// @vitest-environment jsdom
/**
 * GẬP DẤU PHỤ (vá lỗi live 2026-11-16): từ có dấu phụ (café, naïve,
 * résumé…) trước đây KHÔNG THỂ gõ đúng ở mọi bề mặt gõ — engine so
 * nguyên ký tự nên gõ "e" vào "é" luôn sai; ô nhập Nối Từ xoá ký tự
 * có dấu ngay khi gõ; bấm tra từ "café" bị cắt thành "caf".
 *
 * Đợt vá chốt luật: hiển thị giữ nguyên dạng gốc, mọi phép SO SÁNH
 * đều gập dấu phụ về chữ gốc (foldDiacritics). File này khoá:
 *  1. helper gập dấu (NFD + bảng tay) và phép so ký tự;
 *  2. engine gõ: câu chứa "café" gõ "cafe" → đúng, xong bài được;
 *     gõ sai thật vẫn sai và từ sai ghi nhận NGUYÊN DẠNG gốc;
 *     dạng segment một từ (đường spell của Học từ — cùng engine)
 *     cũng qua;
 *  3. TypingWord: ký tự gập khớp hiện 'correct', KHÔNG đỏ, KHÔNG
 *     vàng cảnh báo hoa/thường; chỉ lệch hoa/thường thật mới vàng;
 *  4. ô nhập Nối Từ: gõ "café" → ô chứa "cafe" (không mất ký tự);
 *  5. HoverableText + normalizeLookupToken: "café" là một vùng bấm
 *     nguyên vẹn và tra cứu giữ nguyên "café".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { foldDiacritics, foldedCharsEqual } from '../../utils/foldDiacritics';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import TypingWord from '../../components/TypingWord';
import HoverableText from '../../components/dictionary/HoverableText';
import { normalizeLookupToken } from '../../utils/dictionaryLookup';
import { useWordChainStore } from '../../stores/wordChainStore';
import GameScreen from '../../components/wordchain/GameScreen';
import type { Segment, Stats, Word } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// WordPopup được mock để bắt đúng `word` mà HoverableText truyền vào
// khi bấm — không gọi API tra từ thật.
vi.mock('../../components/dictionary/WordPopup', () => ({
  default: (props: { word: string }) =>
    createElement('div', { 'data-testid': 'word-popup', 'data-word': props.word }),
}));

// ─── 1. Helper gập dấu ──────────────────────────────────────

describe('foldDiacritics — gập dấu phụ giữ nguyên hoa/thường', () => {
  it('gập các dấu phân rã NFD thường gặp trong từ vay mượn tiếng Anh', () => {
    expect(foldDiacritics('café')).toBe('cafe');
    expect(foldDiacritics('Café')).toBe('Cafe');
    expect(foldDiacritics('naïve')).toBe('naive');
    expect(foldDiacritics('résumé')).toBe('resume');
    expect(foldDiacritics('façade')).toBe('facade');
    expect(foldDiacritics('crème brûlée')).toBe('creme brulee');
  });

  it('gập các chữ KHÔNG phân rã NFD qua bảng tay', () => {
    expect(foldDiacritics('æsop')).toBe('aesop');
    expect(foldDiacritics('œuvre')).toBe('oeuvre');
    expect(foldDiacritics('smør')).toBe('smor');
    expect(foldDiacritics('straße')).toBe('strasse');
    expect(foldDiacritics('łódź')).toBe('lodz');
  });

  it('gập trọn tiếng Việt (đ qua bảng tay, còn lại qua NFD)', () => {
    expect(foldDiacritics('chào')).toBe('chao');
    expect(foldDiacritics('đảo')).toBe('dao');
    expect(foldDiacritics('tiếng Việt')).toBe('tieng Viet');
  });

  it('foldedCharsEqual: khớp theo gập + hạ thường, sai thật vẫn khác', () => {
    expect(foldedCharsEqual('e', 'é')).toBe(true);
    expect(foldedCharsEqual('E', 'é')).toBe(true);
    expect(foldedCharsEqual('é', 'É')).toBe(true);
    expect(foldedCharsEqual('c', 'ç')).toBe(true);
    expect(foldedCharsEqual('d', 'đ')).toBe(true);
    expect(foldedCharsEqual('x', 'é')).toBe(false);
    expect(foldedCharsEqual('f', 'é')).toBe(false);
  });
});

// ─── 2. Engine gõ ───────────────────────────────────────────

type Engine = ReturnType<typeof useTypingEngine>;

let container: HTMLDivElement;
let root: Root;
let engine: Engine;
let onComplete: ReturnType<typeof vi.fn>;
let onWrongKey: ReturnType<typeof vi.fn>;
let articleSeq = 0;

function mountEngine(texts: string[]) {
  onComplete = vi.fn();
  onWrongKey = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const segments: Segment[] = texts.map((text, i) => ({
    id: `seg-${i}`,
    startTime: i * 10,
    endTime: i * 10 + 8,
    text,
    translation: '',
    words: [],
  }));
  const articleId = `diacritic-test-${++articleSeq}`;
  function Harness() {
    engine = useTypingEngine({
      segments,
      articleId,
      onComplete,
      onSegmentChange: vi.fn(),
      onCorrectKey: vi.fn(),
      onWrongKey,
    });
    return null;
  }
  act(() => {
    root.render(createElement(Harness));
  });
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
}

function typeText(text: string) {
  for (const ch of text) press(ch);
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
});

describe('useTypingEngine — từ có dấu phụ gõ bằng ký tự gốc', () => {
  it('câu chứa "café": gõ "cafe" → từ đúng, hoàn thành bài, 0 lỗi', () => {
    mountEngine(['The café opens early']);
    typeText('The cafe opens early');

    expect(onComplete).toHaveBeenCalledTimes(1);
    const stats = onComplete.mock.calls[0][0] as Stats;
    expect(stats.totalWords).toBe(4);
    expect(stats.correctWords).toBe(4);
    expect(stats.wrongWords).toBe(0);
    expect(stats.accuracy).toBe(100);
    expect(onWrongKey).not.toHaveBeenCalled();
    expect(engine.wrongWordsSet.size).toBe(0);
  });

  it('gõ sai thật ("caff") vẫn tính sai và từ sai ghi NGUYÊN DẠNG gốc "café"', () => {
    mountEngine(['The café opens early']);
    typeText('The caff opens early');

    expect(onComplete).toHaveBeenCalledTimes(1);
    const stats = onComplete.mock.calls[0][0] as Stats;
    expect(stats.correctWords).toBe(3);
    expect(stats.wrongWords).toBe(1);
    expect([...engine.wrongWordsSet]).toEqual(['café']);
  });

  it('segment một từ "café" (đường spell của Học từ — cùng engine): gõ "cafe" là xong, không lỗi', () => {
    mountEngine(['café']);
    typeText('cafe');

    expect(onComplete).toHaveBeenCalledTimes(1);
    const stats = onComplete.mock.calls[0][0] as Stats;
    expect(stats.correctWords).toBe(1);
    expect(stats.wrongWords).toBe(0);
    expect(onWrongKey).not.toHaveBeenCalled();
  });

  it('gõ nguyên ký tự có dấu "café" (bàn phím/IME có dấu) cũng đúng như thường', () => {
    mountEngine(['The café opens early']);
    typeText('The café opens early');

    expect(onComplete).toHaveBeenCalledTimes(1);
    const stats = onComplete.mock.calls[0][0] as Stats;
    expect(stats.wrongWords).toBe(0);
  });
});

// ─── 3. TypingWord — trạng thái hiển thị ────────────────────

function makeWord(partial: Partial<Word>): Word {
  return {
    id: 'w-diacritic-1',
    raw: 'café',
    word: 'café',
    type: 'word',
    input: '',
    status: 'pending',
    nextSpace: false,
    ...partial,
  };
}

function renderTypingWord(word: Word, props: { isSegmentCompleted?: boolean } = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(TypingWord, {
      word,
      isActive: false,
      isDictation: false,
      isSegmentCompleted: props.isSegmentCompleted ?? false,
    }));
  });
  return container;
}

function spansWithClass(el: HTMLElement, cls: string): string[] {
  return Array.from(el.querySelectorAll('span'))
    .filter((s) => s.className.includes(cls))
    .map((s) => s.textContent ?? '');
}

describe('TypingWord — ký tự gập khớp không đỏ, không vàng', () => {
  it('đang gõ: input "cafe" cho "café" — mọi ký tự correct (emerald), không wrong/amber', () => {
    const el = renderTypingWord(makeWord({ input: 'cafe', status: 'correct' }));
    expect(spansWithClass(el, 'text-red-400')).toEqual([]);
    expect(spansWithClass(el, 'text-amber-300')).toEqual([]);
    expect(spansWithClass(el, 'text-emerald-400').join('')).toContain('cafe');
  });

  it('câu đã hoàn thành: hiện nguyên dạng "café", không đỏ, không vàng', () => {
    const el = renderTypingWord(makeWord({ input: 'cafe', status: 'correct' }), { isSegmentCompleted: true });
    expect(el.textContent).toContain('café');
    expect(spansWithClass(el, 'text-red-400')).toEqual([]);
    expect(spansWithClass(el, 'text-amber-300')).toEqual([]);
  });

  it('đối chứng: input "caff" vẫn đỏ ở ký tự lệch', () => {
    const el = renderTypingWord(makeWord({ input: 'caff', status: 'wrong' }));
    expect(spansWithClass(el, 'text-red-400').join('')).toContain('f');
  });

  it('chỉ lệch hoa/thường trên ký tự có dấu ("cafÉ") mới vàng cảnh báo, không đỏ', () => {
    const el = renderTypingWord(makeWord({ input: 'cafÉ', status: 'correct' }));
    expect(spansWithClass(el, 'text-red-400')).toEqual([]);
    expect(spansWithClass(el, 'text-amber-300').join('')).toContain('É');
  });
});

// ─── 4. Ô nhập Nối Từ ───────────────────────────────────────

const WC_USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  rp: 0, tier: 'Đồng', level: 4, rankName: 'Đồng IV', progress: 0,
  wins: 0, bestStreak: 0, totalWords: 0,
} as any;

function renderGameScreen() {
  const fakeSocket = { on: () => undefined, emit: () => undefined, connected: true } as any;
  useWordChainStore.setState({
    user: WC_USER,
    screen: 'game',
    socket: fakeSocket,
    matchId: 'm1',
    connected: true,
    roomCode: null,
    gameMode: 'vocab_practice',
    levelCap: 'A2',
    players: [
      { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 },
      { id: 'u2', displayName: 'Bạn Hai', avatar: '🙂', isBot: false, lives: 3 },
    ],
    presenceByPlayer: {},
    awayByPlayer: {},
    wordChain: ['apple'],
    chainMeta: [{ word: 'apple', level: 'A1', viaLifeline: false, rareConnection: false, segment: 1 }],
    currentSegment: 1,
    chainBreaks: 0,
    continuationCount: null,
    currentTurnUserId: 'u1',
    turnDeadline: Date.now() + 10_000,
    turnDurationMs: 15_000,
    serverClockOffsetMs: 0,
    requiredLetter: 'E',
    myLives: 3,
    hintsUsed: 0,
    hintWords: [],
    hintEntries: null,
    hintLearning: false,
    lifelineArmed: false,
    lifelinesUsed: 0,
    pendingWord: null,
    rejectedWord: null,
    rejectedCode: null,
    rejectionReason: null,
    rejectedMeta: null,
    blockedAttemptsThisTurn: 0,
    socketError: null,
    eventFeed: null,
    eventFeedKind: null,
    chainBrokenNotice: null,
    turnPaused: false,
    pausedRemainingMs: null,
  } as any);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(GameScreen));
  });
  return container;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('GameScreen — ô nhập gập dấu trước khi lọc', () => {
  it('nhập "café" → ô chứa "cafe" (ký tự có dấu không bị xoá giữa từ)', () => {
    const el = renderGameScreen();
    const input = el.querySelector('input[aria-label="Nhập từ tiếng Anh để nối tiếp"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    setInputValue(input, 'café');
    expect(input.value).toBe('cafe');
  });

  it('nhập "naïve" → "naive"; ký tự lạ vẫn bị lọc như cũ ("café!" → "cafe")', () => {
    const el = renderGameScreen();
    const input = el.querySelector('input[aria-label="Nhập từ tiếng Anh để nối tiếp"]') as HTMLInputElement;
    setInputValue(input, 'naïve');
    expect(input.value).toBe('naive');
    setInputValue(input, 'café!');
    expect(input.value).toBe('cafe');
  });
});

// ─── 5. HoverableText + normalizeLookupToken ────────────────

describe('HoverableText — từ có dấu phụ là một vùng bấm nguyên vẹn', () => {
  it('token "café" render thành một span bấm được chứa đủ "café", bấm → tra đúng "café"', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(HoverableText, { text: 'The café is open today.' }));
    });

    const wordSpan = Array.from(container.querySelectorAll('span')).find(
      (s) => s.textContent === 'café' && s.className.includes('cursor-pointer')
    );
    expect(wordSpan).toBeDefined();

    act(() => {
      wordSpan!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const popup = container.querySelector('[data-testid="word-popup"]');
    expect(popup?.getAttribute('data-word')).toBe('café');
  });

  it('normalizeLookupToken giữ nguyên từ có dấu phụ, vẫn cắt dấu câu hai đầu', () => {
    expect(normalizeLookupToken('café')).toBe('café');
    expect(normalizeLookupToken('(café),')).toBe('café');
    expect(normalizeLookupToken('Naïve')).toBe('naïve');
    expect(normalizeLookupToken('résumé.')).toBe('résumé');
  });
});
