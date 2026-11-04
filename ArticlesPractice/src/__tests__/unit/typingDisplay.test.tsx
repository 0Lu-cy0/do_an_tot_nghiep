// @vitest-environment jsdom
/**
 * TYPING-DISPLAY (user duyệt Cách 1 theo nấc, 2026-11-04) — bộ tuỳ
 * chỉnh hiển thị luyện gõ. Khoá các hành vi:
 *
 *  1. useSettings: DEFAULT_SETTINGS có typingDisplay = mặc định của
 *     thiết kế (khớp diện mạo live lúc ra mắt); bản đã lưu KHÔNG có
 *     typingDisplay (client cũ) nạp lên vẫn đủ mặc định; bản đã lưu
 *     THIẾU từng khoá được merge phòng thủ đủ khoá khi nạp.
 *  2. SettingsSections: tiểu mục "Hiển thị" có đủ 6 điều khiển mới +
 *     nấc "Rất lớn" cho cỡ chữ; đổi một nấc → onUpdate nhận
 *     typingDisplay ĐÃ MERGE (kể cả khi settings đầu vào thiếu phần).
 *  3. TypingWord: run pending mang style opacity theo nấc; nghe chép
 *     vẫn ẩn đáp án tuyệt đối; run correct của từ active mang class
 *     weight theo activeWeight; run complete mang weight theo
 *     completedWeight; không truyền display → diện mạo mặc định cũ.
 *  4. TypingArea: font div câu theo lựa chọn; opacity wrapper câu đã
 *     xong theo completedOpacity, câu đang gõ và câu sắp tới luôn 1;
 *     màu div câu: mọi câu chưa gõ xong ở mức 90% như câu đang gõ,
 *     câu đã xong 60% (đồng nhất màu chữ chưa gõ — user chốt
 *     2026-11-04); cỡ nghĩa dịch tỉ lệ theo fontSize.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import SettingsSections from '../../components/SettingsSections';
import TypingArea from '../../components/TypingArea';
import TypingWord from '../../components/TypingWord';
import {
  DEFAULT_SETTINGS,
  DEFAULT_TYPING_DISPLAY,
  useSettingsStore,
} from '../../hooks/useSettings';
import type { Segment, TypingDisplaySettings, Word } from '../../types';

let container: HTMLDivElement;
let root: Root;

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(() => node));
  });
}

function unmount() {
  act(() => {
    root.unmount();
  });
  container.remove();
}

function fire(el: Element, type = 'click') {
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  // jsdom không cài scrollIntoView — TypingArea gọi nó cho từ đang gõ.
  (window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

afterEach(() => {
  // Đưa store tĩnh về mặc định để các test TypingArea không rò trạng thái.
  act(() => {
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  });
  localStorage.clear();
});

// ─── 1. useSettings ───

describe('TYPING-DISPLAY — useSettings', () => {
  it('DEFAULT_SETTINGS.typingDisplay bằng đúng mặc định thiết kế', () => {
    expect(DEFAULT_SETTINGS.typingDisplay).toEqual({
      font: 'georgia',
      baseColor: 'white',
      pendingOpacity: 50,
      activeWeight: 'medium',
      completedOpacity: 30,
      completedWeight: 'normal',
    });
    expect(DEFAULT_SETTINGS.typingDisplay).toEqual(DEFAULT_TYPING_DISPLAY);
  });

  it('bản đã lưu không có typingDisplay (client cũ) → nạp lên đủ mặc định', async () => {
    localStorage.setItem('app_settings', JSON.stringify({ defaultVolume: 55 }));
    vi.resetModules();
    const fresh = await import('../../hooks/useSettings');
    expect(fresh.useSettingsStore.getState().settings.typingDisplay).toEqual(
      DEFAULT_TYPING_DISPLAY,
    );
    expect(fresh.useSettingsStore.getState().settings.defaultVolume).toBe(55);
  });

  it('bản đã lưu thiếu từng khoá → merge phòng thủ đủ khoá, giữ khoá đã có', async () => {
    localStorage.setItem(
      'app_settings',
      JSON.stringify({ typingDisplay: { pendingOpacity: 65, font: 'mono' } }),
    );
    vi.resetModules();
    const fresh = await import('../../hooks/useSettings');
    expect(fresh.useSettingsStore.getState().settings.typingDisplay).toEqual({
      ...DEFAULT_TYPING_DISPLAY,
      pendingOpacity: 65,
      font: 'mono',
    });
  });
});

// ─── 2. SettingsSections ───

/** Tìm khối <label> của một SettingsField theo đúng nhãn của nó. */
function fieldBlock(fieldLabel: string): HTMLElement {
  const label = Array.from(container.querySelectorAll('label')).find(
    (l) => l.querySelector('div')?.textContent === fieldLabel,
  );
  if (!label) throw new Error(`Không thấy trường "${fieldLabel}"`);
  return label as HTMLElement;
}

function fieldButton(fieldLabel: string, text: string): HTMLButtonElement {
  const btn = Array.from(fieldBlock(fieldLabel).querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!btn) throw new Error(`Không thấy nút "${text}" trong trường "${fieldLabel}"`);
  return btn as HTMLButtonElement;
}

describe('TYPING-DISPLAY — SettingsSections', () => {
  it('đủ 6 điều khiển mới + nấc "Rất lớn", kèm mẫu màu trực quan', () => {
    mount(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate: vi.fn() }));
    for (const label of [
      'Kiểu chữ',
      'Màu chữ nền',
      'Độ rõ chữ chưa gõ',
      'Độ đậm từ đang gõ',
      'Độ rõ câu đã gõ',
      'Độ đậm chữ đã gõ',
    ]) {
      expect(container.textContent).toContain(label);
    }
    expect(container.textContent).toContain('Rất lớn');
    // Mẫu màu trực quan: chấm màu nền ấm #F3EDE4 phải có mặt trong trường màu.
    const dots = Array.from(fieldBlock('Màu chữ nền').querySelectorAll('span'))
      .map((s) => (s as HTMLSpanElement).style.backgroundColor);
    expect(dots).toContain('rgb(243, 237, 228)');
    unmount();
  });

  it('đổi độ rõ chữ chưa gõ → onUpdate nhận typingDisplay đã merge', () => {
    const onUpdate = vi.fn();
    mount(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate }));
    fire(fieldButton('Độ rõ chữ chưa gõ', '65%'));
    expect(onUpdate).toHaveBeenCalledWith({
      typingDisplay: { ...DEFAULT_TYPING_DISPLAY, pendingOpacity: 65 },
    });
    unmount();
  });

  it('đổi độ đậm từ đang gõ → onUpdate nhận typingDisplay đã merge', () => {
    const onUpdate = vi.fn();
    mount(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate }));
    fire(fieldButton('Độ đậm từ đang gõ', 'Đậm'));
    expect(onUpdate).toHaveBeenCalledWith({
      typingDisplay: { ...DEFAULT_TYPING_DISPLAY, activeWeight: 'bold' },
    });
    unmount();
  });

  it('settings đầu vào thiếu phần typingDisplay → vẫn ghi trên nền đã merge đủ', () => {
    const onUpdate = vi.fn();
    const partialSettings = {
      ...DEFAULT_SETTINGS,
      typingDisplay: { pendingOpacity: 65 } as TypingDisplaySettings,
    };
    mount(createElement(SettingsSections, { settings: partialSettings, onUpdate }));
    fire(fieldButton('Độ rõ câu đã gõ', '45%'));
    expect(onUpdate).toHaveBeenCalledWith({
      typingDisplay: {
        ...DEFAULT_TYPING_DISPLAY,
        pendingOpacity: 65,
        completedOpacity: 45,
      },
    });
    unmount();
  });

  it('cỡ chữ thêm nấc "Rất lớn" → onUpdate đúng khoá fontSize xl', () => {
    const onUpdate = vi.fn();
    mount(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate }));
    fire(fieldButton('Cỡ chữ văn bản', 'Rất lớn'));
    expect(onUpdate).toHaveBeenCalledWith({ fontSize: 'xl' });
    unmount();
  });
});

// ─── 3. TypingWord ───

function makeWord(partial: Partial<Word>): Word {
  return {
    id: 'w-td-1',
    raw: 'Hello',
    word: 'Hello',
    type: 'word',
    input: '',
    status: 'pending',
    nextSpace: false,
    ...partial,
  };
}

function renderWord(
  word: Word,
  props: {
    isActive?: boolean;
    isDictation?: boolean;
    isSegmentCompleted?: boolean;
    display?: TypingDisplaySettings;
  } = {},
) {
  mount(
    createElement(TypingWord, {
      word,
      isActive: props.isActive ?? false,
      isDictation: props.isDictation ?? false,
      isSegmentCompleted: props.isSegmentCompleted ?? false,
      display: props.display,
    }),
  );
  return container;
}

function childSegmentSpans(el: HTMLElement): HTMLSpanElement[] {
  return Array.from(el.querySelectorAll('.typing-word > span')) as HTMLSpanElement[];
}

describe('TYPING-DISPLAY — TypingWord', () => {
  it('run pending mang style opacity theo nấc pendingOpacity (65 → 0.65)', () => {
    const el = renderWord(makeWord({ input: '' }), {
      display: { ...DEFAULT_TYPING_DISPLAY, pendingOpacity: 65 },
    });
    const spans = childSegmentSpans(el);
    expect(spans).toHaveLength(1);
    expect(spans[0].textContent).toBe('Hello');
    expect(spans[0].style.opacity).toBe('0.65');
    unmount();
  });

  it('không truyền display → pending ở mặc định 0.5 (diện mạo cũ)', () => {
    const el = renderWord(makeWord({ input: '' }));
    const spans = childSegmentSpans(el);
    expect(spans[0].style.opacity).toBe('0.5');
    unmount();
  });

  it('nghe chép: phần chưa gõ vẫn là ô ẩn, không lộ theo nấc pendingOpacity', () => {
    const el = renderWord(makeWord({ input: 'h' }), {
      isActive: true,
      isDictation: true,
      display: { ...DEFAULT_TYPING_DISPLAY, pendingOpacity: 80 },
    });
    expect(el.querySelectorAll('.dictation-char-hidden')).toHaveLength(4);
    // Không span nào được mang opacity 0.8 của nấc — đáp án vẫn ẩn.
    const leaked = Array.from(el.querySelectorAll('span')).filter(
      (s) => (s as HTMLSpanElement).style.opacity === '0.8',
    );
    expect(leaked).toEqual([]);
    unmount();
  });

  it('run correct của từ active mang weight theo activeWeight', () => {
    const bold = renderWord(makeWord({ input: 'Hel' }), {
      isActive: true,
      display: { ...DEFAULT_TYPING_DISPLAY, activeWeight: 'bold' },
    });
    const correctBold = Array.from(bold.querySelectorAll('span')).find((s) =>
      s.className.includes('text-emerald-400'),
    );
    expect(correctBold?.className).toContain('font-bold');
    expect(correctBold?.className).not.toContain('font-medium');
    unmount();

    const normal = renderWord(makeWord({ input: 'Hel' }), {
      isActive: true,
      display: { ...DEFAULT_TYPING_DISPLAY, activeWeight: 'normal' },
    });
    const correctNormal = Array.from(normal.querySelectorAll('span')).find((s) =>
      s.className.includes('text-emerald-400'),
    );
    expect(correctNormal?.className).not.toContain('font-medium');
    expect(correctNormal?.className).not.toContain('font-bold');
    unmount();

    // Mặc định (không truyền display): medium như hành vi cũ.
    const dflt = renderWord(makeWord({ input: 'Hel' }), { isActive: true });
    const correctDefault = Array.from(dflt.querySelectorAll('span')).find((s) =>
      s.className.includes('text-emerald-400'),
    );
    expect(correctDefault?.className).toContain('font-medium');
    unmount();
  });

  it('run complete mang weight theo completedWeight; mặc định giữ class rỗng', () => {
    const dflt = renderWord(makeWord({ input: 'Hello', status: 'correct' }), {
      isSegmentCompleted: true,
    });
    const blocks = childSegmentSpans(dflt);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].className).toBe('');
    unmount();

    const bold = renderWord(makeWord({ input: 'Hello', status: 'correct' }), {
      isSegmentCompleted: true,
      display: { ...DEFAULT_TYPING_DISPLAY, completedWeight: 'bold' },
    });
    const boldBlocks = childSegmentSpans(bold);
    expect(boldBlocks).toHaveLength(1);
    expect(boldBlocks[0].textContent).toBe('Hello');
    expect(boldBlocks[0].className).toContain('font-bold');
    unmount();
  });
});

// ─── 4. TypingArea ───

function areaWord(id: string, word: string, input: string, nextSpace = true): Word {
  return { id, raw: word, word, type: 'word', input, status: 'pending', nextSpace };
}

function areaSegments(): Segment[] {
  return [
    {
      id: 'seg-0', startTime: 0, endTime: 5, text: 'Alpha', translation: 'Câu không',
      words: [areaWord('w-a-0', 'Alpha', 'Alpha', false)],
    },
    {
      id: 'seg-1', startTime: 6, endTime: 11, text: 'Gamma delta', translation: 'Câu một',
      words: [areaWord('w-a-1', 'Gamma', 'Gam'), areaWord('w-a-2', 'delta', '', false)],
    },
    {
      id: 'seg-2', startTime: 12, endTime: 17, text: 'Delta', translation: 'Câu hai',
      words: [areaWord('w-a-3', 'Delta', '', false)],
    },
  ];
}

function renderArea() {
  mount(
    createElement(TypingArea, {
      segments: areaSegments(),
      segmentIndex: 1,
      wordIndex: 0,
      charIndex: 3,
      isSpace: false,
      isEnd: false,
      mode: 'follow' as const,
      showTranslation: true,
      onWordClick: vi.fn(),
      allowHoverTip: false,
    }),
  );
  return container;
}

describe('TYPING-DISPLAY — TypingArea', () => {
  it('font câu, opacity wrapper và cỡ dịch theo đúng các nấc đã chọn', () => {
    act(() => {
      useSettingsStore.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          fontSize: 'lg',
          typingDisplay: {
            ...DEFAULT_TYPING_DISPLAY,
            font: 'mono',
            baseColor: 'ice',
            pendingOpacity: 65,
            completedOpacity: 60,
          },
        },
      });
    });
    const el = renderArea();
    const segments = el.querySelectorAll('.segment');
    expect(segments).toHaveLength(3);
    // Câu đã xong theo completedOpacity; câu đang gõ và câu SẮP TỚI
    // đều rõ hoàn toàn — pendingOpacity KHÔNG còn áp ở lớp wrapper
    // câu sắp tới (đồng nhất màu chữ chưa gõ, user chốt 2026-11-04),
    // dù nấc đang chọn là 65.
    expect((segments[0] as HTMLElement).style.opacity).toBe('0.6');
    expect((segments[1] as HTMLElement).style.opacity).toBe('1');
    expect((segments[2] as HTMLElement).style.opacity).toBe('1');
    // Font câu theo nấc mono; màu nền ice (#BAE6FD — jsdom chuẩn hoá
    // thành rgb(186, 230, 253) khi serialize) qua color-mix ở 90%.
    const sentence = segments[1].querySelector('.sentence') as HTMLElement;
    expect(sentence.style.fontFamily).toContain('JetBrains Mono');
    expect(sentence.getAttribute('style')).toContain('color-mix');
    expect(sentence.getAttribute('style')).toContain('rgb(186, 230, 253)');
    // Câu sắp tới dùng ĐÚNG mức màu 90% như câu đang gõ; câu đã
    // xong giữ mức 60%.
    const upcomingSentence = segments[2].querySelector('.sentence') as HTMLElement;
    expect(upcomingSentence.getAttribute('style')).toContain('color-mix');
    expect(upcomingSentence.getAttribute('style')).toContain('rgb(186, 230, 253)');
    expect(upcomingSentence.getAttribute('style')).toContain('90%');
    const completedSentence = segments[0].querySelector('.sentence') as HTMLElement;
    expect(completedSentence.getAttribute('style')).toContain('60%');
    // Nghĩa dịch của câu đang gõ: fontSize lg → 17px.
    const translation = Array.from(segments[1].querySelectorAll('div')).find(
      (d) => d.textContent === 'Câu một',
    ) as HTMLElement;
    expect(translation.style.fontSize).toBe('17px');
    unmount();
  });

  it('mặc định: wrapper đã xong 0.3 / sắp tới 1, Georgia, dịch 15px', () => {
    const el = renderArea();
    const segments = el.querySelectorAll('.segment');
    expect((segments[0] as HTMLElement).style.opacity).toBe('0.3');
    // Câu sắp tới: wrapper rõ hoàn toàn + màu text-white/90 như câu
    // đang gõ (đồng nhất màu chữ chưa gõ — user chốt 2026-11-04);
    // câu đã xong giữ text-white/60.
    expect((segments[2] as HTMLElement).style.opacity).toBe('1');
    const upcomingSentence = segments[2].querySelector('.sentence') as HTMLElement;
    expect(upcomingSentence.className).toContain('text-white/90');
    const completedSentence = segments[0].querySelector('.sentence') as HTMLElement;
    expect(completedSentence.className).toContain('text-white/60');
    const sentence = segments[1].querySelector('.sentence') as HTMLElement;
    expect(sentence.style.fontFamily).toContain('Georgia');
    expect(sentence.className).toContain('text-white/90');
    const translation = Array.from(segments[1].querySelectorAll('div')).find(
      (d) => d.textContent === 'Câu một',
    ) as HTMLElement;
    expect(translation.style.fontSize).toBe('15px');
    unmount();
  });
});
