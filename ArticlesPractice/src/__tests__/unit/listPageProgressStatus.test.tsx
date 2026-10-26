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
    progress: { segmentIndex: 12, completed: false },
  },
  {
    id: 'art-da-xong',
    title: 'Bài đã học xong',
    createdAt: '2026-10-22T00:00:00.000Z',
    segmentCount: 20,
    durationSeconds: 60,
    difficulty: null,
    progress: { segmentIndex: 20, completed: true },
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
    // Chỉ đúng MỘT dòng tiến độ (của bài đang học) trong cả danh sách.
    const matches = container.textContent?.match(/Đã học \d+\/\d+ câu/g) ?? [];
    expect(matches).toHaveLength(1);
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
