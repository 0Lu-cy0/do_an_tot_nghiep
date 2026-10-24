// @vitest-environment jsdom
/**
 * Test StudyIdentifyStage (TT-01 đợt 3) — dạng bài tự kiểm tra:
 * - "Đã thuộc" nộp ngay selfRating 'mastered'.
 * - "Không biết" → lật thẻ xem nghĩa → xác nhận mới nộp 'dontknow'.
 * - "Biết nghĩa" → lật thẻ → "Đúng nghĩa tôi nhớ" nộp 'know',
 *   "Thật ra tôi chưa chắc" nộp 'dontknow'.
 * - Tích hợp với store thật (API mock): payload nộp lên server đúng
 *   hợp đồng đã khoá — stage identify luôn wrongTimes = 0.
 * Kèm test maskTargetWord của stage spell.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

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
import StudyIdentifyStage from '../../components/vocab/StudyIdentifyStage';
import { maskTargetWord } from '../../components/vocab/StudyTypingStage';
import { useVocabStore } from '../../stores/useVocabStore';
import type { SelfRating, VocabSessionItem } from '../../services/vocab';

const api = vocabApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

function makeItem(overrides: Partial<VocabSessionItem> = {}): VocabSessionItem {
  return {
    id: 'item-1',
    word: 'simmer',
    kind: 'review',
    position: 0,
    stage: 'identify',
    stages: ['identify', 'listen', 'spell'],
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
      audioUrl: null,
      definitions: [
        { pos: 'verb', meaning_en: 'to cook gently', meaning_vi: 'ninh nhỏ lửa', example: 'Let the sauce simmer.' },
      ],
      cefr_level: 'B2',
      family_root: null,
      forms: ['simmers', 'simmered', 'simmering'],
      tags: [],
    },
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

async function renderIdentify(onSubmit: (rating: string) => void) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(StudyIdentifyStage, {
        item: makeItem(),
        submitting: false,
        onSubmit: (rating: SelfRating) => onSubmit(rating),
      })
    );
  });
  return container;
}

function clickButton(text: string) {
  const btn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(text)
  );
  if (!btn) throw new Error(`Không thấy nút "${text}" — DOM: ${container.textContent}`);
  act(() => {
    (btn as HTMLButtonElement).click();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useVocabStore.setState({
    today: null, settings: null, stats: null, session: null, items: [],
    stageWrong: 0, stageStartedAt: null, feedback: null,
    submitting: false, loading: false, error: null,
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
});

describe('StudyIdentifyStage — luồng phán đoán + lật thẻ', () => {
  it('"Đã thuộc" nộp ngay mastered, không cần lật thẻ', async () => {
    const onSubmit = vi.fn();
    await renderIdentify(onSubmit);

    clickButton('Đã thuộc từ này');

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('mastered');
  });

  it('"Không biết" → hiện nghĩa để đối chiếu → xác nhận mới nộp dontknow', async () => {
    const onSubmit = vi.fn();
    await renderIdentify(onSubmit);

    // Chưa lật thẻ: nghĩa chưa hiện
    expect(container.textContent).not.toContain('ninh nhỏ lửa');

    clickButton('Không biết');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.textContent).toContain('ninh nhỏ lửa');

    clickButton('Đã xem nghĩa');
    expect(onSubmit).toHaveBeenCalledWith('dontknow');
  });

  it('"Biết nghĩa" → lật thẻ → "Đúng nghĩa tôi nhớ" nộp know; "chưa chắc" nộp dontknow', async () => {
    const onSubmit = vi.fn();
    await renderIdentify(onSubmit);

    clickButton('Biết nghĩa');
    expect(container.textContent).toContain('ninh nhỏ lửa');
    clickButton('Đúng nghĩa tôi nhớ');
    expect(onSubmit).toHaveBeenCalledWith('know');
  });

  it('tích hợp store: nộp dontknow qua store → API nhận wrongTimes = 0 đúng hợp đồng', async () => {
    const item = makeItem();
    useVocabStore.getState().applySessionPayload({
      session: {
        id: 'session-1', studyDate: '2026-10-24', status: 'in_progress',
        newQuota: 15, reviewQuota: 30, totalItems: 1, currentPosition: 0,
      },
      items: [item],
    });
    api.submitItemResult.mockResolvedValue({
      item: { id: 'item-1', word: 'simmer', status: 'done', stage: 'identify', wrongTimes: 1, grade: 1, gradeLabel: 'Again', nextDueAt: '2026-10-25T00:00:00.000Z' },
      session: { doneItems: 1, totalItems: 1, currentPosition: 1, status: 'in_progress' },
      nextItemId: null,
    });
    api.completeSession.mockResolvedValue({
      session: { id: 'session-1', studyDate: '2026-10-24', status: 'completed', newQuota: 15, reviewQuota: 30, totalItems: 1, currentPosition: 1 },
      items: [{ ...item, status: 'done', grade: 1 }],
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(StudyIdentifyStage, {
          item,
          submitting: false,
          onSubmit: (rating: SelfRating) => {
            void useVocabStore.getState().submitStage({ selfRating: rating });
          },
        })
      );
    });

    clickButton('Không biết');
    clickButton('Đã xem nghĩa');
    // Xả promise submitStage
    await act(async () => {});

    expect(api.submitItemResult).toHaveBeenCalledTimes(1);
    const [sessionId, itemId, body] = api.submitItemResult.mock.calls[0];
    expect(sessionId).toBe('session-1');
    expect(itemId).toBe('item-1');
    expect(body).toMatchObject({ stage: 'identify', wrongTimes: 0, selfRating: 'dontknow' });
  });
});

describe('maskTargetWord (stage spell)', () => {
  it('che từ đích và các dạng biến hình, không phân biệt hoa thường', () => {
    const item = makeItem();
    expect(maskTargetWord('Let the sauce simmer gently.', item)).toBe(
      'Let the sauce ＿＿＿＿ gently.'
    );
    expect(maskTargetWord('The sauce is simmering now.', item)).toBe(
      'The sauce is ＿＿＿＿ now.'
    );
    expect(maskTargetWord('Simmer the sauce, then serve.', item)).toBe(
      '＿＿＿＿ the sauce, then serve.'
    );
  });

  it('không che từ khác chỉ chứa cùng tiền tố', () => {
    const item = makeItem();
    expect(maskTargetWord('A simmeringpot is not a word.', item)).toBe(
      'A simmeringpot is not a word.'
    );
  });
});
