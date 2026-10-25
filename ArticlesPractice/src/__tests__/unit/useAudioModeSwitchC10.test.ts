// @vitest-environment jsdom
/**
 * Test khoá C-10: đổi chế độ phát Liền mạch ↔ Tách câu khi đang tạm
 * dừng phải cập nhật đồng hồ hiển thị NGAY (theo phạm vi mới), không
 * chờ lần phát tiếp theo.
 *
 * Trước khi sửa: currentTime/duration/progress của useAudio chỉ tính
 * lại trong vòng requestAnimationFrame lúc đang phát hoặc khi
 * load/play segment — đổi mode lúc pause thì số của chế độ cũ đứng
 * yên. Nay useAudio tính lại hiển thị ngay khi mode đổi.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAudio } from '../../hooks/useAudio';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type AudioApi = ReturnType<typeof useAudio>;

// Audio giả tối thiểu: readyState >= 1 để loadSegment áp vị trí ngay,
// duration/currentTime điều khiển được từ test.
class FakeAudio {
  readyState = 3;
  duration = 100;
  currentTime = 30;
  volume = 1;
  playbackRate = 1;
  paused = true;
  src = '';
  private listeners = new Map<string, Set<() => void>>();
  load() {}
  pause() { this.paused = true; }
  play() { this.paused = false; return Promise.resolve(); }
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
let mode: 'continuous' | 'segmented';

function Harness() {
  audio = useAudio({ mode });
  return null;
}

function render() {
  act(() => {
    root.render(createElement(Harness));
  });
}

beforeEach(() => {
  vi.stubGlobal('Audio', FakeAudio);
  mode = 'continuous';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe('C-10 — đổi chế độ phát cập nhật đồng hồ ngay', () => {
  it('pause ở giữa câu, đổi Liền mạch → Tách câu: hiển thị thành thời gian trong câu ngay', () => {
    act(() => {
      audio.loadSegment({ startTime: 20, endTime: 40 }, '/audio.mp3');
    });
    // Liền mạch: hiển thị toàn bài (con trỏ giả đang ở 30/100).
    expect(audio.currentTime).toBe(30);
    expect(audio.duration).toBe(100);
    expect(audio.progress).toBeCloseTo(0.3);

    mode = 'segmented';
    render();

    // Tách câu: 30 tuyệt đối = giây thứ 10 trong câu 20–40, độ dài câu 20.
    expect(audio.currentTime).toBe(10);
    expect(audio.duration).toBe(20);
    expect(audio.progress).toBeCloseTo(0.5);

    mode = 'continuous';
    render();

    // Quay lại Liền mạch: trở về số toàn bài ngay, không chờ phát tiếp.
    expect(audio.currentTime).toBe(30);
    expect(audio.duration).toBe(100);
    expect(audio.progress).toBeCloseTo(0.3);
  });
});
