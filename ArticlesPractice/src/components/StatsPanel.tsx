import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { Check, CircleCheck, CircleX, Copy, FileText, Library, RotateCcw, TriangleAlert } from 'lucide-react';
import type { Stats } from '../types';
import WordLookup from './WordLookup';
import { primaryButtonClassName } from './ui/Button';
import CelebrationBurst, { celebrationTierForAccuracy } from './ui/CelebrationBurst';
import StreakMilestoneCelebration from './StreakMilestoneCelebration';
import { prefersReducedMotion } from '../utils/theme';

interface StatsPanelProps {
  stats: Stats;
  wrongWords: string[];
  /** ĂN MỪNG (Đợt 1, 2026-11-17): true CHỈ khi panel này vừa dựng
   * từ đường hoàn thành trực tiếp trong phiên (PracticePage đặt ở
   * handleComplete). Mở lại bài đã hoàn thành từ trước → false →
   * không bắn hiệu ứng ăn mừng lại. */
  justCompleted?: boolean;
  onRestart: () => void;
  /** P2-9: đường về danh sách bài — trước đây panel chỉ có "Luyện lại",
   * người học muốn đổi bài phải tự tìm đường ra. (Prop chết `onClose`
   * đã gỡ ở Đợt 4: rà toàn cây không nơi nào truyền vào.) */
  onChooseAnother: () => void;
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function StatsPanel({ stats, wrongWords, justCompleted = false, onRestart, onChooseAnother }: StatsPanelProps) {
  const [copied, setCopied] = useState(false);
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [lookupPosition, setLookupPosition] = useState<{ x: number; y: number } | null>(null);

  // ĂN MỪNG (Đợt 1): tầng suy thuần từ accuracy (100% → 2, 90–99%
  // → 1, <90% → 0); vòng + hạt lan từ khối "Độ chính xác" — con số
  // người học nhìn vào đầu tiên. CelebrationBurst tự gác
  // reduced-motion + bắn một lần cho mỗi fireKey.
  const celebrationTier = celebrationTierForAccuracy(stats.accuracy);
  const accuracyBlockRef = useRef<HTMLDivElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const emojiPoppedRef = useRef(false);

  // Tầng 2: emoji 🎉 ở header nảy một nhịp (scale pop bằng WAAPI,
  // chỉ transform). Các tầng khác giữ 🎉 tĩnh như cũ.
  useEffect(() => {
    if (!justCompleted || celebrationTier !== 2 || emojiPoppedRef.current) return;
    if (prefersReducedMotion()) return;
    const el = emojiRef.current;
    if (!el || typeof el.animate !== 'function') return;
    emojiPoppedRef.current = true;
    el.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.35)', offset: 0.4 },
        { transform: 'scale(1)' },
      ],
      { duration: 450, easing: 'ease-out' },
    );
  }, [justCompleted, celebrationTier]);

  const accuracyColor =
    stats.accuracy >= 90
      ? 'text-emerald-400'
      : stats.accuracy >= 70
        ? 'text-amber-400'
        : 'text-red-400';

  const handleCopyWrongWords = useCallback(async () => {
    await navigator.clipboard.writeText(wrongWords.join(', '));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [wrongWords]);

  const handleWrongWordClick = useCallback((word: string, event: MouseEvent) => {
    setLookupWord(word);
    setLookupPosition({ x: event.clientX, y: event.clientY });
  }, []);

  return (
    <div className="stats-panel animate-in">
      {/* Nới bề ngang vòng 2 (2026-10-27): panel kết quả từng ghim
          max-w-lg (512px) ở mọi bề ngang, lệch hẳn với container <main>
          đã nới (1280px ở ≥lg). Nay ở ≥lg panel theo trọn container cho
          thẳng mép với vùng gõ; dưới lg giữ cột 512px căn giữa như cũ. */}
      <div className="max-w-lg mx-auto lg:max-w-none">
        {/* Celebration header */}
        <div className="text-center mb-8">
          <div ref={emojiRef} className="text-5xl mb-3">🎉</div>
          <h2 className="text-2xl font-bold text-white mb-1">Hoàn thành!</h2>
          <p className="text-white/50 text-sm">Kết quả luyện tập của bạn</p>
        </div>

        {/* Stats grid */}
        <div className="grid grid-cols-3 gap-3 mb-6">
          <StatCard
            label="Tổng từ"
            value={stats.totalWords.toString()}
            icon={<FileText size={20} />}
          />
          <StatCard
            label="Chính xác"
            value={stats.correctWords.toString()}
            icon={<CircleCheck size={20} />}
            valueClass="text-emerald-400"
          />
          <StatCard
            label="Sai"
            value={stats.wrongWords.toString()}
            icon={<CircleX size={20} />}
            valueClass={stats.wrongWords > 0 ? 'text-red-400' : 'text-emerald-400'}
          />
        </div>

        {/* Big accuracy display — neo của hiệu ứng ăn mừng (Đợt 1):
            vòng sáng + hạt giấy lan ra từ chính khối này, lớp phủ
            không nhận sự kiện chuột nên không che/không chặn chữ. */}
        <div ref={accuracyBlockRef} className="text-center mb-6 p-6 rounded-2xl bg-white/5 border border-white/10">
          <div className="text-sm text-white/50 mb-1 uppercase tracking-wider">Độ chính xác</div>
          <div className={`text-5xl font-bold ${accuracyColor} font-mono`}>
            {stats.accuracy}%
          </div>
        </div>
        <CelebrationBurst
          fireKey={justCompleted && celebrationTier > 0 ? 'just-completed' : null}
          originRef={accuracyBlockRef}
          tier={celebrationTier === 2 ? 2 : 1}
        />
        {/* STREAK (2026-11-20): ăn mừng cột mốc chuỗi ngày học +
            toast khôi phục — chỉ chạy khi panel dựng từ đường
            hoàn thành trực tiếp (justCompleted), tự kiểm tra
            pendingMilestone phía server một lần. */}
        <StreakMilestoneCelebration active={justCompleted} originRef={accuracyBlockRef} />

        {/* Secondary stats */}
        <div className="grid grid-cols-2 gap-3 mb-8">
          <div className="p-4 rounded-xl bg-white/5 border border-white/10 text-center">
            <div className="text-xs text-white/50 uppercase tracking-wider mb-1">Thời gian</div>
            <div className="text-xl font-bold text-white font-mono">
              {formatTime(stats.timeSpent)}
            </div>
          </div>
          <div className="p-4 rounded-xl bg-white/5 border border-white/10 text-center">
            <div className="text-xs text-white/50 uppercase tracking-wider mb-1">Tốc độ</div>
            <div className="text-xl font-bold text-white font-mono">
              {stats.wordsPerMinute} <span className="text-sm text-white/40">WPM</span>
            </div>
            {/* P2-9: chú thích WPM ngay trong panel — trước đây chỉ là
                một con số + chữ viết tắt không giải thích (D9). */}
            <div className="text-xs leading-snug text-white/40 mt-1">
              WPM = số từ gõ đúng trung bình mỗi phút
            </div>
          </div>
        </div>

        {/* Wrong words review */}
        <div className="mb-8 p-4 rounded-xl bg-white/5 border border-white/10">
          {wrongWords.length > 0 ? (
            <>
              <div className="flex items-center justify-between gap-3 mb-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-400">
                  <TriangleAlert size={16} aria-hidden="true" /> Từ cần ôn lại ({wrongWords.length} từ)
                </h3>
                <button
                  onClick={handleCopyWrongWords}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white/60 hover:text-white transition-colors"
                >
                  {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copied ? 'Đã sao chép' : 'Sao chép danh sách'}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {wrongWords.map((word) => (
                  <button
                    key={word}
                    onClick={(event) => handleWrongWordClick(word, event)}
                    className="px-2 py-1 rounded-md bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 text-sm font-mono transition-colors"
                  >
                    {word}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-sm font-semibold">
              <Check size={16} aria-hidden="true" /> Không có từ sai!
            </div>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap gap-3 justify-center">
          <button
            onClick={onRestart}
            className={`inline-flex items-center gap-2 px-6 py-3 rounded-xl font-semibold ${primaryButtonClassName}`}
          >
            <RotateCcw size={18} aria-hidden="true" /> Luyện lại
          </button>
          {/* P2-9: nút phụ về danh sách bài (C14/D9) */}
          <button
            onClick={onChooseAnother}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-white/5 border border-white/10 text-white/80 hover:text-white hover:bg-white/10 font-semibold transition-all duration-200"
          >
            <Library size={18} aria-hidden="true" /> Chọn bài khác
          </button>
        </div>
      </div>
      <WordLookup
        word={lookupWord}
        position={lookupPosition}
        onClose={() => {
          setLookupWord(null);
          setLookupPosition(null);
        }}
      />
    </div>
  );
}

function StatCard({ label, value, icon, valueClass = 'text-white' }: {
  label: string;
  value: string;
  icon: ReactNode;
  valueClass?: string;
}) {
  return (
    <div className="p-4 rounded-xl bg-white/5 border border-white/10 text-center hover:bg-white/8 transition-colors">
      <div className="mb-1 flex justify-center text-xl">{icon}</div>
      <div className={`text-2xl font-bold font-mono ${valueClass}`}>{value}</div>
      <div className="text-xs text-white/50 mt-1">{label}</div>
    </div>
  );
}
