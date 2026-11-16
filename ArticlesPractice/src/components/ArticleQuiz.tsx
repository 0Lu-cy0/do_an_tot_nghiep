/**
 * Khối "Kiểm tra hiểu bài" — TT-03 đợt 3 (thiết kế mục 7).
 *
 * Đặt NGAY DƯỚI StatsPanel trong trạng thái hoàn thành của
 * PracticePage (không nhét vào StatsPanel — panel đó chỉ hiển thị
 * thuần kết quả gõ). Khối fetch ĐỘC LẬP: lỗi của khối không ảnh
 * hưởng phần kết quả gõ phía trên (khuôn ErrorDiagnosisPanel).
 *
 * Đủ 7 trạng thái (7.2):
 *  1. chưa mở — mô tả + nút "Kiểm tra hiểu bài"; GET khôi phục
 *     thấy bộ đang dở → nút "Làm tiếp bài kiểm tra (đã trả lời X/5)".
 *  2. đang sinh — nút khoá + skeleton + dòng trung thực 10–30 giây.
 *  3. đang trả lời — "Câu 2/5" + thanh tiến độ, stem + câu gốc làm
 *     ngữ cảnh (câu nghĩa/đúng-sai hiện segmentText, từ đích in
 *     đậm), lựa chọn là nút cao ≥44px xếp dọc; chọn xong khoá nút,
 *     tô đúng/sai bằng MÀU + BIỂU TƯỢNG + CHỮ, hiện explanation +
 *     (nếu sai) dòng trạng thái hàng ôn của focusWord, nút
 *     "Câu tiếp theo".
 *  4. hoàn thành bộ — "Đúng X/5", từ đã vào hàng ôn (chip + câu
 *     gốc rút gọn), "Làm lại bộ này" (miễn phí), "Bộ câu hỏi mới"
 *     (tốn một lần sinh), "Về thư viện".
 *  5. bộ cơ học — như 3–4 cộng nhãn đầu khối.
 *  6. bài không đủ nội dung — thông điệp QUIZ_NOT_ENOUGH_CONTENT
 *     + gợi ý chọn bài dài hơn, không nút sinh lại vô ích.
 *  7. lỗi tải/lỗi mạng — khung lỗi nhỏ trong khối + "Thử lại".
 *
 * FE KHÔNG tự chấm: đáp án đúng (correctIndex/explanation) chỉ
 * xuất hiện sau khi server chấm câu đó (dạng công khai 5.1).
 * Quy ước ngôn ngữ (4.4): câu nghĩa stem tiếng Việt, options nghĩa
 * tiếng Việt; cloze stem tiếng Anh khuyết từ, options từ tiếng Anh;
 * đúng/sai statement tiếng Anh, FE hiển thị "Đúng / Sai"; mọi
 * explanation tiếng Việt.
 *
 * A11y: lựa chọn là <button> thật với aria-pressed/trạng thái khoá
 * rõ; vùng giải thích aria-live="polite"; tiến độ có chữ kèm thanh.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brain } from 'lucide-react';
import {
  answerQuestion,
  generateQuiz,
  getQuiz,
  restartQuiz,
  type AnswerQuizResponse,
  type ArticleQuiz,
} from '../services/articleQuiz';
import { VocabApiError } from '../services/vocab';
import { primaryButtonClassName } from './ui/Button';
import Skeleton from './ui/Skeleton';

const PRIMARY_BUTTON_CLASS =
  `px-6 py-3 min-h-[44px] rounded-xl font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 disabled:cursor-not-allowed ${primaryButtonClassName}`;
const SECONDARY_BUTTON_CLASS =
  'px-5 py-2.5 min-h-[44px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-white/85 text-sm font-semibold transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 disabled:cursor-not-allowed';

type Phase =
  | 'loading'
  | 'idle'
  | 'generating'
  | 'answering'
  | 'completed'
  | 'notEnough'
  | 'loadError'
  | 'generateError';

/** Số câu đã khoá đáp án — nguồn sự thật là yourChoice do server trả. */
function answeredCount(quiz: ArticleQuiz): number {
  return quiz.questions.filter((q) => q.yourChoice !== undefined).length;
}

function firstUnansweredIndex(quiz: ArticleQuiz): number {
  const idx = quiz.questions.findIndex((q) => q.yourChoice === undefined);
  return idx === -1 ? 0 : idx;
}

function correctCount(quiz: ArticleQuiz): number {
  return quiz.questions.filter((q) => q.correct === true).length;
}

/** Hiển thị option đúng/sai bằng tiếng Việt (4.4); các loại khác giữ nguyên. */
function displayOption(questionType: string, option: string): string {
  if (questionType === 'truefalse') {
    const norm = option.trim().toLowerCase();
    if (norm === 'true') return 'Đúng';
    if (norm === 'false') return 'Sai';
  }
  return option;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** In đậm từ đích trong câu gốc, giữ nguyên dạng bề mặt của câu. */
function renderSegmentWithBold(text: string, focusWord: string | null): ReactNode {
  if (!focusWord) return text;
  const parts = text.split(new RegExp(`(${escapeRegExp(focusWord)})`, 'gi'));
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    part.toLowerCase() === focusWord.toLowerCase() ? (
      <strong key={i} className="font-bold text-white">
        {part}
      </strong>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function truncate(text: string, max = 80): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

function errorMessage(err: unknown): string {
  if (err instanceof VocabApiError) return err.message;
  return 'Đã xảy ra lỗi. Vui lòng thử lại.';
}

function errorCode(err: unknown): string | null {
  return err instanceof VocabApiError ? err.code : null;
}

/** Bộ quiz reset cục bộ: xoá mọi trường đáp án đã khoá, giữ nguyên đề. */
function resetQuizLocally(quiz: ArticleQuiz): ArticleQuiz {
  return {
    ...quiz,
    status: 'active',
    score: null,
    questions: quiz.questions.map((q) => {
      const { yourChoice: _yc, correctIndex: _ci, explanation: _ex, correct: _c, ...rest } = q;
      return rest;
    }),
  };
}

export default function ArticleQuiz({ articleId }: { articleId: string }) {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>('loading');
  const [quiz, setQuiz] = useState<ArticleQuiz | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [pendingChoice, setPendingChoice] = useState<number | null>(null);
  const [answerMeta, setAnswerMeta] = useState<Record<number, { enqueued: boolean }>>({});
  /** Đáp án cuối vừa chấm đã hoàn tất bộ — chờ bấm "Xem kết quả". */
  const [pendingCompletion, setPendingCompletion] = useState<{
    score: number | null;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionErrorCode, setActionErrorCode] = useState<string | null>(null);
  const [notEnoughMessage, setNotEnoughMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setPhase('loading');
    setActionError(null);
    setActionErrorCode(null);
    try {
      const data = await getQuiz(articleId);
      if (!mountedRef.current) return;
      setQuiz(data);
      if (!data) {
        setPhase('idle');
      } else if (data.status === 'completed') {
        setPhase('completed');
      } else {
        setPhase('idle');
      }
    } catch {
      if (mountedRef.current) setPhase('loadError');
    }
  }, [articleId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Bắt đầu / làm tiếp: bộ active có sẵn thì dùng luôn, không gọi sinh. */
  const handleStart = useCallback(async () => {
    if (quiz && quiz.status === 'active') {
      setCurrentIndex(firstUnansweredIndex(quiz));
      setAnswerMeta({});
      setPendingCompletion(null);
      setPhase('answering');
      return;
    }
    setPhase('generating');
    setActionError(null);
    setActionErrorCode(null);
    try {
      const fresh = await generateQuiz(articleId, false);
      if (!mountedRef.current) return;
      setQuiz(fresh);
      setCurrentIndex(0);
      setAnswerMeta({});
      setPendingCompletion(null);
      setPhase(fresh.status === 'completed' ? 'completed' : 'answering');
    } catch (err) {
      if (!mountedRef.current) return;
      if (errorCode(err) === 'QUIZ_NOT_ENOUGH_CONTENT') {
        setNotEnoughMessage(errorMessage(err));
        setPhase('notEnough');
      } else {
        setActionError(errorMessage(err));
        setActionErrorCode(errorCode(err));
        setPhase('generateError');
      }
    }
  }, [articleId, quiz]);

  const handleAnswer = useCallback(
    async (choiceIndex: number) => {
      if (!quiz || pendingChoice !== null) return;
      const question = quiz.questions[currentIndex];
      if (!question || question.yourChoice !== undefined) return;
      setPendingChoice(choiceIndex);
      setActionError(null);
      setActionErrorCode(null);
      try {
        const result: AnswerQuizResponse = await answerQuestion(
          articleId,
          quiz.id,
          currentIndex,
          choiceIndex
        );
        if (!mountedRef.current) return;
        setQuiz((prev) => {
          if (!prev) return prev;
          const questions = prev.questions.map((q, i) =>
            i === currentIndex
              ? {
                  ...q,
                  yourChoice: choiceIndex,
                  correctIndex: result.correctIndex,
                  explanation: result.explanation,
                  correct: result.correct,
                }
              : q
          );
          return { ...prev, questions };
        });
        setAnswerMeta((prev) => ({ ...prev, [currentIndex]: { enqueued: result.enqueued } }));
        if (result.completed) {
          setPendingCompletion({ score: result.score ?? null });
        }
      } catch (err) {
        if (!mountedRef.current) return;
        // Câu đã khoá ở tab khác (409): đồng bộ lại từ server thay vì
        // để hai tab lệch nhau (rủi ro R6 của thiết kế).
        if (errorCode(err) === 'ALREADY_ANSWERED') {
          await load();
          return;
        }
        setActionError(errorMessage(err));
        setActionErrorCode(errorCode(err));
      } finally {
        if (mountedRef.current) setPendingChoice(null);
      }
    },
    [articleId, currentIndex, load, pendingChoice, quiz]
  );

  const handleNext = useCallback(() => {
    if (!quiz) return;
    if (pendingCompletion || currentIndex >= quiz.questions.length - 1) {
      setQuiz((prev) =>
        prev
          ? {
              ...prev,
              status: 'completed',
              score: pendingCompletion?.score ?? correctCount(prev),
            }
          : prev
      );
      setPendingCompletion(null);
      setPhase('completed');
      return;
    }
    setCurrentIndex(currentIndex + 1);
  }, [currentIndex, pendingCompletion, quiz]);

  /** Làm lại bộ này — chỉ gọi restart, KHÔNG gọi sinh mới. */
  const handleRestart = useCallback(async () => {
    if (!quiz || busy) return;
    setBusy(true);
    setActionError(null);
    setActionErrorCode(null);
    try {
      const restarted = await restartQuiz(articleId, quiz.id);
      if (!mountedRef.current) return;
      setQuiz(restarted ?? resetQuizLocally(quiz));
      setCurrentIndex(0);
      setAnswerMeta({});
      setPendingCompletion(null);
      setPhase('answering');
    } catch (err) {
      if (mountedRef.current) {
        setActionError(errorMessage(err));
        setActionErrorCode(errorCode(err));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [articleId, busy, quiz]);

  /** Bộ câu hỏi mới — tốn một lần sinh (force: true). */
  const handleNewSet = useCallback(async () => {
    const previous = quiz;
    setPhase('generating');
    setActionError(null);
    setActionErrorCode(null);
    try {
      const fresh = await generateQuiz(articleId, true);
      if (!mountedRef.current) return;
      setQuiz(fresh);
      setCurrentIndex(0);
      setAnswerMeta({});
      setPendingCompletion(null);
      setPhase(fresh.status === 'completed' ? 'completed' : 'answering');
    } catch (err) {
      if (!mountedRef.current) return;
      // Bộ cũ vẫn còn nguyên: quay lại bộ cũ + banner lỗi, không
      // đánh mất trạng thái hoàn thành vừa xem.
      setQuiz(previous);
      setActionError(errorMessage(err));
      setActionErrorCode(errorCode(err));
      setPhase(previous && previous.status === 'completed' ? 'completed' : 'idle');
    }
  }, [articleId, quiz]);

  const goLibrary = useCallback(() => navigate('/'), [navigate]);

  const total = quiz?.questions.length ?? 0;
  const answered = quiz ? answeredCount(quiz) : 0;
  const resumable = quiz !== null && quiz.status === 'active';
  const startLabel =
    resumable && answered > 0
      ? `Làm tiếp bài kiểm tra (đã trả lời ${answered}/${total})`
      : 'Kiểm tra hiểu bài';

  return (
    <section
      aria-label="Kiểm tra hiểu bài"
      className="mt-8 rounded-2xl border border-white/10 bg-white/5 p-6"
    >
      <div className="mb-4 flex items-start gap-3">
        {/* ĐỢT 1 — RÀ SOÁT UI/UX (P1): 🧠 → Lucide Brain (khối kiểm
            tra mức HIỂU bài — Brain đúng nghĩa "hiểu/não bộ" hơn
            ListChecks vốn thiên về danh sách việc). */}
        <Brain size={24} aria-hidden="true" className="shrink-0" />
        <div>
          <h2 className="text-lg font-semibold text-white">Kiểm tra hiểu bài</h2>
          <p className="text-sm text-white/45">
            5 câu hỏi từ chính bài bạn vừa gõ — từ của câu sai sẽ tự vào hàng ôn.
          </p>
        </div>
      </div>

      {quiz?.source === 'mechanical' && phase !== 'loading' && quiz.dailyLimitReached && (
        <p className="mb-4 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Bộ luyện cơ bản — bạn đã hết lượt tạo quiz bằng AI hôm nay. Bộ này được dựng
          cơ học từ chính câu gốc trong bài (chỉ gồm câu điền từ) nên đơn giản hơn bộ
          AI đầy đủ; bạn vẫn làm và được chấm bình thường.
        </p>
      )}

      {quiz?.source === 'mechanical' && phase !== 'loading' && !quiz.dailyLimitReached && (
        <p className="mb-4 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Bộ câu hỏi cơ học — AI tạm thời không khả dụng
        </p>
      )}

      {phase === 'loading' && (
        <div aria-busy="true" role="status" aria-label="Đang tải bài kiểm tra">
          <Skeleton className="mb-3 h-4 w-2/3 rounded" />
          <Skeleton className="mb-5 h-4 w-1/2 rounded" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      )}

      {phase === 'loadError' && (
        <div className="rounded-xl border border-white/10 bg-[var(--surface)] p-5 text-center">
          <p className="mb-4 text-sm text-white/60">
            Không tải được phần kiểm tra hiểu bài. Phần kết quả gõ phía trên không bị
            ảnh hưởng — bạn cứ xem tiếp, hoặc thử tải lại phần này.
          </p>
          <button type="button" onClick={() => void load()} className={PRIMARY_BUTTON_CLASS}>
            Thử lại
          </button>
        </div>
      )}

      {phase === 'generating' && (
        <div aria-busy="true" role="status" aria-label="Đang sinh bài kiểm tra">
          <p className="mb-4 text-sm text-white/70">
            AI đang đọc các câu trong bài và soạn câu hỏi… thường mất 10–30 giây.
          </p>
          <Skeleton className="mb-3 h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      )}

      {phase === 'notEnough' && (
        <div className="rounded-xl border border-white/10 bg-[var(--surface)] p-5">
          <p className="mb-2 text-sm text-white/85">
            {notEnoughMessage || 'Bài quá ngắn để tạo quiz.'}
          </p>
          <p className="mb-4 text-sm text-white/60">
            Hãy chọn một bài dài hơn để có đủ câu hỏi cho bài kiểm tra.
          </p>
          <button type="button" onClick={goLibrary} className={SECONDARY_BUTTON_CLASS}>
            Về thư viện
          </button>
        </div>
      )}

      {phase === 'generateError' && (
        <div className="rounded-xl border border-white/10 bg-[var(--surface)] p-5 text-center">
          <p className="mb-4 text-sm text-white/60">
            {actionError || 'Không sinh được bài kiểm tra lúc này.'}
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => void handleStart()}
              className={PRIMARY_BUTTON_CLASS}
            >
              Thử lại
            </button>
            <button type="button" onClick={goLibrary} className={SECONDARY_BUTTON_CLASS}>
              Về thư viện
            </button>
          </div>
        </div>
      )}

      {phase === 'idle' && (
        <div>
          <p className="mb-4 text-sm text-white/70">
            Trả lời vài câu hỏi ngắn ngay sau khi gõ xong để biết mình đã hiểu bài tới
            đâu — câu nào sai, từ đó sẽ tự động vào hàng ôn ngày mai.
          </p>
          <button
            type="button"
            onClick={() => void handleStart()}
            className={PRIMARY_BUTTON_CLASS}
          >
            {startLabel}
          </button>
          {actionError && (
            <p className="mt-3 text-sm text-red-300" role="alert">
              {actionError}
            </p>
          )}
        </div>
      )}

      {phase === 'answering' && quiz && (
        <AnsweringView
          quiz={quiz}
          currentIndex={currentIndex}
          answered={answered}
          pendingChoice={pendingChoice}
          answerMeta={answerMeta}
          pendingCompletion={pendingCompletion}
          actionError={actionError}
          onAnswer={(choice) => void handleAnswer(choice)}
          onNext={handleNext}
        />
      )}

      {phase === 'completed' && quiz && (
        <CompletedView
          quiz={quiz}
          busy={busy}
          actionError={actionError}
          actionErrorCode={actionErrorCode}
          onRestart={() => void handleRestart()}
          onNewSet={() => void handleNewSet()}
          onGoLibrary={goLibrary}
        />
      )}
    </section>
  );
}

// ─── Trạng thái: đang trả lời ───────────────────────────────

function AnsweringView({
  quiz,
  currentIndex,
  answered,
  pendingChoice,
  answerMeta,
  pendingCompletion,
  actionError,
  onAnswer,
  onNext,
}: {
  quiz: ArticleQuiz;
  currentIndex: number;
  answered: number;
  pendingChoice: number | null;
  answerMeta: Record<number, { enqueued: boolean }>;
  pendingCompletion: { score: number | null } | null;
  actionError: string | null;
  onAnswer: (choice: number) => void;
  onNext: () => void;
}) {
  const question = quiz.questions[currentIndex];
  if (!question) return null;
  const total = quiz.questions.length;
  const isAnswered = question.yourChoice !== undefined;
  const isLast = currentIndex >= total - 1;
  const meta = answerMeta[currentIndex];
  const progressPercent = total > 0 ? Math.round((answered / total) * 100) : 0;

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-sm">
        <span className="font-semibold text-white">
          Câu {currentIndex + 1}/{total}
        </span>
        <span className="text-white/50">
          Đã trả lời {answered}/{total} câu
        </span>
      </div>
      <div
        className="mb-5 h-1.5 overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-label="Tiến độ bài kiểm tra"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={answered}
        aria-valuetext={`Đã trả lời ${answered} trên ${total} câu`}
      >
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      <p className="mb-4 text-[15px] leading-relaxed text-white/90">{question.stem}</p>

      {/* Câu gốc làm ngữ cảnh cho câu nghĩa/đúng-sai; cloze đã mang
          chính câu gốc trong stem nên không lặp lại. */}
      {question.type !== 'cloze' && (
        <p className="mb-4 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm leading-relaxed text-white/60">
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-white/40">
            Câu gốc trong bài
          </span>
          {renderSegmentWithBold(question.segmentText, question.focusWord)}
        </p>
      )}

      <div className="flex flex-col gap-2.5" role="group" aria-label={`Lựa chọn cho câu ${currentIndex + 1}`}>
        {question.options.map((option, idx) => {
          const isChosen = question.yourChoice === idx;
          const isCorrectOption = isAnswered && question.correctIndex === idx;
          const isWrongChoice = isAnswered && isChosen && question.correct === false;
          const disabled = isAnswered || pendingChoice !== null;
          // Màu theo trạng thái phải THAY THẾ trọn bộ (viền/nền/chữ), không nối
          // thêm vào chuỗi gốc: trong CSS Tailwind đã biên dịch, .bg-white/5,
          // .border-white/10 và .text-white/85 đứng SAU các màu trạng thái
          // (emerald/red) nên nếu cùng có mặt trên một nút, màu mặc định sẽ
          // ghi đè mất màu trạng thái.
          const layoutClassName =
            'min-h-[44px] rounded-xl border px-4 py-3 text-left text-sm transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed';
          let colorClassName: string;
          if (!isAnswered && pendingChoice === idx) {
            // Đang chọn (đã bấm, chờ server chấm) → dạng MỀM SELECTED (Da-3).
            colorClassName =
              'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)]';
          } else if (isCorrectOption) {
            colorClassName = 'border-emerald-400/60 bg-emerald-400/25 text-emerald-100';
          } else if (isWrongChoice) {
            colorClassName = 'border-red-400/60 bg-red-400/25 text-red-100';
          } else if (!isAnswered) {
            colorClassName =
              'border-white/10 bg-white/5 text-white/85 hover:bg-white/10 hover:text-white';
          } else {
            // Đã trả lời — đáp án còn lại giữ màu mặc định và mờ đi.
            colorClassName = 'border-white/10 bg-white/5 text-white/85 opacity-50';
          }
          const className = `${layoutClassName} ${colorClassName}`;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onAnswer(idx)}
              disabled={disabled}
              aria-pressed={isChosen}
              aria-disabled={disabled}
              className={className}
            >
              <span className="flex items-center gap-2">
                {isCorrectOption && <span aria-hidden="true">✓</span>}
                {isWrongChoice && <span aria-hidden="true">✗</span>}
                <span className="flex-1">{displayOption(question.type, option)}</span>
              </span>
            </button>
          );
        })}
      </div>

      {pendingChoice !== null && !isAnswered && (
        <p className="mt-3 text-sm text-white/60" role="status">
          Đang chấm câu trả lời…
        </p>
      )}

      {isAnswered && (
        <div aria-live="polite" className="mt-4">
          <div className="rounded-xl border border-white/10 bg-[var(--surface)] px-4 py-3">
            <p className="mb-1 text-sm font-semibold text-white">
              {question.correct === true ? '✓ Đúng rồi!' : '✗ Chưa đúng.'}
            </p>
            {question.explanation && (
              <p className="text-sm leading-relaxed text-white/70">{question.explanation}</p>
            )}
            {question.correct === false && question.focusWord && meta && (
              <p className="mt-2 text-sm text-[var(--accent)]">
                {meta.enqueued
                  ? '✓ Từ này đã được đưa vào hàng ôn của bạn.'
                  : 'Từ này chưa được đưa vào hàng ôn.'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onNext}
            className={`${PRIMARY_BUTTON_CLASS} mt-4`}
          >
            {pendingCompletion || isLast ? 'Xem kết quả' : 'Câu tiếp theo'}
          </button>
        </div>
      )}

      {actionError && (
        <p className="mt-3 text-sm text-red-300" role="alert">
          {actionError}
        </p>
      )}
    </div>
  );
}

// ─── Trạng thái: hoàn thành bộ ──────────────────────────────

function CompletedView({
  quiz,
  busy,
  actionError,
  actionErrorCode,
  onRestart,
  onNewSet,
  onGoLibrary,
}: {
  quiz: ArticleQuiz;
  busy: boolean;
  actionError: string | null;
  actionErrorCode: string | null;
  onRestart: () => void;
  onNewSet: () => void;
  onGoLibrary: () => void;
}) {
  const total = quiz.questions.length;
  const score = quiz.score ?? correctCount(quiz);
  // Danh sách từ đã vào hàng ôn: ưu tiên wrongWords do server trả
  // (nguồn sự thật); khi server không trả, suy ra từ các câu đã
  // trả lời sai có từ đích.
  const enqueuedWords: string[] =
    quiz.wrongWords !== undefined
      ? quiz.wrongWords
      : Array.from(
          new Set(
            quiz.questions
              .filter((q) => q.correct === false && q.focusWord)
              .map((q) => q.focusWord as string)
          )
        );
  const snippetFor = (word: string): string | null => {
    const q = quiz.questions.find((item) => item.focusWord === word && item.correct === false);
    return q ? truncate(q.segmentText, 80) : null;
  };

  return (
    <div>
      <p className="mb-2 text-center text-2xl font-bold text-white">
        Đúng {score}/{total}
      </p>
      <p className="mb-5 text-center text-sm text-white/50">
        Bạn đã hoàn thành bài kiểm tra này.
      </p>

      {enqueuedWords.length > 0 && (
        <div className="mb-6 rounded-xl border border-white/10 bg-white/5 p-4">
          <h3 className="mb-3 text-sm font-semibold text-[var(--accent)]">
            Từ đã vào hàng ôn ({enqueuedWords.length})
          </h3>
          <div className="flex flex-col gap-2">
            {enqueuedWords.map((word) => (
              <div key={word} className="flex flex-wrap items-baseline gap-2 text-sm">
                <span className="rounded-md border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] px-2 py-1 font-mono text-[var(--accent)]">
                  {word}
                </span>
                {snippetFor(word) && (
                  <span className="min-w-0 flex-1 text-white/50">{snippetFor(word)}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {actionError && (
        <p className="mb-4 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-200" role="alert">
          {actionError}
          {actionErrorCode === 'QUIZ_DAILY_LIMIT' && ' Bạn vẫn có thể làm lại bộ này.'}
        </p>
      )}

      <div className="flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={onRestart}
          disabled={busy}
          className={PRIMARY_BUTTON_CLASS}
        >
          {busy ? 'Đang chuẩn bị…' : 'Làm lại bộ này'}
        </button>
        <button
          type="button"
          onClick={onNewSet}
          disabled={busy}
          className={SECONDARY_BUTTON_CLASS}
        >
          Bộ câu hỏi mới
        </button>
        <button
          type="button"
          onClick={onGoLibrary}
          disabled={busy}
          className={SECONDARY_BUTTON_CLASS}
        >
          Về thư viện
        </button>
      </div>
      <p className="mt-3 text-center text-xs text-white/40">
        Làm lại bộ này miễn phí. Bộ câu hỏi mới tốn một lần sinh.
      </p>
    </div>
  );
}
