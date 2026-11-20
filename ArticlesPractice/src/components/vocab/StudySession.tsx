import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Link, useNavigate } from 'react-router-dom';
import AppHeader from '../AppHeader';
import { primaryButtonClassName } from '../ui/Button';
import Skeleton from '../ui/Skeleton';
import CelebrationBurst, { type CelebrationTier } from '../ui/CelebrationBurst';
import StreakMilestoneCelebration from '../StreakMilestoneCelebration';
import StudyCard, { STAGE_LABELS } from './StudyCard';
import WordTagChips from './WordTagChips';
import WordCefrBadge from './WordCefrBadge';
import {
  pickCurrentItem,
  sessionSummary,
  useVocabStore,
} from '../../stores/useVocabStore';
import type { StageFeedback } from '../../stores/useVocabStore';
import { useKeyboardSound } from '../../hooks/useKeyboardSound';
import { prefersReducedMotion } from '../../utils/theme';
import { daysUntilDue, formatStudyMs } from '../../utils/studyTime';
import type { VocabSessionItem } from '../../services/vocab';

/**
 * Màn làm bài trong phiên học (route /learn/session/:sessionId).
 * Mọi vị trí sống ở server: vào màn là nạp lại phiên từ store/API,
 * học dở mở lại đúng item + stage + số sai đã ghi. Cột phải (lg) là
 * danh sách từ của phiên — bấm chỉ XEM NHANH, không đổi vị trí học;
 * mobile thu thành lớp phủ. Thoát phiên phải xác nhận hai bước.
 */

const GRADE_CHIP_LABELS: Record<number, string> = {
  4: 'Dễ',
  3: 'Tốt',
  2: 'Khó',
  1: 'Học lại',
};

// ── ĂN MỪNG ĐỢT 2 — Bề mặt B Học từ (thiết kế B1 trong
// ~/workspace/research_notes/celebration-effects/2026-11-17-design.md,
// dùng chung helper CelebrationBurst của Đợt 1). Hai hàm thuần
// dưới đây là CỔNG của các khoảnh khắc ăn mừng — tách khỏi
// component để khoá bằng test:
//
// - Xong một từ thường: KHÔNG bắn hạt — chỉ micro-pop banner
//   feedback (xem effect trong component).
// - Từ đạt mastered: bắn hạt tầng 1 từ banner — trừ vòng làm lại.
// - Tổng kết phiên: luôn bắn hạt từ thẻ tổng kết; phiên sạch
//   (0 lần sai đã lọc) lên tầng 2, còn lại tầng 1.

/** Tầng ăn mừng ở thẻ tổng kết phiên theo tổng số lần sai đã lọc của phiên. */
export function studySummaryCelebrationTier(totalWrong: number): CelebrationTier {
  return totalWrong === 0 ? 2 : 1;
}

/**
 * Khoảnh khắc xong một từ có được bắn hạt không: chỉ khi từ đạt
 * mastered (sự kiện hiếm — từ rời khỏi vòng học hẳn) và item
 * KHÔNG thuộc vòng làm lại (vòng làm lại không tính lại hạng nên
 * không ăn mừng lại — ở đó chỉ micro-pop như từ thường). Item
 * không còn trong danh sách (trạng thái lạ) thì không lấy cớ đó
 * để chặn một mastered thật.
 */
export function shouldBurstForFeedback(
  feedback: StageFeedback | null,
  items: VocabSessionItem[]
): boolean {
  if (!feedback?.mastered) return false;
  const item = items.find((i) => i.id === feedback.itemId);
  return item?.isRetry !== true;
}

function shortMeaning(item: VocabSessionItem): string | null {
  return item.card?.definitions.find((d) => d.meaning_vi)?.meaning_vi ?? null;
}

function WordListRows({
  items,
  currentId,
  onView,
}: {
  items: VocabSessionItem[];
  currentId: string | null;
  onView: (item: VocabSessionItem) => void;
}) {
  return (
    <ol className="space-y-1">
      {items.map((item) => {
        const isCurrent = item.id === currentId;
        const meaning = shortMeaning(item);
        return (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onView(item)}
              aria-current={isCurrent ? 'true' : undefined}
              className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors ${
                isCurrent
                  ? 'border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)]'
                  : 'border border-transparent hover:bg-white/5'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-4 shrink-0 text-center text-sm ${
                  item.status === 'done'
                    ? 'text-emerald-400'
                    : item.status === 'skipped'
                      ? 'text-white/35'
                      : isCurrent
                        ? 'text-[var(--accent)]'
                        : 'text-white/30'
                }`}
              >
                {item.status === 'done' ? '✓' : item.status === 'skipped' ? '»' : isCurrent ? '●' : '○'}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className={`min-w-0 truncate text-sm font-medium ${isCurrent ? 'text-white' : 'text-white/80'}`}>
                    {item.word}
                    {item.isRetry && <span className="ml-1.5 text-xs text-amber-300">gặp lại</span>}
                  </span>
                  <WordCefrBadge level={item.card?.cefr_level} suggested={item.card?.cefr_suggested} />
                </span>
                <span className="block truncate text-xs text-white/40">
                  {item.card?.phonetic ?? ''}
                  {meaning ? ` · ${meaning}` : ''}
                </span>
                {(item.card?.tags?.length ?? 0) > 0 && (
                  <span className="mt-1 block">
                    <WordTagChips tags={item.card?.tags} />
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export default function StudySession({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate();
  const session = useVocabStore((s) => s.session);
  const items = useVocabStore((s) => s.items);
  const stageWrong = useVocabStore((s) => s.stageWrong);
  const feedback = useVocabStore((s) => s.feedback);
  const submitting = useVocabStore((s) => s.submitting);
  const loading = useVocabStore((s) => s.loading);
  const error = useVocabStore((s) => s.error);
  const resumeSession = useVocabStore((s) => s.resumeSession);
  const noteWrongKey = useVocabStore((s) => s.noteWrongKey);
  const submitStage = useVocabStore((s) => s.submitStage);
  const finishStage = useVocabStore((s) => s.finishStage);
  const settings = useVocabStore((s) => s.settings);
  const loadSettings = useVocabStore((s) => s.loadSettings);
  const abandon = useVocabStore((s) => s.abandon);
  const dismissFeedback = useVocabStore((s) => s.dismissFeedback);
  const loadToday = useVocabStore((s) => s.loadToday);

  const [confirmExit, setConfirmExit] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  // SESSION-LIST-CLOSE: ẩn hẳn cột danh sách từ trên desktop bằng nút ×
  // ở header của panel; mở lại bằng nút "Danh sách từ" ở thanh tiến độ.
  const [listHidden, setListHidden] = useState(false);
  const [viewing, setViewing] = useState<VocabSessionItem | null>(null);

  useEffect(() => {
    if (useVocabStore.getState().session?.id !== sessionId) {
      void resumeSession(sessionId);
    }
  }, [sessionId, resumeSession]);

  // Nhịp dừng cần cấu hình học — vào thẳng màn phiên (không qua
  // trang Học từ, nơi vẫn tự nạp) thì tự nạp để tuỳ chọn áp đúng.
  useEffect(() => {
    if (useVocabStore.getState().settings == null) {
      void loadSettings();
    }
  }, [loadSettings]);

  const sortedItems = useMemo(
    () => [...items].sort((a, b) => a.position - b.position),
    [items]
  );
  const current = session?.status === 'in_progress' ? pickCurrentItem(sortedItems) : null;

  // ── ADVANCE-PAUSE: nhịp dừng sau khi gõ xong một bước gõ ─────
  // Gõ xong một bước gõ, thay vì nộp kết quả ngay như trước, trang
  // đóng băng mốc kết thúc (store.finishStage — durationMs không
  // tính thời gian chờ) rồi chờ theo cấu hình: tự chuyển sau
  // advanceDelayMs, hoặc đứng yên chờ bấm "Tiếp tục"/Enter/Space
  // khi advanceManual. Chế độ "ngay lập tức" (delay 0, không
  // manual) giữ nguyên hành vi cũ. Bước identify không qua đây.
  const advanceDelayMs = settings?.advanceDelayMs ?? 1000;
  const advanceManual = settings?.advanceManual === true;
  const [pendingAdvance, setPendingAdvance] = useState(false);
  const advanceTimerRef = useRef<number | null>(null);
  // Khoá item-stage hiện tại (cùng công thức key của StudyCard) để
  // timer/listener của nhịp chờ chỉ sống trong đúng stage đó.
  const stageKey = current
    ? `${current.id}-${current.stage}-${current.isRetry ? 'retry' : 'main'}`
    : null;
  const stageKeyRef = useRef(stageKey);
  stageKeyRef.current = stageKey;

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current != null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  // Chuyển tiếp sau nhịp dừng (hết giờ chờ tự động hoặc bấm tay).
  const proceedAdvance = useCallback(() => {
    clearAdvanceTimer();
    setPendingAdvance(false);
    void submitStage();
  }, [clearAdvanceTimer, submitStage]);

  const handleTypingDone = useCallback(() => {
    if (!advanceManual && advanceDelayMs === 0) {
      void submitStage();
      return;
    }
    finishStage();
    setPendingAdvance(true);
    if (!advanceManual) {
      clearAdvanceTimer();
      const keyAtSchedule = stageKeyRef.current;
      advanceTimerRef.current = window.setTimeout(() => {
        advanceTimerRef.current = null;
        // Stage đã đổi trong lúc chờ (hầu như không xảy ra) thì
        // không nộp hộ kết quả của stage cũ.
        if (stageKeyRef.current !== keyAtSchedule) return;
        setPendingAdvance(false);
        void submitStage();
      }, advanceDelayMs);
    }
  }, [advanceManual, advanceDelayMs, clearAdvanceTimer, finishStage, submitStage]);

  // Đổi item-stage: dọn nhịp chờ của stage trước (timer + trạng
  // thái chờ). Unmount cũng chạy qua cleanup này.
  useEffect(() => {
    return () => {
      clearAdvanceTimer();
      setPendingAdvance(false);
    };
  }, [stageKey, clearAdvanceTimer]);

  // Chế độ bấm tay: Enter/Space chuyển tiếp khi đang chờ. Bỏ qua
  // khi đang gõ trong ô nhập, và khi focus đang ở một nút khác —
  // lúc đó phím phải kích hoạt chính nút đó như hành vi mặc định
  // của trình duyệt (nút "Tiếp tục" đang focus cũng tự chạy
  // proceedAdvance qua click, tránh hai lệnh chuyển một nhịp).
  useEffect(() => {
    if (!pendingAdvance || !advanceManual) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (target?.closest?.('button') != null) return;
      e.preventDefault();
      proceedAdvance();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingAdvance, advanceManual, proceedAdvance]);
  const doneCount = sortedItems.filter((i) => i.status === 'done' || i.status === 'skipped').length;
  const totalWrongLive =
    sortedItems.reduce((sum, i) => sum + i.wrongTimes, 0) + (current ? stageWrong : 0);
  const summary = useMemo(() => sessionSummary(sortedItems), [sortedItems]);
  // Kết quả vòng làm lại (gõ nghiêm khắc 2026-11-21): suy thuần từ
  // cờ retryPassed server chốt trên từng item — qua sạch / còn sai
  // sau trần vòng. Không item nào có cờ thì màn tổng kết giữ nguyên.
  const retryPassedCount = sortedItems.filter((i) => i.retryPassed === true).length;
  const retryFailedCount = sortedItems.filter((i) => i.retryPassed === false).length;
  const gradeCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const i of sortedItems) {
      if (i.grade != null) counts.set(i.grade, (counts.get(i.grade) ?? 0) + 1);
    }
    return counts;
  }, [sortedItems]);

  // ── ĂN MỪNG (Đợt 2, thiết kế B1) ──────────────────────────
  // Ba khoảnh khắc, mọi dữ kiện đã có ở tầng hiển thị — không
  // đụng store, nhịp dừng ADVANCE-PAUSE hay logic chấm/FSRS:
  // (1) feedback mới → micro-pop banner; (2) feedback mastered
  // → bắn hạt tầng 1 từ banner; (3) phiên chuyển sang completed
  // ngay trong lần mở này → bắn hạt từ thẻ tổng kết (+ tiếng ăn
  // mừng ở tầng cao nhất). Không hiệu ứng nào chạy lúc đang gõ:
  // cả ba đều gắn với khoảnh khắc một từ/một phiên ĐÃ chốt.
  const { playCelebrationSound } = useKeyboardSound();
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const summaryCardRef = useRef<HTMLDivElement | null>(null);
  // Feedback đã xử lý — so bằng DANH TÍNH ĐỐI TƯỢNG (mỗi lượt nộp
  // store tạo object feedback mới, kể cả cùng một item ở vòng làm
  // lại). Khởi tạo bằng feedback đang có sẵn lúc mount: mở lại
  // màn hình với feedback cũ còn treo thì không phát lại hiệu ứng
  // của khoảnh khắc đã qua.
  const feedbackHandledRef = useRef<StageFeedback | null>(
    useVocabStore.getState().feedback
  );
  const [wordBurstKey, setWordBurstKey] = useState<string | null>(null);
  // Id phiên đã từng thấy ở trạng thái CHƯA completed trong lần
  // mount này + id phiên đã bắn tổng kết — cặp gác chống bắn lại
  // khi mở lại một phiên đã completed từ trước.
  const sawActiveSessionRef = useRef<string | null>(null);
  const summaryHandledRef = useRef<string | null>(null);
  const [summaryCelebration, setSummaryCelebration] = useState<{
    sessionId: string;
    tier: CelebrationTier;
  } | null>(null);

  // (1) + (2): micro-pop banner mỗi feedback mới; bắn hạt khi
  // mastered (cổng ở shouldBurstForFeedback). Từ cuối cùng của
  // phiên (không còn item hiện tại) thì KHÔNG bắn hạt ở banner —
  // khoảnh khắc chốt phiên do ăn mừng tổng kết bao trọn.
  useEffect(() => {
    if (!feedback) return;
    if (feedbackHandledRef.current === feedback) return;
    feedbackHandledRef.current = feedback;

    const banner = bannerRef.current;
    if (banner && typeof banner.animate === 'function' && !prefersReducedMotion()) {
      try {
        banner.animate(
          [
            { transform: 'scale(0.98)' },
            { transform: 'scale(1.015)', offset: 0.55 },
            { transform: 'scale(1)' },
          ],
          { duration: 320, easing: 'ease-out' }
        );
      } catch {
        // WAAPI lỗi hiếm — bỏ qua, banner tĩnh vẫn hiển thị.
      }
    }

    if (shouldBurstForFeedback(feedback, items) && pickCurrentItem(items) !== null) {
      setWordBurstKey(`word-${feedback.itemId}`);
    }
  }, [feedback, items]);

  // (3): tổng kết phiên — chỉ bắn khi phiên chuyển sang completed
  // TRONG lần mở này (đã từng thấy nó chưa completed ở mount
  // này). Mở lại phiên đã completed từ trước → sawActive không
  // khớp → hiện tổng kết tĩnh, không bắn, không tiếng.
  useEffect(() => {
    if (!session || session.id !== sessionId) return;
    if (session.status !== 'completed') {
      sawActiveSessionRef.current = session.id;
      return;
    }
    if (sawActiveSessionRef.current !== session.id) return;
    if (summaryHandledRef.current === session.id) return;
    summaryHandledRef.current = session.id;
    const tier = studySummaryCelebrationTier(summary.totalWrong);
    setSummaryCelebration({ sessionId: session.id, tier });
    setWordBurstKey(null);
    // Âm thanh: chỉ tầng cao nhất (phiên sạch) dùng tiếng ăn
    // mừng qua kênh Hiệu ứng — cùng đường Đợt 1 ở Luyện tập.
    // Tầng 1 giữ nguyên âm thanh vốn có của Học từ (chuông chốt
    // stage cuối đã kêu ở StudyTypingStage), không chồng thêm.
    if (tier === 2) {
      playCelebrationSound();
    }
  }, [session, sessionId, summary.totalWrong, playCelebrationSound]);

  const handleAbandon = async () => {
    const ok = await abandon();
    if (ok) {
      void loadToday();
      navigate('/learn');
    }
  };

  // ── Các trạng thái khung ────────────────────────────────
  if (!session && loading) {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-white">
        <AppHeader title="Phiên học" showBackButton />
        <main className="mx-auto max-w-3xl px-4 py-10" aria-busy="true">
          <Skeleton className="h-6 w-1/3 rounded" />
          <Skeleton className="mt-6 h-64 rounded-2xl" />
        </main>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-white">
        <AppHeader title="Phiên học" showBackButton />
        <main className="mx-auto max-w-3xl px-4 py-10 text-center">
          <p role="alert" className="text-sm text-red-300">
            {error ?? 'Không tải được phiên học.'}
          </p>
          <Link
            to="/learn"
            className="mt-5 inline-flex min-h-[44px] items-center rounded-xl border border-white/10 bg-white/5 px-5 py-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/10"
          >
            Về trang Học từ
          </Link>
        </main>
      </div>
    );
  }

  if (session.status === 'completed') {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-white">
        <AppHeader title="Phiên học" showBackButton />
        <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
          <div
            ref={summaryCardRef}
            className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6 text-center sm:p-8"
          >
            <div className="text-4xl" aria-hidden="true">🎉</div>
            {/* ĐỢT 2 — RÀ SOÁT UI/UX (P3): tiêu đề màn hoàn thành phiên (h1 duy nhất của luồng StudySessionPage) dùng font-display như các tiêu đề trang khác */}
            <h1 className="mt-3 font-display text-2xl font-bold">Hoàn thành phiên học</h1>
            <p className="mt-1 text-sm text-white/60">
              Các từ đã được lên lịch ôn theo số lần sai của bạn — tới hạn chúng sẽ tự quay lại.
            </p>

            <dl className="mt-6 grid grid-cols-2 gap-3 text-left sm:grid-cols-4">
              <div className="rounded-xl bg-white/[0.03] px-4 py-3">
                <dt className="text-xs text-white/50">Từ đã học</dt>
                <dd className="mt-1 text-xl font-bold">{summary.doneItems}/{summary.totalItems}</dd>
              </div>
              <div className="rounded-xl bg-white/[0.03] px-4 py-3">
                <dt className="text-xs text-white/50">Tổng số lần sai</dt>
                <dd className="mt-1 text-xl font-bold">{summary.totalWrong}</dd>
              </div>
              <div className="rounded-xl bg-white/[0.03] px-4 py-3">
                <dt className="text-xs text-white/50">Thời gian học</dt>
                <dd className="mt-1 text-xl font-bold">{formatStudyMs(summary.totalDurationMs)}</dd>
              </div>
              <div className="rounded-xl bg-white/[0.03] px-4 py-3">
                <dt className="text-xs text-white/50">Cấu phần phiên</dt>
                <dd className="mt-1 text-sm font-semibold leading-6">
                  {summary.newCount} mới · {summary.reviewCount} ôn · {summary.lookupCount} đã tra
                </dd>
              </div>
            </dl>

            {gradeCounts.size > 0 && (
              <div className="mt-5 flex flex-wrap justify-center gap-2" aria-label="Phân bố hạng ghi nhớ">
                {[4, 3, 2, 1].map((g) =>
                  gradeCounts.get(g) ? (
                    <span
                      key={g}
                      className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/75"
                    >
                      {GRADE_CHIP_LABELS[g]}: {gradeCounts.get(g)} từ
                    </span>
                  ) : null
                )}
              </div>
            )}

            {summary.worstWord && (
              <p className="mt-4 text-sm text-amber-200/90">
                Từ sai nhiều nhất: <strong>{summary.worstWord.word}</strong> ({summary.worstWord.wrongTimes} lần) —
                nó đã vào sổ Từ hay sai để được ưu tiên ôn lại.
              </p>
            )}

            {retryPassedCount + retryFailedCount > 0 && (
              <p className="mt-4 text-sm text-white/70">
                Vòng gặp lại: <strong>{retryPassedCount} từ</strong> đã gõ sạch
                {retryFailedCount > 0 && (
                  <>
                    ; <strong>{retryFailedCount} từ</strong> vẫn còn sai sau các vòng gặp lại
                    và đã ở lại sổ Từ hay sai để ôn tiếp
                  </>
                )}
                .
              </p>
            )}

            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              {/* Cầu nối FSRS (mục 3): phiên ôn sinh từ ván Nối Từ
                  thì đường về chính là game — chỉ hiện cho đúng
                  loại phiên này (sourceConfig.kind do server ghi),
                  các loại phiên khác giữ nguyên hai nút như cũ. */}
              {session.sourceConfig?.kind === 'wordchain_review' && (
                <Link
                  to="/word-chain"
                  className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-6 py-2.5 text-sm font-semibold ${primaryButtonClassName}`}
                >
                  Quay lại Nối Từ
                </Link>
              )}
              <Link
                to="/learn"
                className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-6 py-2.5 text-sm font-semibold ${primaryButtonClassName}`}
              >
                Về trang Học từ
              </Link>
              <Link
                to="/learn/words?book=wrong"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/10 bg-white/5 px-6 py-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/10"
              >
                Xem sổ Từ hay sai
              </Link>
            </div>

            {/* ĂN MỪNG ĐỢT 2: hạt bắn từ tâm thẻ tổng kết khi phiên
                vừa chốt trong lần mở này (cổng + tầng ở effect
                phía trên; mở lại phiên đã completed → fireKey
                null, thẻ tĩnh như cũ). */}
            <CelebrationBurst
              fireKey={
                summaryCelebration?.sessionId === session.id
                  ? `summary-${session.id}`
                  : null
              }
              originRef={summaryCardRef}
              tier={
                summaryCelebration?.sessionId === session.id
                  ? summaryCelebration.tier
                  : 1
              }
            />
            {/* STREAK (2026-11-20): ăn mừng cột mốc chuỗi ngày học +
                toast khôi phục — cùng cổng với ăn mừng tổng kết ở
                trên (chỉ khi phiên vừa chốt trong lần mở này). */}
            <StreakMilestoneCelebration
              active={summaryCelebration?.sessionId === session.id}
              originRef={summaryCardRef}
            />
          </div>
        </main>
      </div>
    );
  }

  if (session.status === 'abandoned') {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-white">
        <AppHeader title="Phiên học" showBackButton />
        <main className="mx-auto max-w-3xl px-4 py-10 text-center">
          <p className="text-sm text-white/70">
            Phiên học này đã được bỏ. Các từ đã học xong trước đó vẫn giữ nguyên lịch ôn.
          </p>
          <Link
            to="/learn"
            className="mt-5 inline-flex min-h-[44px] items-center rounded-xl border border-white/10 bg-white/5 px-5 py-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/10"
          >
            Về trang Học từ
          </Link>
        </main>
      </div>
    );
  }

  // ── Đang học ────────────────────────────────────────────
  const stageIdx = current ? current.stages.indexOf(current.stage) : -1;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <AppHeader title="Phiên học" showBackButton />

      <main className="relative z-10 mx-auto max-w-[var(--container-content)] px-4 py-6 sm:px-6">
        <div className="flex items-start gap-6">
          <div className="mx-auto w-full max-w-3xl flex-1">
            {/* Ôn bù ngày trống (2026-10-26): phiên được server lắp
                từ kho từ đã học vì hôm nay không còn từ đến hạn —
                nói rõ để người học không tưởng đây là từ đến hạn. */}
            {session.sourceConfig?.fillReview === true && (
              <div
                role="status"
                className="mb-4 rounded-xl border border-sky-500/25 bg-sky-500/10 px-4 py-3 text-sm leading-relaxed text-sky-200"
              >
                🔁 <span className="font-semibold">Buổi ôn bù</span> — hôm nay bạn không có
                từ nào đến hạn ôn, các từ dưới đây được chọn ngẫu nhiên từ những từ bạn
                đã học để ôn lại. Học buổi này hoàn toàn tự nguyện.
              </div>
            )}

            {/* Thanh tiến độ phiên */}
            <div className="mb-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <span className="font-semibold text-white">
                  {current
                    ? `Từ ${current.position + 1}/${sortedItems.length}`
                    : `Đã xong ${doneCount}/${sortedItems.length} từ`}
                </span>
                {current && (
                  <span className="text-white/55">
                    Dạng bài: {STAGE_LABELS[current.stage] ?? current.stage}
                  </span>
                )}
                <span className="text-white/55">Số lần sai: {totalWrongLive}</span>
                <button
                  type="button"
                  onClick={() => {
                    // Mobile: mở lớp phủ. Desktop: lớp phủ vốn ẩn (lg:hidden)
                    // nên tác dụng thật là hiện lại panel khi đang bị ẩn.
                    setListOpen(true);
                    setListHidden(false);
                  }}
                  className={`ml-auto inline-flex min-h-[44px] items-center rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/75 transition-colors hover:bg-white/10${listHidden ? '' : ' lg:hidden'}`}
                >
                  Danh sách từ
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmExit(true)}
                  className="inline-flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-white/50 transition-colors hover:bg-white/5 hover:text-white/80 lg:ml-0"
                >
                  Thoát phiên
                </button>
              </div>

              <div
                className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-valuenow={doneCount}
                aria-valuemin={0}
                aria-valuemax={sortedItems.length}
                aria-label="Tiến độ phiên học"
              >
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all"
                  style={{ width: `${sortedItems.length ? (doneCount / sortedItems.length) * 100 : 0}%` }}
                />
              </div>

              {current && (
                <div className="mt-2.5 flex items-center gap-1.5" aria-label={`Các dạng bài của từ hiện tại: ${current.stages.map((s) => STAGE_LABELS[s]).join(', ')}`}>
                  {current.stages.map((s, i) => (
                    <span
                      key={s}
                      title={STAGE_LABELS[s]}
                      className={`h-2 w-2 rounded-full ${
                        i < stageIdx
                          ? 'bg-emerald-400'
                          : i === stageIdx
                            ? 'bg-[var(--accent)] ring-2 ring-[color-mix(in_srgb,var(--accent)_40%,transparent)]'
                            : 'bg-white/15'
                      }`}
                    />
                  ))}
                  <span className="ml-1.5 text-xs text-white/40">
                    {STAGE_LABELS[current.stage]}
                    {stageIdx >= 0 ? ` (${stageIdx + 1}/${current.stages.length})` : ''}
                  </span>
                </div>
              )}
            </div>

            {confirmExit && (
              <div role="alertdialog" aria-label="Xác nhận bỏ phiên" className="mb-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3">
                <p className="text-sm text-amber-100">
                  Bỏ phiên học này? Các từ đã học xong vẫn giữ lịch ôn; phần đang dở sẽ không
                  được tính. Bạn cũng có thể chỉ đóng trang — phiên vẫn mở để học tiếp sau.
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={handleAbandon}
                    className="min-h-[44px] rounded-lg bg-red-500/80 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-500"
                  >
                    Bỏ phiên này
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmExit(false)}
                    className="min-h-[44px] rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white/85 transition-colors hover:bg-white/10"
                  >
                    Học tiếp
                  </button>
                </div>
              </div>
            )}

            {current?.isRetry && (
              <p className="mb-4 rounded-xl border border-amber-400/25 bg-amber-500/[0.08] px-4 py-3 text-sm text-amber-100/90">
                Vòng gặp lại{current.retryRound ? ` — vòng ${current.retryRound}` : ''}: các từ
                từng sai trong phiên được luyện thêm một lượt để nhớ lâu hơn. Lượt này không
                tính lại hạng và không đổi lịch ôn đã chốt.
              </p>
            )}

            {feedback && (
              <div
                ref={bannerRef}
                role="status"
                className="mb-4 flex items-start gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3"
              >
                <p className="flex-1 text-sm leading-relaxed text-emerald-100">
                  {feedback.mastered ? (
                    <>
                      Đã đánh dấu <strong>“{feedback.word}”</strong> là đã thuộc — từ này sẽ
                      không vào phiên học nữa.
                    </>
                  ) : (
                    <>
                      Từ <strong>“{feedback.word}”</strong> — hạng {feedback.gradeLabel}:
                      {feedback.nextDueAt
                        ? daysUntilDue(feedback.nextDueAt) <= 0
                          ? ' sẽ gặp lại ngay hôm nay'
                          : ` sẽ gặp lại sau ${daysUntilDue(feedback.nextDueAt)} ngày`
                        : ''}
                      {feedback.filteredWrong > 0
                        ? ` vì bạn sai ${feedback.filteredWrong} lần ở lượt này.`
                        : ' vì bạn làm đúng hết ở lượt này.'}
                    </>
                  )}
                </p>
                <button
                  type="button"
                  onClick={dismissFeedback}
                  aria-label="Đóng thông báo kết quả từ"
                  className="-mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg text-emerald-200/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  ×
                </button>
              </div>
            )}

            {/* ĂN MỪNG ĐỢT 2: hạt tầng 1 từ banner khi từ đạt
                mastered (fireKey chỉ khác null trong đúng lượt
                feedback đó — cổng ở effect phía trên; từ thường
                và vòng làm lại chỉ có micro-pop trên banner). */}
            <CelebrationBurst
              fireKey={
                wordBurstKey !== null && feedback && wordBurstKey === `word-${feedback.itemId}`
                  ? wordBurstKey
                  : null
              }
              originRef={bannerRef}
              tier={1}
            />

            {error && (
              <p role="alert" className="mb-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
                {error}
              </p>
            )}

            {current ? (
              <StudyCard
                key={`${current.id}-${current.stage}-${current.isRetry ? 'retry' : 'main'}`}
                item={current}
                sessionId={session.id}
                submitting={submitting}
                onWrongKey={noteWrongKey}
                onTypingDone={handleTypingDone}
                onIdentifySubmit={(rating) => void submitStage({ selfRating: rating })}
              />
            ) : (
              <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-8 text-center text-sm text-white/60">
                Đang chốt phiên học…
              </div>
            )}

            {/* ADVANCE-PAUSE: chế độ bấm tay — nút chuyển tiếp hiện
                ngay dưới thẻ học trong lúc chờ; Enter/Space cũng
                chuyển được (listener ở trên). Chế độ tự động không
                hiện gì, chỉ chờ hết độ trễ đã cấu hình. */}
            {pendingAdvance && advanceManual && current && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={proceedAdvance}
                  className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-6 py-2.5 text-sm font-semibold ${primaryButtonClassName}`}
                >
                  Tiếp tục
                </button>
                <p className="mt-2 text-xs text-white/40">
                  Đã gõ xong bước này — bấm Tiếp tục hoặc phím Enter để sang bước tiếp theo.
                </p>
              </div>
            )}
          </div>

          {/* Cột danh sách từ (desktop) — panel LUÔN mount, đóng/mở bằng
              chuyển động ở wrapper: nút × thu chiều ngang về 0 + mờ dần
              trong 300ms (-ml-6 triệt tiêu gap-6 để cột chính trượt về
              giữa), mở lại bằng nút "Danh sách từ" ở thanh tiến độ.
              visibility nằm trong transition nên panel chỉ ẩn hẳn (và rời
              khỏi thứ tự Tab) khi đã thu xong; aside giữ w-80 cố định để
              nội dung không bị bóp chữ trong lúc wrapper thu hẹp. */}
          <div
            className={`sticky top-24 hidden shrink-0 overflow-hidden transition-[width,margin-left,opacity,visibility] duration-300 ease-in-out motion-reduce:transition-none lg:block ${
              listHidden
                ? 'invisible -ml-6 w-0 opacity-0 pointer-events-none'
                : 'visible w-80 opacity-100'
            }`}
          >
            <aside className="max-h-[calc(100vh-8rem)] w-80 overflow-y-auto rounded-2xl border border-white/10 bg-[var(--surface)] p-4" aria-label="Danh sách từ trong phiên">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                  Từ trong phiên ({sortedItems.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setListHidden(true)}
                  aria-label="Ẩn danh sách từ"
                  className="-mr-1 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xl text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                >
                  ×
                </button>
              </div>
              <WordListRows items={sortedItems} currentId={current?.id ?? null} onView={setViewing} />
              <p className="mt-2 px-1 text-xs text-white/35">
                Bấm một từ để xem nhanh — vị trí học không thay đổi.
              </p>
            </aside>
          </div>
        </div>
      </main>

      {/* Lớp phủ danh sách từ (mobile).
          ĐỢT 3 — BIG UPDATE: chuyển sang Base UI Dialog (focus
          trap, Esc, khoá cuộn, trả focus do Base UI lo — trước
          đây sheet không có Esc/focus). lg:hidden giữ trên cả
          Backdrop lẫn Popup như wrapper cũ. Hình giữ nguyên. */}
      {listOpen && (
        <Dialog.Root
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setListOpen(false);
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-popup bg-black/60 lg:hidden" />
            <Dialog.Popup
              aria-modal={true}
              aria-label="Danh sách từ trong phiên"
              className="fixed inset-x-0 bottom-0 z-popup max-h-[80vh] overflow-y-auto rounded-t-2xl border-t border-white/10 bg-[var(--surface)] p-4 lg:hidden"
            >
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                  Từ trong phiên ({sortedItems.length})
                </h2>
                <Dialog.Close
                  aria-label="Đóng danh sách từ"
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-xl text-white/70 hover:bg-white/10"
                >
                  ×
                </Dialog.Close>
              </div>
              <WordListRows
                items={sortedItems}
                currentId={current?.id ?? null}
                onView={(item) => {
                  setListOpen(false);
                  setViewing(item);
                }}
              />
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      {/* Xem nhanh một từ — chỉ xem, không đổi vị trí học.
          ĐỢT 3 — BIG UPDATE: chuyển sang Base UI Dialog (cùng
          khuôn sheet ở trên): bấm nền vẫn đóng như cũ; Esc/focus
          trap/khoá cuộn do Base UI lo. Hình giữ nguyên. */}
      {viewing && (
        <Dialog.Root
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setViewing(null);
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-popup bg-black/60" />
            <Dialog.Popup
              aria-modal={true}
              aria-label={`Xem nhanh từ ${viewing.word}`}
              className="fixed left-1/2 top-1/2 z-popup max-h-[85vh] w-[min(420px,calc(100vw-2rem))] [translate:-50%_-50%] overflow-y-auto rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6 shadow-2xl"
            >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xl font-bold text-white">{viewing.word}</span>
                  <WordCefrBadge level={viewing.card?.cefr_level} suggested={viewing.card?.cefr_suggested} />
                </div>
                {viewing.card?.phonetic && (
                  <div className="mt-0.5 font-mono text-sm text-emerald-400/85">{viewing.card.phonetic}</div>
                )}
                {(viewing.card?.tags?.length ?? 0) > 0 && (
                  <div className="mt-2">
                    <WordTagChips tags={viewing.card?.tags} />
                  </div>
                )}
              </div>
              <Dialog.Close
                aria-label="Đóng xem nhanh"
                className="-mr-2 -mt-2 flex h-11 w-11 items-center justify-center rounded-lg text-xl text-white/70 hover:bg-white/10"
              >
                ×
              </Dialog.Close>
            </div>
            <div className="mt-4 space-y-3">
              {viewing.card?.definitions.slice(0, 3).map((def, i) => (
                <div key={i} className="border-l-2 border-white/10 pl-3">
                  {def.pos && (
                    <div className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">{def.pos}</div>
                  )}
                  {def.meaning_vi && <p className="text-sm text-emerald-300/90">{def.meaning_vi}</p>}
                  {def.meaning_en && <p className="text-sm text-white/75">{def.meaning_en}</p>}
                  {def.example && <p className="mt-0.5 text-xs italic text-white/50">“{def.example}”</p>}
                </div>
              ))}
              {viewing.sentence && (
                <p className="text-sm italic text-white/50">Câu gốc: “{viewing.sentence}”</p>
              )}
            </div>
            <p className="mt-4 text-xs text-white/40">
              Đây là xem nhanh — vị trí học hiện tại của bạn không thay đổi.
            </p>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
