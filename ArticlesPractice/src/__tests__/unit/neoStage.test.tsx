// @vitest-environment jsdom
/**
 * Test SÂN KHẤU GÕ SÁNG Ở THEME NEO (user chốt tối 2026-11-16,
 * ĐẢO ranh giới đợt theme gốc "giữ sân khấu tối ở neo"):
 *
 *  1. index.css: khối khôi phục tối cũ của .typing-area đã GỠ
 *     (không còn luật nào ép chữ trắng/nền #0A0A1A trong sân
 *     khấu ở neo); sân khấu neo là giấy #FAF0DC (var(--surface)
 *     ở đợt 2026-11-16, hạ tông giảm lóa ở đợt vá 2026-11-20)
 *     với caret + biến trạng thái thu hẹp tông đậm; màu
 *     đúng/sai/case-warn trong sân khấu là các tông đậm đã đo
 *     (emerald-800 / red-800 / #8A6100); span lỗi mang tint đỏ
 *     28% + gạch chân đỏ 2px (đợt vá 2026-11-20); dòng dịch có
 *     luật theo data-tier; thẻ
 *     Học từ (.study-card) về giấy và stage gõ Học từ dùng cùng
 *     bảng đậm. Mọi luật đều nằm dưới [data-theme='neo'] nên
 *     classic không đổi — khẳng định bằng việc các luật sân
 *     khấu luôn mang tiền tố đó.
 *  2. Bảng màu nền chữ: bảng classic GIỮ NGUYÊN từng hex (hợp
 *     đồng dữ liệu đã lưu); bảng neo là biến thể đậm cùng họ;
 *     typingSentenceColor cho đúng hex + nấc theo theme/trạng
 *     thái câu, 'white' luôn null (đường class) ở cả hai theme.
 *  3. TypingArea: ở neo + baseColor khác white, style inline
 *     của câu mang hex neo + nấc 95/80; ở classic giữ hex gốc
 *     + nấc 90/60; dòng dịch mang class segment-translation và
 *     data-tier đúng trạng thái câu ở cả hai theme.
 *  4. StudyCard/StudyTypingStage mang class scope study-card /
 *     study-typing-stage để khối CSS neo bám vào.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../utils/keySound', () => ({
  generateKeyClickBuffer: vi.fn(() => ({}) as AudioBuffer),
  generateBeepBuffer: vi.fn(() => ({}) as AudioBuffer),
  generateChimeBuffer: vi.fn(() => ({}) as AudioBuffer),
  generateCelebrationBuffer: vi.fn(() => ({}) as AudioBuffer),
  playBufferWithGain: vi.fn(),
}));
class FakeAudioContext {
  state = 'running';
  sampleRate = 44100;
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
}
vi.stubGlobal('AudioContext', FakeAudioContext);

import TypingArea from '../../components/TypingArea';
import StudyCard from '../../components/vocab/StudyCard';
import { DEFAULT_TYPING_DISPLAY, useSettingsStore } from '../../hooks/useSettings';
import {
  TYPING_BASE_COLOR_HEX,
  TYPING_BASE_COLOR_NEO_HEX,
  effectivePendingOpacity,
  typingSentenceColor,
} from '../../lib/typingDisplayColors';
import type { Segment, Word } from '../../types';
import type { VocabSessionItem } from '../../services/vocab';

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  useSettingsStore.getState().resetSettings();
  // jsdom không cài scrollIntoView — TypingArea gọi nó cho từ đang gõ.
  (window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
});

function mount(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return container;
}

describe('SÂN KHẤU GÕ SÁNG NEO — luật CSS trong index.css', () => {
  it('gỡ hẳn khối khôi phục tối: không còn luật ép nền tối/chữ trắng trong sân khấu ở neo', () => {
    expect(css).not.toContain(
      String.raw`[data-theme='neo'] .typing-area .text-white\/90 { color: rgb(255 255 255 / 0.9); }`,
    );
    expect(css).not.toContain(
      String.raw`[data-theme='neo'] .typing-area .text-red-400 { color: #F87171; }`,
    );
    expect(css).not.toContain(
      String.raw`[data-theme='neo'] .typing-area .text-amber-300 { color: #FCD34D; }`,
    );
    const stageBlock = /\[data-theme='neo'\] \.typing-area \{([^}]*)\}/.exec(css);
    expect(stageBlock).not.toBeNull();
    expect(stageBlock?.[1]).not.toContain('#0A0A1A');
  });

  it('sân khấu neo là giấy + caret/biến trạng thái thu hẹp tông đậm', () => {
    const stageBlock = /\[data-theme='neo'\] \.typing-area \{([^}]*)\}/.exec(css);
    expect(stageBlock?.[1]).toContain('background: #FAF0DC;');
    // Giấy sân khấu hạ tông CỤC BỘ: biến --surface toàn cục của
    // neo vẫn #FFFDF8 cho mọi bề mặt ngoài sân khấu.
    expect(css).toContain('--surface: #FFFDF8;');
    expect(stageBlock?.[1]).toContain('--caret: #16130E;');
    expect(stageBlock?.[1]).toContain('--state-correct: #065F46;');
    expect(stageBlock?.[1]).toContain('--state-error: #B91C1C;');
    // Biến toàn cục classic KHÔNG bị định nghĩa lại: khối :root
    // gốc vẫn giữ giá trị sáng cho nền tối.
    expect(css).toContain('--state-correct: #34d399;');
    expect(css).toContain('--state-error: #f87171;');
  });

  it('màu trạng thái trong sân khấu là tông đậm đã đo trên giấy', () => {
    expect(css).toContain(
      String.raw`[data-theme='neo'] .typing-area .text-emerald-400 { color: #065F46; }`,
    );
    expect(css).toContain(
      String.raw`[data-theme='neo'] .typing-area .text-emerald-400\/70 { color: #047857; }`,
    );
    expect(css).toContain(
      String.raw`[data-theme='neo'] .typing-area .text-red-400 { color: #991B1B; }`,
    );
    expect(css).toContain(
      String.raw`[data-theme='neo'] .typing-area .bg-red-400\/10 { background-color: rgb(185 28 28 / 0.28); }`,
    );
    expect(css).toContain(
      String.raw`[data-theme='neo'] .typing-area .text-amber-300 { color: #8A6100; }`,
    );
  });

  it('span lỗi có gạch chân đỏ 2px ở cả hai scope sân khấu (đợt vá 2026-11-20)', () => {
    // Selector ghép hai class: chỉ span lỗi của TypingWord (mang
    // đồng thời .text-red-400 và .bg-red-400/10) mới có gạch
    // chân; luật .text-red-400 đơn thuần không chứa gạch chân.
    const typingRule = /\[data-theme='neo'\] \.typing-area \.text-red-400\.bg-red-400\\\/10 \{([^}]*)\}/.exec(css);
    expect(typingRule).not.toBeNull();
    expect(typingRule?.[1]).toContain('text-decoration-line: underline;');
    expect(typingRule?.[1]).toContain('text-decoration-color: #B91C1C;');
    expect(typingRule?.[1]).toContain('text-decoration-thickness: 2px;');
    expect(typingRule?.[1]).toContain('text-underline-offset: 3px;');
    const studyRule = /\[data-theme='neo'\] \.study-typing-stage \.text-red-400\.bg-red-400\\\/10 \{([^}]*)\}/.exec(css);
    expect(studyRule).not.toBeNull();
    expect(studyRule?.[1]).toContain('text-decoration-line: underline;');
    expect(studyRule?.[1]).toContain('text-decoration-color: #B91C1C;');
    expect(studyRule?.[1]).toContain('text-decoration-thickness: 2px;');
    expect(studyRule?.[1]).toContain('text-underline-offset: 3px;');
    // Scope Học từ cũng dùng tint 28% như Luyện tập.
    expect(css).toContain(
      String.raw`[data-theme='neo'] .study-typing-stage .bg-red-400\/10 { background-color: rgb(185 28 28 / 0.28); }`,
    );
  });

  it('dòng dịch có luật riêng theo data-tier ở neo', () => {
    expect(css).toContain(
      String.raw`[data-theme='neo'] .typing-area .segment-translation[data-tier='active'] { color: #B3401F; }`,
    );
    expect(css).toContain(
      String.raw`[data-theme='neo'] .typing-area .segment-translation[data-tier='upcoming'] { color: #B34A24; }`,
    );
    expect(css).toContain(
      String.raw`[data-theme='neo'] .typing-area .segment-translation[data-tier='completed'] { color: #BC6C38; }`,
    );
  });

  it('thẻ Học từ về giấy và stage gõ Học từ dùng cùng bảng đậm', () => {
    const cardBlock = /\[data-theme='neo'\] \.study-card \{([^}]*)\}/.exec(css);
    expect(cardBlock?.[1]).toContain('background-color: #FAF0DC;');
    expect(css).toContain(
      String.raw`[data-theme='neo'] .study-typing-stage .text-emerald-400 { color: #065F46; }`,
    );
    expect(css).toContain(
      String.raw`[data-theme='neo'] .study-typing-stage .text-red-400 { color: #991B1B; }`,
    );
    expect(css).toContain(
      String.raw`[data-theme='neo'] .study-typing-stage .text-amber-300 { color: #8A6100; }`,
    );
    const studyBlock = /\[data-theme='neo'\] \.study-typing-stage \{([^}]*)\}/.exec(css);
    expect(studyBlock?.[1]).toContain('--caret: #16130E;');
  });
});

describe('SÂN KHẤU GÕ SÁNG NEO — bảng màu nền chữ + hàm màu câu', () => {
  it('bảng classic giữ nguyên từng hex (hợp đồng với dữ liệu đã lưu)', () => {
    expect(TYPING_BASE_COLOR_HEX).toEqual({
      white: '#FFFFFF',
      warm: '#F3EDE4',
      silver: '#CBD5E1',
      ice: '#BAE6FD',
    });
  });

  it('bảng neo là biến thể đậm cùng họ màu', () => {
    expect(TYPING_BASE_COLOR_NEO_HEX).toEqual({
      white: '#16130E',
      warm: '#4A2E0C',
      silver: '#1E293B',
      ice: '#083A57',
    });
  });

  it('typingSentenceColor: classic giữ hex gốc + nấc 90/60', () => {
    expect(typingSentenceColor('ice', 'classic', false)).toBe(
      'color-mix(in srgb, #BAE6FD 90%, transparent)',
    );
    expect(typingSentenceColor('ice', 'classic', true)).toBe(
      'color-mix(in srgb, #BAE6FD 60%, transparent)',
    );
    expect(typingSentenceColor('warm', 'classic', false)).toBe(
      'color-mix(in srgb, #F3EDE4 90%, transparent)',
    );
  });

  it('typingSentenceColor: neo dùng hex đậm + nấc 95/80', () => {
    expect(typingSentenceColor('ice', 'neo', false)).toBe(
      'color-mix(in srgb, #083A57 95%, transparent)',
    );
    expect(typingSentenceColor('ice', 'neo', true)).toBe(
      'color-mix(in srgb, #083A57 80%, transparent)',
    );
    expect(typingSentenceColor('silver', 'neo', false)).toBe(
      'color-mix(in srgb, #1E293B 95%, transparent)',
    );
    expect(typingSentenceColor('warm', 'neo', true)).toBe(
      'color-mix(in srgb, #4A2E0C 80%, transparent)',
    );
  });

  it("typingSentenceColor: 'white' luôn null ở cả hai theme (đường class)", () => {
    expect(typingSentenceColor('white', 'classic', false)).toBeNull();
    expect(typingSentenceColor('white', 'neo', false)).toBeNull();
    expect(typingSentenceColor('white', 'neo', true)).toBeNull();
  });

  it('effectivePendingOpacity: classic trả nguyên nấc người dùng chọn', () => {
    for (const baseColor of ['white', 'warm', 'silver', 'ice'] as const) {
      for (const pendingOpacity of [35, 50, 65, 80] as const) {
        expect(
          effectivePendingOpacity({ ...DEFAULT_TYPING_DISPLAY, baseColor, pendingOpacity }, 'classic'),
        ).toBe(pendingOpacity);
      }
    }
  });

  it('effectivePendingOpacity: neo bù ×1,28 cho đường white, giữ thứ tự nấc, trần 100', () => {
    const at = (pendingOpacity: 35 | 50 | 65 | 80) =>
      effectivePendingOpacity({ ...DEFAULT_TYPING_DISPLAY, pendingOpacity }, 'neo');
    expect(at(35)).toBe(45);
    expect(at(50)).toBe(64);
    expect(at(65)).toBe(83);
    expect(at(80)).toBe(100);
  });

  it('effectivePendingOpacity: neo bù ×1,5 cho đường hex đậm (warm/silver/ice)', () => {
    const at = (pendingOpacity: 35 | 50 | 65 | 80) =>
      effectivePendingOpacity(
        { ...DEFAULT_TYPING_DISPLAY, baseColor: 'ice', pendingOpacity },
        'neo',
      );
    expect(at(35)).toBe(53);
    expect(at(50)).toBe(75);
    expect(at(65)).toBe(98);
    expect(at(80)).toBe(100);
  });
});

function makeWord(id: string, word: string, input: string, nextSpace = true): Word {
  return { id, raw: word, word, type: 'word', input, status: 'pending', nextSpace };
}

function makeSegments(): Segment[] {
  return [
    {
      id: 'seg-0', startTime: 0, endTime: 8, text: 'Alpha beta', translation: 'Dịch không',
      words: [makeWord('w-0-0', 'Alpha', 'Alpha'), makeWord('w-0-1', 'beta', 'beta', false)],
    },
    {
      id: 'seg-1', startTime: 10, endTime: 18, text: 'Gamma delta', translation: 'Dịch một',
      words: [makeWord('w-1-0', 'Gamma', ''), makeWord('w-1-1', 'delta', '', false)],
    },
    {
      id: 'seg-2', startTime: 20, endTime: 28, text: 'Epsilon zeta', translation: 'Dịch hai',
      words: [makeWord('w-2-0', 'Epsilon', ''), makeWord('w-2-1', 'zeta', '', false)],
    },
  ];
}

function mountTypingArea() {
  return mount(
    createElement(TypingArea, {
      segments: makeSegments(),
      segmentIndex: 1,
      wordIndex: 0,
      charIndex: 0,
      isSpace: false,
      isEnd: false,
      mode: 'follow' as const,
      showTranslation: true,
      onWordClick: vi.fn(),
      allowHoverTip: false,
      onJumpToSegment: vi.fn(),
    }),
  );
}

describe('SÂN KHẤU GÕ SÁNG NEO — TypingArea nối đúng đường màu theo theme', () => {
  it('neo + ice: câu đang gõ mang hex neo 95%, câu đã xong 80%', () => {
    useSettingsStore.getState().updateSettings({
      theme: 'neo',
      typingDisplay: { ...DEFAULT_TYPING_DISPLAY, baseColor: 'ice' },
    });
    const el = mountTypingArea();
    const sentences = el.querySelectorAll('.sentence');
    expect(sentences.length).toBe(3);
    // jsdom serialize hex trong color-mix thành rgb(): #083A57 = rgb(8, 58, 87).
    expect(sentences[0].getAttribute('style')).toContain('rgb(8, 58, 87)');
    expect(sentences[0].getAttribute('style')).toContain('80%');
    expect(sentences[1].getAttribute('style')).toContain('rgb(8, 58, 87)');
    expect(sentences[1].getAttribute('style')).toContain('95%');
    expect(sentences[2].getAttribute('style')).toContain('95%');
  });

  it('classic + ice: giữ hex gốc và nấc 90/60 như trước đợt', () => {
    useSettingsStore.getState().updateSettings({
      typingDisplay: { ...DEFAULT_TYPING_DISPLAY, baseColor: 'ice' },
    });
    const el = mountTypingArea();
    const sentences = el.querySelectorAll('.sentence');
    // #BAE6FD serialize thành rgb(186, 230, 253).
    expect(sentences[0].getAttribute('style')).toContain('rgb(186, 230, 253)');
    expect(sentences[0].getAttribute('style')).toContain('60%');
    expect(sentences[1].getAttribute('style')).toContain('rgb(186, 230, 253)');
    expect(sentences[1].getAttribute('style')).toContain('90%');
  });

  it("neo + white: không inline màu, vẫn đi class text-white/90 như classic", () => {
    useSettingsStore.getState().updateSettings({ theme: 'neo' });
    const el = mountTypingArea();
    const sentences = el.querySelectorAll('.sentence');
    expect(sentences[1].getAttribute('style') ?? '').not.toContain('color-mix');
    expect(sentences[1].className).toContain('text-white/90');
    expect(sentences[0].className).toContain('text-white/60');
  });

  it('ký tự chưa gõ: neo nhận opacity đã bù 0,64 (mặc định 50), classic giữ 0,5', () => {
    const pendingStyleOf = (el: HTMLElement) => {
      const span = [...el.querySelectorAll('.sentence span')].find((s) =>
        (s.getAttribute('style') ?? '').includes('opacity'),
      );
      return span?.getAttribute('style') ?? '';
    };
    const elClassic = mountTypingArea();
    expect(pendingStyleOf(elClassic)).toContain('opacity: 0.5');
    act(() => root.unmount());
    container.remove();
    useSettingsStore.getState().updateSettings({ theme: 'neo' });
    const elNeo = mountTypingArea();
    expect(pendingStyleOf(elNeo)).toContain('opacity: 0.64');
  });

  it('dòng dịch mang class segment-translation + data-tier đúng trạng thái ở cả hai theme', () => {
    const el = mountTypingArea();
    const translations = el.querySelectorAll('.segment-translation');
    expect(translations.length).toBe(3);
    expect(translations[0].getAttribute('data-tier')).toBe('completed');
    expect(translations[1].getAttribute('data-tier')).toBe('active');
    expect(translations[2].getAttribute('data-tier')).toBe('upcoming');
  });
});

describe('SÂN KHẤU GÕ SÁNG NEO — class scope của Học từ', () => {
  it('ký tự chưa gõ của Học từ cũng được bù opacity theo theme (classic 0,5 / neo 0,64)', () => {
    const item: VocabSessionItem = {
      id: 'item-1',
      word: 'simmer',
      kind: 'review',
      position: 0,
      stage: 'follow',
      stages: ['follow', 'listen', 'spell'],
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
        forms: [],
        tags: [],
      },
    };
    const mountCard = () =>
      mount(
        createElement(StudyCard, {
          item,
          sessionId: 'sess-1',
          submitting: false,
          onWrongKey: vi.fn(),
          onTypingDone: vi.fn(),
          onIdentifySubmit: vi.fn(),
        }),
      );
    const pendingStyleOf = (el: HTMLElement) =>
      [...el.querySelectorAll('span')]
        .map((s) => s.getAttribute('style') ?? '')
        .find((st) => st.includes('opacity')) ?? '';
    expect(pendingStyleOf(mountCard())).toContain('opacity: 0.5');
    act(() => root.unmount());
    useSettingsStore.getState().updateSettings({ theme: 'neo' });
    expect(pendingStyleOf(mountCard())).toContain('opacity: 0.64');
  });

  it('StudyCard mang .study-card và StudyTypingStage mang .study-typing-stage', () => {
    const item: VocabSessionItem = {
      id: 'item-1',
      word: 'simmer',
      kind: 'review',
      position: 0,
      stage: 'follow',
      stages: ['follow', 'listen', 'spell'],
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
        forms: [],
        tags: [],
      },
    };
    const el = mount(
      createElement(StudyCard, {
        item,
        sessionId: 'sess-1',
        submitting: false,
        onWrongKey: vi.fn(),
        onTypingDone: vi.fn(),
        onIdentifySubmit: vi.fn(),
      }),
    );
    expect(el.querySelector('.study-card')).not.toBeNull();
    expect(el.querySelector('.study-card .study-typing-stage')).not.toBeNull();
    // Classic giữ nguyên nền viết cứng của thẻ (class gốc còn đủ).
    expect(el.querySelector('.study-card')?.className).toContain('bg-[#111122]');
  });
});
