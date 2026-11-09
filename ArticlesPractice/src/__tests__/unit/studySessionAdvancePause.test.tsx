// @vitest-environment jsdom
/**
 * Test ADVANCE-PAUSE cho StudySession (2026-11-09) — nhịp dừng sau
 * khi gõ xong một bước gõ (follow/listen/spell):
 *
 *  1. Chế độ tự động (delay 500ms): gõ xong → CHƯA nộp ngay, mốc
 *     kết thúc được đóng băng ở store; hết 500ms mới nộp và
 *     chuyển stage.
 *  2. Chế độ bấm tay: gõ xong → hiện nút "Tiếp tục", không tự
 *     nộp; bấm nút (hoặc Enter) mới nộp.
 *  3. Chế độ ngay lập tức (delay 0, không bấm tay): giữ hành vi
 *     cũ — gõ xong nộp ngay.
 * Gõ được mô phỏng bằng keydown trên window (engine dùng chung
 * của trang Practice nghe ở đó). API vocab mock ở tầng service +
 * seed store trực tiếp, theo khuôn studySessionListClose.test.tsx.
 * Âm thanh phím/hiệu ứng bị tắt qua useSettingsStore để jsdom
 * không cần AudioContext.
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

import * as vocabApi from '../../services/vocab';
import { useVocabStore } from '../../stores/useVocabStore';
import { useSettingsStore } from '../../hooks/useSettings';
import StudySession from '../../components/vocab/StudySession';
import type { VocabSessionItem, VocabSettings } from '../../services/vocab';

const api = vocabApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

const BASE_SETTINGS: VocabSettings = {
  newPerDay: 15,
  reviewRatio: 2,
  easyMaxWrong: 0,
  goodMaxWrong: 3,
  hardMaxWrong: 6,
  cefrLevels: ['A1', 'A2'],
  currentLevel: null,
  effectiveLevel: 'A2',
  levelSource: 'default',
  fillReviewEnabled: false,
  advanceDelayMs: 1000,
  advanceManual: false,
};

function makeItem(overrides: Partial<VocabSessionItem> = {}): VocabSessionItem {
  return {
    id: 'item-1',
    word: 'simmer',
    kind: 'new',
    position: 0,
    stage: 'follow',
    stages: ['follow', 'listen'],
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
        { pos: 'verb', meaning_en: 'cook gently', meaning_vi: 'ninh nhỏ lửa', example: null },
      ],
      cefr_level: 'B2',
      family_root: null,
      forms: [],
      tags: [],
    },
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

function submitCalls(): number {
  return api.submitItemResult.mock.calls.length;
}

async function typeWord(word: string) {
  for (const ch of word) {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ch }));
    });
  }
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function continueButton(): HTMLButtonElement | null {
  return (
    (Array.from(container.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').trim() === 'Tiếp tục'
    ) as HTMLButtonElement | undefined) ?? null
  );
}

async function renderSession(settingsPatch: Partial<VocabSettings>) {
  const items = [makeItem()];
  useVocabStore.setState({
    session: {
      id: 'sess-1',
      studyDate: '2026-11-09',
      status: 'in_progress',
      newQuota: 15,
      reviewQuota: 30,
      totalItems: items.length,
      currentPosition: 0,
    },
    items,
    settings: { ...BASE_SETTINGS, ...settingsPatch },
  });
  await act(async () => {
    root.render(
      createElement(MemoryRouter, null, createElement(StudySession, { sessionId: 'sess-1' }))
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  // Tắt mọi đường âm thanh: jsdom không có AudioContext.
  const currentSettings = useSettingsStore.getState().settings;
  useSettingsStore.setState({
    settings: { ...currentSettings, keyboardSoundEnabled: false, effectsEnabled: false },
  });
  useVocabStore.setState({
    session: null,
    items: [],
    settings: null,
    loading: false,
    error: null,
    submitting: false,
    stageWrong: 0,
    stageStartedAt: null,
    stageEndedAt: null,
    feedback: null,
  });
  // Mọi lượt nộp đều "chuyển sang stage listen" để quan sát chuyển bước.
  api.submitItemResult.mockResolvedValue({
    item: { id: 'item-1', word: 'simmer', status: 'in_progress', stage: 'listen', wrongTimes: 0 },
    session: { doneItems: 0, totalItems: 1, currentPosition: 0, status: 'in_progress' },
    nextItemId: 'item-1',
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
  vi.useRealTimers();
});

describe('StudySession — ADVANCE-PAUSE', () => {
  it('tự động 500ms: gõ xong chưa nộp, hết độ trễ mới nộp và chuyển stage', async () => {
    vi.useFakeTimers();
    await renderSession({ advanceDelayMs: 500, advanceManual: false });

    await typeWord('simmer');
    // Gõ xong: đã đóng băng mốc kết thúc nhưng CHƯA nộp.
    expect(useVocabStore.getState().stageEndedAt).not.toBeNull();
    expect(submitCalls()).toBe(0);
    expect(continueButton()).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(499);
    });
    expect(submitCalls()).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await flushMicrotasks();
    expect(submitCalls()).toBe(1);
    expect(useVocabStore.getState().items[0].stage).toBe('listen');
    expect(useVocabStore.getState().stageEndedAt).toBeNull();
  });

  it('bấm tay: gõ xong hiện nút "Tiếp tục" và không tự nộp; bấm nút mới chuyển', async () => {
    await renderSession({ advanceManual: true, advanceDelayMs: 1000 });

    await typeWord('simmer');
    expect(submitCalls()).toBe(0);
    const btn = continueButton();
    expect(btn).not.toBeNull();

    await act(async () => {
      btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flushMicrotasks();
    expect(submitCalls()).toBe(1);
    expect(useVocabStore.getState().items[0].stage).toBe('listen');
    expect(continueButton()).toBeNull();
  });

  it('bấm tay: phím Enter cũng chuyển tiếp khi đang chờ', async () => {
    await renderSession({ advanceManual: true });

    await typeWord('simmer');
    expect(submitCalls()).toBe(0);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    });
    await flushMicrotasks();
    expect(submitCalls()).toBe(1);
    expect(useVocabStore.getState().items[0].stage).toBe('listen');
  });

  it('ngay lập tức (delay 0): gõ xong nộp ngay như hành vi cũ', async () => {
    await renderSession({ advanceDelayMs: 0, advanceManual: false });

    await typeWord('simmer');
    await flushMicrotasks();
    expect(submitCalls()).toBe(1);
    expect(useVocabStore.getState().items[0].stage).toBe('listen');
  });
});
