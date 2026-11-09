/**
 * Test useVocabStore (TT-01 đợt 3): máy trạng thái stage của phiên
 * học, khôi phục học dở từ payload, hợp đồng nộp kết quả (identify
 * luôn wrongTimes=0), vòng làm lại và tự chốt phiên ở item cuối.
 * API được mock ở tầng service — store không tự fetch.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../services/vocab', () => {
  class VocabApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.name = 'VocabApiError';
      this.status = status;
      this.code = code;
    }
  }
  return {
    VocabApiError,
    getToday: vi.fn(),
    getStats: vi.fn(),
    getProgress: vi.fn(),
    getTags: vi.fn(),
    getVocabSettings: vi.fn(),
    updateVocabSettings: vi.fn(),
    createSession: vi.fn(),
    getSession: vi.fn(),
    submitItemResult: vi.fn(),
    completeSession: vi.fn(),
    abandonSession: vi.fn(),
  };
});

import * as vocabApi from '../../services/vocab';
import {
  useVocabStore,
  pickCurrentItem,
  sessionSummary,
} from '../../stores/useVocabStore';
import type { VocabSessionItem, VocabSessionPayload } from '../../services/vocab';

const api = vocabApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

function makeItem(overrides: Partial<VocabSessionItem> = {}): VocabSessionItem {
  return {
    id: 'item-1',
    word: 'simmer',
    kind: 'new',
    position: 0,
    stage: 'follow',
    stages: ['follow', 'listen', 'spell', 'identify'],
    status: 'in_progress',
    isRetry: false,
    wrongTimes: 0,
    durationMs: 0,
    grade: null,
    sentence: null,
    articleId: null,
    card: {
      word: 'simmer',
      phonetic: '/ˈsɪmə/',
      audioUrl: 'https://example.com/simmer.mp3',
      definitions: [{ pos: 'verb', meaning_en: 'cook gently', meaning_vi: 'ninh nhỏ lửa', example: null }],
      cefr_level: 'B2',
      family_root: null,
      forms: [],
      tags: [],
    },
    ...overrides,
  };
}

function makePayload(items: VocabSessionItem[]): VocabSessionPayload {
  return {
    session: {
      id: 'session-1',
      studyDate: '2026-10-24',
      status: 'in_progress',
      newQuota: 15,
      reviewQuota: 30,
      totalItems: items.length,
      currentPosition: 0,
    },
    items,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useVocabStore.setState({
    today: null,
    settings: null,
    stats: null,
    session: null,
    items: [],
    stageWrong: 0,
    stageStartedAt: null,
    stageEndedAt: null,
    feedback: null,
    submitting: false,
    loading: false,
    error: null,
  });
});

describe('pickCurrentItem', () => {
  it('ưu tiên item in_progress theo position, kể cả khi mảng chưa sắp', () => {
    const items = [
      makeItem({ id: 'b', position: 1, status: 'pending' }),
      makeItem({ id: 'a', position: 0, status: 'done' }),
      makeItem({ id: 'c', position: 2, status: 'in_progress', stage: 'spell' }),
    ];
    expect(pickCurrentItem(items)?.id).toBe('c');
  });

  it('không còn item mở → null', () => {
    expect(pickCurrentItem([makeItem({ status: 'done' })])).toBeNull();
    expect(pickCurrentItem([])).toBeNull();
  });
});

describe('khôi phục học dở từ payload', () => {
  it('giữ nguyên item/stage/wrongTimes của item đang dở', () => {
    const payload = makePayload([
      makeItem({ id: 'i1', position: 0, status: 'done', stage: 'identify', wrongTimes: 1, grade: 3 }),
      makeItem({ id: 'i2', position: 1, status: 'in_progress', stage: 'spell', wrongTimes: 2 }),
      makeItem({ id: 'i3', position: 2, status: 'pending', stage: 'follow' }),
    ]);

    useVocabStore.getState().applySessionPayload(payload);

    const current = pickCurrentItem(useVocabStore.getState().items);
    expect(current?.id).toBe('i2');
    expect(current?.stage).toBe('spell');
    expect(current?.wrongTimes).toBe(2);
  });
});

describe('submitStage — máy trạng thái stage', () => {
  it('stage gõ: gửi đúng số sai đã đếm qua noteWrongKey, xong thì chuyển stage + reset bộ đếm', async () => {
    useVocabStore.getState().applySessionPayload(makePayload([makeItem()]));
    useVocabStore.getState().noteWrongKey();
    useVocabStore.getState().noteWrongKey();
    useVocabStore.getState().noteWrongKey();

    api.submitItemResult.mockResolvedValue({
      item: { id: 'item-1', word: 'simmer', status: 'in_progress', stage: 'listen', wrongTimes: 0 },
      session: { doneItems: 0, totalItems: 1, currentPosition: 0, status: 'in_progress' },
      nextItemId: 'item-1',
    });

    const res = await useVocabStore.getState().submitStage();

    expect(res).not.toBeNull();
    const [, , body] = api.submitItemResult.mock.calls[0];
    expect(body.stage).toBe('follow');
    expect(body.wrongTimes).toBe(3);
    expect(body.selfRating).toBeNull();
    expect(typeof body.durationMs).toBe('number');

    const state = useVocabStore.getState();
    expect(state.items[0].stage).toBe('listen');
    expect(state.items[0].status).toBe('in_progress');
    expect(state.stageWrong).toBe(0);
    expect(state.feedback).toBeNull();
  });

  it('treo stage quá 30 phút: durationMs gửi đi được kẹp về trần 1800000', async () => {
    useVocabStore.getState().applySessionPayload(makePayload([makeItem()]));
    // Giả lập người học treo phiên hơn 30 phút mới nộp kết quả:
    useVocabStore.setState({ stageStartedAt: Date.now() - 2 * 3600000 });

    api.submitItemResult.mockResolvedValue({
      item: { id: 'item-1', word: 'simmer', status: 'in_progress', stage: 'listen', wrongTimes: 0 },
      session: { doneItems: 0, totalItems: 1, currentPosition: 0, status: 'in_progress' },
      nextItemId: 'item-1',
    });

    await useVocabStore.getState().submitStage();

    const [, , body] = api.submitItemResult.mock.calls[0];
    expect(body.durationMs).toBe(1800000);
  });

  it('identify: LUÔN gửi wrongTimes=0 kèm selfRating dù bộ đếm có rác; feedback lấy từ grade server trả', async () => {
    useVocabStore.getState().applySessionPayload(
      makePayload([makeItem({ stage: 'identify', wrongTimes: 2 })])
    );
    // Bộ đếm phím không được dùng ở identify:
    useVocabStore.getState().noteWrongKey();

    api.submitItemResult.mockResolvedValue({
      item: {
        id: 'item-1', word: 'simmer', status: 'done', stage: 'identify', wrongTimes: 3,
        grade: 1, gradeLabel: 'Again', nextDueAt: '2026-10-25T00:00:00.000Z',
      },
      session: { doneItems: 1, totalItems: 1, currentPosition: 1, status: 'in_progress' },
      nextItemId: null,
    });
    api.completeSession.mockResolvedValue(
      makePayload([makeItem({ status: 'done', stage: 'identify', wrongTimes: 3, grade: 1 })])
    );
    // complete() đọc session từ payload trả về — mô phỏng payload completed:
    api.completeSession.mockResolvedValue({
      session: { ...makePayload([]).session, status: 'completed' },
      items: [makeItem({ status: 'done', stage: 'identify', wrongTimes: 3, grade: 1 })],
    });

    await useVocabStore.getState().submitStage({ selfRating: 'dontknow' });

    const [, , body] = api.submitItemResult.mock.calls[0];
    expect(body).toMatchObject({ stage: 'identify', wrongTimes: 0, selfRating: 'dontknow' });

    const state = useVocabStore.getState();
    expect(state.feedback).toEqual({
      itemId: 'item-1',
      word: 'simmer',
      grade: 1,
      gradeLabel: 'Again',
      nextDueAt: '2026-10-25T00:00:00.000Z',
      filteredWrong: 3,
      mastered: false,
    });
    // Item cuối + nextItemId null → tự chốt phiên
    expect(api.completeSession).toHaveBeenCalledTimes(1);
    expect(state.session?.status).toBe('completed');
  });

  it('mở vòng làm lại: đồng bộ lại items từ server để nhận cờ isRetry', async () => {
    const item1 = makeItem({ id: 'i1', position: 0, stage: 'identify' });
    const item2 = makeItem({ id: 'i2', position: 1, status: 'pending', stage: 'follow', word: 'cancel' });
    useVocabStore.getState().applySessionPayload(makePayload([item1, item2]));

    api.submitItemResult.mockResolvedValue({
      item: { id: 'i1', word: 'simmer', status: 'done', stage: 'identify', wrongTimes: 2, grade: 2, gradeLabel: 'Hard', nextDueAt: '2026-10-25T00:00:00.000Z' },
      session: { doneItems: 1, totalItems: 2, currentPosition: 1, status: 'in_progress' },
      nextItemId: 'i2',
      retryItems: ['i1'],
    });
    api.getSession.mockResolvedValue(
      makePayload([
        makeItem({ id: 'i1', position: 0, status: 'pending', stage: 'follow', isRetry: true, wrongTimes: 2, grade: 2 }),
        item2,
      ])
    );

    await useVocabStore.getState().submitStage({ selfRating: 'know' });

    expect(api.getSession).toHaveBeenCalledWith('session-1');
    const state = useVocabStore.getState();
    const retryItem = state.items.find((i) => i.id === 'i1');
    expect(retryItem?.isRetry).toBe(true);
    expect(retryItem?.status).toBe('pending');
    // Item hiện tại vẫn là i2 (position nhỏ nhất đang mở sau i1? — i1 retry
    // đứng position 0 nhưng status pending; pickCurrentItem ưu tiên
    // in_progress i2 nếu có, ở đây i2 pending nên i1 được chọn theo position)
    expect(state.session?.status).toBe('in_progress');
  });

  it('lỗi API khi nộp → giữ nguyên item, đặt error, không ném ra ngoài', async () => {
    useVocabStore.getState().applySessionPayload(makePayload([makeItem()]));
    api.submitItemResult.mockRejectedValue(new Error('mất mạng'));

    const res = await useVocabStore.getState().submitStage();

    expect(res).toBeNull();
    const state = useVocabStore.getState();
    expect(state.error).toBe('mất mạng');
    expect(state.items[0].status).toBe('in_progress');
    expect(state.submitting).toBe(false);
  });
});

describe('finishStage — nhịp dừng sau khi gõ xong (ADVANCE-PAUSE)', () => {
  it('durationMs ĐÓNG BĂNG tại mốc finishStage: treo 10 phút chờ bấm tay rồi nộp vẫn chỉ tính tới lúc gõ xong', async () => {
    vi.useFakeTimers();
    try {
      const base = new Date('2026-11-09T08:00:00.000Z').getTime();
      vi.setSystemTime(base);
      useVocabStore.getState().applySessionPayload(makePayload([makeItem()]));

      // Gõ trong 3 giây rồi xong bước:
      vi.advanceTimersByTime(3000);
      useVocabStore.getState().finishStage();
      expect(useVocabStore.getState().stageEndedAt).toBe(base + 3000);

      // Treo thêm 10 phút (chế độ bấm tay chờ người học quay lại):
      vi.advanceTimersByTime(10 * 60 * 1000);

      api.submitItemResult.mockResolvedValue({
        item: { id: 'item-1', word: 'simmer', status: 'in_progress', stage: 'listen', wrongTimes: 0 },
        session: { doneItems: 0, totalItems: 1, currentPosition: 0, status: 'in_progress' },
        nextItemId: 'item-1',
      });
      await useVocabStore.getState().submitStage();

      const [, , body] = api.submitItemResult.mock.calls[0];
      expect(body.durationMs).toBe(3000);
      // Nộp xong thì mốc đóng băng được reset cho stage kế tiếp.
      expect(useVocabStore.getState().stageEndedAt).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('phím gõ sai SAU khi finishStage không còn tăng bộ đếm (và wrongTimes nộp đi là số đếm trước khi xong)', async () => {
    useVocabStore.getState().applySessionPayload(makePayload([makeItem()]));
    useVocabStore.getState().noteWrongKey();
    useVocabStore.getState().noteWrongKey();
    useVocabStore.getState().finishStage();
    useVocabStore.getState().noteWrongKey();
    useVocabStore.getState().noteWrongKey();
    expect(useVocabStore.getState().stageWrong).toBe(2);

    api.submitItemResult.mockResolvedValue({
      item: { id: 'item-1', word: 'simmer', status: 'in_progress', stage: 'listen', wrongTimes: 2 },
      session: { doneItems: 0, totalItems: 1, currentPosition: 0, status: 'in_progress' },
      nextItemId: 'item-1',
    });
    await useVocabStore.getState().submitStage();
    const [, , body] = api.submitItemResult.mock.calls[0];
    expect(body.wrongTimes).toBe(2);
  });

  it('finishStage idempotent: gọi hai lần, mốc đóng băng giữ lần đầu', () => {
    vi.useFakeTimers();
    try {
      const base = new Date('2026-11-09T08:00:00.000Z').getTime();
      vi.setSystemTime(base);
      useVocabStore.getState().applySessionPayload(makePayload([makeItem()]));
      vi.advanceTimersByTime(1000);
      useVocabStore.getState().finishStage();
      vi.advanceTimersByTime(5000);
      useVocabStore.getState().finishStage();
      expect(useVocabStore.getState().stageEndedAt).toBe(base + 1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('finishStage KHÔNG tác dụng với stage identify (vốn nộp bằng nút tự đánh giá)', () => {
    useVocabStore.getState().applySessionPayload(
      makePayload([makeItem({ stage: 'identify' })])
    );
    useVocabStore.getState().finishStage();
    expect(useVocabStore.getState().stageEndedAt).toBeNull();
  });

  it('finishStage khi không có phiên/item thì không làm gì', () => {
    useVocabStore.getState().finishStage();
    expect(useVocabStore.getState().stageEndedAt).toBeNull();
  });
});

describe('sessionSummary', () => {
  it('đếm theo kind, tổng sai chỉ từ item đã chốt, tìm từ sai nhất', () => {
    const items = [
      makeItem({ id: 'a', kind: 'new', status: 'done', wrongTimes: 2, durationMs: 5000 }),
      makeItem({ id: 'b', kind: 'review', status: 'done', wrongTimes: 5, durationMs: 7000, word: 'govern' }),
      makeItem({ id: 'c', kind: 'lookup', status: 'skipped', wrongTimes: 0, durationMs: 1000 }),
      makeItem({ id: 'd', kind: 'new', status: 'pending', wrongTimes: 0 }),
    ];
    const summary = sessionSummary(items);
    expect(summary).toMatchObject({
      totalItems: 4,
      doneItems: 3,
      newCount: 2,
      reviewCount: 1,
      lookupCount: 1,
      totalWrong: 7,
      totalDurationMs: 13000,
    });
    expect(summary.worstWord).toEqual({ word: 'govern', wrongTimes: 5 });
  });
});
