// @vitest-environment jsdom
/**
 * Test khoá: tự phục hồi khi URL audio ký sẵn CHẾT giữa buổi học.
 *
 * Bối cảnh: audioUrl là URL ký sẵn (TTL giới hạn kể từ lúc tải dữ
 * liệu bài). Buổi học dài/treo tab quá hạn → kho lưu trữ trả 403 cho
 * các range request tới vùng audio chưa tải → phần tử audio KẸT im
 * lặng (play() resolve nhưng không bao giờ phát, thường không bắn
 * 'error'). useAudio phải tự xin URL mới qua option refreshUrl và áp
 * lại ý định phát/nạp hiện tại; chỉ khi chữa không được mới báo lỗi
 * như hành vi cũ. Không có refreshUrl → hành vi cũ nguyên vẹn.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAudio } from '../../hooks/useAudio';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type AudioApi = ReturnType<typeof useAudio>;

const OLD_URL = 'https://cdn.example/old.mp3';
const SEGMENT = { startTime: 0, endTime: 10 };
const ERROR_MESSAGE =
  'Không phát được âm thanh. Tệp audio có thể bị lỗi hoặc không tải được.';

// Cách play() cư xử ở lượt gọi hiện tại: 'ok' = phát thật (paused=false
// + bắn 'play'), 'stall' = kẹt lặng (resolve nhưng paused giữ true,
// không bắn 'play') — đúng triệu chứng URL chết.
let playBehavior: 'ok' | 'stall' = 'ok';

class FakeAudio {
  static instances: FakeAudio[] = [];
  readyState = 3;
  duration = 100;
  currentTime = 0;
  volume = 1;
  playbackRate = 1;
  paused = true;
  src = '';
  playCalls = 0;
  private listeners = new Map<string, Set<() => void>>();
  constructor() {
    FakeAudio.instances.push(this);
  }
  load() {}
  pause() {
    this.paused = true;
  }
  play() {
    this.playCalls++;
    if (playBehavior === 'ok') {
      this.paused = false;
      this.emit('play');
    }
    return Promise.resolve();
  }
  emit(type: string) {
    [...(this.listeners.get(type) ?? [])].forEach((fn) => fn());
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
let hookOptions: {
  refreshUrl?: () => Promise<string | null>;
  onError?: (message: string) => void;
};
let onErrorMock: ReturnType<typeof vi.fn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

function Harness() {
  audio = useAudio({ mode: 'continuous', ...hookOptions });
  return null;
}

function element(): FakeAudio {
  return FakeAudio.instances[FakeAudio.instances.length - 1];
}

// Chạy hết microtask đang chờ (refreshUrl là async) mà không tiến giờ.
async function flushAsync() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Audio', FakeAudio);
  FakeAudio.instances = [];
  playBehavior = 'ok';
  onErrorMock = vi.fn();
  hookOptions = { onError: onErrorMock };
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useAudio — tự phục hồi URL audio chết', () => {
  it('1. kẹt phát (play resolve, không bao giờ bắn play) → watchdog xin URL mới, áp lại ý định PHÁT khi canplay', async () => {
    const refreshUrl = vi.fn(async () => 'https://cdn.example/new.mp3');
    hookOptions = { onError: onErrorMock, refreshUrl };
    act(() => {
      root.render(createElement(Harness));
    });

    playBehavior = 'stall';
    act(() => {
      audio.playSegment(SEGMENT, OLD_URL);
    });
    expect(element().src).toBe(OLD_URL);
    expect(element().playCalls).toBe(1);
    expect(element().paused).toBe(true);

    // URL mới cần nạp lại metadata mới phát được.
    element().readyState = 0;
    playBehavior = 'ok';

    await advance(5000);

    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(element().src).toBe('https://cdn.example/new.mp3');
    // Chưa canplay → chưa phát lại.
    expect(element().playCalls).toBe(1);
    expect(onErrorMock).not.toHaveBeenCalled();

    act(() => {
      element().emit('canplay');
    });

    // Ý định cũ là PHÁT → play lại đúng câu cũ bằng URL mới.
    expect(element().playCalls).toBe(2);
    expect(onErrorMock).not.toHaveBeenCalled();

    // Đã phát được thật → watchdog không kích hoạt thêm lần nào.
    await advance(10000);
    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(onErrorMock).not.toHaveBeenCalled();
  });

  it('2. refreshUrl trả null khi kẹt → onError như cũ, không lặp vô hạn', async () => {
    const refreshUrl = vi.fn(async () => null);
    hookOptions = { onError: onErrorMock, refreshUrl };
    act(() => {
      root.render(createElement(Harness));
    });

    playBehavior = 'stall';
    act(() => {
      audio.playSegment(SEGMENT, OLD_URL);
    });

    await advance(5000);

    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(onErrorMock).toHaveBeenCalledTimes(1);
    expect(onErrorMock).toHaveBeenCalledWith(ERROR_MESSAGE);

    await advance(120000);
    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(onErrorMock).toHaveBeenCalledTimes(1);
  });

  it('2b. refreshUrl trả URL giống hệt URL cũ → coi như thất bại, onError', async () => {
    const refreshUrl = vi.fn(async () => OLD_URL);
    hookOptions = { onError: onErrorMock, refreshUrl };
    act(() => {
      root.render(createElement(Harness));
    });

    playBehavior = 'stall';
    act(() => {
      audio.playSegment(SEGMENT, OLD_URL);
    });

    await advance(5000);

    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(element().src).toBe(OLD_URL);
    expect(onErrorMock).toHaveBeenCalledTimes(1);
    expect(onErrorMock).toHaveBeenCalledWith(ERROR_MESSAGE);
  });

  it('3. chống lặp 30s + trần 2 lần phục hồi liên tiếp (đường error, ý định chỉ nạp)', async () => {
    let n = 0;
    const refreshUrl = vi.fn(async () => `https://cdn.example/new-${++n}.mp3`);
    hookOptions = { onError: onErrorMock, refreshUrl };
    act(() => {
      root.render(createElement(Harness));
    });

    act(() => {
      audio.loadSegment(SEGMENT, OLD_URL);
    });

    // Lỗi lần 1 → phục hồi 1.
    act(() => {
      element().emit('error');
    });
    await flushAsync();
    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(element().src).toBe('https://cdn.example/new-1.mp3');
    expect(onErrorMock).not.toHaveBeenCalled();

    // Lỗi ngay trong cửa sổ chống lặp → KHÔNG gọi refreshUrl dồn,
    // rơi về onError như cũ.
    act(() => {
      element().emit('error');
    });
    await flushAsync();
    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(onErrorMock).toHaveBeenCalledTimes(1);

    // Qua cửa sổ 30s → phục hồi 2 được phép.
    await advance(31000);
    act(() => {
      element().emit('error');
    });
    await flushAsync();
    expect(refreshUrl).toHaveBeenCalledTimes(2);
    expect(element().src).toBe('https://cdn.example/new-2.mp3');

    // Qua cửa sổ nữa nhưng đã 2 lần LIÊN TIẾP không phát thành công
    // ở giữa → chạm trần: không xin URL nữa, onError.
    await advance(31000);
    act(() => {
      element().emit('error');
    });
    await flushAsync();
    expect(refreshUrl).toHaveBeenCalledTimes(2);
    expect(onErrorMock).toHaveBeenCalledTimes(2);
  });

  it("4. sự kiện 'error' → đi đường phục hồi TRƯỚC; chữa xong thì onError không bị gọi", async () => {
    const refreshUrl = vi.fn(async () => 'https://cdn.example/new.mp3');
    hookOptions = { onError: onErrorMock, refreshUrl };
    act(() => {
      root.render(createElement(Harness));
    });

    act(() => {
      audio.playSegment(SEGMENT, OLD_URL);
    });
    expect(element().playCalls).toBe(1);

    // Đang phát thì URL chết → phần tử bắn 'error'.
    act(() => {
      element().emit('error');
    });
    await flushAsync();

    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(element().src).toBe('https://cdn.example/new.mp3');
    // Ý định là PHÁT → phát lại bằng URL mới; không báo lỗi.
    expect(element().playCalls).toBe(2);
    expect(onErrorMock).not.toHaveBeenCalled();
  });

  it('5. không truyền refreshUrl → hành vi cũ nguyên vẹn (error → onError ngay; kẹt → im lặng)', async () => {
    act(() => {
      audio.loadSegment(SEGMENT, OLD_URL);
    });

    act(() => {
      element().emit('error');
    });
    // Báo ngay, không qua đường phục hồi async nào.
    expect(onErrorMock).toHaveBeenCalledTimes(1);
    expect(onErrorMock).toHaveBeenCalledWith(ERROR_MESSAGE);

    onErrorMock.mockClear();
    playBehavior = 'stall';
    act(() => {
      audio.playSegment(SEGMENT, OLD_URL);
    });
    await advance(30000);
    // Không watchdog, không tự phát lại, không báo thêm.
    expect(element().playCalls).toBe(1);
    expect(onErrorMock).not.toHaveBeenCalled();
  });

  it('6. loadSegment (chỉ nạp) rồi error → phục hồi chỉ NẠP lại bằng URL mới, không tự play', async () => {
    const refreshUrl = vi.fn(async () => 'https://cdn.example/new.mp3');
    hookOptions = { onError: onErrorMock, refreshUrl };
    act(() => {
      root.render(createElement(Harness));
    });

    act(() => {
      audio.loadSegment(SEGMENT, OLD_URL);
    });
    expect(element().playCalls).toBe(0);

    act(() => {
      element().emit('error');
    });
    await flushAsync();

    expect(refreshUrl).toHaveBeenCalledTimes(1);
    expect(element().src).toBe('https://cdn.example/new.mp3');
    expect(element().playCalls).toBe(0);
    expect(onErrorMock).not.toHaveBeenCalled();
  });
});
