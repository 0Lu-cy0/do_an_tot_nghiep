// @vitest-environment jsdom
/**
 * TT-04 (thiết kế mục 7.1, 7.2) — kiểm chứng hiển thị độ khó:
 *
 *  - DifficultyBadges: chip cấp dùng thang màu CEFR (C2 có lớp
 *    fallback riêng); lowConfidence → chip kèm "~" + chữ "ước
 *    lượng" + chú thích đầy đủ ở title; WPM là chữ meta, chỉ gắn
 *    nhãn "chậm"/"nhanh" ở hai cực; verdict unknown → KHÔNG hiện
 *    chip phán quyết; difficulty null hoặc rỗng thông tin → không
 *    render gì.
 *  - ListPage: thẻ bài hiện hàng huy hiệu dưới meta; dải gợi ý ở
 *    đầu thư viện khi có bài fit; khi levelSource ≠ 'declared' có
 *    dòng nhắc ước lượng + chọn cấp nhanh gửi đúng PUT settings.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import DifficultyBadges from '../../components/DifficultyBadges';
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

function difficulty(partial: Partial<ArticleDifficultyInfo>): ArticleDifficultyInfo {
  return {
    level: 'B1',
    speechWpm: 132,
    outsideRate: 0.1,
    suggestedShare: 0.05,
    standardCoverage: 0.8,
    lowConfidence: false,
    verdict: 'fit',
    effectiveLevel: 'B1',
    levelSource: 'derived',
    ...partial,
  };
}

async function renderBadges(d: ArticleDifficultyInfo | null) {
  await act(async () => {
    root.render(createElement(DifficultyBadges, { difficulty: d }));
  });
}

describe('DifficultyBadges', () => {
  it('hiện chip cấp + WPM (không nhãn cực ở dải giữa) + chip phán quyết fit', async () => {
    await renderBadges(difficulty({}));
    expect(container.textContent).toContain('B1');
    expect(container.textContent).toContain('132 từ/phút');
    expect(container.textContent).not.toContain('chậm');
    expect(container.textContent).not.toContain('nhanh');
    expect(container.textContent).toContain('Hợp trình độ của bạn');
  });

  it('lowConfidence → chip kèm "~", chữ "ước lượng" và chú thích đầy đủ', async () => {
    await renderBadges(difficulty({ lowConfidence: true, standardCoverage: 0.3, verdict: 'unknown' }));
    const chip = Array.from(container.querySelectorAll('span')).find((s) => s.textContent === 'B1~');
    expect(chip).toBeTruthy();
    expect(chip!.getAttribute('title')).toContain('Ước lượng');
    expect(container.textContent).toContain('ước lượng');
  });

  it('WPM ở hai cực mới gắn nhãn: <110 "chậm", >150 "nhanh"', async () => {
    await renderBadges(difficulty({ speechWpm: 95 }));
    expect(container.textContent).toContain('95 từ/phút · chậm');
    await renderBadges(difficulty({ speechWpm: 170 }));
    expect(container.textContent).toContain('170 từ/phút · nhanh');
  });

  it('verdict unknown → im lặng trung tính (không chip phán quyết); slightly_hard/too_hard hiện đúng nhãn', async () => {
    await renderBadges(difficulty({ verdict: 'unknown' }));
    expect(container.textContent).not.toContain('Hợp trình độ');
    expect(container.textContent).not.toContain('Hơi khó');
    expect(container.textContent).not.toContain('Quá khó');

    await renderBadges(difficulty({ verdict: 'slightly_hard' }));
    expect(container.textContent).toContain('Hơi khó');
    await renderBadges(difficulty({ verdict: 'too_hard' }));
    expect(container.textContent).toContain('Quá khó');
  });

  it('C2 dùng lớp fallback riêng (đỏ) thay vì CEFR_BADGE_CLASSES (chỉ tới C1)', async () => {
    await renderBadges(difficulty({ level: 'C2' }));
    const chip = Array.from(container.querySelectorAll('span')).find((s) => s.textContent === 'C2');
    expect(chip).toBeTruthy();
    expect(chip!.className).toContain('red');
  });

  it('difficulty null hoặc không có thông tin nào → không render gì', async () => {
    await renderBadges(null);
    expect(container.textContent).toBe('');
    await renderBadges(
      difficulty({ level: null, speechWpm: null, verdict: 'unknown', lowConfidence: false })
    );
    expect(container.textContent).toBe('');
  });
});

describe('ListPage — huy hiệu, dải gợi ý, nhắc khai báo cấp', () => {
  const fitDifficulty = difficulty({});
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

  async function renderList() {
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(ListPage)));
    });
    await act(async () => {});
    await act(async () => {});
    expect(container.querySelector('article')).not.toBeNull();
  }

  it('thẻ bài hiện chip cấp + phán quyết; dải gợi ý hiện ở đầu thư viện', async () => {
    await renderList();
    const card = container.querySelector('article')!;
    expect(card.textContent).toContain('B1');
    expect(card.textContent).toContain('Hợp trình độ của bạn');

    const strip = Array.from(container.querySelectorAll('section')).find(
      (s) => s.getAttribute('aria-label') === 'Gợi ý bài tiếp theo'
    );
    expect(strip).toBeTruthy();
    expect(strip!.textContent).toContain('Bài podcast mẫu');
  });

  it('levelSource = derived → hiện dòng nhắc ước lượng; chọn cấp nhanh gửi PUT currentLevel', async () => {
    await renderList();
    expect(container.textContent).toContain('đang được ước lượng là');
    expect(container.textContent).toContain('B1');

    const openBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Chọn trình độ của bạn'
    );
    expect(openBtn).toBeTruthy();
    await act(async () => {
      openBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const b2Btn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'B2' && b.getAttribute('aria-pressed') === null
    );
    expect(b2Btn).toBeTruthy();
    await act(async () => {
      b2Btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {});

    const putCall = fetchMock.mock.calls.find(
      (c) => c[0] === '/api/vocab/settings' && (c[1] as any)?.method === 'PUT'
    );
    expect(putCall).toBeTruthy();
    expect(JSON.parse((putCall![1] as any).body)).toEqual({ currentLevel: 'B2' });
  });
});
