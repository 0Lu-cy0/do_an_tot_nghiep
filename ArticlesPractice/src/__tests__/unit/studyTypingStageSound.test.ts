// @vitest-environment jsdom
/**
 * Test tiếng phím ở StudyTypingStage (trang Học từ) — vá lỗi user báo
 * 2026-10-28: gõ từ ở Học từ im lặng hoàn toàn trong khi bên luyện
 * đoạn văn (PracticePage) có tiếng click phím + beep lỗi.
 *
 * StudyTypingStage nay nối cùng hook useKeyboardSound theo đúng khuôn
 * PracticePage: onCorrectKey → click, onWrongKey → beep, onComplete
 * của engine → chime. Test mock tầng phát WebAudio (utils/keySound +
 * AudioContext) nhưng chạy hook và settings store THẬT để khẳng định
 * luôn cơ chế gác: tắt tiếng phím trong Cài đặt thì Học từ cũng im,
 * đổi skin thì tiếng đổi theo.
 *
 * Cập nhật đợt GÕ NGHIÊM KHẮC (2026-11-21): StudyTypingStage đổi
 * sang engine riêng useVocabTypingEngine và prop engineScope của
 * engine Practice cũ đã bị gỡ — test bỏ engineScope khi render.
 * Các khẳng định tiếng phím giữ nguyên vì hợp đồng callback
 * (onCorrectKey/onWrongKey/onComplete) không đổi.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const buffers = vi.hoisted(() => ({
  KEY: { kind: 'key-click' } as unknown as AudioBuffer,
  BEEP: { kind: 'beep' } as unknown as AudioBuffer,
  CHIME: { kind: 'chime' } as unknown as AudioBuffer,
  CELEB: { kind: 'celebration' } as unknown as AudioBuffer,
}));

vi.mock('../../utils/keySound', () => ({
  generateKeyClickBuffer: vi.fn(() => buffers.KEY),
  generateBeepBuffer: vi.fn(() => buffers.BEEP),
  generateChimeBuffer: vi.fn(() => buffers.CHIME),
  generateCelebrationBuffer: vi.fn(() => buffers.CELEB),
  playBufferWithGain: vi.fn(),
}));

class FakeAudioContext {
  state = 'running';
  sampleRate = 44100;
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
}
vi.stubGlobal('AudioContext', FakeAudioContext);

import * as keySound from '../../utils/keySound';
import StudyTypingStage, { type TypingStageKind } from '../../components/vocab/StudyTypingStage';
import { useSettingsStore } from '../../hooks/useSettings';
import type { VocabSessionItem } from '../../services/vocab';

const playSpy = keySound.playBufferWithGain as unknown as ReturnType<typeof vi.fn>;
const clickSpy = keySound.generateKeyClickBuffer as unknown as ReturnType<typeof vi.fn>;

function playedBuffers(): unknown[] {
  return playSpy.mock.calls.map((c) => c[1]);
}

function makeItem(overrides: Partial<VocabSessionItem> = {}): VocabSessionItem {
  return {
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
      forms: ['simmers', 'simmered', 'simmering'],
      tags: [],
    },
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

async function renderStage(
  stage: TypingStageKind,
  spies: { onWrongKey: ReturnType<typeof vi.fn>; onDone: ReturnType<typeof vi.fn> }
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(StudyTypingStage, {
        item: makeItem({ stage }),
        stage,
        onWrongKey: spies.onWrongKey,
        onDone: spies.onDone,
      })
    );
  });
}

function typeKey(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
}

function makeSpies() {
  return { onWrongKey: vi.fn(), onDone: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Settings thật: bật tiếng phím + hiệu ứng, skin mặc định.
  useSettingsStore.getState().updateSettings({
    keyboardSoundEnabled: true,
    effectsEnabled: true,
    keySoundSkin: 'mechanical',
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
});

describe('StudyTypingStage — tiếng phím như PracticePage', () => {
  it('follow: gõ đúng một ký tự → phát tiếng click, không tính sai', async () => {
    const spies = makeSpies();
    await renderStage('follow', spies);
    typeKey('s');
    expect(playedBuffers()).toEqual([buffers.KEY]);
    expect(spies.onWrongKey).not.toHaveBeenCalled();
  });

  it('follow: gõ sai → phát beep lỗi VÀ vẫn báo parent đếm lỗi như cũ', async () => {
    const spies = makeSpies();
    await renderStage('follow', spies);
    typeKey('x');
    expect(playedBuffers()).toEqual([buffers.BEEP]);
    expect(spies.onWrongKey).toHaveBeenCalledTimes(1);
    expect(spies.onDone).not.toHaveBeenCalled();
  });

  it('listen (dictation): gõ đúng → vẫn có tiếng click', async () => {
    const spies = makeSpies();
    await renderStage('listen', spies);
    typeKey('s');
    expect(playedBuffers()).toEqual([buffers.KEY]);
  });

  it('spell: gõ sai → phát beep lỗi', async () => {
    const spies = makeSpies();
    await renderStage('spell', spies);
    typeKey('x');
    expect(playedBuffers()).toEqual([buffers.BEEP]);
    expect(spies.onWrongKey).toHaveBeenCalledTimes(1);
  });

  it('gõ xong cả từ → chime hoàn thành + onDone đúng một lần', async () => {
    const spies = makeSpies();
    await renderStage('follow', spies);
    for (const ch of 'simmer') typeKey(ch);
    expect(spies.onDone).toHaveBeenCalledTimes(1);
    expect(playedBuffers()).toContain(buffers.CHIME);
    // Mỗi ký tự đúng đều click đúng một lần (6 ký tự của "simmer").
    expect(playedBuffers().filter((b) => b === buffers.KEY)).toHaveLength(6);
  });

  it('đổi skin trong Cài đặt → tiếng click sinh theo skin mới (đọc tươi từ store)', async () => {
    useSettingsStore.getState().updateSettings({ keySoundSkin: 'deep' });
    const spies = makeSpies();
    await renderStage('follow', spies);
    typeKey('s');
    expect(clickSpy).toHaveBeenCalled();
    expect(clickSpy.mock.calls[clickSpy.mock.calls.length - 1]?.[1]).toBe('deep');
  });

  it('tắt tiếng phím trong Cài đặt → gõ đúng/sai đều im, nhưng đếm lỗi vẫn chạy', async () => {
    useSettingsStore.getState().updateSettings({ keyboardSoundEnabled: false });
    const spies = makeSpies();
    await renderStage('follow', spies);
    typeKey('s');
    typeKey('x');
    expect(playSpy).not.toHaveBeenCalled();
    expect(spies.onWrongKey).toHaveBeenCalledTimes(1);
  });
});
