import { useCallback, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { Check, CircleCheck, CircleX, Copy, FileText, Library, RotateCcw, TriangleAlert } from 'lucide-react';
import type { Stats } from '../types';
import WordLookup from './WordLookup';
import { primaryButtonClassName } from './ui/Button';

interface StatsPanelProps {
  stats: Stats;
  wrongWords: string[];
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

export default function StatsPanel({ stats, wrongWords, onRestart, onChooseAnother }: StatsPanelProps) {
  const [copied, setCopied] = useState(false);
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [lookupPosition, setLookupPosition] = useState<{ x: number; y: number } | null>(null);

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
          <div className="text-5xl mb-3">🎉</div>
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

        {/* Big accuracy display */}
        <div className="text-center mb-6 p-6 rounded-2xl bg-white/5 border border-white/10">
          <div className="text-sm text-white/50 mb-1 uppercase tracking-wider">Độ chính xác</div>
          <div className={`text-5xl font-bold ${accuracyColor} font-mono`}>
            {stats.accuracy}%
          </div>
        </div>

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
            <div className="text-[11px] leading-snug text-white/40 mt-1">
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
