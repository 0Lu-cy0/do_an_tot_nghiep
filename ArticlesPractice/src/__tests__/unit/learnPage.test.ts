// @vitest-environment jsdom
/**
 * Test LearnPage (TT-01 đợt 3) — các trạng thái của thẻ "Hôm nay" từ
 * GET /today: có phiên đang mở (Học tiếp đúng vị trí), chưa có phiên
 * (số ôn đến hạn + ghi chú từ vừa tra chờ + Bắt đầu), đã hoàn thành
 * (phiên phụ); khối thói quen học từ GET /stats. Đợt 4 thêm: khối
 * bản đồ tiến độ từ GET /progress (thanh theo cấp, cấp rỗng không
 * vỡ) và khối chọn nguồn không còn chip C2. API vocab được mock
 * ở tầng service; điều hướng kiểm bằng route giả của trang phiên.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
import LearnPage from '../../pages/LearnPage';
import { useVocabStore } from '../../stores/useVocabStore';

const api = vocabApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

const SETTINGS = {
  newPerDay: 15,
  reviewRatio: 2,
  easyMaxWrong: 0,
  goodMaxWrong: 3,
  hardMaxWrong: 6,
  cefrLevels: ['A1', 'A2', 'B1', 'B2', 'C1'],
};

const PROGRESS = {
  levels: [
    { level: 'A1', total: 1077, seen: 100, learning: 80, mastered: 20, due: 3 },
    { level: 'A2', total: 1243, seen: 40, learning: 35, mastered: 5, due: 0 },
    { level: 'B1', total: 2166, seen: 0, learning: 0, mastered: 0, due: 0 },
    { level: 'B2', total: 0, seen: 0, learning: 0, mastered: 0, due: 0 },
    { level: 'C1', total: 906, seen: 2, learning: 2, mastered: 0, due: 1 },
  ],
  totals: { seen: 142, mastered: 25, dueToday: 4 },
  weekActivity: [
    { date: '2026-10-18', itemsDone: 0, sessions: 0 },
    { date: '2026-10-19', itemsDone: 12, sessions: 1 },
    { date: '2026-10-20', itemsDone: 0, sessions: 0 },
    { date: '2026-10-21', itemsDone: 30, sessions: 2 },
    { date: '2026-10-22', itemsDone: 5, sessions: 1 },
    { date: '2026-10-23', itemsDone: 0, sessions: 0 },
    { date: '2026-10-24', itemsDone: 15, sessions: 1 },
  ],
};

const TAGS_RESPONSE = {
  tags: [
    { key: 'cambridge', label: 'Cambridge', description: 'Từ vựng kỳ thi Cambridge PET (B1) và FCE (B2)', wordCount: 2521 },
    { key: 'business', label: 'Thương mại', description: 'Từ vựng kỳ thi Cambridge Business Preliminary (B1)', wordCount: 2145 },
    { key: 'academic', label: 'Học thuật', description: 'Từ vựng học thuật OPAL (Oxford Academic Word List)', wordCount: 1230 },
    { key: 'ielts', label: 'IELTS', description: 'Họ từ học thuật AWL (Coxhead, 2000) — nền tảng từ vựng IELTS Academic', wordCount: 524 },
  ],
};

let container: HTMLDivElement;
let root: Root;

async function renderLearn() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: ['/learn'] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/learn', element: createElement(LearnPage) }),
          createElement(Route, {
            path: '/learn/session/:sessionId',
            element: createElement('div', null, 'TRANG PHIÊN HỌC'),
          })
        )
      )
    );
  });
  // Xả các promise load today/settings/stats của store
  await act(async () => {});
  return container;
}

function findButton(text: string): HTMLButtonElement {
  const btn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(text)
  );
  if (!btn) throw new Error(`Không thấy nút "${text}" trong: ${container.textContent}`);
  return btn as HTMLButtonElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  useVocabStore.setState({
    today: null,
    settings: null,
    stats: null,
    progress: null,
    tagCatalog: null,
    tagCatalogStatus: 'idle',
    selectedTags: [],
    session: null,
    items: [],
    stageWrong: 0,
    stageStartedAt: null,
    feedback: null,
    submitting: false,
    loading: false,
    error: null,
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => [] }))
  );
  api.getVocabSettings.mockResolvedValue(SETTINGS);
  api.getTags.mockResolvedValue(TAGS_RESPONSE);
  api.getProgress.mockResolvedValue(PROGRESS);
  api.getStats.mockResolvedValue({
    todayMs: 300000,
    totalMs: 3600000,
    totalDays: 4,
    week: [
      { date: '2026-10-18', ms: 0 },
      { date: '2026-10-19', ms: 600000 },
      { date: '2026-10-20', ms: 0 },
      { date: '2026-10-21', ms: 900000 },
      { date: '2026-10-22', ms: 300000 },
      { date: '2026-10-23', ms: 1500000 },
      { date: '2026-10-24', ms: 300000 },
    ],
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  vi.unstubAllGlobals();
});

describe('LearnPage — thẻ Hôm nay', () => {
  it('có phiên đang mở → hiện tiến độ + nút Học tiếp đúng vị trí, bấm là sang trang phiên', async () => {
    api.getToday.mockResolvedValue({
      date: '2026-10-24',
      openSession: { id: 'sess-9', status: 'in_progress', doneItems: 6, totalItems: 18, currentPosition: 6 },
      dueCount: 2,
      lookupPending: 0,
      todaySession: null,
      counts: { learning: 40, mastered: 3, saved: 5, wrong: 7 },
    });

    await renderLearn();

    expect(container.textContent).toContain('đã xong 6/18 từ');
    const btn = findButton('Học tiếp tại từ số 7');
    await act(async () => {
      btn.click();
    });
    expect(container.textContent).toContain('TRANG PHIÊN HỌC');
  });

  it('chưa có phiên → hiện số ôn đến hạn, ghi chú từ vừa tra đang chờ, Bắt đầu tạo phiên kèm sources', async () => {
    api.getToday.mockResolvedValue({
      date: '2026-10-24',
      openSession: null,
      dueCount: 5,
      lookupPending: 3,
      todaySession: null,
      counts: { learning: 40, mastered: 3, saved: 5, wrong: 7 },
    });
    api.createSession.mockResolvedValue({
      session: { id: 'sess-new', studyDate: '2026-10-24', status: 'in_progress', newQuota: 15, reviewQuota: 30, totalItems: 15, currentPosition: 0 },
      items: [],
    });

    await renderLearn();

    expect(container.textContent).toContain('Có 3 từ bạn vừa tra đang chờ trong phiên');
    // LEARN-LAYOUT: số ôn đến hạn nay là ô chỉ số "Đến hạn ôn
    // hôm nay" trong thẻ hero đã gộp (thẻ "Đến hạn ôn" riêng đã
    // bị xoá) — khẳng định nhãn mới + đúng giá trị dueCount = 5.
    expect(container.textContent).toContain('Đến hạn ôn hôm nay');
    expect(container.textContent).toContain('5 từ');

    const btn = findButton('Bắt đầu phiên học');
    await act(async () => {
      btn.click();
    });

    expect(api.createSession).toHaveBeenCalledTimes(1);
    const [sources] = api.createSession.mock.calls[0];
    expect(sources).toMatchObject({ includeLookup: true });
    expect(sources.cefrLevels).toEqual(['A1', 'A2', 'B1', 'B2', 'C1']);
    expect(container.textContent).toContain('TRANG PHIÊN HỌC');
  });

  it('đã hoàn thành phiên hôm nay → mời học thêm phiên phụ', async () => {
    api.getToday.mockResolvedValue({
      date: '2026-10-24',
      openSession: null,
      dueCount: 0,
      lookupPending: 0,
      todaySession: { id: 'sess-done', status: 'completed' },
      counts: { learning: 40, mastered: 3, saved: 5, wrong: 7 },
    });

    await renderLearn();

    expect(container.textContent).toContain('Bạn đã hoàn thành phiên hôm nay');
    expect(findButton('Học thêm phiên phụ')).toBeTruthy();
  });

  it('khối thói quen học hiện số ngày + tổng thời gian từ /stats', async () => {
    api.getToday.mockResolvedValue({
      date: '2026-10-24',
      openSession: null,
      dueCount: 0,
      lookupPending: 0,
      todaySession: null,
      counts: { learning: 0, mastered: 0, saved: 0, wrong: 0 },
    });

    await renderLearn();

    // LEARN-LAYOUT: Thói quen học nay nằm trong panel "Tiến độ &
    // thói quen" — mở đúng toggle trước khi khẳng định nội dung.
    const progressToggle = [...container.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-controls') === 'learn-panel-progress'
    );
    expect(progressToggle).toBeTruthy();
    await act(async () => {
      progressToggle!.click();
    });
    expect(
      container.querySelector('#learn-panel-progress')?.classList.contains('hidden')
    ).toBe(false);

    expect(container.textContent).toContain('4 ngày');
    expect(container.textContent).toContain('1 giờ');
    expect(container.textContent).toContain('5 phút');
  });
});

describe('LearnPage — bản đồ tiến độ (đợt 4)', () => {
  beforeEach(() => {
    api.getToday.mockResolvedValue({
      date: '2026-10-24',
      openSession: null,
      dueCount: 4,
      lookupPending: 0,
      todaySession: null,
      counts: { learning: 117, mastered: 25, saved: 0, wrong: 9 },
    });
  });

  it('hiện thanh theo cấp với đã gặp/đã thuộc + totals từ /progress', async () => {
    await renderLearn();

    // LEARN-LAYOUT: Bản đồ tiến độ nay nằm trong panel "Tiến độ
    // & thói quen" — mở đúng toggle trước khi khẳng định.
    const progressToggle = [...container.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-controls') === 'learn-panel-progress'
    );
    expect(progressToggle).toBeTruthy();
    await act(async () => {
      progressToggle!.click();
    });
    expect(
      container.querySelector('#learn-panel-progress')?.classList.contains('hidden')
    ).toBe(false);

    expect(container.textContent).toContain('Bản đồ tiến độ');
    // Totals
    expect(container.textContent).toContain('142 từ');
    expect(container.textContent).toContain('25 từ');
    expect(container.textContent).toContain('4 từ');
    // Hàng cấp A1: đã gặp 100/1077, đã thuộc 20, đến hạn 3
    expect(container.textContent).toContain('Đã gặp 100/1077 · Đã thuộc 20 · Đến hạn 3');
    const barA1 = container.querySelector('[role="progressbar"][aria-label^="Cấp A1"]');
    expect(barA1).toBeTruthy();
    expect(barA1?.getAttribute('aria-valuenow')).toBe('100');
    expect(barA1?.getAttribute('aria-valuemax')).toBe('1077');
    const fills = barA1?.querySelectorAll('div');
    expect((fills?.[0] as HTMLElement)?.style.width).toBe(`${(100 / 1077) * 100}%`);
    expect((fills?.[1] as HTMLElement)?.style.width).toBe(`${(20 / 1077) * 100}%`);
    // Hoạt động tuần có trong aria-label của biểu đồ
    const chart = container.querySelector('[role="img"][aria-label^="Số từ học xong"]');
    expect(chart?.getAttribute('aria-label')).toContain('30 từ trong 2 phiên');
  });

  it('cấp rỗng (total = 0) render không vỡ, không NaN', async () => {
    await renderLearn();

    // LEARN-LAYOUT: mở panel "Tiến độ & thói quen" trước (như
    // test totals phía trên) — các thanh cấp nằm trong panel đó.
    const progressToggle = [...container.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-controls') === 'learn-panel-progress'
    );
    await act(async () => {
      progressToggle!.click();
    });

    const barB2 = container.querySelector('[role="progressbar"][aria-label^="Cấp B2"]');
    expect(barB2).toBeTruthy();
    expect(barB2?.getAttribute('aria-valuemax')).toBe('0');
    const fills = barB2?.querySelectorAll('div');
    expect((fills?.[0] as HTMLElement)?.style.width).toBe('0%');
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).toContain('Đã gặp 0/0 · Đã thuộc 0');
  });

  it('khối chọn nguồn KHÔNG còn chip C2 và sources gửi đi không chứa C2 dù settings có', async () => {
    api.getVocabSettings.mockResolvedValue({ ...SETTINGS, cefrLevels: ['A1', 'C2'] });
    api.createSession.mockResolvedValue({
      session: { id: 'sess-noc2', studyDate: '2026-10-24', status: 'in_progress', newQuota: 15, reviewQuota: 30, totalItems: 15, currentPosition: 0 },
      items: [],
    });

    await renderLearn();

    // LEARN-LAYOUT: khối chọn nguồn nằm trong panel sources —
    // fixture này chưa có phiên nên panel TỰ MỞ mặc định theo
    // logic tự mở một lần; khoá trạng thái đó trước khi soi chip.
    expect(
      container.querySelector('#learn-panel-sources')?.classList.contains('hidden')
    ).toBe(false);

    const group = container.querySelector('[role="group"][aria-label="Chọn cấp CEFR"]');
    expect(group).toBeTruthy();
    const chipTexts = [...(group?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
    expect(chipTexts).toEqual(['A1', 'A2', 'B1', 'B2', 'C1']);

    const btn = findButton('Bắt đầu phiên học');
    await act(async () => {
      btn.click();
    });
    const [sources] = api.createSession.mock.calls[0];
    expect(sources.cefrLevels).toEqual(['A1']);
  });

  it('/progress lỗi → khối tiến độ hiện trạng thái trống, trang vẫn dùng được', async () => {
    api.getProgress.mockRejectedValue(new Error('mạng hỏng'));

    await renderLearn();

    expect(container.textContent).toContain('Chưa có dữ liệu tiến độ.');
    // LEARN-LAYOUT: ô chỉ số đến hạn của hero đã gộp vẫn hiện
    // dù /progress lỗi (trước đây khẳng định chữ của thẻ riêng).
    expect(container.textContent).toContain('Đến hạn ôn hôm nay');
  });
});

describe('LearnPage — lớp thẻ kỳ thi (nguồn theo thẻ)', () => {
  beforeEach(() => {
    api.getToday.mockResolvedValue({
      date: '2026-10-24',
      openSession: null,
      dueCount: 5,
      lookupPending: 0,
      todaySession: null,
      counts: { learning: 40, mastered: 3, saved: 5, wrong: 7 },
    });
  });

  it('hiện khối thẻ với đủ 4 chip kèm nhãn + số từ từ /tags', async () => {
    await renderLearn();

    // LEARN-LAYOUT: khối thẻ nằm trong panel sources — fixture
    // chưa có phiên nên panel TỰ MỞ mặc định (khoá trạng thái).
    expect(
      container.querySelector('#learn-panel-sources')?.classList.contains('hidden')
    ).toBe(false);

    expect(container.textContent).toContain('Theo kỳ thi & chủ đề');
    const group = container.querySelector('[role="group"][aria-label="Chọn thẻ kỳ thi và chủ đề"]');
    expect(group).toBeTruthy();
    const chips = [...(group?.querySelectorAll('button') ?? [])];
    expect(chips).toHaveLength(4);
    expect(chips[0].textContent).toContain('Cambridge');
    expect(chips[0].textContent).toContain(`${(2521).toLocaleString('vi-VN')} từ`);
    expect(chips[1].textContent).toContain('Thương mại');
    expect(chips[2].textContent).toContain('Học thuật');
    expect(chips[3].textContent).toContain('IELTS');
    expect(chips.every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true);
  });

  it('chọn thẻ → tạo phiên gửi sources.tags đúng các khoá đã chọn, bỏ chọn thì mất khỏi payload', async () => {
    api.createSession.mockResolvedValue({
      session: { id: 'sess-tags', studyDate: '2026-10-24', status: 'in_progress', newQuota: 15, reviewQuota: 30, totalItems: 15, currentPosition: 0 },
      items: [],
    });

    await renderLearn();

    const ieltsChip = findButton('IELTS');
    const businessChip = findButton('Thương mại');
    await act(async () => {
      ieltsChip.click();
    });
    await act(async () => {
      businessChip.click();
    });
    expect(ieltsChip.getAttribute('aria-pressed')).toBe('true');
    expect(useVocabStore.getState().selectedTags).toEqual(['ielts', 'business']);

    // Bỏ chọn IELTS → chỉ còn business
    await act(async () => {
      ieltsChip.click();
    });
    expect(useVocabStore.getState().selectedTags).toEqual(['business']);

    const btn = findButton('Bắt đầu phiên học');
    await act(async () => {
      btn.click();
    });

    expect(api.createSession).toHaveBeenCalledTimes(1);
    const [sources] = api.createSession.mock.calls[0];
    expect(sources).toMatchObject({ includeLookup: true, tags: ['business'] });
    expect(container.textContent).toContain('TRANG PHIÊN HỌC');
  });

  it('không chọn thẻ nào → payload tạo phiên KHÔNG có trường tags', async () => {
    api.createSession.mockResolvedValue({
      session: { id: 'sess-notags', studyDate: '2026-10-24', status: 'in_progress', newQuota: 15, reviewQuota: 30, totalItems: 15, currentPosition: 0 },
      items: [],
    });

    await renderLearn();

    const btn = findButton('Bắt đầu phiên học');
    await act(async () => {
      btn.click();
    });

    const [sources] = api.createSession.mock.calls[0];
    expect(sources).not.toHaveProperty('tags');
  });

  it('/tags lỗi → ẩn hẳn khối thẻ, các nguồn cũ vẫn hoạt động', async () => {
    api.getTags.mockRejectedValue(new Error('mạng hỏng'));
    api.createSession.mockResolvedValue({
      session: { id: 'sess-fallback', studyDate: '2026-10-24', status: 'in_progress', newQuota: 15, reviewQuota: 30, totalItems: 15, currentPosition: 0 },
      items: [],
    });

    await renderLearn();

    expect(container.textContent).not.toContain('Theo kỳ thi & chủ đề');
    expect(
      container.querySelector('[role="group"][aria-label="Chọn thẻ kỳ thi và chủ đề"]')
    ).toBeNull();
    // Nguồn CEFR vẫn còn và tạo phiên được, không kèm tags
    expect(
      container.querySelector('[role="group"][aria-label="Chọn cấp CEFR"]')
    ).toBeTruthy();
    const btn = findButton('Bắt đầu phiên học');
    await act(async () => {
      btn.click();
    });
    const [sources] = api.createSession.mock.calls[0];
    expect(sources).not.toHaveProperty('tags');
    expect(container.textContent).toContain('TRANG PHIÊN HỌC');
  });
});
