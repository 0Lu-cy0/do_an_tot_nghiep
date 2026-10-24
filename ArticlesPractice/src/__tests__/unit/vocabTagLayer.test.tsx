// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

// Mock services/vocab — store và component chỉ gọi qua lớp này.
vi.mock('../../services/vocab', async () => {
  const actual = await vi.importActual<typeof import('../../services/vocab')>(
    '../../services/vocab'
  );
  return {
    VocabApiError: actual.VocabApiError,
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

import * as api from '../../services/vocab';
import { useVocabStore } from '../../stores/useVocabStore';
import WordTagChips from '../../components/vocab/WordTagChips';
import StudyCard from '../../components/vocab/StudyCard';
import type { VocabSessionItem, VocabTag } from '../../services/vocab';

const CATALOG: VocabTag[] = [
  { key: 'cambridge', label: 'Cambridge', description: 'Từ vựng kỳ thi Cambridge PET (B1) và FCE (B2)', wordCount: 2521 },
  { key: 'business', label: 'Thương mại', description: 'Từ vựng kỳ thi Cambridge Business Preliminary (B1)', wordCount: 2145 },
  { key: 'academic', label: 'Học thuật', description: 'Từ vựng học thuật OPAL (Oxford Academic Word List)', wordCount: 1230 },
  { key: 'ielts', label: 'IELTS', description: 'Họ từ học thuật AWL (Coxhead, 2000) — nền tảng từ vựng IELTS Academic', wordCount: 524 },
];

const mockedApi = api as unknown as {
  getTags: ReturnType<typeof vi.fn>;
};

function makeItem(overrides: Partial<VocabSessionItem> = {}): VocabSessionItem {
  return {
    id: 'item-1',
    word: 'cancel',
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
      word: 'cancel',
      phonetic: '/ˈkænsl/',
      audioUrl: null,
      definitions: [{ pos: 'verb', meaning_en: 'to stop something', meaning_vi: 'huỷ bỏ', example: null }],
      cefr_level: 'A2',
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
    tagCatalog: null,
    tagCatalogStatus: 'idle',
    selectedTags: [],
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

describe('useVocabStore — loadTags / toggleTag', () => {
  it('loadTags thành công → catalog + status ready; gọi lại lần hai không gọi API nữa', async () => {
    mockedApi.getTags.mockResolvedValue({ tags: CATALOG });

    await useVocabStore.getState().loadTags();

    expect(useVocabStore.getState().tagCatalogStatus).toBe('ready');
    expect(useVocabStore.getState().tagCatalog).toHaveLength(4);
    expect(useVocabStore.getState().tagCatalog?.[3].label).toBe('IELTS');

    await useVocabStore.getState().loadTags();
    expect(mockedApi.getTags).toHaveBeenCalledTimes(1);
  });

  it('loadTags lỗi → status error, catalog null (bề mặt thẻ tự ẩn, không ném)', async () => {
    mockedApi.getTags.mockRejectedValue(new Error('mạng hỏng'));

    await expect(useVocabStore.getState().loadTags()).resolves.toBeUndefined();

    expect(useVocabStore.getState().tagCatalogStatus).toBe('error');
    expect(useVocabStore.getState().tagCatalog).toBeNull();
  });

  it('toggleTag chọn/bỏ đúng khoá, giữ thứ tự lần chọn đầu', () => {
    useVocabStore.getState().toggleTag('ielts');
    useVocabStore.getState().toggleTag('cambridge');
    expect(useVocabStore.getState().selectedTags).toEqual(['ielts', 'cambridge']);

    useVocabStore.getState().toggleTag('ielts');
    expect(useVocabStore.getState().selectedTags).toEqual(['cambridge']);
  });
});

describe('WordTagChips — chip thẻ hiển thị của một từ', () => {
  it('render nhãn đúng từ catalog cho card.tags; khoá lạ bị bỏ qua', async () => {
    useVocabStore.setState({ tagCatalog: CATALOG, tagCatalogStatus: 'ready' });

    await act(async () => {
      root.render(createElement(WordTagChips, { tags: ['ielts', 'academic', 'khong-co'] }));
    });

    expect(container.textContent).toContain('IELTS');
    expect(container.textContent).toContain('Học thuật');
  });

  it('từ không có thẻ → không render gì', async () => {
    useVocabStore.setState({ tagCatalog: CATALOG, tagCatalogStatus: 'ready' });

    await act(async () => {
      root.render(createElement(WordTagChips, { tags: [] }));
    });

    expect(container.innerHTML).toBe('');
  });

  it('catalog chưa sẵn (chưa nạp/lỗi) → không hiện nhãn đoán', async () => {
    useVocabStore.setState({ tagCatalog: null, tagCatalogStatus: 'error' });

    await act(async () => {
      root.render(createElement(WordTagChips, { tags: ['ielts'] }));
    });

    expect(container.innerHTML).toBe('');
  });
});

describe('StudyCard — chip thẻ trên thẻ từ trong phiên', () => {
  it('card.tags [cambridge, ielts] → hiện chip Cambridge + IELTS trên thẻ học', async () => {
    useVocabStore.setState({ tagCatalog: CATALOG, tagCatalogStatus: 'ready' });
    const item = makeItem({
      card: { ...makeItem().card!, tags: ['cambridge', 'ielts'] },
    });

    await act(async () => {
      root.render(
        createElement(StudyCard, {
          item,
          sessionId: 'sess-1',
          submitting: false,
          onWrongKey: vi.fn(),
          onTypingDone: vi.fn(),
          onIdentifySubmit: vi.fn(),
        })
      );
    });

    expect(container.textContent).toContain('Cambridge');
    expect(container.textContent).toContain('IELTS');
    // Các nhãn sẵn có của thẻ học vẫn nguyên
    expect(container.textContent).toContain('Tự kiểm tra');
  });

  it('card không có thẻ → thẻ học không hiện chip nào', async () => {
    useVocabStore.setState({ tagCatalog: CATALOG, tagCatalogStatus: 'ready' });
    const item = makeItem();

    await act(async () => {
      root.render(
        createElement(StudyCard, {
          item,
          sessionId: 'sess-1',
          submitting: false,
          onWrongKey: vi.fn(),
          onTypingDone: vi.fn(),
          onIdentifySubmit: vi.fn(),
        })
      );
    });

    expect(container.textContent).not.toContain('Cambridge');
    expect(container.textContent).not.toContain('IELTS');
    expect(container.textContent).toContain('Tự kiểm tra');
  });
});
