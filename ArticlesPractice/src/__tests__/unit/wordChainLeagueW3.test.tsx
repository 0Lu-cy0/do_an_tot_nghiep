// @vitest-environment jsdom
/**
 * Test Đợt 3 (FE — Worker B): Streak freeze + League tuần, theo
 * WORDCHAIN-APPLY-DESIGN.md Mục 9 (freeze) + Mục 10 (league tuần)
 * và hợp đồng payload đã đóng băng:
 *
 *  - formatLeagueRankDelta (hàm thuần): 'mới' khi chưa có lastWeek,
 *    '—' khi hạng không đổi, '▲n' khi hạng tăng, '▼n' khi hạng giảm.
 *  - getWeeklyLeague: đúng URL ?week=..., lỗi server → 
 *    WordchainLeagueApiError mang status/code/message.
 *  - store.loadWeeklyLeague (khuôn loadLeaderboard qua apiGet):
 *    thành công → weeklyLeague được set + xoá lỗi; HTTP lỗi và lỗi
 *    mạng → weeklyLeagueError có thông điệp cho người dùng.
 *  - LobbyScreen: thẻ Daily hiện chip ❄ {available} khi payload có
 *    freeze, ghi chú frozen/broken đúng chữ thiết kế + dòng quy tắc
 *    freeze; thẻ "League tuần" hiện top 5 + chênh hạng + dòng me khi
 *    ngoài top 5 + ghi chú tuần, và trạng thái lỗi có nút thử lại.
 *  - ProfileScreen: khối streak Daily hiện freeze (đang có / tổng
 *    đã dùng) + ghi chú frozen; mục League tuần hiện bảng đầy đủ +
 *    cột so tuần trước và chuyển đổi Tuần trước nạp dữ liệu tuần
 *    trước (trạng thái rỗng đúng chữ).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import {
  formatLeagueRankDelta,
  getWeeklyLeague,
  WordchainLeagueApiError,
  type WeeklyLeagueResponse,
} from '../../services/wordchainLeague';
import { useWordChainStore } from '../../stores/wordChainStore';
import LobbyScreen from '../../components/wordchain/LobbyScreen';
import ProfileScreen from '../../components/wordchain/ProfileScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  rp: 0, tier: 'Đồng', level: 4, rankName: 'Đồng IV', progress: 0,
  wins: 0, bestStreak: 0, totalWords: 0,
} as any;

function okJson(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as any;
}

const LEAGUE_CURRENT: WeeklyLeagueResponse = {
  week: { which: 'current', startKey: '2026-10-26', endKey: '2026-11-01' },
  totalPlayers: 7,
  entries: [
    { rank: 1, id: 'p1', displayName: 'Một', avatar: '🦁', weeklyRp: 150, matchesPlayed: 6, lastWeek: { rank: 1, weeklyRp: 140, matchesPlayed: 5 } },
    { rank: 2, id: 'p2', displayName: 'Hai', avatar: '🦊', weeklyRp: 120, matchesPlayed: 5, lastWeek: { rank: 4, weeklyRp: 80, matchesPlayed: 4 } },
    { rank: 3, id: 'p3', displayName: 'Ba', avatar: '🐼', weeklyRp: 100, matchesPlayed: 5, lastWeek: null },
    { rank: 4, id: 'p4', displayName: 'Bốn', avatar: '🐯', weeklyRp: 90, matchesPlayed: 4, lastWeek: { rank: 2, weeklyRp: 130, matchesPlayed: 6 } },
    { rank: 5, id: 'p5', displayName: 'Năm', avatar: '🦉', weeklyRp: 70, matchesPlayed: 3, lastWeek: { rank: 5, weeklyRp: 60, matchesPlayed: 3 } },
    { rank: 6, id: 'p6', displayName: 'Sáu Ngoài Top5', avatar: '🐢', weeklyRp: 55, matchesPlayed: 3, lastWeek: null },
  ],
  me: { rank: 7, weeklyRp: 40, matchesPlayed: 3, lastWeek: { rank: 5, weeklyRp: 50, matchesPlayed: 4 } },
};

// ─── formatLeagueRankDelta ──────────────────────────────────

describe('formatLeagueRankDelta — chênh hạng so với tuần trước (Mục 10)', () => {
  it('chưa có lastWeek (null/undefined) → "mới"', () => {
    expect(formatLeagueRankDelta(3, null)).toBe('mới');
    expect(formatLeagueRankDelta(3, undefined)).toBe('mới');
  });

  it('hạng tăng (số hạng nhỏ đi) → ▲n; hạng giảm → ▼n; không đổi → —', () => {
    expect(formatLeagueRankDelta(2, { rank: 4, weeklyRp: 80, matchesPlayed: 4 })).toBe('▲2');
    expect(formatLeagueRankDelta(7, { rank: 5, weeklyRp: 50, matchesPlayed: 4 })).toBe('▼2');
    expect(formatLeagueRankDelta(5, { rank: 5, weeklyRp: 60, matchesPlayed: 3 })).toBe('—');
    expect(formatLeagueRankDelta(1, { rank: 10, weeklyRp: 10, matchesPlayed: 1 })).toBe('▲9');
  });
});

// ─── getWeeklyLeague ────────────────────────────────────────

describe('getWeeklyLeague — service League tuần (Mục 10)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gọi đúng URL ?week=previous và trả payload nguyên vẹn', async () => {
    const fetchMock = vi.fn(async () => okJson(LEAGUE_CURRENT));
    vi.stubGlobal('fetch', fetchMock);
    const data = await getWeeklyLeague('previous');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls as unknown as [string][])[0][0])).toContain('/api/wordchain/leaderboard/week?week=previous');
    expect(data.totalPlayers).toBe(7);
    expect(data.entries[0].displayName).toBe('Một');
  });

  it('mặc định là tuần hiện tại (week=current)', async () => {
    const fetchMock = vi.fn(async () => okJson(LEAGUE_CURRENT));
    vi.stubGlobal('fetch', fetchMock);
    await getWeeklyLeague();
    expect(String((fetchMock.mock.calls as unknown as [string][])[0][0])).toContain('week=current');
  });

  it('lỗi server → WordchainLeagueApiError mang status/code/message từ server', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 422,
      json: async () => ({ error: { code: 'VALIDATION_ERROR', message: 'Tham số week không hợp lệ' } }),
    })));
    await expect(getWeeklyLeague('current')).rejects.toMatchObject({
      name: 'WordchainLeagueApiError',
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Tham số week không hợp lệ',
    });
    await expect(getWeeklyLeague('current')).rejects.toBeInstanceOf(WordchainLeagueApiError);
  });
});

// ─── store.loadWeeklyLeague ─────────────────────────────────

describe('wordChainStore — loadWeeklyLeague (Mục 10)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    useWordChainStore.setState({ weeklyLeague: null, weeklyLeagueError: null });
  });

  it('thành công: fetch /leaderboard/week?week=current → set weeklyLeague + xoá lỗi cũ', async () => {
    const fetchMock = vi.fn(async () => okJson(LEAGUE_CURRENT));
    vi.stubGlobal('fetch', fetchMock);
    useWordChainStore.setState({ weeklyLeagueError: 'lỗi cũ' });
    await useWordChainStore.getState().loadWeeklyLeague();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls as unknown as [string][])[0][0])).toContain('/api/wordchain/leaderboard/week?week=current');
    const s = useWordChainStore.getState();
    expect(s.weeklyLeague?.totalPlayers).toBe(7);
    expect(s.weeklyLeague?.entries).toHaveLength(6);
    expect(s.weeklyLeagueError).toBeNull();
  });

  it('HTTP không ok → weeklyLeagueError có thông điệp, weeklyLeague giữ nguyên', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    await useWordChainStore.getState().loadWeeklyLeague();
    const s = useWordChainStore.getState();
    expect(s.weeklyLeague).toBeNull();
    expect(s.weeklyLeagueError).toContain('Không tải được league tuần');
  });

  it('lỗi mạng (fetch reject) → weeklyLeagueError có thông điệp', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down');
    }));
    await useWordChainStore.getState().loadWeeklyLeague();
    expect(useWordChainStore.getState().weeklyLeagueError).toContain('Không tải được league tuần');
  });
});

// ─── Render helpers ─────────────────────────────────────────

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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setLobbyState(overrides: Record<string, unknown>) {
  useWordChainStore.setState({
    user: USER,
    screen: 'lobby',
    connected: true,
    leaderboard: [],
    leaderboardError: null,
    weeklyLeague: null,
    weeklyLeagueError: null,
    loadLeaderboard: vi.fn(async () => {}),
    loadWeeklyLeague: vi.fn(async () => {}),
    loadPoolInfo: vi.fn(async () => {}),
    loadDailyToday: vi.fn(async () => {}),
    poolInfo: null,
    socketError: null,
    selectedVocabLevel: 'A2',
    selectedRankLevel: 'A2',
    selectedDailyLevel: 'A2',
    dailyInfo: null,
    ...overrides,
  } as any);
}

function dailyInfoWith(status: string) {
  return {
    dateKey: '2026-10-28',
    dayNumber: 1,
    streak: {
      current: 8,
      longest: 8,
      playedToday: false,
      status,
      freeze: { available: 1, totalGranted: 2, totalUsed: 1, lastUsedDateKey: '2026-10-27' },
    },
    levels: [{ level: 'A2', startWord: 'fried', myBest: null }],
  } as any;
}

// ─── LobbyScreen: Daily freeze + League tuần ────────────────

/**
 * ĐỢT 3 — RÀ SOÁT UI/UX (P7): League tuần không còn là thẻ
 * riêng ở sảnh — nay là một TAB trong thẻ gộp "Bảng xếp hạng /
 * League tuần" (mặc định mở tab Bảng xếp hạng). Test về nội
 * dung League phải bấm mở tab trước khi khẳng định.
 */
function openLeagueTab(el: HTMLElement) {
  const tab = Array.from(el.querySelectorAll('button')).find(
    (b) => b.getAttribute('role') === 'tab' && b.textContent?.includes('League tuần'),
  );
  if (!tab) throw new Error('Không thấy tab League tuần ở sảnh');
  act(() => {
    (tab as HTMLButtonElement).click();
  });
}

describe('LobbyScreen — Đợt 3: freeze ở thẻ Daily + thẻ League tuần', () => {
  it('status frozen: chip ❄ {available} + ghi chú freeze giữ chuỗi + dòng quy tắc freeze', () => {
    setLobbyState({ dailyInfo: dailyInfoWith('frozen') });
    const el = mount(createElement(LobbyScreen));
    expect(el.textContent).toContain('❄ 1');
    expect(el.textContent).toContain('Freeze đã giữ chuỗi cho bạn hôm bạn vắng.');
    expect(el.textContent).toContain(
      'Đạt mốc 7 ngày chuỗi được +1 freeze (túi tối đa 2) — freeze tự giữ chuỗi khi bạn vắng một ngày.',
    );
    expect(el.textContent).not.toContain('Chuỗi đã đứt');
  });

  it('status broken: hiện ghi chú chuỗi đã đứt, không hiện ghi chú frozen', () => {
    setLobbyState({ dailyInfo: dailyInfoWith('broken') });
    const el = mount(createElement(LobbyScreen));
    expect(el.textContent).toContain('Chuỗi đã đứt — chơi Daily hôm nay để bắt đầu chuỗi mới.');
    expect(el.textContent).not.toContain('Freeze đã giữ chuỗi cho bạn hôm bạn vắng.');
  });

  it('payload CŨ không có freeze/status → không chip freeze, không ghi chú trạng thái (tương thích ngược)', () => {
    setLobbyState({
      dailyInfo: {
        dateKey: '2026-10-28',
        dayNumber: 1,
        streak: { current: 3, longest: 5, playedToday: true },
        levels: [{ level: 'A2', startWord: 'fried', myBest: null }],
      },
    });
    const el = mount(createElement(LobbyScreen));
    expect(el.textContent).toContain('Chuỗi ngày: 3 ngày');
    expect(el.textContent).not.toContain('❄');
    expect(el.textContent).not.toContain('Freeze đã giữ chuỗi');
    expect(el.textContent).not.toContain('Chuỗi đã đứt');
  });

  it('League tuần: top 5 + chênh hạng ▲/▼/—/mới + dòng me ngoài top 5 + ghi chú tuần', () => {
    setLobbyState({ weeklyLeague: LEAGUE_CURRENT });
    const el = mount(createElement(LobbyScreen));
    // ĐỢT 3 — RÀ SOÁT UI/UX (P7): nội dung League nằm sau tab —
    // chưa mở tab thì dòng người chơi chưa render.
    expect(el.textContent).not.toContain('Người Chơi (bạn)');
    openLeagueTab(el);
    expect(el.textContent).toContain('League tuần');
    // Top 5 hiện, hạng 6 bị cắt khỏi xem trước.
    expect(el.textContent).toContain('Năm');
    expect(el.textContent).not.toContain('Sáu Ngoài Top5');
    // Chênh hạng: Hai ▲2 (4→2), Bốn ▼2 (2→4), Ba mới, Năm — (5→5).
    expect(el.textContent).toContain('▲2');
    expect(el.textContent).toContain('▼2');
    expect(el.textContent).toContain('mới');
    expect(el.textContent).toContain('—');
    // Dòng me (hạng 7, ngoài top 5) kèm RP tuần + chênh ▼2 (5→7).
    expect(el.textContent).toContain('Người Chơi (bạn)');
    expect(el.textContent).toContain('40 RP');
    expect(el.textContent).toContain('Tuần tính từ thứ Hai · chỉ tính RP đấu hạng');
  });

  it('League tuần lỗi tải → hiện lỗi + nút Thử lại (như khối BXH)', () => {
    setLobbyState({ weeklyLeague: null, weeklyLeagueError: 'Không tải được league tuần. Vui lòng thử lại.' });
    const el = mount(createElement(LobbyScreen));
    // ĐỢT 3 — RÀ SOÁT UI/UX (P7): trạng thái lỗi nằm trong panel
    // của tab League — mở tab mới thấy lỗi + nút thử lại.
    openLeagueTab(el);
    expect(el.textContent).toContain('Không tải được league tuần. Vui lòng thử lại.');
    const retry = Array.from(el.querySelectorAll('button')).filter((b) => b.textContent === 'Thử lại');
    expect(retry.length).toBeGreaterThanOrEqual(1);
  });

  it('ĐỢT 3 — RÀ SOÁT UI/UX (P7): hai bảng gộp MỘT thẻ có tab (mặc định Bảng xếp hạng) và Cách chơi nằm CUỐI cột cuộn', () => {
    setLobbyState({ weeklyLeague: LEAGUE_CURRENT });
    const el = mount(createElement(LobbyScreen));

    // Đúng hai tab, nhãn giữ tên gọi cũ của hai bảng; mặc định
    // chọn Bảng xếp hạng.
    const tabs = Array.from(el.querySelectorAll('[role="tab"]'));
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Bảng xếp hạng', 'League tuần']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].getAttribute('aria-selected')).toBe('false');

    // Cách chơi đứng SAU cả thẻ gộp (vị trí cuối cột) — trước
    // đợt này nó nằm trước lưới bảng/chat.
    const html = el.innerHTML;
    expect(html.indexOf('Cách chơi')).toBeGreaterThan(html.indexOf('Bảng xếp hạng'));
    expect(html.indexOf('Cách chơi')).toBeGreaterThan(html.indexOf('League tuần'));
  });
});

// ─── ProfileScreen: freeze + League tuần ────────────────────

describe('ProfileScreen — Đợt 3: freeze ở khối Daily + mục League tuần', () => {
  const dailyMe = {
    streak: {
      current: 8,
      longest: 8,
      playedToday: false,
      status: 'frozen',
      freeze: { available: 1, totalGranted: 2, totalUsed: 3, lastUsedDateKey: '2026-10-27' },
    },
    days: [],
  };
  const leaguePreviousEmpty: WeeklyLeagueResponse = {
    week: { which: 'previous', startKey: '2026-10-19', endKey: '2026-10-25' },
    totalPlayers: 0,
    entries: [],
    me: null,
  };
  const leagueCurrentWithMe: WeeklyLeagueResponse = {
    ...LEAGUE_CURRENT,
    entries: [
      { rank: 1, id: 'p1', displayName: 'Một', avatar: '🦁', weeklyRp: 150, matchesPlayed: 6, lastWeek: { rank: 3, weeklyRp: 90, matchesPlayed: 4 } },
      { rank: 2, id: 'u1', displayName: 'Người Chơi', avatar: '😀', weeklyRp: 120, matchesPlayed: 5, lastWeek: null },
    ],
    me: { rank: 2, weeklyRp: 120, matchesPlayed: 5, lastWeek: null },
  };

  function stubProfileFetch() {
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('/daily/me')) return okJson(dailyMe);
      if (u.includes('week=previous')) return okJson(leaguePreviousEmpty);
      if (u.includes('/leaderboard/week')) return okJson(leagueCurrentWithMe);
      return okJson({});
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  async function mountProfile() {
    stubProfileFetch();
    useWordChainStore.setState({
      user: USER,
      matchHistory: [],
      leaderboard: [],
      leaderboardError: null,
      myRank: null,
      loadUser: vi.fn(async () => true),
      loadLeaderboard: vi.fn(async () => {}),
    } as any);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(ProfileScreen)));
    });
    return container;
  }

  it('khối Daily hiện freeze đang có ❄ + tổng đã dùng + ghi chú frozen', async () => {
    const el = await mountProfile();
    expect(el.textContent).toContain('❄ 1');
    expect(el.textContent).toContain('tổng đã dùng: 3');
    expect(el.textContent).toContain('Freeze đã giữ chuỗi cho bạn hôm bạn vắng.');
  });

  it('League tuần: bảng đầy đủ + dòng của mình được đánh dấu + cột so tuần trước (hạng + RP)', async () => {
    const el = await mountProfile();
    expect(el.textContent).toContain('League tuần');
    // Dòng của mình (id khớp user) được đánh dấu "(bạn)".
    expect(el.textContent).toContain('Người Chơi (bạn)');
    // So tuần trước của hạng 1: ▲2 · tuần trước #3 · 90 RP.
    expect(el.textContent).toContain('▲2');
    expect(el.textContent).toContain('tuần trước #3 · 90 RP');
    // Người không có lastWeek hiện "mới".
    expect(el.textContent).toContain('mới');
    expect(el.textContent).toContain('Tuần tính từ thứ Hai · chỉ tính RP đấu hạng');
  });

  it('chuyển sang Tuần trước → nạp week=previous và hiện trạng thái rỗng của tuần trước', async () => {
    const el = await mountProfile();
    const prevButton = Array.from(el.querySelectorAll('button')).find(
      (b) => b.textContent === 'Tuần trước',
    );
    expect(prevButton).toBeDefined();
    await act(async () => {
      prevButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(el.textContent).toContain('Chưa có ai đấu hạng tuần trước.');
  });
});
