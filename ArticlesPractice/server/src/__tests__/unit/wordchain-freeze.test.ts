/**
 * Test ĐỢT 3 Nối Từ — Streak freeze cho Daily Chain
 * (WORDCHAIN-APPLY-DESIGN mục 9): hàm thuần
 * planFreezeSettlement + settle DB settleDailyFreezes.
 *
 * Quy tắc khoá bởi các ca này:
 *  - chưa chơi → 'new'; chơi hôm nay → 'active'; sống nhờ
 *    hôm qua → 'alive'.
 *  - vắng 1 ngày có freeze → bắc cầu, status 'frozen',
 *    totalUsed tăng, ngày freeze tính vào current.
 *  - vắng 2 ngày chỉ có 1 freeze → đứt ('broken'), KHÔNG
 *    tiêu thụ freeze nào (tất-cả-hoặc-không).
 *  - đạt mốc 7 → +1 freeze; túi đầy 2 thì mốc qua không
 *    cộng NHƯNG mốc vẫn tính đã qua (lastGrantStreak tiến).
 *  - run mới đặt lại mốc gốc (runStartKey + lastGrantStreak).
 *  - ngày freeze tính vào longest.
 *  - settle: bắc cầu được ghi vào freeze_uses + state upsert;
 *    chạy lại idempotent (không freeze trùng, không trừ túi
 *    lần hai).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';
import {
  planFreezeSettlement,
  settleDailyFreezes,
  DEFAULT_FREEZE_STATE,
  type FreezeState,
} from '../../services/wordchainFreeze';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

const TODAY = '2026-10-28'; // thứ Tư

/** dateKey lùi n ngày từ một dateKey (số học UTC trên chuỗi key). */
function daysAgo(key: string, n: number): string {
  return new Date(Date.parse(`${key}T00:00:00.000Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

/** Chuỗi ngày liên tiếp KẾT THÚC tại `endKey`, dài `len` ngày. */
function runEnding(endKey: string, len: number): string[] {
  return Array.from({ length: len }, (_, i) => daysAgo(endKey, len - 1 - i));
}

function state(over: Partial<FreezeState> = {}): FreezeState {
  return { ...DEFAULT_FREEZE_STATE, ...over };
}

// ═══════════════════════════════════════════════════════════

describe('planFreezeSettlement — trạng thái cơ bản', () => {
  it('chưa chơi bao giờ → new, streak 0/0, không đổi state, không freeze ngày nào', () => {
    const plan = planFreezeSettlement([], [], state(), TODAY);
    expect(plan.status).toBe('new');
    expect(plan.streak).toEqual({ current: 0, longest: 0, playedToday: false });
    expect(plan.freezeDatesToAdd).toEqual([]);
    expect(plan.state).toEqual(state());
  });

  it('chơi hôm nay → active, current = độ dài dãy kết thúc hôm nay', () => {
    const plan = planFreezeSettlement(runEnding(TODAY, 3), [], state(), TODAY);
    expect(plan.status).toBe('active');
    expect(plan.streak).toEqual({ current: 3, longest: 3, playedToday: true });
    expect(plan.freezeDatesToAdd).toEqual([]);
  });

  it('hôm nay chưa chơi, hôm qua có → alive (còn sống), không tốn freeze kể cả khi có túi', () => {
    const plan = planFreezeSettlement(runEnding(daysAgo(TODAY, 1), 2), [], state({ freezesAvailable: 1 }), TODAY);
    expect(plan.status).toBe('alive');
    expect(plan.streak).toEqual({ current: 2, longest: 2, playedToday: false });
    expect(plan.freezeDatesToAdd).toEqual([]);
    expect(plan.state.freezesAvailable).toBe(1);
    expect(plan.state.totalUsed).toBe(0);
  });
});

describe('planFreezeSettlement — dùng freeze bắc cầu', () => {
  it('vắng 1 ngày có freeze → bắc cầu ngày vắng, status frozen, totalUsed +1, túi −1, ngày freeze tính vào current', () => {
    // Chơi liền 24–26, vắng 27, hôm nay 28 chưa chơi; túi có 1 freeze.
    const played = runEnding('2026-10-26', 3);
    const plan = planFreezeSettlement(played, [], state({ freezesAvailable: 1, totalGranted: 1 }), TODAY);
    expect(plan.freezeDatesToAdd).toEqual(['2026-10-27']);
    expect(plan.status).toBe('frozen');
    // current: 24,25,26 + ngày freeze 27 = 4
    expect(plan.streak.current).toBe(4);
    expect(plan.streak.longest).toBe(4);
    expect(plan.streak.playedToday).toBe(false);
    expect(plan.state.freezesAvailable).toBe(0);
    expect(plan.state.totalUsed).toBe(1);
    expect(plan.state.totalGranted).toBe(1);
  });

  it('vắng 2 ngày chỉ có 1 freeze → đứt (broken), KHÔNG tiêu thụ freeze nào', () => {
    // Chơi liền 24–25, vắng 26+27, hôm nay 28; khoảng vắng 2 > túi 1.
    const played = runEnding('2026-10-25', 2);
    const plan = planFreezeSettlement(played, [], state({ freezesAvailable: 1, totalGranted: 3, totalUsed: 2 }), TODAY);
    expect(plan.status).toBe('broken');
    expect(plan.streak.current).toBe(0);
    expect(plan.streak.longest).toBe(2); // lịch sử cũ vẫn tính longest
    expect(plan.freezeDatesToAdd).toEqual([]);
    expect(plan.state.freezesAvailable).toBe(1); // không đốt freeze vào streak đã chết
    expect(plan.state.totalUsed).toBe(2);
  });

  it('vắng 2 ngày có đủ 2 freeze → bắc cầu cả hai, frozen, túi về 0', () => {
    const played = runEnding('2026-10-25', 2);
    const plan = planFreezeSettlement(played, [], state({ freezesAvailable: 2, totalGranted: 2 }), TODAY);
    expect(plan.freezeDatesToAdd).toEqual(['2026-10-26', '2026-10-27']);
    expect(plan.status).toBe('frozen');
    expect(plan.streak.current).toBe(4);
    expect(plan.state.freezesAvailable).toBe(0);
    expect(plan.state.totalUsed).toBe(2);
  });

  it('ngày freeze ĐÃ GHI từ lần settle trước tính vào current + longest, status frozen khi neo là ngày freeze', () => {
    // Lịch sử: chơi 20–21, freeze giữ 22, chơi 23–24 → dãy hiệu
    // dụng 20–24 liền 5 ngày; hôm nay 25/10 chưa chơi... dùng
    // today = 2026-10-25: lastDay 24 = hôm qua → alive theo
    // ngày chơi; đổi today sang 26 với 24 là ngày cuối và 25
    // đã freeze: neo 25 thuộc F → frozen.
    const played = ['2026-10-20', '2026-10-21', '2026-10-23', '2026-10-24'];
    const frozen = ['2026-10-22', '2026-10-25'];
    const plan = planFreezeSettlement(played, frozen, state({ totalUsed: 2, totalGranted: 2 }), '2026-10-26');
    expect(plan.streak.longest).toBe(6); // 20–25 liền nhờ 2 ngày freeze
    expect(plan.streak.current).toBe(6);
    expect(plan.status).toBe('frozen');
    expect(plan.freezeDatesToAdd).toEqual([]); // không freeze thêm — 25 đã có
  });

  it('ngày freeze tính vào longest kể cả khi run hiện tại đã đứt', () => {
    const played = ['2026-10-20', '2026-10-21', '2026-10-23', '2026-10-24'];
    const frozen = ['2026-10-22'];
    const plan = planFreezeSettlement(played, frozen, state(), TODAY); // vắng 25–27, túi 0 → đứt
    expect(plan.status).toBe('broken');
    expect(plan.streak.current).toBe(0);
    expect(plan.streak.longest).toBe(5); // 20,21,[22 freeze],23,24
  });
});

describe('planFreezeSettlement — kiếm freeze ở mốc bội 7', () => {
  it('run chạm đúng 7 ngày → +1 freeze, mốc gốc tiến lên 7, runStartKey neo ngày đầu run', () => {
    const played = runEnding(TODAY, 7); // 22–28
    const plan = planFreezeSettlement(played, [], state(), TODAY);
    expect(plan.status).toBe('active');
    expect(plan.streak.current).toBe(7);
    expect(plan.state.freezesAvailable).toBe(1);
    expect(plan.state.totalGranted).toBe(1);
    expect(plan.state.lastGrantStreak).toBe(7);
    expect(plan.state.runStartKey).toBe('2026-10-22');
  });

  it('run 6 ngày chưa tới mốc → không cấp; run 8 ngày (đã chốt mốc 7) → không cấp trùng', () => {
    const six = planFreezeSettlement(runEnding(TODAY, 6), [], state(), TODAY);
    expect(six.state.freezesAvailable).toBe(0);
    expect(six.state.lastGrantStreak).toBe(0);

    const eight = planFreezeSettlement(
      runEnding(TODAY, 8),
      [],
      state({ freezesAvailable: 1, totalGranted: 1, runStartKey: daysAgo(TODAY, 7), lastGrantStreak: 7 }),
      TODAY,
    );
    expect(eight.streak.current).toBe(8);
    expect(eight.state.freezesAvailable).toBe(1); // mốc 14 chưa tới
    expect(eight.state.totalGranted).toBe(1);
    expect(eight.state.lastGrantStreak).toBe(7);
  });

  it('run chạm 14 ngày từ mốc gốc 7 → +1 freeze nữa', () => {
    const played = runEnding(TODAY, 14);
    const plan = planFreezeSettlement(
      played,
      [],
      state({ freezesAvailable: 1, totalGranted: 1, runStartKey: daysAgo(TODAY, 13), lastGrantStreak: 7 }),
      TODAY,
    );
    expect(plan.streak.current).toBe(14);
    expect(plan.state.freezesAvailable).toBe(2);
    expect(plan.state.totalGranted).toBe(2);
    expect(plan.state.lastGrantStreak).toBe(14);
  });

  it('túi đầy 2 khi qua mốc 7 → không cộng, nhưng mốc VẪN tính đã qua (mốc gốc tiến lên 7)', () => {
    const played = runEnding(TODAY, 7);
    const plan = planFreezeSettlement(
      played,
      [],
      state({ freezesAvailable: 2, totalGranted: 5, runStartKey: '2026-10-22', lastGrantStreak: 0 }),
      TODAY,
    );
    expect(plan.state.freezesAvailable).toBe(2);
    expect(plan.state.totalGranted).toBe(5); // không cộng thêm
    expect(plan.state.lastGrantStreak).toBe(7); // mốc 7 đã qua — không tích chờ

    // Hệ quả: cùng run (đã dùng bớt 1 freeze nên túi còn 1 chỗ)
    // chạm 14 mới cấp tiếp đúng 1 — mốc 7 không được "bù".
    const plan14 = planFreezeSettlement(
      runEnding(TODAY, 14),
      [],
      { ...plan.state, freezesAvailable: 1, runStartKey: daysAgo(TODAY, 13) },
      TODAY,
    );
    expect(plan14.state.totalGranted).toBe(6);
    expect(plan14.state.lastGrantStreak).toBe(14);
  });

  it('run MỚI đặt lại mốc gốc: run cũ từng qua mốc 7 không chặn run mới kiếm freeze ở mốc 7 của nó', () => {
    // State neo run cũ (bắt đầu 01/10, đã chốt mốc ở 7). Run mới
    // bắt đầu 22/10 và chạm 7 ngày hôm nay → phải được +1.
    const played = runEnding(TODAY, 7);
    const plan = planFreezeSettlement(
      played,
      [],
      state({ freezesAvailable: 0, totalGranted: 1, runStartKey: '2026-10-01', lastGrantStreak: 7 }),
      TODAY,
    );
    expect(plan.state.runStartKey).toBe('2026-10-22');
    expect(plan.state.freezesAvailable).toBe(1);
    expect(plan.state.totalGranted).toBe(2);
    expect(plan.state.lastGrantStreak).toBe(7);
  });

  it('run mới ngắn (3 ngày) → mốc gốc về 0 và runStartKey neo run mới, chưa cấp', () => {
    const plan = planFreezeSettlement(
      runEnding(TODAY, 3),
      [],
      state({ runStartKey: '2026-10-01', lastGrantStreak: 7 }),
      TODAY,
    );
    expect(plan.state.runStartKey).toBe(daysAgo(TODAY, 2));
    expect(plan.state.lastGrantStreak).toBe(0);
    expect(plan.state.freezesAvailable).toBe(0);
  });

  it('ngày freeze bắc cầu cũng đẩy run tới mốc 7 → cấp freeze ngay trong cùng lần settle', () => {
    // Chơi 22–27 (6 ngày), vắng... hôm nay 28 chưa chơi và 27 đã
    // chơi nên không có gap; thay bằng: chơi 21–26 (6 ngày),
    // vắng 27 được freeze giữ → run hiệu dụng 21–27 = 7 ngày.
    const played = runEnding('2026-10-26', 6);
    const plan = planFreezeSettlement(played, [], state({ freezesAvailable: 1, totalGranted: 0 }), TODAY);
    expect(plan.freezeDatesToAdd).toEqual(['2026-10-27']);
    expect(plan.streak.current).toBe(7);
    // Tiêu 1 (bắc cầu) rồi +1 (mốc 7) → túi trở lại 1, granted 1, used 1.
    expect(plan.state.freezesAvailable).toBe(1);
    expect(plan.state.totalGranted).toBe(1);
    expect(plan.state.totalUsed).toBe(1);
    expect(plan.status).toBe('frozen');
  });

  it('state vào dạng snake_case (dòng DB) được chuẩn hoá đúng', () => {
    const plan = planFreezeSettlement(
      runEnding('2026-10-26', 3),
      [],
      { freezes_available: 1, total_granted: 1, total_used: 0, run_start_key: '2026-10-24', last_grant_streak: 0 } as any,
      TODAY,
    );
    expect(plan.freezeDatesToAdd).toEqual(['2026-10-27']);
    expect(plan.state.freezesAvailable).toBe(0);
    expect(plan.state.totalUsed).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════
// settleDailyFreezes — DB giả có trạng thái (khuôn daily test)

interface FakeFreezeDb {
  played: Map<string, string[]>; // profileId → dateKeys
  stateRows: Map<string, FreezeState>;
  uses: Array<{ profile_id: string; date_key: string }>;
}

let db: FakeFreezeDb;

function makeFakeQuery(st: FakeFreezeDb) {
  return async (sqlRaw: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };

    if (/FROM word_chain_daily_freeze_state/i.test(sql)) {
      const row = st.stateRows.get(params[0]);
      return {
        rows: row
          ? [{
              freezes_available: row.freezesAvailable,
              total_granted: row.totalGranted,
              total_used: row.totalUsed,
              run_start_key: row.runStartKey,
              last_grant_streak: row.lastGrantStreak,
            }]
          : [],
      };
    }
    if (/INSERT INTO word_chain_daily_freeze_state/i.test(sql)) {
      st.stateRows.set(params[0], {
        freezesAvailable: params[1],
        totalGranted: params[2],
        totalUsed: params[3],
        runStartKey: params[4],
        lastGrantStreak: params[5],
      });
      return { rows: [] };
    }
    if (/SELECT DISTINCT date_key/i.test(sql)) {
      const dates = [...new Set(st.played.get(params[0]) ?? [])].sort();
      return { rows: dates.map(d => ({ date_key: d })) };
    }
    if (/FROM word_chain_daily_freeze_uses/i.test(sql)) {
      const dates = st.uses.filter(u => u.profile_id === params[0]).map(u => u.date_key).sort();
      return { rows: dates.map(d => ({ date_key: d })) };
    }
    if (/INSERT INTO word_chain_daily_freeze_uses/i.test(sql)) {
      if (!st.uses.some(u => u.profile_id === params[1] && u.date_key === params[2])) {
        st.uses.push({ profile_id: params[1], date_key: params[2] });
      }
      return { rows: [] };
    }
    throw new Error(`SQL không ngờ trong test freeze: ${sql.slice(0, 100)}`);
  };
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  db = { played: new Map(), stateRows: new Map(), uses: [] };
  const fakeQuery = makeFakeQuery(db);
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
});

describe('settleDailyFreezes — chốt sổ qua DB giả', () => {
  it('bắc cầu ngày vắng bằng freeze: ghi freeze_uses + upsert state, trả streak/status/freeze đúng', async () => {
    db.played.set('p1', runEnding('2026-10-26', 3));
    db.stateRows.set('p1', state({ freezesAvailable: 1, totalGranted: 1, runStartKey: '2026-10-24' }));

    const res = await settleDailyFreezes('p1', TODAY);
    expect(res.current).toBe(4);
    expect(res.longest).toBe(4);
    expect(res.playedToday).toBe(false);
    expect(res.status).toBe('frozen');
    expect(res.freeze).toEqual({ available: 0, totalGranted: 1, totalUsed: 1, lastUsedDateKey: '2026-10-27' });
    expect(db.uses).toEqual([{ profile_id: 'p1', date_key: '2026-10-27' }]);
    expect(db.stateRows.get('p1')!.freezesAvailable).toBe(0);
    expect(db.stateRows.get('p1')!.totalUsed).toBe(1);
  });

  it('idempotent: settle lần hai không freeze trùng, không trừ túi lần hai', async () => {
    db.played.set('p1', runEnding('2026-10-26', 3));
    db.stateRows.set('p1', state({ freezesAvailable: 1, totalGranted: 1, runStartKey: '2026-10-24' }));

    const first = await settleDailyFreezes('p1', TODAY);
    const second = await settleDailyFreezes('p1', TODAY);
    expect(second).toEqual(first);
    expect(db.uses).toHaveLength(1);
    expect(db.stateRows.get('p1')!.freezesAvailable).toBe(0);
    expect(db.stateRows.get('p1')!.totalUsed).toBe(1);
  });

  it('hồ sơ chưa chơi → new và KHÔNG sinh dòng state rỗng', async () => {
    const res = await settleDailyFreezes('p-new', TODAY);
    expect(res.status).toBe('new');
    expect(res.current).toBe(0);
    expect(res.freeze).toEqual({ available: 0, totalGranted: 0, totalUsed: 0, lastUsedDateKey: null });
    expect(db.stateRows.has('p-new')).toBe(false);
  });

  it('đạt mốc 7 qua settle → state được cấp 1 freeze và lưu lại', async () => {
    db.played.set('p1', runEnding(TODAY, 7));
    const res = await settleDailyFreezes('p1', TODAY);
    expect(res.status).toBe('active');
    expect(res.freeze.available).toBe(1);
    expect(res.freeze.totalGranted).toBe(1);
    expect(db.stateRows.get('p1')).toMatchObject({
      freezesAvailable: 1,
      totalGranted: 1,
      runStartKey: '2026-10-22',
      lastGrantStreak: 7,
    });
  });
});
