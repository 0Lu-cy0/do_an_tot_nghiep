import { useCallback, useEffect, useMemo, useRef } from 'react';

/**
 * ĐX-3 (2026-11-20): giảm khoảng lặng audio ở chế độ phát LIỀN MẠCH.
 *
 * Bối cảnh (rà soát gõ đoạn văn, mục 4): useAudio dừng ở biên câu
 * hiện tại trong cả hai chế độ phát và trang trước đây không tiêu
 * thụ onSegmentEnd — ở Liền mạch, audio đọc hết câu rồi im lặng vô
 * thời hạn cho tới khi người học gõ xong câu đó. Người gõ chậm /
 * kẹt ở một câu sẽ nghe "đọc một câu — lặng — đọc một câu" và phải
 * tự nhớ phím nghe lại.
 *
 * Hook này quản lý trạng thái "đang chờ gõ ở biên câu": trang báo
 * vào (notifyBoundary) khi useAudio bắn onSegmentEnd — tín hiệu DUY
 * NHẤT của "dừng do chạm biên câu", phân biệt dứt khoát với tạm
 * dừng do người dùng bấm (đi qua pause()/togglePlay() của useAudio,
 * không bắn onSegmentEnd). Nếu sau STALL_REPLAY_DELAY_MS không có
 * phím gõ nào và audio vẫn chưa phát tiếp, hook gọi onReplay để
 * phát lại đúng câu đang chờ, tối đa STALL_REPLAY_MAX_PER_STALL lần
 * cho một đợt kẹt liên tục ở cùng một câu.
 *
 * Đặt lại toàn bộ (bộ đếm + hẹn giờ) khi: có phím gõ
 * (notifyActivity — riêng phím gõ còn hẹn LẠI 15 giây nếu vẫn đang
 * chờ, vì "kẹt" được tính từ phím gần nhất), chuyển câu
 * (notifySegmentChange), người học tự điều khiển audio
 * (notifyUserControl: bấm phát/dừng/nghe lại/tua), đổi chế độ phát
 * hoặc buổi luyện kết thúc (qua options mode/enabled).
 *
 * Tương tác với tự phục hồi URL của useAudio: phục hồi chỉ chạy khi
 * có một lần THỬ PHÁT đang diễn ra (watchdog sau playSegment/
 * replaySegment, sự kiện error). Trạng thái chờ ở đây chỉ vào được
 * qua onSegmentEnd — tức audio đã phát thật tới biên câu — nên khi
 * đang chờ thì không có đợt phục hồi nào đang chạy; ngược lại, nếu
 * lần phát lại của hook kẹt vì URL chết, onSegmentEnd không bao giờ
 * bắn và hook không hẹn giờ tiếp — hai cơ chế không chồng lệnh.
 */

/** ĐX-3: lặng quá thời gian này ở biên câu (không phím gõ nào) thì tự phát lại câu đang chờ. */
export const STALL_REPLAY_DELAY_MS = 15_000;
/** ĐX-3: trần số lần tự phát lại cho MỘT đợt kẹt liên tục ở cùng một câu. */
export const STALL_REPLAY_MAX_PER_STALL = 2;

interface UseStallReplayOptions {
  /** Chỉ áp dụng ở 'continuous'; 'segmented' giữ nguyên tuyệt đối. */
  mode: 'continuous' | 'segmented';
  /** Buổi luyện đang diễn ra (chưa hoàn thành). false → vô hiệu hoàn toàn. */
  enabled: boolean;
  /** Audio có đang phát hay không (từ useAudio) — đang phát thì không ở trạng thái chờ. */
  isPlaying: boolean;
  /** Phát lại câu hiện tại (trang nối vào useAudio.replaySegment). */
  onReplay: () => void;
}

export function useStallReplay(options: UseStallReplayOptions) {
  // Options đi qua ref (mẫu của useAudio): các notify* bên dưới là
  // callback ổn định tuyệt đối, luôn đọc giá trị mới nhất, để trang
  // truyền xuống engine/listener mà không làm đổi identity.
  const modeRef = useRef(options.mode);
  modeRef.current = options.mode;
  const enabledRef = useRef(options.enabled);
  enabledRef.current = options.enabled;
  const isPlayingRef = useRef(options.isPlaying);
  isPlayingRef.current = options.isPlaying;
  const onReplayRef = useRef(options.onReplay);
  onReplayRef.current = options.onReplay;

  // Trạng thái đợt kẹt hiện tại.
  const waitingRef = useRef(false);
  const waitingSegmentRef = useRef<number | null>(null);
  const currentSegmentRef = useRef(0);
  const replayCountRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleTimer = useCallback(() => {
    clearTimer();
    if (!waitingRef.current) return;
    if (modeRef.current !== 'continuous' || !enabledRef.current) return;
    if (replayCountRef.current >= STALL_REPLAY_MAX_PER_STALL) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      // Kiểm lại MỌI điều kiện tại thời điểm bắn — trong 15 giây chờ,
      // người học có thể đã chuyển câu, đổi chế độ, kết thúc buổi,
      // ẩn tab, hoặc audio đã tự phát tiếp bằng đường khác.
      if (!waitingRef.current) return;
      if (modeRef.current !== 'continuous' || !enabledRef.current) return;
      if (waitingSegmentRef.current !== currentSegmentRef.current) return;
      if (isPlayingRef.current) {
        waitingRef.current = false;
        return;
      }
      // Tab đang ẩn: không phát lại sau lưng người học; đợt chờ kết
      // thúc tại đây (biên câu/phím gõ tiếp theo sẽ dựng đợt mới).
      if (typeof document !== 'undefined' && document.hidden) {
        waitingRef.current = false;
        return;
      }
      replayCountRef.current++;
      // Thoát trạng thái chờ TRƯỚC khi phát: audio phát lại sẽ chạm
      // biên và notifyBoundary dựng đợt chờ tiếp theo (bộ đếm giữ
      // nguyên để trần 2 lần/đợt kẹt có hiệu lực). Nếu lần phát này
      // kẹt (URL chết → đường phục hồi của useAudio), onSegmentEnd
      // không bắn và hook dừng tại đây — không chồng lệnh phục hồi.
      waitingRef.current = false;
      onReplayRef.current();
    }, STALL_REPLAY_DELAY_MS);
  }, [clearTimer]);

  /** Audio vừa dừng ở BIÊN CÂU (trang nối từ useAudio.onSegmentEnd). */
  const notifyBoundary = useCallback((segmentIndex: number) => {
    if (modeRef.current !== 'continuous' || !enabledRef.current) return;
    waitingRef.current = true;
    waitingSegmentRef.current = segmentIndex;
    currentSegmentRef.current = segmentIndex;
    scheduleTimer();
  }, [scheduleTimer]);

  /** Một phím gõ vừa được xử lý: đợt kẹt tính lại từ đầu. */
  const notifyActivity = useCallback(() => {
    replayCountRef.current = 0;
    // Vẫn đang chờ ở biên câu → hẹn lại 15 giây kể từ phím này
    // ("sau 15 giây không có phím gõ nào" — mốc là phím gần nhất).
    if (waitingRef.current) scheduleTimer();
  }, [scheduleTimer]);

  /** Vị trí gõ đã chuyển câu: đợt kẹt cũ huỷ hẳn. */
  const notifySegmentChange = useCallback((segmentIndex: number) => {
    currentSegmentRef.current = segmentIndex;
    replayCountRef.current = 0;
    waitingRef.current = false;
    clearTimer();
  }, [clearTimer]);

  /**
   * Người học tự điều khiển audio (bấm phát/dừng/nghe lại/tua):
   * tôn trọng ý định thủ công — huỷ đợt chờ, đặt lại bộ đếm. Biên
   * câu tiếp theo (nếu có) sẽ dựng đợt chờ mới qua notifyBoundary.
   */
  const notifyUserControl = useCallback(() => {
    replayCountRef.current = 0;
    waitingRef.current = false;
    clearTimer();
  }, [clearTimer]);

  // Audio bắt đầu phát (bằng bất kỳ đường nào — gồm chính lần phát
  // lại của hook và phát do chuyển câu): không còn "chờ ở biên".
  useEffect(() => {
    if (options.isPlaying) {
      waitingRef.current = false;
      clearTimer();
    }
  }, [options.isPlaying, clearTimer]);

  // Đổi chế độ phát sang Tách câu hoặc buổi luyện kết thúc: vô hiệu
  // hoàn toàn, không giữ đợt chờ nào sống sót qua ranh giới này.
  useEffect(() => {
    if (options.mode !== 'continuous' || !options.enabled) {
      waitingRef.current = false;
      replayCountRef.current = 0;
      clearTimer();
    }
  }, [options.mode, options.enabled, clearTimer]);

  // Dọn hẹn giờ khi rời trang.
  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  return useMemo(
    () => ({
      notifyBoundary,
      notifyActivity,
      notifySegmentChange,
      notifyUserControl,
    }),
    [notifyBoundary, notifyActivity, notifySegmentChange, notifyUserControl],
  );
}
