// @vitest-environment jsdom
/**
 * GĐ6 (sửa 1) — bộ chọn trình độ ở banner ước lượng của ListPage
 * phải đủ 6 nút A1–C2, không thiếu C2.
 *
 * Khác các danh sách A1–C1 còn lại trong app (cấp CỦA TỪ — dataset
 * không có từ C2, cố tình giữ nguyên): đây là cấp CỦA NGƯỜI HỌC,
 * backend đã chấp nhận C2 (articleDifficulty.ts CEFR_ORDER,
 * vocab.ts validation currentLevel ∈ A1..C2), nên nút C2 phải tồn
 * tại và gửi đúng PUT currentLevel 'C2'.
 *
 * Mẫu render/mock theo difficultyBadges.test.tsx (mục ListPage):
 * fetch giả cho /api/practice + /api/practice/next-suggestion với
 * difficulty levelSource 'derived' để banner ước lượng hiện ra.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import ListPage from '../../pages/ListPage';
import type { ArticleDifficultyInfo } from '../../types';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe('ListPage GĐ6 — bộ chọn trình độ đủ A1–C2', () => {
  const fitDifficulty: ArticleDifficultyInfo = {
    level: 'B1',
    speechWpm: 132,
    outsideRate: 0.1,
    suggestedShare: 0.05,
    standardCoverage: 0.8,
    lowConfidence: false,
    verdict: 'fit',
    effectiveLevel: 'B1',
    levelSource: 'derived',
  };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/practice') {
        return {
          ok: true,
          json: async () => [
            {
              id: 'a1',
              title: 'Bài podcast mẫu',
              created_at: '2026-10-20T00:00:00.000Z',
              segment_count: 10,
              duration_seconds: 65,
              difficulty: fitDifficulty,
            },
          ],
        };
      }
      if (url === '/api/practice/next-suggestion') {
        return {
          ok: true,
          json: async () => ({
            suggestions: [{ articleId: 'a1', title: 'Bài podcast mẫu', difficulty: fitDifficulty }],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  async function renderListAndOpenPicker() {
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(ListPage)));
    });
    await act(async () => {});
    await act(async () => {});
    expect(container.querySelector('article')).not.toBeNull();
    expect(container.textContent).toContain('đang được ước lượng là');

    const openBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Chọn trình độ của bạn'
    );
    expect(openBtn).toBeTruthy();
    await act(async () => {
      openBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  }

  it('bộ chọn inline hiện đủ 6 nút A1, A2, B1, B2, C1, C2 theo đúng thứ tự', async () => {
    await renderListAndOpenPicker();
    const group = Array.from(container.querySelectorAll('div')).find(
      (d) => d.getAttribute('role') === 'group' && d.getAttribute('aria-label') === 'Chọn trình độ của bạn'
    );
    expect(group).toBeTruthy();
    const labels = Array.from(group!.querySelectorAll('button')).map((b) => (b.textContent ?? '').trim());
    expect(labels).toEqual(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
  });

  it('bấm C2 gửi PUT currentLevel = C2 (nút mới không chỉ để trang trí)', async () => {
    await renderListAndOpenPicker();
    const c2Btn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'C2'
    );
    expect(c2Btn).toBeTruthy();
    await act(async () => {
      c2Btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {});

    const putCall = fetchMock.mock.calls.find(
      (c) => c[0] === '/api/vocab/settings' && (c[1] as any)?.method === 'PUT'
    );
    expect(putCall).toBeTruthy();
    expect(JSON.parse((putCall![1] as any).body)).toEqual({ currentLevel: 'C2' });
  });
});
