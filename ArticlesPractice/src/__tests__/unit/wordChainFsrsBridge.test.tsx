// @vitest-environment jsdom
/**
 * Test cầu nối FSRS từ Nối Từ (WORDCHAIN-APPLY-DESIGN mục 3) — Worker C:
 *  - Store: handler 'word:rejected' thu thập myBlockedWords của
 *    CHÍNH người chơi cho đúng 3 mã NOT_IN_SYSTEM / OUT_OF_LEVEL /
 *    NOT_LEMMA (NOT_LEMMA kèm lemma), khử trùng theo word, trần
 *    20; vòng đời reset ở match:start + về sảnh, KHÔNG reset ở
 *    match:end.
 *  - buildWordchainReviewWords: tập ôn = bị chặn trước (NOT_LEMMA
 *    → lemma) → playedWords mới; khử trùng; trần 10.
 *  - GradedMatchStats.botThinEndings: ResultsScreen hiện dòng chữ
 *    mỏng khi > 0, ẩn khi 0/thiếu; chip "Đã có trong sổ" cho từ cũ.
 *  - ResultsScreen: nút "Ôn N từ từ ván này" gọi createSession với
 *    sources.wordchainReview → điều hướng /learn/session/:id khi
 *    payload là phiên wordchain_review; payload là phiên mở khác
 *    → ghi chú chặn mềm + nút mở phiên đó, không điều hướng câm.
 *  - StudySession: phiên wordchain_review hoàn thành hiện nút
 *    "Quay lại Nối Từ" (/word-chain); loại phiên khác thì không.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/vocab', async (importOriginal) => {
  const original = (await importOriginal()) as Record<string, unknown>;
  return {
    ...original,
    createSession: vi.fn(),
  };
});

import {
  useWordChainStore,
  buildWordchainReviewWords,
} from '../../stores/wordChainStore';
import { createSession } from '../../services/vocab';
import ResultsScreen from '../../components/wordchain/ResultsScreen';
import LobbyScreen from '../../components/wordchain/LobbyScreen';
import StudySession from '../../components/vocab/StudySession';
import { useVocabStore } from '../../stores/useVocabStore';

const createSessionMock = vi.mocked(createSession);

type Handler = (data: any) => void;

function makeFakeSocket() {
  const handlers = new Map<string, Handler>();
  return {
    handlers,
    socket: {
      on: (event: string, fn: Handler) => {
        handlers.set(event, fn);
      },
      emit: () => {},
      connected: true,
    } as any,
  };
}

function fire(handlers: Map<string, Handler>, event: string, data: any) {
  const fn = handlers.get(event);
  expect(fn, `handler cho sự kiện ${event} phải tồn tại`).toBeDefined();
  fn!(data);
}

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  rp: 0, tier: 'Đồng', level: 4, rankName: 'Đồng IV', progress: 0,
  wins: 0, bestStreak: 0, totalWords: 0,
} as any;

const ME = { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 0 };
const BOT = { id: 'bot1', displayName: 'Bot', avatar: '🤖', isBot: true, lives: 3, eliminated: false, wordsCount: 0 };

// ─── Store: thu thập myBlockedWords ─────────────────────────

describe('wordChainStore — myBlockedWords (mục 3)', () => {
  let handlers: Map<string, Handler>;

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    useWordChainStore.setState({
      socket: fake.socket,
      user: { id: 'u1', displayName: 'Người Chơi', avatar: '😀' } as any,
      screen: 'game',
      matchId: 'm1',
      gameMode: 'vocab_practice',
      pendingWord: null,
      pendingLifelineWord: null,
      rejectedWord: null,
      rejectedCode: null,
      rejectionReason: null,
      rejectedMeta: null,
      blockedAttemptsThisTurn: 0,
      myBlockedWords: [],
      playedWords: [],
      gradedStats: null,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  function reject(word: string, code: string, extra: Record<string, unknown> = {}) {
    fire(handlers, 'word:rejected', { matchId: 'm1', word, code, message: 'bị chặn', ...extra });
  }

  it('chỉ thu 3 mã luật từ; NOT_LEMMA kèm lemma; mã khác (kể cả STALE_TURN, NOT_IN_DICTIONARY) không thu', () => {
    reject('university', 'OUT_OF_LEVEL');
    reject('zzqx', 'NOT_IN_SYSTEM');
    reject('walked', 'NOT_LEMMA', { lemma: 'walk' });
    reject('apple', 'WRONG_START_LETTER');
    reject('blorple', 'NOT_IN_DICTIONARY');
    reject('late', 'STALE_TURN');

    expect(useWordChainStore.getState().myBlockedWords).toEqual([
      { word: 'university', code: 'OUT_OF_LEVEL' },
      { word: 'zzqx', code: 'NOT_IN_SYSTEM' },
      { word: 'walked', code: 'NOT_LEMMA', lemma: 'walk' },
    ]);
  });

  it('khử trùng theo word (lần đầu thắng) và trần 20', () => {
    reject('walked', 'NOT_LEMMA', { lemma: 'walk' });
    reject('walked', 'NOT_LEMMA', { lemma: 'walk' });
    expect(useWordChainStore.getState().myBlockedWords).toHaveLength(1);

    for (let i = 0; i < 25; i++) reject(`word${i}`, 'NOT_IN_SYSTEM');
    // 1 (walked) + 19 từ mới = trần 20, giữ các từ đầu.
    expect(useWordChainStore.getState().myBlockedWords).toHaveLength(20);
    expect(useWordChainStore.getState().myBlockedWords[19].word).toBe('word18');
  });

  it("vòng đời: 'match:end' KHÔNG reset (màn tổng kết cần); 'match:start' và về sảnh thì reset", () => {
    reject('zzqx', 'NOT_IN_SYSTEM');
    expect(useWordChainStore.getState().myBlockedWords).toHaveLength(1);

    fire(handlers, 'match:end', {
      results: [], wordChain: [], playedWords: [], gradedStats: null,
    });
    expect(useWordChainStore.getState().screen).toBe('results');
    expect(useWordChainStore.getState().myBlockedWords).toHaveLength(1);

    fire(handlers, 'match:start', {
      matchId: 'm2', players: [ME, BOT], wordChain: [], mode: 'vocab_practice', levelCap: 'A2',
    });
    expect(useWordChainStore.getState().myBlockedWords).toEqual([]);

    reject('qqzz', 'NOT_IN_SYSTEM');
    expect(useWordChainStore.getState().myBlockedWords).toHaveLength(1);
    act(() => {
      useWordChainStore.getState().returnToLobby();
    });
    expect(useWordChainStore.getState().myBlockedWords).toEqual([]);
  });
});

// ─── buildWordchainReviewWords (hàm thuần) ──────────────────

describe('buildWordchainReviewWords — thứ tự ưu tiên tập ôn', () => {
  const played = (word: string, isNewForPlayer: boolean) => ({
    word, level: 'A1', meaningVi: null, isNewForPlayer,
    viaLifeline: false, rareConnection: false, segment: 1,
  });

  it('bị chặn trước: NOT_LEMMA lấy lemma, hai mã còn lại lấy chính từ; sau đó mới tới playedWords MỚI', () => {
    const out = buildWordchainReviewWords(
      [
        { word: 'walked', code: 'NOT_LEMMA', lemma: 'walk' },
        { word: 'university', code: 'OUT_OF_LEVEL' },
        { word: 'zzqx', code: 'NOT_IN_SYSTEM' },
      ],
      [played('apple', true), played('dog', false), played('cat', true)]
    );
    expect(out).toEqual(['walk', 'university', 'zzqx', 'apple', 'cat']);
  });

  it('khử trùng xuyên hai nguồn (lemma bị chặn trùng từ đã chơi mới) và trần 10', () => {
    const blocked = [{ word: 'walked', code: 'NOT_LEMMA', lemma: 'walk' }];
    const many = Array.from({ length: 12 }, (_, i) => played(`w${i}`, true));
    const out = buildWordchainReviewWords(blocked, [played('walk', true), ...many]);
    expect(out).toHaveLength(10);
    expect(out[0]).toBe('walk');
    expect(out.filter((w) => w === 'walk')).toHaveLength(1);
  });

  it('không có gì ôn được → mảng rỗng', () => {
    expect(buildWordchainReviewWords([], [played('dog', false)])).toEqual([]);
  });
});

// ─── ResultsScreen: cầu nối + hiển thị ──────────────────────

describe('ResultsScreen — cầu nối FSRS (mục 3) + chữ mỏng bot (mục 4)', () => {
  let container: HTMLDivElement;
  let root: Root;

  function renderResults(overrides: Record<string, unknown> = {}) {
    useWordChainStore.setState({
      user: USER,
      results: [{ userId: 'u1', isBot: false, placement: 1, wordsCount: 3 }],
      resultWordChain: ['apple'],
      gameMode: 'vocab_practice',
      players: [],
      levelCap: 'A2',
      chainMeta: [],
      gradedStats: { chainBreaks: 0, lifelinesUsed: 0, rareConnections: 0, botThinEndings: 2 },
      playedWords: [
        { word: 'apple', level: 'A1', meaningVi: 'quả táo', isNewForPlayer: true, viaLifeline: false, rareConnection: false, segment: 1 },
        { word: 'dog', level: 'A1', meaningVi: 'con chó', isNewForPlayer: false, viaLifeline: false, rareConnection: false, segment: 1 },
      ],
      myBlockedWords: [
        { word: 'walked', code: 'NOT_LEMMA', lemma: 'walk' },
        { word: 'university', code: 'OUT_OF_LEVEL' },
      ],
      ...overrides,
    } as any);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: '/', element: createElement(ResultsScreen) }),
            createElement(Route, {
              path: '/learn/session/:sessionId',
              element: createElement('div', null, 'MÀN PHIÊN HỌC'),
            })
          )
        )
      );
    });
    return container;
  }

  function findButton(el: HTMLElement, text: string) {
    return Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(text));
  }

  beforeEach(() => {
    createSessionMock.mockReset();
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
  });

  it('hiển thị: chip Mới + Đã có trong sổ, mục từ bị chặn kèm dạng gốc, dòng chữ mỏng bot, nút Ôn 3 từ', () => {
    const el = renderResults();
    expect(el.textContent).toContain('Mới');
    expect(el.textContent).toContain('Đã có trong sổ');
    expect(el.textContent).toContain('Từ bị chặn trong ván (2)');
    expect(el.textContent).toContain('walked');
    expect(el.textContent).toContain('→ dạng gốc: walk');
    expect(el.textContent).toContain('Bot đã để lại 2 chữ mỏng — chữ còn rất ít từ nối tiếp.');
    // Tập ôn: walk (lemma) + university (bị chặn) + apple (mới) = 3?
    // 'dog' đã có sổ nên không vào tập ôn — nút phải là Ôn 3 từ.
    expect(findButton(el, 'Ôn 3 từ từ ván này')).toBeDefined();
  });

  it('botThinEndings = 0 → không hiện dòng chữ mỏng', () => {
    const el = renderResults({
      gradedStats: { chainBreaks: 0, lifelinesUsed: 0, rareConnections: 0, botThinEndings: 0 },
    });
    expect(el.textContent).not.toContain('chữ mỏng');
  });

  it('bấm Ôn: gửi đúng tập ôn (bị chặn trước) và điều hướng vào phiên wordchain_review', async () => {
    createSessionMock.mockResolvedValue({
      session: { id: 'sess-wcr', sourceConfig: { kind: 'wordchain_review' } },
      items: [],
    } as any);
    const el = renderResults();

    await act(async () => {
      findButton(el, 'Ôn 3 từ từ ván này')?.click();
    });

    expect(createSessionMock).toHaveBeenCalledWith({
      wordchainReview: { words: ['walk', 'university', 'apple'] },
    });
    expect(el.textContent).toContain('MÀN PHIÊN HỌC');
  });

  it('payload là phiên mở khác → ghi chú chặn mềm + nút mở phiên đó; bấm nút đó mới điều hướng', async () => {
    createSessionMock.mockResolvedValue({
      session: { id: 'sess-open', sourceConfig: { kind: 'error_drill' } },
      items: [],
    } as any);
    const el = renderResults();

    await act(async () => {
      findButton(el, 'Ôn 3 từ từ ván này')?.click();
    });

    expect(el.textContent).toContain(
      'Bạn đang có một phiên học chưa xong — hoàn thành phiên đó rồi quay lại ôn từ ván này.'
    );
    expect(el.textContent).not.toContain('MÀN PHIÊN HỌC');
    const openBtn = findButton(el, 'Mở phiên đang học dở');
    expect(openBtn).toBeDefined();

    await act(async () => {
      openBtn?.click();
    });
    expect(el.textContent).toContain('MÀN PHIÊN HỌC');
  });

  it('không có từ ôn được (không bị chặn, không từ mới) → không hiện nút Ôn', () => {
    const el = renderResults({ myBlockedWords: [] });
    // playedWords chỉ còn 'dog' là từ cũ sau khi ghi đè? — giữ cả
    // hai nhưng 'apple' mới vẫn tạo nút; ca này xoá cả từ mới:
    expect(findButton(el, 'từ từ ván này')).toBeDefined();
    act(() => root.unmount());
    container.remove();

    const el2 = renderResults({
      myBlockedWords: [],
      playedWords: [
        { word: 'dog', level: 'A1', meaningVi: 'con chó', isNewForPlayer: false, viaLifeline: false, rareConnection: false, segment: 1 },
      ],
    });
    expect(findButton(el2, 'từ từ ván này')).toBeUndefined();
    expect(el2.textContent).not.toContain('Từ bị chặn trong ván');
  });
});

// ─── LobbyScreen: việc phụ — dòng hạn giờ theo nhịp phòng riêng ──

describe('LobbyScreen — dòng hạn giờ khớp Mục 2 (việc phụ)', () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
  });

  it('panel Cách chơi: Phòng riêng theo nhịp chủ phòng chọn (Nhanh 10 / Chuẩn 15 / Thư giãn 30), Đấu hạng 10, Học từ mới 15; luật timeout/nộp sai giữ nguyên', () => {
    useWordChainStore.setState({
      socket: makeFakeSocket().socket,
      connected: true,
      user: USER,
      screen: 'lobby',
      leaderboard: [],
      leaderboardError: null,
      selectedVocabLevel: 'A2',
      selectedRankLevel: 'A2',
      poolInfo: null,
      socketError: null,
      loadPoolInfo: vi.fn(async () => {}),
      loadLeaderboard: vi.fn(async () => {}),
    } as any);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(LobbyScreen));
    });
    const text = container.textContent ?? '';
    expect(text).toContain('10 giây ở Đấu hạng');
    expect(text).toContain('Phòng riêng theo nhịp chủ phòng chọn khi tạo phòng (Nhanh 10 giây, Chuẩn 15 giây, Thư giãn 30 giây)');
    expect(text).toContain('15 giây ở Học từ mới');
    expect(text).toContain('Hết giờ: mất 1 mạng và chuyển lượt ngay cho người chơi tiếp theo');
    expect(text).toContain('Nộp từ sai: mất 1 mạng, được thử lại cùng chữ cái với đồng hồ mới.');
    expect(text).not.toContain('10 giây ở Đấu hạng và Phòng riêng');
  });
});

// ─── StudySession: đường quay lại Nối Từ ────────────────────

describe('StudySession — nút Quay lại Nối Từ cho phiên wordchain_review', () => {
  let container: HTMLDivElement;
  let root: Root;

  function renderCompleted(kind: string | undefined) {
    useVocabStore.setState({
      session: {
        id: 'sess-1', studyDate: '2026-10-28', status: 'completed',
        newQuota: 0, reviewQuota: 0, totalItems: 1, currentPosition: 1,
        sourceConfig: kind ? { kind } : {},
      } as any,
      items: [
        {
          id: 'item-1', word: 'walk', kind: 'drill', position: 0,
          stage: 'identify', stages: ['follow', 'spell', 'identify'],
          status: 'done', isRetry: false, wrongTimes: 0, durationMs: 1000,
          grade: 4, sentence: null, articleId: null, card: null,
        },
      ] as any,
      stageWrong: 0,
      feedback: null,
      submitting: false,
      loading: false,
      error: null,
      resumeSession: vi.fn(async () => null),
      noteWrongKey: vi.fn(),
      submitStage: vi.fn(async () => null),
      abandon: vi.fn(async () => false),
      dismissFeedback: vi.fn(),
      loadToday: vi.fn(async () => {}),
    } as any);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        createElement(MemoryRouter, null, createElement(StudySession, { sessionId: 'sess-1' }))
      );
    });
    return container;
  }

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
  });

  it('phiên wordchain_review hoàn thành → hiện nút Quay lại Nối Từ trỏ /word-chain', () => {
    const el = renderCompleted('wordchain_review');
    const link = Array.from(el.querySelectorAll('a')).find(
      (a) => a.textContent?.includes('Quay lại Nối Từ')
    );
    expect(link).toBeDefined();
    expect(link?.getAttribute('href')).toBe('/word-chain');
  });

  it('phiên thường (không kind) → KHÔNG hiện nút Quay lại Nối Từ', () => {
    const el = renderCompleted(undefined);
    expect(el.textContent).toContain('Hoàn thành phiên học');
    expect(el.textContent).not.toContain('Quay lại Nối Từ');
  });
});
