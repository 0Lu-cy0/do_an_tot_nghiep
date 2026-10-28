// @vitest-environment jsdom
/**
 * Test Đợt B (FE-GAME) — màn trong ván + kết quả + hồ sơ Nối Từ:
 *  - B-04 ResultsScreen: banner nêu TÊN NGƯỜI THẮNG (hòa đầu bảng thì
 *    nói hòa), mọi hàng có số hạng #1..#5 tường minh cạnh huy chương.
 *  - B-06 GameScreen: dòng giải thích gợi ý cố định (2 từ, chỉ điền
 *    không tự gửi, đồng hồ vẫn chạy); chip gợi ý luật cũ bấm-điền được.
 *  - B-07/B-08 GameScreen: giải thích phao theo mode — đấu hạng đúng
 *    1 lần/ván (server game.ts chỉ giới hạn solo_rank), mode khác ghi
 *    không giới hạn.
 *  - B-17 GameScreen: bị loại → placeholder ô nhập "Bạn đã bị loại —
 *    đang xem ván" thay vì "Chờ lượt của bạn...".
 *  - B-18 GameScreen: lỗi invalid_word của chính mình chỉ hiện MỘT
 *    chỗ (dòng đỏ dưới ô nhập có lý do); feed trùng bị ẩn; feed của
 *    người khác giữ nguyên; sau khi bị loại dòng lỗi cũ biến mất.
 *  - B-21 GameScreen: nút mờ ở lượt đối thủ mang title nói lý do.
 *  - B-09/B-20 WordChainDisplay: chip qua phao có chữ "qua phao" nhìn
 *    thấy; chữ nối to 22px; connector trước từ qua phao mang title
 *    nói rõ luật nối không áp dụng.
 *  - B-22 ProfileScreen: ghi chú phạm vi tính — chỉ số/RP chỉ từ đấu
 *    hạng; ván luyện bot bỏ giữa chừng không vào lịch sử.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useWordChainStore } from '../../stores/wordChainStore';
import GameScreen from '../../components/wordchain/GameScreen';
import ResultsScreen from '../../components/wordchain/ResultsScreen';
import WordChainDisplay from '../../components/wordchain/WordChainDisplay';
import ProfileScreen from '../../components/wordchain/ProfileScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  rp: 0, tier: 'Đồng', level: 4, rankName: 'Đồng IV', progress: 0,
  wins: 0, bestStreak: 0, totalWords: 0,
} as any;

let container: HTMLDivElement;
let root: Root;

function mount(el: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(el);
  });
  return container;
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
});

// ─── GameScreen ─────────────────────────────────────────────

function renderGame(overrides: Record<string, any> = {}) {
  useWordChainStore.setState({
    user: USER,
    screen: 'game',
    matchId: 'm1',
    roomCode: null,
    gameMode: 'vocab_practice',
    levelCap: 'A2',
    players: [
      { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 },
      { id: 'b1', displayName: 'Bot Một', avatar: '🤖', isBot: true, lives: 3 },
    ],
    presenceByPlayer: {},
    wordChain: ['apple'],
    chainMeta: [
      { word: 'apple', level: 'A1', viaLifeline: false, rareConnection: false, segment: 1 },
    ],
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
    ...overrides,
  } as any);
  return mount(createElement(GameScreen));
}

const findButton = (el: HTMLElement, text: string) =>
  Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(text));

describe('GameScreen — Đợt B: gợi ý + phao có giải thích (B-06, B-07, B-08)', () => {
  it('hiện dòng giải thích gợi ý: 2 từ kèm nghĩa, chỉ điền không tự gửi, đồng hồ vẫn chạy', () => {
    const el = renderGame();
    expect(el.textContent).toContain('mỗi lần hiện 2 từ kèm nghĩa');
    expect(el.textContent).toContain('chỉ điền vào ô nhập');
    expect(el.textContent).toContain('Đồng hồ vẫn chạy trong lúc bạn đọc gợi ý');
  });

  it('vocab_practice: phao ghi KHÔNG giới hạn số lần (đúng code server)', () => {
    const el = renderGame({ gameMode: 'vocab_practice' });
    expect(el.textContent).toContain('Ván này không giới hạn số lần dùng phao');
    expect(el.textContent).not.toContain('Đấu hạng mỗi ván chỉ được dùng 1 lần phao');
  });

  it('solo_rank: phao ghi đúng 1 lần/ván và nút hiện (còn 1)', () => {
    const el = renderGame({ gameMode: 'solo_rank' });
    expect(el.textContent).toContain('Đấu hạng mỗi ván chỉ được dùng 1 lần phao');
    expect(findButton(el, 'Phao đổi chữ')?.textContent).toContain('(còn 1)');
  });

  it('chip gợi ý luật cũ (hintWords) bấm được để điền vào ô nhập', () => {
    const el = renderGame({ levelCap: null, hintWords: ['egg', 'elephant'] });
    const chip = findButton(el, 'egg');
    expect(chip, 'chip gợi ý phải là nút bấm được').toBeDefined();
    act(() => {
      chip!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const input = el.querySelector('input[type="text"]') as HTMLInputElement;
    expect(input.value).toBe('egg');
  });
});

describe('GameScreen — Đợt B: bị loại + khử trùng lỗi (B-17, B-18, B-21)', () => {
  it('B-17: đã bị loại → placeholder "Bạn đã bị loại — đang xem ván", không còn "Chờ lượt của bạn"', () => {
    const el = renderGame({ myLives: 0, currentTurnUserId: 'b1' });
    const input = el.querySelector('input[type="text"]') as HTMLInputElement;
    expect(input.placeholder).toBe('Bạn đã bị loại — đang xem ván');
  });

  it('B-18: invalid_word của chính mình — chỉ dòng đỏ dưới ô nhập, feed trùng bị ẩn', () => {
    const el = renderGame({
      rejectedWord: 'xyz',
      rejectedCode: 'NOT_IN_DICTIONARY',
      rejectionReason: 'Từ không có trong từ điển',
      eventFeed: 'Từ không hợp lệ — bạn mất 1 mạng',
      eventFeedKind: 'other',
    });
    // Nguồn chính: dòng đỏ có lý do + mất mạng.
    expect(el.textContent).toContain('Từ “xyz” bị từ chối: Từ không có trong từ điển');
    expect(el.textContent).toContain('Bạn mất 1 mạng');
    // Feed trùng (câu y hệt của store) không hiện lần thứ hai.
    expect(el.textContent).not.toContain('Từ không hợp lệ — bạn mất 1 mạng');
  });

  it('B-18: feed mất mạng của NGƯỜI KHÁC vẫn hiện nguyên', () => {
    const el = renderGame({
      eventFeed: 'Bot Một nộp từ không hợp lệ — mất 1 mạng',
      eventFeedKind: 'other',
    });
    expect(el.textContent).toContain('Bot Một nộp từ không hợp lệ — mất 1 mạng');
  });

  it('B-18: sau khi bị loại, dòng lỗi cũ biến mất (không còn "giữ cho lượt sau")', () => {
    const el = renderGame({
      myLives: 0,
      rejectedWord: 'xyz',
      rejectedCode: 'NOT_IN_DICTIONARY',
      rejectionReason: 'Từ không có trong từ điển',
    });
    expect(el.textContent).not.toContain('bị từ chối');
    expect(el.textContent).not.toContain('giữ trong ô để sửa cho lượt sau');
  });

  it('B-21: lượt đối thủ — nút Gửi/Gợi ý/Phao mang title nói lý do', () => {
    const el = renderGame({ currentTurnUserId: 'b1' });
    expect(findButton(el, 'Gửi')?.getAttribute('title')).toContain('Đang là lượt của đối thủ');
    expect(findButton(el, 'Gợi ý')?.getAttribute('title')).toContain('Đang là lượt của đối thủ');
    expect(findButton(el, 'Phao đổi chữ')?.getAttribute('title')).toContain('Đang là lượt của đối thủ');
  });
});

// ─── WordChainDisplay ───────────────────────────────────────

describe('WordChainDisplay — Đợt B: nhãn phao + chữ nối (B-09, B-20)', () => {
  it('chip qua phao hiện chữ "qua phao" nhìn thấy được; connector trước nó nói rõ luật nối không áp dụng', () => {
    const el = mount(
      createElement(WordChainDisplay, {
        chain: ['apple', 'dog'],
        chainMeta: [
          { word: 'apple', level: 'A1', viaLifeline: false, rareConnection: false, segment: 1 },
          { word: 'dog', level: 'A1', viaLifeline: true, rareConnection: false, segment: 1 },
        ],
      }),
    );
    expect(el.textContent).toContain('qua phao');
    const connector = el.querySelector('[title*="qua phao"]');
    expect(connector, 'connector trước từ qua phao phải có title giải thích').not.toBeNull();
    expect(connector?.getAttribute('title')).toContain('không cần bắt đầu bằng');
  });

  it('chữ nối dùng vòng 22px (w-[22px]) thay cho 16px cũ', () => {
    const el = mount(
      createElement(WordChainDisplay, { chain: ['apple', 'egg'] }),
    );
    const connector = Array.from(el.querySelectorAll('span')).find((s) =>
      s.className.includes('w-[22px]'),
    );
    expect(connector, 'phải có chữ nối 22px').toBeDefined();
    expect(connector?.textContent).toBe('E');
  });
});

// ─── ResultsScreen ──────────────────────────────────────────

describe('ResultsScreen — Đợt B: người thắng + số hạng (B-04)', () => {
  function renderResults(results: any[], players: any[]) {
    useWordChainStore.setState({
      user: USER,
      results,
      resultWordChain: ['apple'],
      gameMode: 'custom_room',
      levelCap: null,
      playedWords: [],
      gradedStats: null,
      players,
    } as any);
    // LÝ DO SỬA TEST CŨ (đợt cầu nối FSRS mục 3): ResultsScreen
    // nay dùng useNavigate cho nút ôn FSRS nên phải render trong
    // Router — bọc MemoryRouter như ca ProfileScreen trong chính
    // file này; nội dung kiểm tra (banner/hạng) không đổi.
    return mount(createElement(MemoryRouter, null, createElement(ResultsScreen)));
  }

  it('banner nêu tên người thắng (placement 1) và mọi hàng có #1..#5', () => {
    const players = [
      { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 0 },
      { id: 'b1', displayName: 'Bot Thắng', avatar: '🤖', isBot: true, lives: 3 },
      { id: 'b2', displayName: 'Bot Hai', avatar: '🤖', isBot: true, lives: 0 },
      { id: 'b3', displayName: 'Bot Ba', avatar: '🤖', isBot: true, lives: 0 },
      { id: 'b4', displayName: 'Bot Bốn', avatar: '🤖', isBot: true, lives: 0 },
    ];
    const results = [
      { userId: 'b1', isBot: true, placement: 1, wordsCount: 6 },
      { userId: 'u1', isBot: false, placement: 2, wordsCount: 6 },
      { userId: 'b2', isBot: true, placement: 3, wordsCount: 2 },
      { userId: 'b3', isBot: true, placement: 4, wordsCount: 1 },
      { userId: 'b4', isBot: true, placement: 5, wordsCount: 0 },
    ];
    const el = renderResults(results, players);
    expect(el.textContent).toContain('Người thắng: Bot Thắng');
    for (const n of [1, 2, 3, 4, 5]) {
      expect(el.textContent).toContain(`#${n}`);
    }
  });

  it('hai người cùng placement 1 → banner nói "Hòa ở vị trí đầu" đủ hai tên', () => {
    const players = [
      { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 },
      { id: 'b1', displayName: 'Bot Thắng', avatar: '🤖', isBot: true, lives: 3 },
    ];
    const results = [
      { userId: 'b1', isBot: true, placement: 1, wordsCount: 6 },
      { userId: 'u1', isBot: false, placement: 1, wordsCount: 6 },
    ];
    const el = renderResults(results, players);
    expect(el.textContent).toContain('Hòa ở vị trí đầu:');
    expect(el.textContent).toContain('Bot Thắng');
    expect(el.textContent).toContain('Người Chơi (bạn)');
    expect(el.textContent).not.toContain('Người thắng:');
  });
});

// ─── ProfileScreen ──────────────────────────────────────────

describe('ProfileScreen — Đợt B: ghi chú phạm vi tính chỉ số (B-22)', () => {
  it('nói rõ chỉ số/RP chỉ tính từ đấu hạng và Bỏ ván luyện bot giữa chừng vẫn vào lịch sử (B15 sửa câu chữ theo code thật)', () => {
    useWordChainStore.setState({
      user: USER,
      matchHistory: [],
      leaderboard: [],
      leaderboardError: null,
      myRank: null,
      loadUser: () => {},
      loadLeaderboard: () => {},
    } as any);
    const el = mount(createElement(MemoryRouter, null, createElement(ProfileScreen)));
    expect(el.textContent).toContain('chỉ tính từ ván đấu hạng');
    expect(el.textContent).toContain('Ván phòng riêng và ván luyện bot không cộng vào các chỉ số này');
    expect(el.textContent).toContain('Ở ván luyện bot, nếu bạn bấm Bỏ ván giữa chừng, bot sẽ chơi tiếp đến hết ván và kết quả vẫn được ghi vào lịch sử');
  });
});
