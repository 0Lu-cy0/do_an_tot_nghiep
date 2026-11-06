// @vitest-environment jsdom
/**
 * Test đợt SESSION-LIST-CLOSE + SESSION-LIST-MOTION — nút × đóng panel
 * "Từ trong phiên" trên desktop (StudySession) và mở lại bằng nút
 * "Danh sách từ". Panel LUÔN mount; đóng/mở bằng chuyển động ở wrapper
 * (cha trực tiếp của aside):
 * - Ban đầu aside có trong DOM, wrapper mang w-80 (không invisible/w-0),
 *   có nút × aria-label "Ẩn danh sách từ"; nút "Danh sách từ" ở thanh
 *   tiến độ mang lg:hidden (chỉ dùng cho lớp phủ mobile).
 * - Bấm × → aside VẪN trong DOM nhưng wrapper mang w-0 + invisible +
 *   pointer-events-none (thu về 0 + mờ dần), nút "Danh sách từ" mất
 *   lg:hidden để hiện trên desktop làm nút mở lại.
 * - Bấm "Danh sách từ" → wrapper trở lại w-80, hết invisible/w-0.
 * - Khoá luôn việc gỡ SESSION-WORD-MARKS: từ done có wrongTimes > 0 vẫn
 *   hiện '✓' như cũ, không có dấu '✗' ở đâu trong phiên.
 * API vocab được mock ở tầng service + seed store trực tiếp, theo đúng
 * khuôn harness của vocabCefrBadge.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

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

import { useVocabStore } from '../../stores/useVocabStore';
import StudySession from '../../components/vocab/StudySession';
import type { VocabSessionItem } from '../../services/vocab';

function makeItem(overrides: Partial<VocabSessionItem> = {}): VocabSessionItem {
  const word = overrides.word ?? 'apple';
  return {
    id: 'item-1',
    word,
    kind: 'new',
    position: 0,
    stage: 'identify',
    stages: ['identify'],
    status: 'pending',
    isRetry: false,
    wrongTimes: 0,
    durationMs: 0,
    grade: null,
    sentence: null,
    articleId: null,
    card: {
      word,
      phonetic: null,
      audioUrl: null,
      definitions: [{ pos: 'noun', meaning_en: 'a fruit', meaning_vi: 'quả', example: null }],
      cefr_level: null,
      family_root: null,
      forms: [],
      tags: [],
    },
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  useVocabStore.setState({
    session: null,
    items: [],
    loading: false,
    error: null,
    submitting: false,
    stageWrong: 0,
    feedback: null,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function renderSession() {
  const items = [
    // Từ đã xong nhưng có 2 lần sai trong phiên — sau khi gỡ
    // SESSION-WORD-MARKS phải vẫn hiện '✓', tuyệt đối không '✗'.
    makeItem({ id: 'item-done', word: 'apple', position: 0, status: 'done', wrongTimes: 2 }),
    makeItem({ id: 'item-current', word: 'elderberry', position: 1, status: 'in_progress', wrongTimes: 0 }),
  ];
  useVocabStore.setState({
    session: {
      id: 'sess-1',
      studyDate: '2026-11-06',
      status: 'in_progress',
      newQuota: 15,
      reviewQuota: 30,
      totalItems: items.length,
      currentPosition: 1,
    },
    items,
  });
  await act(async () => {
    root.render(
      createElement(MemoryRouter, null, createElement(StudySession, { sessionId: 'sess-1' }))
    );
  });
}

function asideEl(): Element | null {
  return container.querySelector('aside[aria-label="Danh sách từ trong phiên"]');
}

/** Wrapper đảm nhiệm chuyển động thu/mở panel = cha trực tiếp của aside desktop. */
function wrapperEl(): Element {
  const aside = asideEl();
  if (!aside?.parentElement) throw new Error('Không tìm thấy wrapper của panel Từ trong phiên');
  return aside.parentElement;
}

function closePanelButton(): HTMLButtonElement {
  const btn = container.querySelector('button[aria-label="Ẩn danh sách từ"]');
  if (!btn) throw new Error('Không tìm thấy nút × ẩn danh sách từ');
  return btn as HTMLButtonElement;
}

/** Nút "Danh sách từ" ở thanh tiến độ phiên (text khớp đúng, phân biệt với nút đóng lớp phủ). */
function headerListButton(): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find(
    (b) => (b.textContent ?? '').trim() === 'Danh sách từ'
  );
  if (!btn) throw new Error('Không tìm thấy nút Danh sách từ ở thanh tiến độ');
  return btn as HTMLButtonElement;
}

function rowButton(word: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find((b) =>
    (b.textContent ?? '').includes(word)
  );
  if (!btn) throw new Error(`Không tìm thấy hàng từ ${word}`);
  return btn as HTMLButtonElement;
}

describe('StudySession — đóng/mở panel Từ trong phiên (SESSION-LIST-CLOSE + MOTION)', () => {
  it('ban đầu: panel hiện trong DOM, wrapper mở (w-80, không invisible/w-0), có nút ×, nút ở thanh tiến độ còn lg:hidden', async () => {
    await renderSession();

    expect(asideEl()).not.toBeNull();
    const wrapperClass = wrapperEl().className;
    expect(wrapperClass).toContain('w-80');
    expect(wrapperClass).not.toContain('invisible');
    expect(wrapperClass).not.toContain('w-0');
    expect(container.querySelector('button[aria-label="Ẩn danh sách từ"]')).not.toBeNull();
    expect(headerListButton().className).toContain('lg:hidden');
  });

  it('từ done có wrongTimes = 2 vẫn hiện ✓ (đã gỡ SESSION-WORD-MARKS), không có ✗ ở đâu cả', async () => {
    await renderSession();

    const row = rowButton('apple');
    const icon = Array.from(row.querySelectorAll('span')).find((s) => s.textContent === '✓');
    expect(icon).toBeDefined();
    expect(icon!.className).toContain('text-emerald-400');
    expect(container.textContent).not.toContain('✗');
  });

  it('bấm × → aside vẫn mount nhưng wrapper thu đóng (w-0 + invisible + pointer-events-none); nút "Danh sách từ" mất lg:hidden; bấm nút đó → wrapper mở lại w-80', async () => {
    await renderSession();

    await act(async () => {
      closePanelButton().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(asideEl()).not.toBeNull();
    const closedClass = wrapperEl().className;
    expect(closedClass).toContain('w-0');
    expect(closedClass).toContain('invisible');
    expect(closedClass).toContain('pointer-events-none');

    const reopenBtn = headerListButton();
    expect(reopenBtn.className).not.toContain('lg:hidden');

    await act(async () => {
      reopenBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(asideEl()).not.toBeNull();
    const openClass = wrapperEl().className;
    expect(openClass).toContain('w-80');
    expect(openClass).not.toContain('invisible');
    expect(openClass).not.toContain('w-0');
    expect(container.querySelector('button[aria-label="Ẩn danh sách từ"]')).not.toBeNull();
  });
});
