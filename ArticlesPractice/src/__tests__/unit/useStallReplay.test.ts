// @vitest-environment jsdom
/**
 * Test khoá ĐX-3: tự phát lại câu đang chờ ở chế độ Liền mạch.
 *
 * Bối cảnh (rà soát gõ đoạn văn mục 4): useAudio dừng ở biên câu
 * trong cả hai chế độ phát; trước ĐX-3 trang không tiêu thụ
 * onSegmentEnd nên ở Liền mạch audio đọc hết câu rồi im lặng vô
 * thời hạn cho tới khi người học gõ xong câu. useStallReplay quản
 * lý đợt "kẹt ở biên câu": sau 15 giây không phím gõ nào thì phát
 * lại đúng câu đang chờ, tối đa 2 lần cho một đợt kẹt liên tục ở
 * cùng một câu. Tách câu giữ nguyên tuyệt đối (không bao giờ tự
 * phát lại); người học tự điều khiển audio, chuyển câu, gõ phím,
 * kết thúc buổi hoặc ẩn tab đều huỷ/đặt lại đợt chờ.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  useStallReplay,
  STALL_REPLAY_DELAY_MS,
  STALL_REPLAY_MAX_PER_STALL,
} from '../../hooks/useStallReplay';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type StallApi = ReturnType<typeof useStallReplay>;

let container: HTMLDivElement;
let root: Root;
let api: StallApi;
let onReplay: ReturnType<typeof vi.fn>;
let hookOptions: {
  mode: 'continuous' | 'segmented';
  enabled: boolean;
  isPlaying: boolean;
};

function Harness() {
  api = useStallReplay({ ...hookOptions, onReplay });
  return null;
}

function rerender() {
  act(() => {
    root.render(createElement(Harness));
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function boundary(segIdx = 0) {
  act(() => {
    api.notifyBoundary(segIdx);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  onReplay = vi.fn();
  hookOptions = { mode: 'continuous', enabled: true, isPlaying: false };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  rerender();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useStallReplay — ĐX-3 tự phát lại câu đang chờ (Liền mạch)', () => {
  it('(a) kẹt 15 giây ở biên câu → phát lại đúng 1 lần, không sớm hơn', () => {
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS - 1);
    expect(onReplay).not.toHaveBeenCalled();
    advance(1);
    expect(onReplay).toHaveBeenCalledTimes(1);
    // Đợt chờ đã thoát khi phát lại — không tự bắn tiếp khi chưa
    // có biên câu mới.
    advance(STALL_REPLAY_DELAY_MS * 3);
    expect(onReplay).toHaveBeenCalledTimes(1);
  });

  it('(b) kẹt tiếp sau mỗi lần phát lại → phát tới trần 2 lần rồi dừng hẳn', () => {
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS);
    expect(onReplay).toHaveBeenCalledTimes(1);
    // Audio phát lại xong, chạm biên lần nữa → đợt chờ tiếp theo
    // trong CÙNG đợt kẹt (bộ đếm không đặt lại).
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS);
    expect(onReplay).toHaveBeenCalledTimes(2);
    expect(STALL_REPLAY_MAX_PER_STALL).toBe(2);
    // Chạm biên lần thứ ba: đã ở trần — im lặng vĩnh viễn cho đợt
    // kẹt này dù chờ bao lâu.
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS * 5);
    expect(onReplay).toHaveBeenCalledTimes(2);
  });

  it('(c) có phím gõ → đặt lại bộ đếm và huỷ hẹn giờ đang chờ', () => {
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS - 1000);
    act(() => {
      api.notifyActivity();
    });
    // Hẹn giờ cũ (bắn sau 1 giây nữa) đã bị huỷ: mốc 15 giây tính
    // lại từ phím vừa gõ.
    advance(1000);
    expect(onReplay).not.toHaveBeenCalled();
    advance(STALL_REPLAY_DELAY_MS - 1000);
    expect(onReplay).toHaveBeenCalledTimes(1);
  });

  it('(c2) phím gõ sau khi đã chạm trần → bộ đếm đặt lại, đợt kẹt mới được phát lại tiếp', () => {
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS);
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS);
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS * 2);
    expect(onReplay).toHaveBeenCalledTimes(2);
    // Người học gõ một phím (vẫn chưa xong câu) rồi lại kẹt: đây
    // là đợt kẹt MỚI — bộ đếm về 0, phát lại được phép trở lại.
    act(() => {
      api.notifyActivity();
    });
    advance(STALL_REPLAY_DELAY_MS);
    expect(onReplay).toHaveBeenCalledTimes(3);
  });

  it('(d) chuyển câu → huỷ đợt chờ của câu cũ, không phát lại', () => {
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS - 1000);
    act(() => {
      api.notifySegmentChange(1);
    });
    advance(STALL_REPLAY_DELAY_MS * 3);
    expect(onReplay).not.toHaveBeenCalled();
  });

  it('(e) chế độ Tách câu → không bao giờ tự phát lại', () => {
    hookOptions = { mode: 'segmented', enabled: true, isPlaying: false };
    rerender();
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS * 5);
    expect(onReplay).not.toHaveBeenCalled();
  });

  it('(e2) đang chờ ở Liền mạch mà đổi sang Tách câu → đợt chờ bị huỷ', () => {
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS - 1000);
    hookOptions = { mode: 'segmented', enabled: true, isPlaying: false };
    rerender();
    advance(STALL_REPLAY_DELAY_MS * 3);
    expect(onReplay).not.toHaveBeenCalled();
  });

  it('(f) người học tự bấm phát/dừng (điều khiển thủ công) → không tự phát lại', () => {
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS - 1000);
    act(() => {
      api.notifyUserControl();
    });
    advance(STALL_REPLAY_DELAY_MS * 3);
    expect(onReplay).not.toHaveBeenCalled();
  });

  it('(g) tab đang ẩn tại thời điểm hẹn giờ bắn → không phát lại', () => {
    boundary(0);
    Object.defineProperty(document, 'hidden', {
      value: true,
      configurable: true,
    });
    try {
      advance(STALL_REPLAY_DELAY_MS * 2);
      expect(onReplay).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'hidden', {
        value: false,
        configurable: true,
      });
    }
  });

  it('(h) audio đã tự phát tiếp (isPlaying) khi hẹn giờ bắn → không phát lại chồng', () => {
    boundary(0);
    hookOptions = { mode: 'continuous', enabled: true, isPlaying: true };
    rerender();
    advance(STALL_REPLAY_DELAY_MS * 2);
    expect(onReplay).not.toHaveBeenCalled();
  });

  it('(i) buổi luyện đã kết thúc (enabled=false) → huỷ đợt chờ, không phát lại', () => {
    boundary(0);
    advance(STALL_REPLAY_DELAY_MS - 1000);
    hookOptions = { mode: 'continuous', enabled: false, isPlaying: false };
    rerender();
    advance(STALL_REPLAY_DELAY_MS * 3);
    expect(onReplay).not.toHaveBeenCalled();
  });
});
