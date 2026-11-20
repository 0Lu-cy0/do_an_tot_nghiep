import { useCallback, useEffect, useRef, useState } from 'react';
import type { Segment, Word, Stats, Progress } from '../types';
import { parseText, shouldAutoSkip } from '../utils/textParser';
import { foldedCharsEqual } from '../utils/foldDiacritics';
import { useProgress } from './useProgress';

interface TypingEngineOptions {
  segments: Segment[];
  articleId: string;
  /** PM-01: chế độ "Gõ cả dấu câu" đã chốt tại thời điểm mở bài. */
  punctuationMode?: boolean;
  onSegmentChange?: (segmentIndex: number) => void;
  // TT-02 đợt 1: callback nhận kèm `segments` CHỐT tại thời điểm
  // hoàn thành (đọc từ stateRef — nguồn authoritative đồng bộ,
  // không phải state React chưa kịp render) để trang trích chi
  // tiết lỗi theo từ đúng lúc này; consumer cũ bỏ qua tham số hai.
  onComplete?: (stats: Stats, segments: Segment[]) => void;
  onCorrectKey?: () => void;
  onWrongKey?: () => void;
  /**
   * KEY-SOUND-GAPS (2026-11-06): kênh "phím trung tính" — phím vật
   * lý được ấn trong phiên đang chạy nhưng không đúng cũng không
   * sai: Backspace và Space/dấu phẩy ở input rỗng (nhánh PM-01).
   * Trước đây hai phím này im lặng hẳn, làm gãy cảm giác gõ (user
   * báo: xoá ký tự mà không có tiếng phím). Consumer nối vào tiếng
   * click phím thường; engine chỉ gọi, không đổi điểm/trạng thái.
   */
  onNeutralKey?: () => void;
  /**
   * Vá 2026-10-26 (sau kiểm chứng trực quan đợt phím tắt tự sửa):
   * trang sở hữu engine khai báo các tổ hợp phím ĐÃ ĐƯỢC NGƯỜI DÙNG
   * GÁN cho hành động điều khiển của trang (bảng phím tắt tự sửa).
   * Sự kiện khớp khai báo → engine NHƯỜNG HẲN cho handler của trang:
   * không gõ, không preventDefault (trang tự lo khâu đó). Đây là mở
   * rộng của cơ chế "nhường parent" vốn có cho Tab/Escape, và là
   * điểm chốt duy nhất đáng tin cậy cho bất biến "tổ hợp đã gán thì
   * không bao giờ thành ký tự gõ": hai listener cùng trên window
   * chạy theo thứ tự ĐĂNG KÝ (engine trước, handler trang sau) nên
   * preventDefault/stopPropagation ở trang không rút lại được ký tự
   * engine đã chốt — trúng duy nhất lớp Shift+ký tự, vì Ctrl/Meta/
   * Alt engine đã return sớm còn phím tên engine đã nhường sẵn.
   * Không truyền (vd trang Học từ) → hành vi y như cũ.
   */
  isReservedChord?: (e: KeyboardEvent) => boolean;
  /**
   * Đợt tiến trình theo tài khoản (2026-10-26): phát mỗi khi
   * engine ghi bản ghi tiến trình vào localStorage — trang sở
   * hữu dùng để đồng bộ bản ghi đó lên server. `immediate` =
   * lượt ghi chốt lúc ẩn tab/rời trang (trang gửi ngay bằng
   * keepalive, không gom). Không truyền → không đồng bộ (hành
   * vi cũ nguyên vẹn).
   */
  onProgressSaved?: (progress: Progress, event: { immediate: boolean }) => void;
}

interface TypingState {
  segmentIndex: number;
  wordIndex: number;
  charIndex: number;
  isSpace: boolean;  // Waiting for space between words
  isEnd: boolean;
  segments: Segment[];
}

/**
 * True when the typed input of a word contains at least one wrong character.
 * So sánh theo luật GẬP DẤU PHỤ (đợt vá 2026-11-16): gõ ký tự gốc
 * cho ký tự có dấu ("e" cho "é" trong "café") là ĐÚNG — trước đây
 * so nguyên ký tự khiến các từ có dấu phụ không bao giờ gõ đúng
 * được. Mặt chữ đích giữ nguyên dạng gốc; chỉ phép chấm mới gập.
 */
function wordHadError(word: Word): boolean {
  if (word.input.length === 0) return false;
  for (let i = 0; i < word.input.length; i++) {
    const expected = word.word[i];
    if (!expected || !foldedCharsEqual(word.input[i], expected)) {
      return true;
    }
  }
  return false;
}

/**
 * ĐX-1: bản "chỉ đọc" của moveToNextWord — tìm từ gõ được tiếp theo
 * sau vị trí (segIdx, wIdx) mà KHÔNG chạm vào trạng thái (không đánh
 * dấu skipped). Dùng ở trạng thái chờ Space để xem trước ký tự đầu
 * của từ mới trước khi quyết định phím gõ liền có được nhận hay là
 * phím thừa trung tính (ngoại lệ dấu câu của PM-01).
 */
function peekNextTypeableWord(
  segments: Segment[],
  segIdx: number,
  wIdx: number,
): { word: Word; segmentIndex: number; wordIndex: number } | null {
  let si = segIdx;
  let wi = wIdx + 1;
  while (si < segments.length) {
    const seg = segments[si];
    while (wi < seg.words.length) {
      if (!shouldAutoSkip(seg.words[wi])) {
        return { word: seg.words[wi], segmentIndex: si, wordIndex: wi };
      }
      wi++;
    }
    si++;
    wi = 0;
  }
  return null;
}

export function useTypingEngine(options: TypingEngineOptions) {
  const { segments: rawSegments, articleId, punctuationMode, onSegmentChange, onComplete, onCorrectKey, onWrongKey, onNeutralKey, isReservedChord, onProgressSaved } = options;
  const punctuationOn = punctuationMode ?? false;

  const [state, setState] = useState<TypingState>({
    segmentIndex: 0,
    wordIndex: 0,
    charIndex: 0,
    isSpace: false,
    isEnd: false,
    segments: [],
  });

  // Authoritative state mirror. Every mutation goes through commit(), which
  // updates this ref SYNCHRONOUSLY before calling setState — so rapid
  // keystrokes between React renders never read stale state, and no side
  // effects (counters, callbacks, persistence) ever happen inside a
  // setState updater (FE-01: updaters must be pure; StrictMode may invoke
  // them twice).
  const stateRef = useRef(state);
  stateRef.current = state;

  // Stats tracking
  // FE-01: a word is finalized exactly once, when it is completed, based on
  // whether its final input contains an error. countedRef maps
  // word.id -> hadError for every finalized word, so Backspace can reopen
  // a word and subtract exactly its contribution — no more farming, no
  // dedupe-by-word-string undercounting.
  const wrongWordsSet = useRef<Set<string>>(new Set());
  const correctCount = useRef(0);
  const wrongCount = useRef(0);
  const countedRef = useRef<Map<string, boolean>>(new Map());
  const completedRef = useRef(false);

  // ĐX-2 (rà soát gõ đoạn văn 2026-11-20): bốn callback của nơi gọi đi
  // qua ref trung gian — nơi gọi (trang Practice) truyền callback âm
  // thanh dạng arrow nội tuyến và onSegmentChange bọc useAudio (object
  // mới mỗi render) nên identity đổi MỖI lần render; nếu để chúng trong
  // deps của typeChar/handleBackspace thì handleKeyDown sinh lại liên
  // tục và listener keydown bị gỡ/đăng lại theo từng phím gõ. Qua ref,
  // lời gọi luôn tới bản callback MỚI NHẤT (gán lại mỗi render, đúng
  // mẫu handleBackspaceRef/finishPracticeRef của chính file này) trong
  // khi typeChar/handleKeyDown giữ identity ổn định — listener chỉ
  // đăng ký một lần. Hành vi gọi không đổi: cùng callback, cùng thời
  // điểm, cùng đối số.
  const onSegmentChangeRef = useRef(onSegmentChange);
  onSegmentChangeRef.current = onSegmentChange;
  const onCorrectKeyRef = useRef(onCorrectKey);
  onCorrectKeyRef.current = onCorrectKey;
  const onWrongKeyRef = useRef(onWrongKey);
  onWrongKeyRef.current = onWrongKey;
  const onNeutralKeyRef = useRef(onNeutralKey);
  onNeutralKeyRef.current = onNeutralKey;

  // FE-06: elapsed time is measured from wall-clock timestamps, not by
  // counting setInterval ticks (hidden tabs throttle intervals and made
  // WPM explode). startStampRef is when the current run started;
  // elapsedBaseRef accumulates seconds from previous runs (resume/pause).
  const startStampRef = useRef(Date.now());
  const elapsedBaseRef = useRef(0);
  const runningRef = useRef(false);

  const getElapsedSeconds = useCallback(() => {
    if (!runningRef.current) return elapsedBaseRef.current;
    return elapsedBaseRef.current + Math.floor((Date.now() - startStampRef.current) / 1000);
  }, []);

  // Progress persistence
  const { loadProgress, saveProgress, saveProgressImmediate, clearProgress } = useProgress(articleId, {
    onSave: onProgressSaved,
  });

  const commit = useCallback((next: TypingState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  // ─── Stats finalization (FE-01) ───

  const finalizeWord = useCallback((word: Word) => {
    if (word.type !== 'word' || countedRef.current.has(word.id)) return;
    const hadError = wordHadError(word);
    countedRef.current.set(word.id, hadError);
    if (hadError) {
      wrongCount.current++;
      wrongWordsSet.current.add(word.word.toLowerCase());
      word.status = 'wrong';
    } else {
      correctCount.current++;
      word.status = 'correct';
    }
  }, []);

  const unfinalizeWord = useCallback((word: Word) => {
    const hadError = countedRef.current.get(word.id);
    if (hadError === undefined) return;
    countedRef.current.delete(word.id);
    if (hadError) {
      wrongCount.current = Math.max(0, wrongCount.current - 1);
    } else {
      correctCount.current = Math.max(0, correctCount.current - 1);
    }
    // Note: wrongWordsSet keeps the word (it IS a list of words the user
    // once got wrong — useful for the results screen). Counters stay exact.
  }, []);

  // ─── Position helpers ───

  // Move to next word (handles auto-skip). Marks skipped words as it goes.
  const moveToNextWord = useCallback((segments: Segment[], segIdx: number, wIdx: number): { segmentIndex: number; wordIndex: number; isEnd: boolean } => {
    let si = segIdx;
    let wi = wIdx + 1;

    while (si < segments.length) {
      const seg = segments[si];
      while (wi < seg.words.length) {
        if (shouldAutoSkip(seg.words[wi])) {
          seg.words[wi].input = seg.words[wi].word;
          seg.words[wi].status = 'skipped';
          wi++;
        } else {
          return { segmentIndex: si, wordIndex: wi, isEnd: false };
        }
      }
      si++;
      wi = 0;
    }

    return { segmentIndex: si, wordIndex: wi, isEnd: true };
  }, []);

  // FE-03: normalize an arbitrary (segmentIndex, wordIndex) position to the
  // next typeable word — used by initialize/restore so a restored index at
  // or past the end of a segment (or a segment/article with no typeable
  // words at all) resolves to a valid position or a clean isEnd instead of
  // a permanently stuck currentWord === null.
  const normalizePosition = useCallback((segments: Segment[], segIdx: number, wIdx: number): { segmentIndex: number; wordIndex: number; isEnd: boolean } => {
    const seg = segments[segIdx];
    if (seg && wIdx >= 0 && wIdx < seg.words.length && !shouldAutoSkip(seg.words[wIdx])) {
      return { segmentIndex: segIdx, wordIndex: wIdx, isEnd: false };
    }
    return moveToNextWord(segments, segIdx, wIdx - 1);
  }, [moveToNextWord]);

  // ─── Progress snapshot/save (FE-02 + C-01) ───
  //
  // C-01 (audit 2026-10-25): tiến độ ĐÃ LƯU trước đây lấy thẳng VỊ TRÍ
  // HIỆN TẠI (s.segmentIndex) — nên chỉ cần tua thanh thời gian nhảy tới
  // câu 29 là tiến độ lưu vọt theo dù chưa gõ chữ nào, và lần khôi phục
  // sau đó đánh dấu mọi câu trước mốc nhảy là "đã xong". Nay nguồn lưu
  // là MỐC HOÀN THÀNH LIÊN TỤC THẬT (frontier): câu/từ đầu tiên tính từ
  // đầu bài mà người học CHƯA chốt điểm bằng gõ thật (chưa có trong
  // countedRef). Từ bị seek bỏ qua mang trạng thái 'skipped' và đã bị
  // huỷ chốt nên không bao giờ tính là hoàn thành; từ gõ dở chưa chốt
  // cũng chưa tính. Thống kê lưu kèm được tính lại CHỈ từ các từ đã
  // chốt TRƯỚC mốc này — từ gõ ở câu nhảy tới (sau khoảng trống) không
  // lọt vào bản lưu cho tới khi khoảng trống được gõ lấp thật.
  const frontierProgress = useCallback((segments: Segment[]): {
    segmentIndex: number;
    wordIndex: number;
    stats: { correct: number; wrong: number; wrongWordsSet: string[] };
  } | null => {
    let correct = 0;
    let wrong = 0;
    const wrongSet = new Set<string>();
    for (let si = 0; si < segments.length; si++) {
      const words = segments[si].words;
      for (let wi = 0; wi < words.length; wi++) {
        const w = words[wi];
        if (w.type !== 'word' || shouldAutoSkip(w)) continue;
        const hadError = countedRef.current.get(w.id);
        if (hadError === undefined) {
          return {
            segmentIndex: si,
            wordIndex: wi,
            stats: { correct, wrong, wrongWordsSet: Array.from(wrongSet) },
          };
        }
        if (hadError) {
          wrong++;
          wrongSet.add(w.word.toLowerCase());
        } else {
          correct++;
        }
      }
    }
    return null; // mọi từ gõ được đều đã chốt — không còn mốc dở dang
  }, []);

  // Mốc lưu cao nhất từng đạt trong buổi (kể cả mốc khôi phục lúc mở
  // bài). Tiến độ đã lưu KHÔNG BAO GIỜ lùi: nhảy lùi để gõ lại (C-07)
  // hay Backspace mở lại một từ đều không phá bản lưu cũ; mốc chỉ tiến
  // khi frontier thật bắt kịp/vượt qua nó. Đặt lại trong initialize()
  // (mở bài/học lại từ đầu) và khi hoàn thành bài (clearProgress).
  const progressFloorRef = useRef<{
    segmentIndex: number;
    wordIndex: number;
    stats: { correct: number; wrong: number; wrongWordsSet: string[] };
  } | null>(null);

  const buildProgress = useCallback((): Progress | null => {
    const s = stateRef.current;
    if (s.isEnd || completedRef.current || s.segments.length === 0) return null;
    const frontier = frontierProgress(s.segments);
    if (!frontier) return null;
    const floor = progressFloorRef.current;
    if (
      !floor
      || frontier.segmentIndex > floor.segmentIndex
      || (frontier.segmentIndex === floor.segmentIndex && frontier.wordIndex >= floor.wordIndex)
    ) {
      // Frontier bắt kịp hoặc vượt mốc sàn: nhận frontier làm mốc lưu
      // mới (thống kê kèm frontier cũng mới hơn — vd từ vừa được chốt
      // qua đường gõ liền ở trạng thái chờ Space, ĐX-1).
      progressFloorRef.current = frontier;
    }
    const effective = progressFloorRef.current!;
    return {
      segmentIndex: effective.segmentIndex,
      wordIndex: effective.wordIndex,
      // charIndex của từ dở dang không được khôi phục ở initialize()
      // (luôn bắt đầu từ đầu từ mốc) nên lưu 0 cho khớp thực tế.
      charIndex: 0,
      punctuationMode: punctuationOn,
      stats: effective.stats,
      timeSpent: getElapsedSeconds(),
      savedAt: new Date().toISOString(),
    };
  }, [getElapsedSeconds, frontierProgress, punctuationOn]);

  const saveCurrentProgress = useCallback(() => {
    const progress = buildProgress();
    if (progress) saveProgress(progress);
  }, [buildProgress, saveProgress]);

  // Latest snapshot builder for the unmount/pagehide effect.
  const buildProgressRef = useRef(buildProgress);
  buildProgressRef.current = buildProgress;

  // FE-02: persist on unmount and when the tab is hidden/closed — the old
  // code only saved when crossing a segment boundary, using the pre-update
  // state, so progress within a segment (and the newest position) was lost.
  useEffect(() => {
    const saveNow = () => {
      const progress = buildProgressRef.current();
      if (progress) saveProgressImmediate(progress);
    };
    const onPageHide = () => saveNow();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      saveNow();
    };
  }, [saveProgressImmediate]);

  // ─── Finish ───

  // Assigned below; initialize needs it for the "nothing to type" case.
  const finishPracticeRef = useRef<() => void>(() => {});

  // ─── Initialize ───

  const initialize = useCallback(() => {
    const parsed: Segment[] = rawSegments.map(seg => ({
      ...seg,
      // Deterministic word ids per segment (FE-17) so stats bookkeeping by
      // id stays valid across re-parses.
      words: parseText(seg.text, seg.id, { punctuationMode: punctuationOn }),
    }));

    countedRef.current = new Map();
    completedRef.current = false;

    // Try to load saved progress — FE-02/FE-03: validate it strictly,
    // discard anything malformed instead of restoring a broken position.
    const saved = loadProgress();
    // PM-01: tiến độ lưu ở chế độ dấu câu KHÁC với chế độ hiện tại là
    // không dùng được — hai cách parse cho ra dãy token khác nhau nên
    // wordIndex đã lưu trỏ sang từ khác hẳn. Coi như không hợp lệ (bắt
    // đầu lại từ đầu) thay vì khôi phục sai vị trí. Tiến độ cũ chưa có
    // trường này được hiểu là chế độ tắt, khớp mặc định.
    const savedIsValid = !!saved
      && Number.isInteger(saved.segmentIndex)
      && Number.isInteger(saved.wordIndex)
      && (saved.punctuationMode ?? false) === punctuationOn
      && saved.segmentIndex >= 0
      && saved.segmentIndex < parsed.length
      && saved.wordIndex >= 0
      && !!saved.stats
      && Number.isFinite(saved.stats.correct)
      && Number.isFinite(saved.stats.wrong);

    let start: { segmentIndex: number; wordIndex: number; isEnd: boolean };

    if (savedIsValid && saved) {
      // Restore: mark previous words as completed (input = full word) and
      // register them as finalized WITHOUT recounting — the counters come
      // from the saved stats. hadError is approximated from the saved
      // wrong-words list so Backspace can still subtract correctly-ish.
      const savedWrong = new Set((saved.stats.wrongWordsSet || []).map(w => w.toLowerCase()));
      for (let si = 0; si < parsed.length; si++) {
        for (let wi = 0; wi < parsed[si].words.length; wi++) {
          if (si < saved.segmentIndex || (si === saved.segmentIndex && wi < saved.wordIndex)) {
            const w = parsed[si].words[wi];
            w.input = w.word;
            w.status = 'correct';
            if (w.type === 'word') {
              countedRef.current.set(w.id, savedWrong.has(w.word.toLowerCase()));
            }
          }
        }
      }

      wrongWordsSet.current = new Set(saved.stats.wrongWordsSet || []);
      correctCount.current = saved.stats.correct;
      wrongCount.current = saved.stats.wrong;
      elapsedBaseRef.current = saved.timeSpent || 0;

      start = normalizePosition(parsed, saved.segmentIndex, saved.wordIndex);
    } else {
      if (saved && !savedIsValid) {
        clearProgress();
      }
      wrongWordsSet.current = new Set();
      correctCount.current = 0;
      wrongCount.current = 0;
      elapsedBaseRef.current = 0;

      start = normalizePosition(parsed, 0, 0);
    }

    startStampRef.current = Date.now();
    runningRef.current = !start.isEnd;

    // C-01: chốt mốc sàn của buổi từ trạng thái vừa khôi phục/tạo mới —
    // phải làm NGAY tại đây (không chờ lần lưu đầu tiên), vì hành động
    // đầu tiên của người học có thể là nhảy lùi/xoá, và frontier quét
    // tại thời điểm đó đã lùi khỏi mốc khôi phục rồi.
    progressFloorRef.current = frontierProgress(parsed);

    commit({
      segmentIndex: start.segmentIndex,
      wordIndex: start.wordIndex,
      charIndex: 0,
      isSpace: false,
      isEnd: start.isEnd,
      segments: parsed,
    });

    // FE-03/FE-20: article with no typeable words at all — finish cleanly
    // (zeroed stats) instead of leaving a stuck blank typing area.
    if (start.isEnd && parsed.length > 0) {
      setTimeout(() => finishPracticeRef.current(), 0);
    }
  }, [rawSegments, loadProgress, clearProgress, normalizePosition, commit, punctuationOn, frontierProgress]);

  // ─── Key handling ───

  // Phần xử lý MỘT ký tự gõ được (nhánh chờ Space + nhánh gõ thường)
  // của handleKeyDown, tách thành typeChar dùng chung: mỗi ký tự đi đủ
  // chốt điểm một lần theo word.id / lưu tiến độ / callback âm thanh
  // như một phím gõ thật.
  const typeChar = useCallback((key: string) => {
    const s = stateRef.current;
    if (s.isEnd || s.segments.length === 0) return;

    const currentSeg = s.segments[s.segmentIndex];
    if (!currentSeg) return;

    const currentWord = currentSeg.words[s.wordIndex];
    if (!currentWord) return;

    // PM-01: Space và dấu "," ấn khi từ hiện tại chưa có ký tự nào
    // (đầu từ mới tinh) là phím thừa VÔ HẠI — không ghi ký tự sai.
    // Trước đây hai phím này rơi vào nhánh gõ thường và thành ký tự
    // sai đầu tiên của từ mới (người học ấn Space/dấu phẩy theo thói
    // quen sau một từ dính dấu câu bị auto-skip là trúng ngay). Chốt
    // này chỉ kích hoạt khi input RỖNG nên không giao nhau với nhánh
    // chờ Space (input của từ vừa gõ luôn đầy — xem ĐX-1 bên dưới)
    // hay nhánh BS-01 của Đội 19 (từ đã đầy nhưng chưa chốt — input
    // cũng đầy).
    if ((key === ' ' || key === ',') && currentWord.input.length === 0) {
      // KEY-SOUND-GAPS: vẫn là phím vật lý được ấn giữa phiên —
      // phát tiếng click trung tính, ngoài ra giữ nguyên no-op.
      onNeutralKeyRef.current?.();
      return;
    }

    // Phần gõ vào TỪ HIỆN TẠI (nhánh BS-01 + nhánh gõ thường), tách
    // thành hàm nội bộ đọc state MỚI NHẤT từ stateRef tại thời điểm
    // gọi: luồng chính gọi nó sau khi qua các chốt PM-01/chờ Space,
    // và đường ĐX-1 (gõ liền thay Space) gọi lại ĐÚNG MỘT LẦN trên
    // state mới sau khi đã chuyển từ — phím chỉ được tiêu thụ một
    // lần, không đệ quy qua trạng thái chờ Space lần nữa (từ mới dù
    // gõ một phím là đầy và lại vào chờ Space thì phím đó cũng
    // không bị xử lý thêm lần nào nữa).
    const typeIntoCurrentWord = (k: string) => {
      const st = stateRef.current;
      if (st.isEnd || st.segments.length === 0) return;
      const stSeg = st.segments[st.segmentIndex];
      if (!stSeg) return;
      const stWord = stSeg.words[st.wordIndex];
      if (!stWord) return;

      // BS-01: the current word is fully typed but NOT finalized
      // (charIndex at its end, isSpace false, input intact). This state
      // is only reachable by Backspace reopening a completed word. The
      // old code fell through to `expectedChar === undefined` below and
      // silently swallowed EVERY printable key — letters and Space
      // alike — so the keyboard looked hard-locked and only Backspace
      // still worked. Now:
      //  - Space re-confirms the word: finalize it again and advance
      //    exactly as if Space had been pressed at the space wait (the
      //    keypress IS the separator, so a nextSpace word advances
      //    directly instead of re-entering the wait).
      //  - Any other key is an extra key with no slot to land in:
      //    report it as a wrong key (sound only), but change nothing —
      //    the word is unfinalized and will be judged when re-completed,
      //    so flipping its stats here would corrupt the counts.
      if (stWord.word.length > 0 && st.charIndex >= stWord.word.length) {
        if (k === ' ') {
          const newSegments = [...st.segments];
          const seg = { ...newSegments[st.segmentIndex] };
          const words = [...seg.words];
          const word: Word = { ...words[st.wordIndex] };
          words[st.wordIndex] = word;
          seg.words = words;
          newSegments[st.segmentIndex] = seg;

          finalizeWord(word);
          words[st.wordIndex] = { ...word }; // carry the status set by finalizeWord

          const prevSegIdx = st.segmentIndex;
          const next = moveToNextWord(newSegments, st.segmentIndex, st.wordIndex);

          commit({
            ...st,
            segments: newSegments,
            segmentIndex: next.segmentIndex,
            wordIndex: next.wordIndex,
            charIndex: 0,
            isSpace: false,
            isEnd: next.isEnd,
          });

          if (next.isEnd) {
            finishPracticeRef.current();
          } else {
            if (next.segmentIndex !== prevSegIdx) {
              onSegmentChangeRef.current?.(next.segmentIndex);
            }
            saveCurrentProgress();
          }

          onCorrectKeyRef.current?.();
        } else {
          onWrongKeyRef.current?.();
        }
        return;
      }

      // Normal typing: compare key with expected character
      const expectedChar = stWord.word[st.charIndex];
      if (!expectedChar) return;

      // Gập dấu phụ như wordHadError: phím gốc cho ký tự có dấu là
      // phím đúng (tiếng phím đúng, không beep lỗi) — nhất quán chấm.
      const isCorrect = foldedCharsEqual(k, expectedChar);

      // Build the next state synchronously (outside any setState updater).
      const newSegments = [...st.segments];
      const seg = { ...newSegments[st.segmentIndex] };
      const words = [...seg.words];
      const word: Word = { ...words[st.wordIndex], input: words[st.wordIndex].input + k };
      words[st.wordIndex] = word;
      seg.words = words;
      newSegments[st.segmentIndex] = seg;

      const newCharIndex = st.charIndex + 1;

      if (newCharIndex >= word.word.length) {
        // Word finished — finalize its stats exactly once (FE-01).
        finalizeWord(word);
        words[st.wordIndex] = { ...word }; // carry the status set by finalizeWord

        if (word.nextSpace) {
          // Wait for space
          commit({
            ...st,
            segments: newSegments,
            charIndex: newCharIndex,
            isSpace: true,
          });
          saveCurrentProgress();
        } else {
          // No space needed, move to next word directly
          const prevSegIdx = st.segmentIndex;
          const next = moveToNextWord(newSegments, st.segmentIndex, st.wordIndex);

          commit({
            ...st,
            segments: newSegments,
            segmentIndex: next.segmentIndex,
            wordIndex: next.wordIndex,
            charIndex: 0,
            isSpace: false,
            isEnd: next.isEnd,
          });

          if (next.isEnd) {
            finishPracticeRef.current();
          } else {
            if (next.segmentIndex !== prevSegIdx) {
              onSegmentChangeRef.current?.(next.segmentIndex);
            }
            saveCurrentProgress();
          }
        }
      } else {
        commit({
          ...st,
          segments: newSegments,
          charIndex: newCharIndex,
        });
      }

      if (!isCorrect) {
        onWrongKeyRef.current?.();
      } else {
        onCorrectKeyRef.current?.();
      }
    };

    // If waiting for space
    if (s.isSpace) {
      if (key === ' ') {
        // Space pressed, move to next word
        const prevSegIdx = s.segmentIndex;
        const next = moveToNextWord(s.segments, s.segmentIndex, s.wordIndex);

        commit({
          ...s,
          segmentIndex: next.segmentIndex,
          wordIndex: next.wordIndex,
          charIndex: 0,
          isSpace: false,
          isEnd: next.isEnd,
        });

        if (next.isEnd) {
          finishPracticeRef.current();
        } else {
          if (next.segmentIndex !== prevSegIdx) {
            onSegmentChangeRef.current?.(next.segmentIndex);
          }
          saveCurrentProgress();
        }

        onCorrectKeyRef.current?.();
      } else {
        // ĐX-1 (user chốt 20/11/2026 — THAY hành vi FE-08 cũ): phím ký
        // tự gõ trong lúc đang chờ Space KHÔNG còn lật từ vừa gõ thành
        // sai. FE-08 cũ trừ correctCount, cộng wrongCount, đưa từ vào
        // wrongWordsSet và beep lỗi dù người học chỉ gõ liền chữ đầu
        // của từ sau theo thói quen gõ thật — điểm khựng lớn nhất của
        // luồng gõ đoạn văn. Nay: từ vừa gõ GIỮ NGUYÊN kết quả đã chốt
        // (đúng vẫn đúng, sai vẫn sai, bộ đếm không đổi), engine tự
        // chuyển sang từ tiếp theo đúng như đường Space ở trên (qua
        // moveToNextWord — kèm tự điền/bỏ qua các token
        // shouldAutoSkip, đổi câu, lưu tiến độ), rồi xử lý chính phím
        // đó như ký tự đầu của từ mới qua typeIntoCurrentWord. Phím
        // chỉ được tiêu thụ đúng một lần và KHÔNG đi qua một
        // KeyboardEvent tổng hợp nào (bài học cũ của FE-08 về đua
        // thứ tự phím vẫn giữ).
        //
        // Ngoại lệ PM-01: phím dấu câu/ký hiệu (không phải chữ cái/
        // chữ số) mà KHÔNG khớp ký tự đầu mong đợi của từ mới thì là
        // phím thừa TRUNG TÍNH — không chuyển từ, giữ nguyên trạng
        // thái chờ Space, chỉ phát tiếng click trung tính như
        // Space/dấu phẩy ở input rỗng. Khớp ký tự đầu của từ mới
        // (theo luật gập dấu) thì xử lý bình thường như trên.
        const isLetterOrDigitKey = /[\p{L}\p{N}]/u.test(key);
        if (!isLetterOrDigitKey) {
          const peek = peekNextTypeableWord(s.segments, s.segmentIndex, s.wordIndex);
          const firstChar = peek?.word.word[0];
          if (!firstChar || !foldedCharsEqual(key, firstChar)) {
            onNeutralKeyRef.current?.();
            return;
          }
        }

        const prevSegIdx = s.segmentIndex;
        const next = moveToNextWord(s.segments, s.segmentIndex, s.wordIndex);

        commit({
          ...s,
          segmentIndex: next.segmentIndex,
          wordIndex: next.wordIndex,
          charIndex: 0,
          isSpace: false,
          isEnd: next.isEnd,
        });

        if (next.isEnd) {
          // Không còn từ mới để nhận phím: phím này đóng vai trò dấu
          // phân cách như Space — kết thúc bài, tiếng phím đúng như
          // đường Space.
          finishPracticeRef.current();
          onCorrectKeyRef.current?.();
          return;
        }

        if (next.segmentIndex !== prevSegIdx) {
          onSegmentChangeRef.current?.(next.segmentIndex);
        }
        saveCurrentProgress();

        typeIntoCurrentWord(key);
      }
      return;
    }

    typeIntoCurrentWord(key);
  }, [moveToNextWord, saveCurrentProgress, finalizeWord, commit]);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    // FE-04: never steal keys from other UI or the OS/browser.
    // - Ctrl/Meta/Alt combos are shortcuts (copy, select-all, reload...).
    // - IME composition sessions (dead keys, IME tích hợp của hệ điều
    //   hành) must not be intercepted.
    // - Keys aimed at form fields or an open dialog belong to that UI.
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (e.key === 'Dead' || e.key === 'Process') return;
    const target = e.target as HTMLElement | null;
    if (
      target
      && (target.tagName === 'INPUT'
        || target.tagName === 'TEXTAREA'
        || target.tagName === 'SELECT'
        || target.isContentEditable
        || target.closest?.('[role="dialog"]'))
    ) {
      return;
    }

    // Tổ hợp trang đã giữ chỗ cho hành động điều khiển (bảng phím
    // tắt tự sửa của người dùng) → nhường hẳn, xem ghi chú
    // isReservedChord ở TypingEngineOptions. Đặt TRƯỚC mọi xử lý
    // gõ và sau các guard FE-04/IME/target ở trên: sự kiện đang
    // trong phiên IME hoặc nhắm vào ô nhập/dialog thì vẫn thuộc
    // về UI đó như cũ, không tới lượt trang cũng không tới engine.
    if (isReservedChord?.(e)) return;

    const s = stateRef.current;
    if (s.isEnd || s.segments.length === 0) return;

    // Engine nhận phím nguyên trạng ("gõ sao nhận vậy"): không chuẩn
    // hoá, không dịch ngược ký tự nào ở cửa này.
    const key = e.key;

    // Ignore modifier keys, function keys, etc.
    if (key.length > 1 && key !== 'Backspace' && key !== 'Tab' && key !== 'Enter' && key !== 'Escape') {
      return;
    }

    // Tab => replay audio (handled by parent)
    if (key === 'Tab') {
      e.preventDefault();
      return;
    }

    // Escape => show hint (handled by parent)
    if (key === 'Escape') {
      e.preventDefault();
      return;
    }

    // Enter => do nothing
    if (key === 'Enter') {
      return;
    }

    // Backspace
    if (key === 'Backspace') {
      e.preventDefault();
      handleBackspaceRef.current();
      return;
    }

    e.preventDefault();

    typeChar(key);
  }, [typeChar, isReservedChord]);

  // ─── Backspace ───

  const handleBackspace = useCallback(() => {
    const prev = stateRef.current;
    if (prev.isEnd) return;

    // KEY-SOUND-GAPS: Backspace là phím thật được ấn giữa phiên —
    // phát tiếng click trung tính ngay tại đây (sau chốt isEnd),
    // kể cả khi lần ấn này không xoá được ký tự nào, cho nhất quán
    // với cảm giác phím vật lý. Thuần âm thanh, logic xoá bên dưới
    // không đổi.
    onNeutralKeyRef.current?.();

    const newSegments = [...prev.segments];
    let si = prev.segmentIndex;
    let wi = prev.wordIndex;
    let ci = prev.charIndex;
    let isSpace = prev.isSpace;

    // Replace a word immutably inside newSegments and return the copy.
    const replaceWord = (segIdx: number, wordIdx: number, patch: Partial<Word>): Word => {
      const segCopy = { ...newSegments[segIdx] };
      const wordsCopy = [...segCopy.words];
      const updated = { ...wordsCopy[wordIdx], ...patch };
      wordsCopy[wordIdx] = updated;
      segCopy.words = wordsCopy;
      newSegments[segIdx] = segCopy;
      return updated;
    };

    if (isSpace) {
      // BS-02 (user chốt 2026-11-20): ONE Backspace at the space wait
      // cancels the wait, REOPENS the finished word (FE-01: it stops
      // counting until completed again) AND deletes its last
      // character in the same step. The old code only reopened with
      // the input intact, so the first Backspace after completing a
      // word visibly did nothing — a "ghost step" — and a second
      // press was needed to actually delete a character. This is the
      // same ghost-step pattern BS-01 removed at the start of a fresh
      // word; here it survived because the word had not been spaced
      // yet. ci follows the input length (the engine's invariant).
      const word = newSegments[si].words[wi];
      unfinalizeWord(word);
      ci = Math.max(0, word.input.length - 1);
      replaceWord(si, wi, { input: word.input.slice(0, ci), status: 'pending' });
      isSpace = false;
    } else if (ci > 0) {
      // Remove last character of the current (not yet finalized) word
      ci--;
      const word = newSegments[si].words[wi];
      replaceWord(si, wi, { input: word.input.slice(0, ci), status: 'pending' });
    } else if (wi > 0) {
      // Go back to previous word in this segment
      wi--;
      while (wi >= 0 && shouldAutoSkip(newSegments[si].words[wi])) {
        wi--;
      }
      if (wi >= 0) {
        const word = newSegments[si].words[wi];
        if (word.nextSpace) {
          // BS-01: ONE Backspace at the start of a fresh word deletes
          // the space AND reopens the previous word in a single step
          // (unfinalize, back to its end, input intact). The old code
          // only re-entered the waiting-for-space state here, so the
          // first Backspace visibly did nothing (a "ghost step") and a
          // second one was needed to actually reopen the word.
          unfinalizeWord(word);
          replaceWord(si, wi, { status: 'pending' });
          isSpace = false;
          ci = word.word.length;
        } else {
          unfinalizeWord(word);
          ci = Math.max(0, word.word.length - 1);
          replaceWord(si, wi, { input: word.input.slice(0, ci), status: 'pending' });
        }
      } else {
        wi = 0;
        ci = 0;
      }
    } else if (si > 0) {
      // Go back to previous segment
      si--;
      const prevSeg = newSegments[si];
      wi = prevSeg.words.length - 1;
      while (wi >= 0 && shouldAutoSkip(prevSeg.words[wi])) {
        wi--;
      }
      if (wi >= 0) {
        const word = prevSeg.words[wi];
        if (word.nextSpace) {
          // BS-01: same single-step reopen across the segment boundary
          // as in the within-segment branch above.
          unfinalizeWord(word);
          replaceWord(si, wi, { status: 'pending' });
          isSpace = false;
          ci = word.word.length;
        } else {
          unfinalizeWord(word);
          ci = Math.max(0, word.word.length - 1);
          replaceWord(si, wi, { input: word.input.slice(0, ci), status: 'pending' });
        }
      } else {
        wi = 0;
        ci = 0;
      }
    }

    commit({
      ...prev,
      segments: newSegments,
      segmentIndex: si,
      wordIndex: wi,
      charIndex: ci,
      isSpace,
    });
  }, [commit, unfinalizeWord]);

  const handleBackspaceRef = useRef(handleBackspace);
  handleBackspaceRef.current = handleBackspace;

  // ─── Skip sentence ───

  const skipSentence = useCallback(() => {
    const prev = stateRef.current;
    if (prev.isEnd) return;

    const newSegments = [...prev.segments];
    const currentSeg = { ...newSegments[prev.segmentIndex] };
    // Words in a skipped segment must not keep counting toward stats.
    currentSeg.words.forEach(w => unfinalizeWord(w));
    currentSeg.words = currentSeg.words.map(w => ({
      ...w,
      input: w.word,
      status: 'skipped' as const,
    }));
    newSegments[prev.segmentIndex] = currentSeg;

    const next = normalizePosition(newSegments, prev.segmentIndex + 1, 0);

    commit({
      ...prev,
      segments: newSegments,
      segmentIndex: next.segmentIndex,
      wordIndex: next.wordIndex,
      charIndex: 0,
      isSpace: false,
      isEnd: next.isEnd,
    });

    if (next.isEnd) {
      finishPracticeRef.current();
    } else {
      onSegmentChangeRef.current?.(next.segmentIndex);
      saveCurrentProgress();
    }
  }, [normalizePosition, saveCurrentProgress, commit, unfinalizeWord]);

  // ─── Jump to segment (P1-5: đồng bộ seek của player với vị trí gõ) ───
  //
  // Nhảy vị trí gõ sang câu khác khi người dùng tua audio ở chế độ Liền
  // mạch. C-01: lần nhảy này vẫn gọi saveCurrentProgress() như cũ,
  // nhưng buildProgress nay chỉ lưu MỐC HOÀN THÀNH LIÊN TỤC (xem
  // frontierProgress) nên nhảy chỉ đổi vị trí nghe/gõ hiện tại, KHÔNG
  // đẩy tiến độ đã lưu — kể cả bản lưu lúc rời trang (unmount/pagehide
  // dùng cùng buildProgress). Tôn trọng trạng thái đã hoàn
  // thành/chưa của từng câu:
  // - Nhảy TIẾN: phần đã gõ thật của câu hiện tại (các từ trước vị trí gõ,
  //   cộng từ đang chờ Space nếu có) giữ nguyên điểm đã chốt; phần còn lại
  //   của câu hiện tại và mọi câu bị bỏ qua được chốt như skipSentence —
  //   huỷ chốt nếu có rồi đánh dấu 'skipped', không tính vào thống kê.
  // - Nhảy LÙI: các câu từ câu đích trở đi bị xoá sạch (huỷ chốt + input
  //   rỗng + 'pending') để gõ lại từ đầu câu đích; các câu TRƯỚC câu đích
  //   giữ nguyên trạng thái đã hoàn thành và điểm số của chúng.
  const jumpToSegment = useCallback((targetIdx: number) => {
    const prev = stateRef.current;
    if (prev.isEnd || prev.segments.length === 0) return;
    if (targetIdx === prev.segmentIndex) return;
    if (targetIdx < 0 || targetIdx >= prev.segments.length) return;

    const newSegments = prev.segments.map(seg => ({
      ...seg,
      words: seg.words.map(w => ({ ...w })),
    }));

    if (targetIdx > prev.segmentIndex) {
      // Từ đầu tiên bị bỏ qua trong câu hiện tại: từ đang gõ dở (hoặc từ
      // ngay sau từ đang chờ Space — từ chờ Space đã gõ xong, giữ điểm).
      const firstSkippedWord = prev.isSpace ? prev.wordIndex + 1 : prev.wordIndex;
      for (let si = prev.segmentIndex; si < targetIdx; si++) {
        const from = si === prev.segmentIndex ? firstSkippedWord : 0;
        newSegments[si].words = newSegments[si].words.map((w, wi) => {
          if (wi < from) return w;
          unfinalizeWord(w);
          return { ...w, input: w.word, status: 'skipped' as const };
        });
      }
    } else {
      for (let si = targetIdx; si < newSegments.length; si++) {
        newSegments[si].words = newSegments[si].words.map(w => {
          unfinalizeWord(w);
          return { ...w, input: '', status: 'pending' as const };
        });
      }
    }

    const start = normalizePosition(newSegments, targetIdx, 0);

    commit({
      ...prev,
      segments: newSegments,
      segmentIndex: start.segmentIndex,
      wordIndex: start.wordIndex,
      charIndex: 0,
      isSpace: false,
      isEnd: start.isEnd,
    });

    if (start.isEnd) {
      finishPracticeRef.current();
    } else {
      onSegmentChangeRef.current?.(start.segmentIndex);
      saveCurrentProgress();
    }
  }, [normalizePosition, saveCurrentProgress, commit, unfinalizeWord]);

  // ─── Finish / reset ───

  const finishPractice = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;

    // Freeze the clock (FE-06).
    elapsedBaseRef.current = getElapsedSeconds();
    runningRef.current = false;

    // Save completed marker before clearing progress (clearProgress also
    // cancels any pending debounced save — FE-02 resurrection race).
    try {
      localStorage.setItem(
        `practice_completed_${articleId}`,
        JSON.stringify({ completedAt: new Date().toISOString() })
      );
    } catch {
      // Ignore storage errors
    }

    clearProgress();

    // FE-01: total = words actually attempted (finalized), so accuracy is
    // correct / attempted and can legitimately reach 0%.
    const totalWords = correctCount.current + wrongCount.current;
    const timeSpent = elapsedBaseRef.current;
    const wpm = timeSpent > 0 ? Math.round((correctCount.current / timeSpent) * 60) : 0;

    const stats: Stats = {
      totalWords,
      correctWords: correctCount.current,
      wrongWords: wrongCount.current,
      accuracy: totalWords > 0 ? Math.round((correctCount.current / totalWords) * 100) : 0,
      timeSpent,
      wordsPerMinute: wpm,
    };

    commit({ ...stateRef.current, isEnd: true });
    onComplete?.(stats, stateRef.current.segments);
  }, [clearProgress, onComplete, articleId, getElapsedSeconds, commit]);

  finishPracticeRef.current = finishPractice;

  // Reset / restart
  const reset = useCallback(() => {
    try {
      localStorage.removeItem(`practice_completed_${articleId}`);
    } catch {
      // Ignore storage errors
    }
    clearProgress();
    initialize();
  }, [clearProgress, initialize, articleId]);

  // Initialize on mount
  useEffect(() => {
    if (rawSegments.length > 0) {
      initialize();
    }
  }, [rawSegments, initialize]);

  // Attach keydown listener
  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleKeyDown]);

  // Get current word
  const currentWord: Word | null = state.segments[state.segmentIndex]?.words[state.wordIndex] || null;
  const currentSegment: Segment | null = state.segments[state.segmentIndex] || null;

  // Get elapsed time (wall-clock based — FE-06)
  const getElapsedTime = useCallback(() => getElapsedSeconds(), [getElapsedSeconds]);

  return {
    ...state,
    currentWord,
    currentSegment,
    wrongWordsSet: wrongWordsSet.current,
    // ĐX-2: bản chụp bộ đếm chốt điểm FE-01 (đọc tại thời điểm render).
    // Mọi lần finalize/unfinalize đều nằm trong một thao tác có commit()
    // ngay sau đó (gõ/Backspace/bỏ câu/nhảy câu/khôi phục) nên bản chụp
    // lúc render luôn khớp bộ đếm thật — trang Practice đọc thẳng hai số
    // này cho số liệu trực tiếp thay vì quét lại status của toàn bài sau
    // mỗi phím. Đây cũng là nguồn của thống kê cuối buổi (finishPractice)
    // nên số trực tiếp và số cuối buổi không thể lệch nhau.
    correctCount: correctCount.current,
    wrongCount: wrongCount.current,
    getElapsedTime,
    skipSentence,
    jumpToSegment,
    reset,
    handleKeyDown,
  };
}
