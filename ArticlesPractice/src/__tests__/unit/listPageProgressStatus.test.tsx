// @vitest-environment jsdom
/**
 * Test thẻ thư viện đọc tiến trình từ API (đợt tiến trình theo tài
 * khoản, 2026-10-26) — tái hiện ĐÚNG kịch bản lỗi user báo:
 * localStorage của trình duyệt đang xem TRỐNG (học trên thiết bị
 * khác) nhưng server có tiến trình → thẻ phải hiện đúng số câu đã
 * học thay vì "Đã học 0/37 câu (0%)" như bản cũ đọc localStorage.
 *
 * Khoá ở đây:
 *  1. Bài có progress {segmentIndex: 12} từ API, segment_count 37
 *     → thẻ hiện "Đang học · Đã học 12/37 câu (32%)".
 *  2. Bài có progress.completed = true → thẻ hiện "Đã hoàn thành".
 *  3. Bài không có progress → không hiện dòng tiến độ nào.
 *  4. Dù localStorage có bản ghi lạc (của trình duyệt khác/người
 *     khác), trạng thái vẫn theo API — không đọc localStorage nữa.
 *
 * B10 (2026-10-27) — trạng thái theo frontier đã gõ:
 *  5. progress ở frontier (0,0) → nhãn riêng "Đã mở · chưa gõ câu
 *     nào" (kind 'opened'), KHÔNG phải "Đang học · 0%"; khi lọc
 *     theo "Chưa học" (not_started) thì bài 'opened' vẫn thuộc
 *     nhóm được hiện.
 *  6. frontier (0, wordIndex > 0) → vẫn là in_progress "Đang học"
 *     dù segmentIndex = 0 (% tính theo segmentIndex như cũ: 0%).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import ListPage from '../../pages/ListPage';

const ARTICLES = [
  {
    id: 'art-dang-hoc',
    title: 'Bài đang học dở',
    createdAt: '2026-10-23T00:00:00.000Z',
    segmentCount: 37,
    durationSeconds: 101,
    difficulty: null,
    progress: { segmentIndex: 12, wordIndex: 0, completed: false },
  },
  {
    id: 'art-da-xong',
    title: 'Bài đã học xong',
    createdAt: '2026-10-22T00:00:00.000Z',
    segmentCount: 20,
    durationSeconds: 60,
    difficulty: null,
    progress: { segmentIndex: 20, wordIndex: 0, completed: true },
  },
  {
    id: 'art-da-mo',
    title: 'Bài đã mở chưa gõ',
    createdAt: '2026-10-20T00:00:00.000Z',
    segmentCount: 15,
    durationSeconds: 45,
    difficulty: null,
    progress: { segmentIndex: 0, wordIndex: 0, completed: false },
  },
  {
    id: 'art-cau-dau',
    title: 'Bài đang gõ câu đầu',
    createdAt: '2026-10-19T00:00:00.000Z',
    segmentCount: 12,
    durationSeconds: 40,
    difficulty: null,
    progress: { segmentIndex: 0, wordIndex: 3, completed: false },
  },
  {
    id: 'art-chua-hoc',
    title: 'Bài chưa học',
    createdAt: '2026-10-21T00:00:00.000Z',
    segmentCount: 10,
    durationSeconds: 30,
    difficulty: null,
    progress: null,
  },
];

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes('/api/practice/next-suggestion')) {
      return { ok: true, status: 200, json: async () => [] } as Response;
    }
    if (/\/api\/practice$/.test(url) || url.endsWith('/api/practice')) {
      return { ok: true, status: 200, json: async () => ARTICLES } as Response;
    }
    return { ok: false, status: 404, json: async () => ({}) } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

async function renderListPage() {
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(ListPage)));
  });
  // Chờ các effect fetch hoàn tất
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('ListPage — trạng thái học từ API (không còn đọc localStorage)', () => {
  it('localStorage trống nhưng API có tiến trình → thẻ hiện đúng 12/37 (32%)', async () => {
    await renderListPage();
    expect(container.textContent).toContain('Đã học 12/37 câu (32%)');
    expect(container.textContent).toContain('Đang học');
  });

  it('bài completed qua API → hiện "Đã hoàn thành"', async () => {
    await renderListPage();
    expect(container.textContent).toContain('Đã hoàn thành');
  });

  it('bài không có progress → không hiện dòng "Đã học"', async () => {
    await renderListPage();
    // Đúng HAI dòng tiến độ "Đã học a/b câu" trong các THẺ bài:
    // bài đang học dở (12/37) + bài đang gõ câu đầu (0/12). Bài
    // chưa học, bài đã mở (0,0) và bài đã xong không sinh dòng này.
    // Cập nhật Da-4 chặng 1 (7.3b): đếm phải giới hạn trong các
    // thẻ <article> — ContextRail mới thêm khối "Học tiếp" mang
    // dòng tiến độ của đúng bài frontier (12/37) ở ngoài lưới thẻ;
    // ý của test là về THẺ, không phải toàn trang.
    const cardsText = Array.from(container.querySelectorAll('article'))
      .map((el) => el.textContent ?? '')
      .join('\n');
    const matches = cardsText.match(/Đã học \d+\/\d+ câu/g) ?? [];
    expect(matches).toHaveLength(2);
  });

  it('B10: progress ở frontier (0,0) → nhãn "Đã mở · chưa gõ câu nào", không phải "Đang học · 0%"', async () => {
    await renderListPage();
    expect(container.textContent).toContain('Đã mở · chưa gõ câu nào');
    expect(container.textContent).not.toContain('Đã học 0/15 câu');
  });

  it('B10: frontier (0, wordIndex > 0) → vẫn in_progress "Đang học · Đã học 0/12 câu (0%)"', async () => {
    await renderListPage();
    expect(container.textContent).toContain('Đã học 0/12 câu (0%)');
  });

  it('B10: lọc "Chưa học" (not_started) gồm cả bài opened lẫn bài chưa học, loại bài đang học/đã xong', async () => {
    await renderListPage();
    const select = container.querySelector<HTMLSelectElement>('#library-status');
    expect(select).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        'value'
      )?.set;
      setter?.call(select, 'not_started');
      select!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // Cập nhật Da-4 chặng 1 (7.3b): khẳng định áp cho LƯỚI THẺ —
    // ContextRail là bề mặt ngữ cảnh bền vững ngoài lưới lọc, nó
    // vẫn hiện bài frontier ("Bài đang học dở") bất kể bộ lọc,
    // đúng thiết kế; bộ lọc chỉ điều khiển lưới thẻ.
    const cardsText = Array.from(container.querySelectorAll('article'))
      .map((el) => el.textContent ?? '')
      .join('\n');
    expect(cardsText).toContain('Bài đã mở chưa gõ');
    expect(cardsText).toContain('Bài chưa học');
    expect(cardsText).not.toContain('Bài đang học dở');
    expect(cardsText).not.toContain('Bài đã học xong');
  });

  it('bản ghi localStorage lạc không ảnh hưởng trạng thái theo API', async () => {
    // Trình duyệt này từng có bản ghi cũ cho bài chưa học (0 câu) —
    // bản cũ sẽ hiện "Đang học 0%"; bản mới phải phớt lờ nó.
    localStorage.setItem(
      'practice_progress_art-chua-hoc',
      JSON.stringify({ segmentIndex: 0, wordIndex: 0, timeSpent: 5, savedAt: new Date().toISOString() })
    );
    await renderListPage();
    expect(container.textContent).not.toContain('Đã học 0/10 câu');
    expect(container.textContent).toContain('Đã học 12/37 câu (32%)');
  });
});
