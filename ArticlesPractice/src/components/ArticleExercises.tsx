/**
 * Khối "Bài tập" — gói 4 bài tập nhẹ cho bài học (2026-10-26, học
 * theo app đối thủ mà user duyệt). Đặt NGAY DƯỚI khối quiz TT-03
 * trong trạng thái hoàn thành của PracticePage.
 *
 * 4 dạng bài, câu hỏi sinh TỰ ĐỘNG từ các câu của chính bài đang mở:
 *   1. Sắp xếp từ (word-order)   — chạm chip để dựng lại câu
 *   2. Sắp xếp câu (order-lines) — chạm các dòng theo thứ tự đúng
 *   3. Điền từ (fill-blank)      — trắc nghiệm 4 chọn 1, chấm ngay
 *   4. Tìm từ sai (spot-error)   — câu bị cài sẵn một từ sai, tối
 *      đa 2 lần chạm mỗi câu
 *
 * MÔ HÌNH SINH LAI (user chốt giữa đợt, 2026-10-26): Sắp xếp từ /
 * Sắp xếp câu sinh bằng LUẬT thuần client (src/utils/exercises/) —
 * nội dung đã khác nhau theo từng bài, AI không thêm giá trị. Điền
 * từ / Tìm từ sai dùng AI LÀM NGUỒN CHÍNH qua endpoint
 * POST /api/practice/:articleId/exercises/:kind (server chọn câu,
 * gọi LLM, kiểm cấu trúc nghiêm, trần 5 bộ/ngày/user mỗi dạng);
 * AI hỏng hoặc hết trần ngày thì rơi về bộ sinh luật tại client —
 * hết trần có ghi chú trung thực trong phiên, AI hỏng thì im lặng
 * rơi về (không báo lỗi cho người học). Trong lúc chờ AI, khối
 * hiện trạng thái chờ CÓ LÝ DO ("Đang tạo bộ câu hỏi bằng AI…").
 *
 * Mỗi dạng chạy theo PHIÊN tối đa 5 câu (tiến độ Câu x/5 như app
 * mẫu), chấm ngay tại chỗ, cuối phiên hiện điểm + Làm lại / Chọn
 * dạng khác. Mỗi câu hỏi có nút nghe lại câu (tái dùng cơ chế phát
 * theo câu + gói âm thanh của trang luyện qua onPlaySentence).
 *
 * Gói 2 (2026-10-26): cộng dạng thứ năm "Trộn các dạng" (mixed) —
 * một phiên 5 câu trộn cả 4 dạng qua endpoint
 * POST /:articleId/exercises/mixed (server lắp bộ, mỗi câu mang
 * nguồn ai/rule; hỏng thì client tự lắp bộ trộn bằng luật);
 * cuối phiên mixed hiện thêm bảng phân rã đúng/tổng theo dạng.
 * Và kết quả MỌI phiên nay được LƯU lên server (đúng một lần khi
 * phiên hoàn tất, lưu nền — lỗi không phá màn kết quả) để trang
 * Thống kê tổng hợp; gói 1 kết quả chỉ ở client.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  generateSession,
  type ExerciseKind,
  type ExerciseQuestion,
  type FillBlankQuestion,
  type OrderLinesQuestion,
  type Rng,
  type SpotErrorQuestion,
  type WordOrderQuestion,
} from '../utils/exercises';
import {
  fetchAiExerciseSet,
  fetchMixedExerciseSet,
  saveExerciseResult,
} from '../services/exercises';
import { Letters, ListOrdered, PenLine, Puzzle, Search, Shuffle, Volume2, type LucideIcon } from 'lucide-react';
import { primaryButtonClassName } from './ui/Button';
import Skeleton from './ui/Skeleton';

/** Dạng của một PHIÊN: 4 dạng gốc hoặc phiên trộn 'mixed'. */
export type SessionKind = ExerciseKind | 'mixed';

/** Thứ tự cố định khi trình bày/lưu phân rã theo dạng. */
const BASE_KINDS: ExerciseKind[] = ['word-order', 'order-lines', 'fill-blank', 'spot-error'];

/** Thứ tự ưu tiên nhận câu thứ 5 trong bộ trộn (khớp server). */
const MIXED_PRIORITY: ExerciseKind[] = ['fill-blank', 'spot-error', 'word-order', 'order-lines'];

/**
 * Lắp bộ trộn bằng LUẬT thuần client — đường lui khi endpoint
 * Mixed không dùng được (đúng triết lý gói 1: không báo lỗi cho
 * người học). Phân bổ như server: nền mỗi dạng 1 câu, câu thứ
 * 5 theo MIXED_PRIORITY, thứ tự chơi xáo trộn.
 */
export function buildRuleMixedSession(
  sentences: readonly { text: string }[],
  rng: Rng
): ExerciseQuestion[] {
  const pools = new Map<ExerciseKind, ExerciseQuestion[]>();
  for (const kind of BASE_KINDS) pools.set(kind, generateSession(kind, sentences, rng, 2));
  const cursor = new Map<ExerciseKind, number>(BASE_KINDS.map((k) => [k, 0]));
  const picked: ExerciseQuestion[] = [];
  const takeFrom = (kind: ExerciseKind): boolean => {
    const pool = pools.get(kind) ?? [];
    const i = cursor.get(kind) ?? 0;
    if (i >= pool.length) return false;
    picked.push(pool[i]);
    cursor.set(kind, i + 1);
    return true;
  };
  for (const kind of BASE_KINDS) takeFrom(kind);
  for (const kind of MIXED_PRIORITY) {
    if (picked.length >= 5) break;
    takeFrom(kind);
  }
  for (const kind of MIXED_PRIORITY) {
    while (picked.length < 5 && takeFrom(kind)) {
      /* lấy tiếp từ bể còn dư của dạng này */
    }
  }
  for (let i = picked.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }
  return picked;
}

/** Phân rã kết quả một phiên theo dạng gốc của từng câu. */
export function breakdownOf(session: {
  questions: readonly ExerciseQuestion[];
  results: readonly boolean[];
}): Array<{ kind: ExerciseKind; total: number; correct: number }> {
  const map = new Map<ExerciseKind, { total: number; correct: number }>();
  session.questions.forEach((q, i) => {
    const entry = map.get(q.kind) ?? { total: 0, correct: 0 };
    entry.total += 1;
    if (session.results[i]) entry.correct += 1;
    map.set(q.kind, entry);
  });
  return BASE_KINDS.filter((k) => map.has(k)).map((k) => ({ kind: k, ...map.get(k)! }));
}

const PRIMARY_BUTTON_CLASS =
  `px-6 py-3 min-h-[44px] rounded-xl font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 disabled:cursor-not-allowed ${primaryButtonClassName}`;
const SECONDARY_BUTTON_CLASS =
  'px-5 py-2.5 min-h-[44px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-white/85 text-sm font-semibold transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 disabled:cursor-not-allowed';
const LISTEN_BUTTON_CLASS =
  'px-4 py-2 min-h-[44px] rounded-xl border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 text-sm font-semibold transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-50 disabled:cursor-not-allowed';

// ĐỢT 1 — RÀ SOÁT UI/UX (P1): icon các dạng bài chuyển từ emoji
// sang Lucide theo đúng nghĩa từng dạng (Sắp xếp từ = chữ cái được
// sắp lại; Sắp xếp câu = danh sách có thứ tự; Điền từ = cây bút;
// Tìm từ sai = kính lúp; Trộn = xáo trộn).
const KIND_META: Array<{
  kind: SessionKind;
  icon: LucideIcon;
  title: string;
  description: string;
  /** Thẻ chiếm cả hàng ngang (thẻ Mixed ở hàng cuối của lưới 2 cột). */
  wide?: boolean;
}> = [
  {
    kind: 'word-order',
    icon: Letters,
    title: 'Sắp xếp từ',
    description: 'Chạm các từ bị xáo để dựng lại thành câu đúng.',
  },
  {
    kind: 'order-lines',
    icon: ListOrdered,
    title: 'Sắp xếp câu',
    description: 'Chạm các câu theo đúng thứ tự chúng xuất hiện trong bài.',
  },
  {
    kind: 'fill-blank',
    icon: PenLine,
    title: 'Điền từ còn thiếu',
    description: 'Chọn từ đúng để điền vào chỗ trống trong câu — 4 chọn 1.',
  },
  {
    kind: 'spot-error',
    icon: Search,
    title: 'Tìm từ sai',
    description: 'Mỗi câu bị cài sẵn một từ sai — hãy chạm vào từ đó.',
  },
  {
    kind: 'mixed',
    icon: Shuffle,
    title: 'Trộn các dạng',
    description: 'Một phiên 5 câu trộn cả bốn dạng trên — mỗi câu một bất ngờ.',
    wide: true,
  },
];

function kindTitle(kind: SessionKind): string {
  return KIND_META.find((m) => m.kind === kind)?.title ?? kind;
}

/** Ghi chú trung thực khi phiên đang chạy bằng bộ luật vì hết trần AI. */
const LIMIT_NOTE = 'Đã hết lượt tạo bằng AI hôm nay — đang dùng bộ câu hỏi thường.';

interface Session {
  kind: SessionKind;
  questions: ExerciseQuestion[];
  index: number;
  results: boolean[];
  /** Ghi chú nguồn bộ câu hỏi (chỉ có khi rơi về luật vì hết trần AI). */
  note: string | null;
}

export interface ArticleExercisesProps {
  /** Mã bài — dùng cho endpoint sinh bằng AI của hai dạng lai. */
  articleId: string;
  /** Các câu của bài theo đúng thứ tự trong bài (chỉ cần văn bản). */
  sentences: readonly { text: string }[];
  /** Phát lại audio của câu theo chỉ số trong bài. */
  onPlaySentence: (sentenceIndex: number) => void;
  /** Nguồn ngẫu nhiên tiêm được (test); mặc định Math.random. */
  rng?: Rng;
}

export default function ArticleExercises({ articleId, sentences, onPlaySentence, rng }: ArticleExercisesProps) {
  const random = useMemo<Rng>(() => rng ?? Math.random, [rng]);
  const [session, setSession] = useState<Session | null>(null);
  const [finished, setFinished] = useState<Session | null>(null);
  const [notEnoughKind, setNotEnoughKind] = useState<SessionKind | null>(null);
  const [generatingKind, setGeneratingKind] = useState<SessionKind | null>(null);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Gói 2: LƯU kết quả lên server đúng MỘT lần cho mỗi phiên
  // hoàn tất. `finished` là object mới duy nhất của phiên đó;
  // ref giữ object đã lưu để render lại (kể cả StrictMode chạy
  // effect hai lần) không ghi trùng. Lưu nền — service tự nuốt
  // lỗi, màn kết quả không bao giờ vỡ vì việc lưu.
  const savedSessionRef = useRef<Session | null>(null);
  useEffect(() => {
    if (!finished || savedSessionRef.current === finished) return;
    if (finished.results.length !== finished.questions.length) return;
    savedSessionRef.current = finished;
    const breakdown: Record<string, { total: number; correct: number }> = {};
    for (const row of breakdownOf(finished)) {
      breakdown[row.kind] = { total: row.total, correct: row.correct };
    }
    void saveExerciseResult(articleId, {
      kind: finished.kind,
      total: finished.questions.length,
      correct: finished.results.filter(Boolean).length,
      breakdown,
    });
  }, [finished, articleId]);

  const startSession = useCallback(
    async (kind: SessionKind) => {
      if (generatingKind) return;
      // Mixed (gói 2): server lắp bộ trộn khép kín; không dùng
      // được thì client tự lắp bộ trộn bằng luật.
      if (kind === 'mixed') {
        const requestId = ++requestIdRef.current;
        setGeneratingKind('mixed');
        const result = await fetchMixedExerciseSet(articleId);
        if (!mountedRef.current || requestIdRef.current !== requestId) return;
        setGeneratingKind(null);
        const questions: ExerciseQuestion[] =
          result.questions ?? buildRuleMixedSession(sentences, random);
        if (questions.length < 3) {
          setFinished(null);
          setNotEnoughKind('mixed');
          return;
        }
        setNotEnoughKind(null);
        setFinished(null);
        setSession({
          kind: 'mixed',
          questions,
          index: 0,
          results: [],
          note: result.source === 'limit' ? LIMIT_NOTE : null,
        });
        return;
      }
      // Hai dạng luật: sinh ngay tại client, không chờ đợi gì.
      if (kind === 'word-order' || kind === 'order-lines') {
        const questions = generateSession(kind, sentences, random);
        if (questions.length === 0) {
          setNotEnoughKind(kind);
          return;
        }
        setNotEnoughKind(null);
        setFinished(null);
        setSession({ kind, questions, index: 0, results: [], note: null });
        return;
      }
      // Hai dạng lai: AI là nguồn chính; hỏng/hết trần thì luật gánh.
      const requestId = ++requestIdRef.current;
      setGeneratingKind(kind);
      const result = await fetchAiExerciseSet(articleId, kind);
      if (!mountedRef.current || requestIdRef.current !== requestId) return;
      setGeneratingKind(null);
      const questions =
        result.source === 'ai' ? result.questions : generateSession(kind, sentences, random);
      if (questions.length === 0) {
        setFinished(null);
        setNotEnoughKind(kind);
        return;
      }
      setNotEnoughKind(null);
      setFinished(null);
      setSession({
        kind,
        questions,
        index: 0,
        results: [],
        note: result.source === 'limit' ? LIMIT_NOTE : null,
      });
    },
    [articleId, generatingKind, random, sentences]
  );

  const cancelGenerating = useCallback(() => {
    requestIdRef.current += 1;
    setGeneratingKind(null);
  }, []);

  /** Ghi kết quả câu hiện tại — chốt đúng một lần cho mỗi câu. */
  const recordResult = useCallback((correct: boolean) => {
    setSession((prev) => {
      if (!prev || prev.results.length !== prev.index) return prev;
      return { ...prev, results: [...prev.results, correct] };
    });
  }, []);

  const goNext = useCallback(() => {
    setSession((prev) => {
      if (!prev) return prev;
      if (prev.index >= prev.questions.length - 1) {
        setFinished(prev);
        return null;
      }
      return { ...prev, index: prev.index + 1 };
    });
  }, []);

  const backToMenu = useCallback(() => {
    setSession(null);
    setFinished(null);
    setNotEnoughKind(null);
  }, []);

  const current = session?.questions[session.index];

  return (
    <section
      aria-label="Bài tập"
      className="mt-8 rounded-2xl border border-white/10 bg-white/5 p-6"
    >
      <div className="mb-4 flex items-start gap-3">
        <Puzzle size={24} aria-hidden="true" className="shrink-0" />
        <div>
          <h2 className="text-lg font-semibold text-white">Bài tập</h2>
          <p className="text-sm text-white/45">
            Bốn dạng bài ngắn — hoặc một phiên trộn cả bốn — sinh từ chính các câu của
            bài này; mỗi phiên tối đa 5 câu, chấm ngay tại chỗ.
          </p>
        </div>
      </div>

      {!session && generatingKind && (
        <div aria-busy="true" role="status" aria-label="Đang tạo bộ câu hỏi bằng AI">
          <p className="mb-4 text-sm text-white/70">
            Đang tạo bộ câu hỏi bằng AI cho dạng “{kindTitle(generatingKind)}”… AI đọc
            các câu trong bài và soạn câu hỏi riêng cho bạn — thường mất vài giây.
          </p>
          <Skeleton className="mb-3 h-24 rounded-xl" />
          <Skeleton className="mb-5 h-24 rounded-xl" />
          <button type="button" onClick={cancelGenerating} className={SECONDARY_BUTTON_CLASS}>
            Huỷ
          </button>
        </div>
      )}

      {!session && !finished && !generatingKind && (
        <div>
          <div className="grid gap-3 sm:grid-cols-2">
            {KIND_META.map((meta) => (
              <button
                key={meta.kind}
                type="button"
                onClick={() => void startSession(meta.kind)}
                className={`min-h-[44px] rounded-xl border border-white/10 bg-white/5 px-4 py-4 text-left transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]${meta.wide ? ' sm:col-span-2' : ''}`}
              >
                <span className="mb-1 flex items-center gap-2 text-[15px] font-semibold text-white">
                  <meta.icon size={18} aria-hidden="true" className="shrink-0" />
                  {meta.title}
                </span>
                <span className="block text-sm leading-relaxed text-white/55">
                  {meta.description}
                </span>
              </button>
            ))}
          </div>
          {notEnoughKind && (
            <p className="mt-4 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200" role="alert">
              Bài này chưa đủ câu phù hợp cho dạng “{kindTitle(notEnoughKind)}”. Hãy
              chọn dạng khác, hoặc một bài dài hơn.
            </p>
          )}
          <p className="mt-4 text-xs text-white/35">
            Kết quả mỗi phiên bài tập sẽ được lưu và tổng hợp ở trang Thống kê.
          </p>
        </div>
      )}

      {session && current && (
        <div>
          {session.note && (
            <p className="mb-4 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              {session.note}
            </p>
          )}
          <div className="mb-1 flex items-baseline justify-between text-sm">
            <span className="font-semibold text-white">
              {session.kind === 'mixed'
                ? `Trộn các dạng · ${kindTitle(current.kind)}`
                : kindTitle(session.kind)}{' '}
              — Câu {session.index + 1}/{session.questions.length}
            </span>
            <span className="text-white/50">
              Đã trả lời {session.results.length}/{session.questions.length} câu
            </span>
          </div>
          <div
            className="mb-5 h-1.5 overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-label="Tiến độ phiên bài tập"
            aria-valuemin={0}
            aria-valuemax={session.questions.length}
            aria-valuenow={session.results.length}
            aria-valuetext={`Đã trả lời ${session.results.length} trên ${session.questions.length} câu`}
          >
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
              style={{
                width: `${Math.round((session.results.length / session.questions.length) * 100)}%`,
              }}
            />
          </div>

          {current.kind === 'word-order' && (
            <WordOrderView
              key={session.index}
              question={current}
              isLast={session.index >= session.questions.length - 1}
              onPlay={() => onPlaySentence(current.sentenceIndex)}
              onResult={recordResult}
              onNext={goNext}
            />
          )}
          {current.kind === 'order-lines' && (
            <OrderLinesView
              key={session.index}
              question={current}
              isLast={session.index >= session.questions.length - 1}
              onPlay={onPlaySentence}
              onResult={recordResult}
              onNext={goNext}
            />
          )}
          {current.kind === 'fill-blank' && (
            <FillBlankView
              key={session.index}
              question={current}
              isLast={session.index >= session.questions.length - 1}
              onPlay={() => onPlaySentence(current.sentenceIndex)}
              onResult={recordResult}
              onNext={goNext}
            />
          )}
          {current.kind === 'spot-error' && (
            <SpotErrorView
              key={session.index}
              question={current}
              isLast={session.index >= session.questions.length - 1}
              onPlay={() => onPlaySentence(current.sentenceIndex)}
              onResult={recordResult}
              onNext={goNext}
            />
          )}

          <button type="button" onClick={backToMenu} className={`${SECONDARY_BUTTON_CLASS} mt-5`}>
            Chọn dạng khác
          </button>
        </div>
      )}

      {finished && !generatingKind && (
        <div>
          <p className="mb-2 text-center text-2xl font-bold text-white">
            Đúng {finished.results.filter(Boolean).length}/{finished.questions.length}
          </p>
          <p className="mb-5 text-center text-sm text-white/50">
            Bạn đã hoàn thành phiên {kindTitle(finished.kind).toLowerCase()} này.
          </p>
          {finished.kind === 'mixed' && (
            <div className="mx-auto mb-5 max-w-md rounded-xl border border-white/10 bg-[var(--surface)] px-4 py-3">
              <p className="mb-2 text-sm font-semibold text-white">Kết quả theo dạng</p>
              <ul className="space-y-1.5">
                {breakdownOf(finished).map((row) => (
                  <li key={row.kind} className="flex items-center justify-between text-sm">
                    <span className="text-white/65">{kindTitle(row.kind)}</span>
                    <span className="font-mono text-white">
                      {row.correct}/{row.total}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {finished.note && (
            <p className="mx-auto mb-5 max-w-md rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-center text-sm text-amber-200">
              {finished.note}
            </p>
          )}
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => void startSession(finished.kind)}
              className={PRIMARY_BUTTON_CLASS}
            >
              Làm lại
            </button>
            <button type="button" onClick={backToMenu} className={SECONDARY_BUTTON_CLASS}>
              Chọn dạng khác
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ─── Khung phản hồi + nút tiếp sau khi đã chấm ──────────────

function FeedbackBlock({
  correct,
  children,
  isLast,
  onNext,
}: {
  correct: boolean;
  children?: React.ReactNode;
  isLast: boolean;
  onNext: () => void;
}) {
  return (
    <div aria-live="polite" className="mt-4">
      <div className="rounded-xl border border-white/10 bg-[var(--surface)] px-4 py-3">
        <p className="mb-1 text-sm font-semibold text-white">
          {correct ? '✓ Đúng rồi!' : '✗ Chưa đúng.'}
        </p>
        {children}
      </div>
      <button type="button" onClick={onNext} className={`${PRIMARY_BUTTON_CLASS} mt-4`}>
        {isLast ? 'Xem kết quả' : 'Câu tiếp theo'}
      </button>
    </div>
  );
}

function ListenButton({ onPlay, label = 'Nghe câu này' }: { onPlay: () => void; label?: string }) {
  return (
    <button type="button" onClick={onPlay} className={LISTEN_BUTTON_CLASS}>
      <Volume2 size={16} aria-hidden="true" className="-mt-0.5 mr-1.5 inline-block" />
      {label}
    </button>
  );
}

// ─── Dạng 1: Sắp xếp từ ─────────────────────────────────────

function WordOrderView({
  question,
  isLast,
  onPlay,
  onResult,
  onNext,
}: {
  question: WordOrderQuestion;
  isLast: boolean;
  onPlay: () => void;
  onResult: (correct: boolean) => void;
  onNext: () => void;
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const [graded, setGraded] = useState<boolean | null>(null);

  const toggleChip = (chipIndex: number) => {
    if (graded !== null) return;
    setPicked((prev) =>
      prev.includes(chipIndex) ? prev.filter((i) => i !== chipIndex) : [...prev, chipIndex]
    );
  };

  const handleCheck = () => {
    const assembled = picked.map((i) => question.shuffled[i]);
    const correct =
      assembled.length === question.tokens.length &&
      assembled.every((t, i) => t === question.tokens[i]);
    setGraded(correct);
    onResult(correct);
  };

  const chipClass = (used: boolean) =>
    `min-h-[44px] rounded-full border px-4 py-2 text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
      used
        ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)]'
        : 'border-white/15 bg-white/5 text-white/85 hover:bg-white/10'
    }`;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-sm text-white/60">Chạm các từ để dựng lại câu đúng.</p>
        <ListenButton onPlay={onPlay} />
      </div>

      <div
        className="mb-4 flex min-h-[56px] flex-wrap items-center gap-2 rounded-xl border border-dashed border-white/15 bg-[var(--surface)] px-3 py-2"
        aria-label="Câu bạn đang dựng"
      >
        {picked.length === 0 && (
          <span className="text-sm text-white/35">Câu của bạn sẽ hiện ở đây…</span>
        )}
        {picked.map((chipIndex) => (
          <button
            key={chipIndex}
            type="button"
            onClick={() => toggleChip(chipIndex)}
            disabled={graded !== null}
            aria-label={`Bỏ từ ${question.shuffled[chipIndex]}`}
            className={chipClass(true)}
          >
            {question.shuffled[chipIndex]}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Các từ lựa chọn">
        {question.shuffled.map((token, chipIndex) =>
          picked.includes(chipIndex) ? null : (
            <button
              key={chipIndex}
              type="button"
              onClick={() => toggleChip(chipIndex)}
              disabled={graded !== null}
              className={chipClass(false)}
            >
              {token}
            </button>
          )
        )}
      </div>

      {graded === null && (
        <button
          type="button"
          onClick={handleCheck}
          disabled={picked.length !== question.tokens.length}
          className={`${PRIMARY_BUTTON_CLASS} mt-5`}
        >
          Kiểm tra
        </button>
      )}

      {graded !== null && (
        <FeedbackBlock correct={graded} isLast={isLast} onNext={onNext}>
          {graded === false && (
            <p className="text-sm leading-relaxed text-white/70">
              Câu đúng: <span className="text-white">{question.sentence}</span>
            </p>
          )}
        </FeedbackBlock>
      )}
    </div>
  );
}

// ─── Dạng 2: Sắp xếp câu ────────────────────────────────────

function OrderLinesView({
  question,
  isLast,
  onPlay,
  onResult,
  onNext,
}: {
  question: OrderLinesQuestion;
  isLast: boolean;
  onPlay: (sentenceIndex: number) => void;
  onResult: (correct: boolean) => void;
  onNext: () => void;
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const [graded, setGraded] = useState<boolean | null>(null);

  const toggleLine = (lineIndex: number) => {
    if (graded !== null) return;
    setPicked((prev) =>
      prev.includes(lineIndex) ? prev.filter((i) => i !== lineIndex) : [...prev, lineIndex]
    );
  };

  const handleCheck = () => {
    const sequence = picked.map((i) => question.lines[i].sentenceIndex);
    const correct =
      sequence.length === question.correctOrder.length &&
      sequence.every((v, i) => v === question.correctOrder[i]);
    setGraded(correct);
    onResult(correct);
  };

  return (
    <div>
      <p className="mb-4 text-sm text-white/60">
        Chạm các câu theo đúng thứ tự trong bài — số thứ tự sẽ hiện trên từng câu.
      </p>
      <div className="flex flex-col gap-2.5">
        {question.lines.map((line, lineIndex) => {
          const order = picked.indexOf(lineIndex);
          const isPicked = order !== -1;
          return (
            <div key={line.sentenceIndex} className="flex items-stretch gap-2">
              <button
                type="button"
                onClick={() => toggleLine(lineIndex)}
                disabled={graded !== null}
                aria-pressed={isPicked}
                className={`flex min-h-[44px] flex-1 items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm leading-relaxed transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed ${
                  isPicked
                    ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-white'
                    : 'border-white/10 bg-white/5 text-white/85 hover:bg-white/10'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    isPicked ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'bg-white/10 text-white/40'
                  }`}
                >
                  {isPicked ? order + 1 : '·'}
                </span>
                <span className="flex-1">{line.text}</span>
              </button>
              <button
                type="button"
                onClick={() => onPlay(line.sentenceIndex)}
                aria-label={`Nghe câu: ${line.text}`}
                className="flex min-h-[44px] w-11 shrink-0 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/10 text-sky-200 transition-colors hover:bg-sky-500/20 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <Volume2 size={18} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>

      {graded === null && (
        <button
          type="button"
          onClick={handleCheck}
          disabled={picked.length !== question.lines.length}
          className={`${PRIMARY_BUTTON_CLASS} mt-5`}
        >
          Kiểm tra
        </button>
      )}

      {graded !== null && (
        <FeedbackBlock correct={graded} isLast={isLast} onNext={onNext}>
          {graded === false && (
            <div className="text-sm leading-relaxed text-white/70">
              <p className="mb-1">Thứ tự đúng:</p>
              <ol className="list-decimal space-y-1 pl-5">
                {question.correctOrder.map((sentenceIndex) => {
                  const line = question.lines.find((l) => l.sentenceIndex === sentenceIndex);
                  return <li key={sentenceIndex}>{line?.text}</li>;
                })}
              </ol>
            </div>
          )}
        </FeedbackBlock>
      )}
    </div>
  );
}

// ─── Dạng 3: Điền từ trắc nghiệm ────────────────────────────

function FillBlankView({
  question,
  isLast,
  onPlay,
  onResult,
  onNext,
}: {
  question: FillBlankQuestion;
  isLast: boolean;
  onPlay: () => void;
  onResult: (correct: boolean) => void;
  onNext: () => void;
}) {
  const [selected, setSelected] = useState<number | null>(null);

  const handleSelect = (index: number) => {
    if (selected !== null) return;
    setSelected(index);
    onResult(question.options[index] === question.answer);
  };

  const isCorrect = selected !== null && question.options[selected] === question.answer;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-sm text-white/60">Chọn từ đúng để điền vào chỗ trống.</p>
        <ListenButton onPlay={onPlay} />
      </div>

      <p className="mb-5 text-[15px] leading-relaxed text-white/90">
        {question.before && <span>{question.before} </span>}
        <span
          className={`mx-0.5 inline-block min-w-[72px] rounded-md border-b-2 px-2 text-center font-semibold ${
            selected === null
              ? 'border-amber-400/70 text-amber-200'
              : isCorrect
                ? 'border-emerald-400/70 text-emerald-200'
                : 'border-red-400/70 text-red-200'
          }`}
        >
          {selected === null ? '______' : question.options[selected]}
        </span>
        {question.after && <span> {question.after}</span>}
      </p>

      <div className="flex flex-col gap-2.5" role="group" aria-label="Lựa chọn điền từ">
        {question.options.map((option, idx) => {
          const isChosen = selected === idx;
          const isAnswer = option === question.answer;
          // Màu trạng thái THAY THẾ trọn bộ (viền/nền/chữ) như ở ArticleQuiz:
          // nối thêm sau bg-white/5/border-white/10/text-white/85 sẽ bị các
          // rule đó ghi đè trong CSS Tailwind đã biên dịch (chúng đứng sau).
          const layoutClassName =
            'min-h-[44px] rounded-xl border px-4 py-3 text-left text-sm transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed';
          let colorClassName: string;
          if (selected === null) {
            colorClassName =
              'border-white/10 bg-white/5 text-white/85 hover:bg-white/10 hover:text-white';
          } else if (isAnswer) {
            colorClassName = 'border-emerald-400/60 bg-emerald-400/25 text-emerald-100';
          } else if (isChosen) {
            colorClassName = 'border-red-400/60 bg-red-400/25 text-red-100';
          } else {
            colorClassName = 'border-white/10 bg-white/5 text-white/85 opacity-50';
          }
          const className = `${layoutClassName} ${colorClassName}`;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => handleSelect(idx)}
              disabled={selected !== null}
              aria-pressed={isChosen}
              className={className}
            >
              <span className="flex items-center gap-2">
                {selected !== null && isAnswer && <span aria-hidden="true">✓</span>}
                {selected !== null && isChosen && !isAnswer && <span aria-hidden="true">✗</span>}
                <span className="flex-1">{option}</span>
              </span>
            </button>
          );
        })}
      </div>

      {selected !== null && (
        <FeedbackBlock correct={isCorrect} isLast={isLast} onNext={onNext}>
          {isCorrect === false && (
            <p className="text-sm leading-relaxed text-white/70">
              Câu đầy đủ: <span className="text-white">{question.sentence}</span>
            </p>
          )}
        </FeedbackBlock>
      )}
    </div>
  );
}

// ─── Dạng 4: Tìm từ sai ─────────────────────────────────────

const SPOT_ERROR_MAX_ATTEMPTS = 2;

function SpotErrorView({
  question,
  isLast,
  onPlay,
  onResult,
  onNext,
}: {
  question: SpotErrorQuestion;
  isLast: boolean;
  onPlay: () => void;
  onResult: (correct: boolean) => void;
  onNext: () => void;
}) {
  const [wrongPicks, setWrongPicks] = useState<number[]>([]);
  const [resolved, setResolved] = useState<'found' | 'revealed' | null>(null);
  const attemptsLeft = SPOT_ERROR_MAX_ATTEMPTS - wrongPicks.length;

  const handlePick = (index: number) => {
    if (resolved !== null || wrongPicks.includes(index)) return;
    if (index === question.errorIndex) {
      setResolved('found');
      onResult(true);
      return;
    }
    const nextWrong = [...wrongPicks, index];
    setWrongPicks(nextWrong);
    if (nextWrong.length >= SPOT_ERROR_MAX_ATTEMPTS) {
      setResolved('revealed');
      onResult(false);
    }
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-sm text-white/60">
          Câu dưới đây có đúng một từ sai — chạm vào từ đó. Bạn còn {attemptsLeft} lần
          chạm.
        </p>
        <ListenButton onPlay={onPlay} />
      </div>

      <p className="mb-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-2 text-[15px] leading-relaxed">
        {question.tokens.map((token, idx) => {
          const isError = idx === question.errorIndex;
          const isWrongPick = wrongPicks.includes(idx);
          // Màu chữ/gạch chân theo trạng thái cũng phải THAY THẾ, không nối
          // thêm: text-white/90 và decoration-white/20 trong chuỗi gốc đứng
          // sau text-*/decoration-* màu trạng thái trong CSS đã biên dịch.
          const layoutClassName =
            'rounded-md px-1 py-0.5 underline decoration-dotted underline-offset-4 transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-default';
          let colorClassName: string;
          if (resolved === 'found' && isError) {
            colorClassName = 'bg-emerald-500/20 text-emerald-200 decoration-emerald-400';
          } else if (resolved === 'revealed' && isError) {
            colorClassName = 'bg-amber-500/20 text-amber-200 decoration-amber-400';
          } else if (isWrongPick) {
            colorClassName = 'bg-red-500/20 text-red-200 decoration-red-400';
          } else {
            colorClassName = 'text-white/90 decoration-white/20';
          }
          const className = `${layoutClassName} ${colorClassName}`;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => handlePick(idx)}
              disabled={resolved !== null || isWrongPick}
              aria-label={`Từ ${token}${isWrongPick ? ' — bạn đã chọn, không phải từ này' : ''}`}
              className={className}
            >
              {token}
            </button>
          );
        })}
      </p>

      {resolved === null && wrongPicks.length > 0 && (
        <p className="mt-3 text-sm text-red-300" role="status">
          Chưa đúng — từ đó không phải từ sai. Còn {attemptsLeft} lần chạm.
        </p>
      )}

      {resolved !== null && (
        <FeedbackBlock correct={resolved === 'found'} isLast={isLast} onNext={onNext}>
          <p className="text-sm leading-relaxed text-white/70">
            Từ sai là <span className="font-semibold text-red-300">{question.wrongWord}</span> —
            từ đúng phải là{' '}
            <span className="font-semibold text-emerald-300">{question.correctWord}</span>. Câu
            đúng: <span className="text-white">{question.sentence}</span>
          </p>
        </FeedbackBlock>
      )}
    </div>
  );
}
