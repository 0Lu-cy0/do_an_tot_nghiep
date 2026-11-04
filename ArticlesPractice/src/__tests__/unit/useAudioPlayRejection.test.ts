// @vitest-environment jsdom
/**
 * Test khoá: play() bị pause() chen ngang (chuyển câu, bấm dừng nhanh...)
 * sẽ reject bằng AbortError — hành vi bình thường của HTMLAudioElement,
 * KHÔNG phải lỗi phát nhạc. useAudio phải nuốt AbortError im lặng để
 * console khỏi spam; các lỗi thật (vd NotAllowedError của autoplay
 * policy) vẫn phải log warn để không mất dấu vết (FE-05).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAudio } from '../../hooks/useAudio';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type AudioApi = ReturnType<typeof useAudio>;

// Lỗi mà play() sẽ reject ở các lần gọi tới — test gán trước khi gọi API
// của hook, reset trong beforeEach.
let nextPlayError: Error | null = null;

// Audio giả tối thiểu: readyState >= 1 để playSegment áp vị trí + phát
// ngay, play() reject theo nextPlayError khi test yêu cầu.
class FakeAudio {
  readyState = 3;
  duration = 100;
  currentTime = 0;
  volume = 1;
  playbackRate = 1;
  paused = true;
  src = '';
  private listeners = new Map<string, Set<() => void>>();
  load() {}
  pause() { this.paused = true; }
  play() {
    if (nextPlayError) return Promise.reject(nextPlayError);
    this.paused = false;
    return Promise.resolve();
  }
  addEventListener(type: string, fn: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }
}

let container: HTMLDivElement;
let root: Root;
let audio: AudioApi;
let warnSpy: ReturnType<typeof vi.spyOn>;

function Harness() {
  audio = useAudio({ mode: 'continuous' });
  return null;
}

// Chờ các .catch() của play() (microtask) chạy xong trước khi khẳng định.
async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

function makePlayError(name: string, message: string) {
  const err = new Error(message);
  err.name = name;
  return err;
}

beforeEach(() => {
  vi.stubGlobal('Audio', FakeAudio);
  nextPlayError = null;
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(Harness));
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useAudio — play() reject: nuốt AbortError, log lỗi thật', () => {
  it('playSegment: AbortError (pause chen ngang) → KHÔNG log warn', async () => {
    nextPlayError = makePlayError(
      'AbortError',
      'The play() request was interrupted by a call to pause()',
    );

    act(() => {
      audio.playSegment({ startTime: 0, endTime: 10 }, '/audio.mp3');
    });
    await flushMicrotasks();

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('playSegment: NotAllowedError (autoplay policy) → log warn đúng 1 lần', async () => {
    const notAllowed = makePlayError(
      'NotAllowedError',
      "play() failed because the user didn't interact with the document first",
    );
    nextPlayError = notAllowed;

    act(() => {
      audio.playSegment({ startTime: 0, endTime: 10 }, '/audio.mp3');
    });
    await flushMicrotasks();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith('[useAudio] play() bị từ chối:', notAllowed);
  });

  it('replaySegment: AbortError → KHÔNG log warn', async () => {
    // Phát thành công một lần trước để replaySegment có src mà chạy.
    act(() => {
      audio.playSegment({ startTime: 5, endTime: 15 }, '/audio.mp3');
    });
    await flushMicrotasks();
    expect(warnSpy).not.toHaveBeenCalled();

    nextPlayError = makePlayError(
      'AbortError',
      'The play() request was interrupted by a call to pause()',
    );

    act(() => {
      audio.replaySegment();
    });
    await flushMicrotasks();

    expect(warnSpy).not.toHaveBeenCalled();
  });
});
