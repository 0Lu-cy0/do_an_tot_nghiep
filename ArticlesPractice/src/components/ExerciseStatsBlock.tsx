/**
 * Khối "Bài tập" trên trang Thống kê (gói bài tập 2, 2026-10-26):
 * tổng hợp kết quả các phiên bài tập đã lưu trên server
 * (GET /api/practice/stats/exercises, bảng exercise_sessions).
 *
 * Triết lý hiển thị (khớp phần còn lại của trang Thống kê):
 * khối TỰ FETCH riêng như ErrorDiagnosisPanel — lỗi của khối
 * không ảnh hưởng trang; và CHỈ HIỆN khi tài khoản có ít nhất
 * một phiên bài tập đã lưu. Chưa có phiên nào thì khối không
 * tồn tại trong trang — không hiện số 0, không hiện khung
 * trống (user đã chốt cách này cho các khối phụ của trang).
 */

import { useEffect, useRef, useState } from 'react';

interface ExerciseKindStats {
  total: number;
  correct: number;
}

interface ExerciseStats {
  sessions: number;
  totalQuestions: number;
  correctAnswers: number;
  accuracy: number;
  byKind: Partial<
    Record<'word-order' | 'order-lines' | 'fill-blank' | 'spot-error', ExerciseKindStats>
  >;
}

const KIND_ROWS: Array<{
  kind: 'word-order' | 'order-lines' | 'fill-blank' | 'spot-error';
  icon: string;
  title: string;
}> = [
  { kind: 'word-order', icon: '🔤', title: 'Sắp xếp từ' },
  { kind: 'order-lines', icon: '🔢', title: 'Sắp xếp câu' },
  { kind: 'fill-blank', icon: '✏️', title: 'Điền từ còn thiếu' },
  { kind: 'spot-error', icon: '🔍', title: 'Tìm từ sai' },
];

function formatNumber(n: number): string {
  return n.toLocaleString('vi-VN');
}

/** Phần trăm đúng của một dạng: 1 chữ số lẻ khi cần. */
function formatPercent(correct: number, total: number): string {
  if (total <= 0) return '0%';
  const v = (correct / total) * 100;
  return `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
}

function accuracyColorClass(accuracy: number): string {
  if (accuracy >= 90) return 'text-emerald-400';
  if (accuracy >= 70) return 'text-amber-400';
  return 'text-red-400';
}

export default function ExerciseStatsBlock({
  onVisibilityChange,
}: {
  /** STATS-DASHBOARD: báo cho trang biết khối có hiện diện
   *  hay không (sessions >= 1) để trang chia lại lưới 2 cột.
   *  Tuỳ chọn — render không prop vẫn hoạt động như cũ. */
  onVisibilityChange?: (visible: boolean) => void;
} = {}) {
  const [stats, setStats] = useState<ExerciseStats | null>(null);

  // Giữ callback trong ref: effect báo hiện diện chỉ chạy theo
  // `stats`, không phụ thuộc danh tính callback → không vòng
  // lặp render khi trang truyền callback mới mỗi lần render.
  const visibilityCallbackRef = useRef(onVisibilityChange);
  useEffect(() => {
    visibilityCallbackRef.current = onVisibilityChange;
  });

  useEffect(() => {
    visibilityCallbackRef.current?.(stats !== null && stats.sessions >= 1);
  }, [stats]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/practice/stats/exercises', { credentials: 'include' });
        if (!res.ok) throw new Error(`exercise stats ${res.status}`);
        const data = (await res.json()) as ExerciseStats;
        if (!cancelled) setStats(data);
      } catch {
        // Khối phụ: lỗi tải thì ẩn lặng lẽ, không phá trang.
        if (!cancelled) setStats(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!stats || stats.sessions < 1) return null;

  const kindRows = KIND_ROWS.filter((row) => (stats.byKind[row.kind]?.total ?? 0) > 0);

  return (
    <section
      aria-label="Thống kê bài tập"
      className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-6"
    >
      <div className="mb-4 flex items-start gap-3">
        <div className="text-2xl" aria-hidden="true">
          🧩
        </div>
        <div>
          <h2 className="text-lg font-semibold text-white">Bài tập</h2>
          <p className="text-sm text-white/45">
            Kết quả các phiên bài tập trong khối Bài tập ở cuối mỗi bài học — phiên trộn
            được tính vào từng dạng gốc của câu hỏi.
          </p>
        </div>
      </div>

      <div className="mb-5 grid grid-cols-3 gap-3">
        <div className="rounded-xl bg-white/[0.03] px-4 py-3 text-center">
          <div className="font-mono text-2xl font-bold text-white">
            {formatNumber(stats.sessions)}
          </div>
          <div className="mt-1 text-xs text-white/50">Phiên đã làm</div>
        </div>
        <div className="rounded-xl bg-white/[0.03] px-4 py-3 text-center">
          <div className="font-mono text-2xl font-bold text-white">
            {formatNumber(stats.totalQuestions)}
          </div>
          <div className="mt-1 text-xs text-white/50">Tổng số câu</div>
        </div>
        <div className="rounded-xl bg-white/[0.03] px-4 py-3 text-center">
          <div className={`font-mono text-2xl font-bold ${accuracyColorClass(stats.accuracy)}`}>
            {formatPercent(stats.correctAnswers, stats.totalQuestions)}
          </div>
          <div className="mt-1 text-xs text-white/50">Độ chính xác</div>
        </div>
      </div>

      <ul className="space-y-3">
        {kindRows.map((row) => {
          const entry = stats.byKind[row.kind]!;
          const pct = entry.total > 0 ? (entry.correct / entry.total) * 100 : 0;
          return (
            <li key={row.kind}>
              <div className="mb-1 flex items-baseline justify-between text-sm">
                <span className="text-white/75">
                  <span aria-hidden="true">{row.icon}</span> {row.title}
                </span>
                <span className="text-white/50">
                  {formatNumber(entry.correct)}/{formatNumber(entry.total)} câu ·{' '}
                  <span className="font-semibold text-white">
                    {formatPercent(entry.correct, entry.total)}
                  </span>
                </span>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-label={`Độ chính xác ${row.title}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pct)}
              >
                <div
                  className="h-full rounded-full bg-[var(--accent)]"
                  style={{ width: `${Math.round(pct)}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
