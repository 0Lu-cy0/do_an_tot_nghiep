// @vitest-environment jsdom
/**
 * Test đợt vá CEFR trong phiên học: chip cấp của từng từ phải hiện ở
 * thẻ học (StudyCard), cột danh sách từ trong phiên và hộp xem nhanh
 * (StudySession), tái dùng CefrBadge của Sổ từ — và từ không có cấp
 * (null) hoặc cấp ngoài tập đã biết thì KHÔNG hiện chip/placeholder.
 * API vocab được mock ở tầng service như các test vocab khác.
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
import WordCefrBadge from '../../components/vocab/WordCefrBadge';
import StudyCard from '../../components/vocab/StudyCard';
import StudySession from '../../components/vocab/StudySession';
import type { VocabSessionItem, VocabTag } from '../../services/vocab';

const CATALOG: VocabTag[] = [
  { key: 'ielts', label: 'IELTS', description: 'Họ từ học thuật AWL (Coxhead, 2000)', wordCount: 523 },
];

function makeItem(overrides: Partial<VocabSessionItem> = {}): VocabSessionItem {
  return {
    id: 'item-1',
    word: 'consul',
    kind: 'new',
    position: 0,
    stage: 'identify',
    stages: ['identify'],
    status: 'in_progress',
    isRetry: false,
    wrongTimes: 0,
    durationMs: 0,
    grade: null,
    sentence: null,
    articleId: null,
    card: {
      word: 'consul',
      phonetic: '/ˈkɒn.səl/',
      audioUrl: null,
      definitions: [{ pos: 'noun', meaning_en: 'an official representative', meaning_vi: 'lãnh sự', example: null }],
      cefr_level: 'B1',
      family_root: null,
      forms: [],
      tags: [],
    },
    ...overrides,
  };
}

function badgeSpan(scope: ParentNode, level: string): Element | null {
  return (
    Array.from(scope.querySelectorAll('span')).find((s) => s.textContent === level) ?? null
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  useVocabStore.setState({
    tagCatalog: CATALOG,
    tagCatalogStatus: 'ready',
    selectedTags: [],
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

describe('WordCefrBadge — chip cấp tái dùng của Sổ từ', () => {
  it('cấp đã biết → render đúng nhãn cấp thuần', async () => {
    await act(async () => {
      root.render(createElement(WordCefrBadge, { level: 'C1' }));
    });
    expect(badgeSpan(container, 'C1')).not.toBeNull();
  });

  it('level null / rỗng → không render gì, không placeholder', async () => {
    await act(async () => {
      root.render(createElement(WordCefrBadge, { level: null }));
    });
    expect(container.innerHTML).toBe('');

    await act(async () => {
      root.render(createElement(WordCefrBadge, { level: '' }));
    });
    expect(container.innerHTML).toBe('');
  });

  it('cấp ngoài tập đã biết (C2) → không render chip thiếu class màu', async () => {
    await act(async () => {
      root.render(createElement(WordCefrBadge, { level: 'C2' }));
    });
    expect(container.innerHTML).toBe('');
  });

  it('CEFR GĐ1: cấp ước lượng (suggested) → nhãn có dấu ~ phân biệt với cấp chuẩn', async () => {
    await act(async () => {
      root.render(createElement(WordCefrBadge, { level: 'C1', suggested: true }));
    });
    expect(badgeSpan(container, '~C1')).not.toBeNull();
    expect(badgeSpan(container, 'C1')).toBeNull();
  });

  it('CEFR GĐ1: suggested=false → nhãn thuần như cũ, không dấu ~', async () => {
    await act(async () => {
      root.render(createElement(WordCefrBadge, { level: 'B1', suggested: false }));
    });
    expect(badgeSpan(container, 'B1')).not.toBeNull();
  });
});

describe('StudyCard — chip cấp trên thẻ học', () => {
  const cardProps = (item: VocabSessionItem) => ({
    item,
    sessionId: 'sess-1',
    submitting: false,
    onWrongKey: vi.fn(),
    onTypingDone: vi.fn(),
    onIdentifySubmit: vi.fn(),
  });

  it('card.cefr_level B1 → hiện huy hiệu cấp B1 (aria-label CEFR) cạnh các nhãn sẵn có', async () => {
    const item = makeItem();
    await act(async () => {
      root.render(createElement(StudyCard, cardProps(item)));
    });

    expect(container.querySelector('[aria-label^="Trình độ CEFR: B1"]')).not.toBeNull();
    expect(badgeSpan(container, 'B1')).not.toBeNull();
    // Nhãn sẵn có của thẻ học vẫn nguyên
    expect(container.textContent).toContain('Tự kiểm tra');
    expect(container.textContent).toContain('Từ mới');
  });

  it('hai trục phân biệt: cấp B1 (huy hiệu CEFR) và thẻ IELTS (chip sky) cùng hiện, không lẫn', async () => {
    const base = makeItem();
    const item = makeItem({ card: { ...base.card!, tags: ['ielts'] } });
    await act(async () => {
      root.render(createElement(StudyCard, cardProps(item)));
    });

    expect(container.querySelector('[aria-label^="Trình độ CEFR: B1"]')).not.toBeNull();
    expect(container.textContent).toContain('IELTS');
  });

  it('card.cefr_level null → thẻ học không hiện huy hiệu cấp nào', async () => {
    const base = makeItem();
    const item = makeItem({ card: { ...base.card!, cefr_level: null } });
    await act(async () => {
      root.render(createElement(StudyCard, cardProps(item)));
    });

    expect(container.querySelector('[aria-label^="Trình độ CEFR"]')).toBeNull();
    expect(badgeSpan(container, 'B1')).toBeNull();
    expect(container.textContent).toContain('Tự kiểm tra');
  });
});

describe('StudySession — cấp ở danh sách từ + hộp xem nhanh', () => {
  async function renderSession() {
    const withLevel = makeItem();
    const noLevelBase = makeItem({ id: 'item-2', word: 'mystery', position: 1, status: 'pending' });
    const noLevel = makeItem({
      id: 'item-2',
      word: 'mystery',
      position: 1,
      status: 'pending',
      card: { ...noLevelBase.card!, word: 'mystery', cefr_level: null },
    });
    useVocabStore.setState({
      session: {
        id: 'sess-1',
        studyDate: '2026-10-24',
        status: 'in_progress',
        newQuota: 15,
        reviewQuota: 30,
        totalItems: 2,
        currentPosition: 0,
      },
      items: [withLevel, noLevel],
    });
    await act(async () => {
      root.render(
        createElement(MemoryRouter, null, createElement(StudySession, { sessionId: 'sess-1' }))
      );
    });
  }

  function rowButton(word: string): HTMLButtonElement {
    const btn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes(word)
    );
    if (!btn) throw new Error(`Không tìm thấy hàng từ ${word}`);
    return btn as HTMLButtonElement;
  }

  it('hàng từ có cấp → hiện chip cấp mini ngay cạnh từ; hàng không cấp → không chip', async () => {
    await renderSession();

    const consulRow = rowButton('consul');
    expect(badgeSpan(consulRow, 'B1')).not.toBeNull();

    const mysteryRow = rowButton('mystery');
    for (const lv of ['A1', 'A2', 'B1', 'B2', 'C1']) {
      expect(badgeSpan(mysteryRow, lv)).toBeNull();
    }
  });

  it('hộp xem nhanh: từ có cấp hiện chip cạnh từ; từ không cấp thì không', async () => {
    await renderSession();

    await act(async () => {
      rowButton('consul').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    // ĐỢT 3 — BIG UPDATE: hộp xem nhanh nay là Base UI Dialog —
    // render qua Portal ở cuối <body>, nên truy vấn qua document.
    const dialog = document.querySelector('[aria-label="Xem nhanh từ consul"]');
    expect(dialog).not.toBeNull();
    expect(badgeSpan(dialog!, 'B1')).not.toBeNull();

    await act(async () => {
      rowButton('mystery').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const dialog2 = document.querySelector('[aria-label="Xem nhanh từ mystery"]');
    expect(dialog2).not.toBeNull();
    for (const lv of ['A1', 'A2', 'B1', 'B2', 'C1']) {
      expect(badgeSpan(dialog2!, lv)).toBeNull();
    }
  });
});
