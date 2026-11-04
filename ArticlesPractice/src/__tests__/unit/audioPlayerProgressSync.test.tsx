// @vitest-environment jsdom
/**
 * Test hồi quy — fill và núm của thanh tiến độ AudioPlayer phải khớp nhau:
 *  - Lỗi gốc: fill có transition-[width] duration-75 trong khi núm trượt
 *    bám progress trực tiếp → mỗi lần progress đổi, transition bị đặt lại
 *    mục tiêu nên fill vĩnh viễn chạy sau vị trí phát thật và lệch với núm
 *    (user chụp: núm ở cuối câu ~97% mà fill mới ~65%).
 *  - Quy tắc khoá bước: fill và núm dùng CÙNG một hiệu ứng trượt tuyến
 *    tính 100ms (transition-[width] cho fill, transition-[left,opacity]
 *    cho núm — cùng duration-100 + ease-linear) nên di chuyển như một.
 *    Cấm để chỉ một trong hai có transition.
 *  - Khi đang kéo (pointerdown → isScrubbing), cả hai KHÔNG còn class
 *    transition để bám tay tức thì.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import AudioPlayer from '../../components/AudioPlayer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

function audioPlayerProps(progress: number) {
  return {
    isPlaying: true,
    speed: 1,
    volume: 80,
    currentTime: 65,
    duration: 100,
    progress,
    onPlayPause: vi.fn(),
    onReplay: vi.fn(),
    onSpeedChange: vi.fn(),
    onVolumeChange: vi.fn(),
    onSeek: vi.fn(),
    audioMode: 'segmented' as const,
    onAudioModeChange: vi.fn(),
    segmentIndex: 0,
    totalSegments: 5,
  };
}

// Fill là div con của rãnh (track) mang style width theo %; núm là div
// tuyệt đối mang style left dạng calc(...% - 6px). Quét theo style nội
// tuyến để không phụ thuộc thứ tự/class trang trí.
function findFill(slider: Element): HTMLDivElement {
  const el = Array.from(slider.querySelectorAll('div')).find(d => (d as HTMLDivElement).style.width !== '');
  if (!el) throw new Error('Không tìm thấy fill của thanh tiến độ');
  return el as HTMLDivElement;
}

function findThumb(slider: Element): HTMLDivElement {
  const el = Array.from(slider.querySelectorAll('div')).find(d => (d as HTMLDivElement).style.left.includes('calc('));
  if (!el) throw new Error('Không tìm thấy núm trượt của thanh tiến độ');
  return el as HTMLDivElement;
}

describe('Thanh tiến độ — fill và núm khớp cùng một progress', () => {
  it('progress = 0.65: width của fill = 65% và left của núm = calc(65% - 6px)', () => {
    mount(createElement(AudioPlayer, audioPlayerProps(0.65)));
    const slider = container.querySelector('[role="slider"]')!;
    expect(slider.getAttribute('aria-valuenow')).toBe('65');

    const fill = findFill(slider);
    const thumb = findThumb(slider);
    expect(fill.style.width).toBe('65%');
    expect(thumb.style.left).toBe('calc(65% - 6px)');
  });

  it('fill và núm dùng CÙNG hiệu ứng trượt tuyến tính 100ms (khoá bước)', () => {
    mount(createElement(AudioPlayer, audioPlayerProps(0.65)));
    const slider = container.querySelector('[role="slider"]')!;
    const fill = findFill(slider);
    const thumb = findThumb(slider);
    expect(fill.className).toContain('transition-[width]');
    expect(fill.className).toContain('duration-100');
    expect(fill.className).toContain('ease-linear');
    expect(thumb.className).toContain('transition-[left,opacity]');
    expect(thumb.className).toContain('duration-100');
    expect(thumb.className).toContain('ease-linear');
  });

  it('khi đang kéo (pointerdown), fill và núm KHÔNG còn class transition (bám tay tức thì)', () => {
    mount(createElement(AudioPlayer, audioPlayerProps(0.65)));
    const slider = container.querySelector('[role="slider"]')!;
    act(() => {
      slider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    });
    const fill = findFill(slider);
    const thumb = findThumb(slider);
    expect(fill.className).not.toContain('transition-[width]');
    expect(thumb.className).not.toContain('transition-[left,opacity]');
  });
});
