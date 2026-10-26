/**
 * DifficultyBadges — TT-04 (thiết kế mục 7.1): cụm huy hiệu độ khó
 * của một bài, dùng chung cho thẻ bài ở thư viện, dải gợi ý và đầu
 * trang luyện.
 *
 * Nguyên tắc hiển thị (khớp nguyên tắc trung thực của thiết kế):
 *  - Chip cấp dùng ĐÚNG thang màu của CefrBadge hiện hữu
 *    (CEFR_BADGE_CLASSES) để hai hệ huy hiệu không lệch nghĩa màu.
 *    CEFR_BADGE_CLASSES chỉ có A1–C1 → C2 dùng lớp fallback riêng
 *    (đỏ, nối tiếp thang rose của C1).
 *  - lowConfidence → chip hiện kèm "~" (vd "B1~") và chú thích
 *    "Ước lượng — phần lớn từ của bài chưa có cấp chuẩn trong từ
 *    điển": nhãn vẫn hiện nhưng không giả vờ chắc chắn.
 *  - WPM là chữ meta xám, chỉ gắn nhãn ở hai cực (<110 "chậm",
 *    >150 "nhanh") — dải giữa là tốc độ nói thông thường, không
 *    cần phán xét.
 *  - verdict 'unknown' → KHÔNG hiện chip phán quyết: rút về im
 *    lặng trung tính thay vì đoán.
 */

import { CEFR_BADGE_CLASSES } from '../utils/dictionaryLookup';
import type { ArticleDifficultyInfo } from '../types';

const LEVEL_CLASSES: Record<string, string> = {
  ...CEFR_BADGE_CLASSES,
  C2: 'bg-red-400/15 text-red-400 border-red-400/30',
};

const LOW_CONFIDENCE_NOTE =
  'Ước lượng — phần lớn từ của bài chưa có cấp chuẩn trong từ điển';

const VERDICT_DISPLAY: Record<
  Exclude<ArticleDifficultyInfo['verdict'], 'unknown'>,
  { label: string; classes: string }
> = {
  fit: {
    label: '✔ Hợp trình độ của bạn',
    classes: 'bg-emerald-400/15 text-emerald-300 border-emerald-400/30',
  },
  slightly_hard: {
    label: '▲ Hơi khó',
    classes: 'bg-amber-400/15 text-amber-300 border-amber-400/30',
  },
  too_hard: {
    label: '✖ Quá khó',
    classes: 'bg-rose-400/15 text-rose-300 border-rose-400/30',
  },
};

function wpmLabel(wpm: number): string {
  if (wpm < 110) return ' · chậm';
  if (wpm > 150) return ' · nhanh';
  return '';
}

export default function DifficultyBadges({
  difficulty,
}: {
  difficulty: ArticleDifficultyInfo | null | undefined;
}) {
  if (!difficulty) return null;
  const { level, lowConfidence, speechWpm, verdict } = difficulty;
  const verdictDisplay = verdict !== 'unknown' ? VERDICT_DISPLAY[verdict] : null;
  if (!level && speechWpm === null && !verdictDisplay) return null;

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Độ khó của bài">
      {level && (
        <span
          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold ${LEVEL_CLASSES[level] ?? 'bg-white/10 text-white/70 border-white/20'}`}
          title={lowConfidence ? LOW_CONFIDENCE_NOTE : `Cấp độ của bài: ${level}`}
        >
          {level}
          {lowConfidence && '~'}
        </span>
      )}
      {level && lowConfidence && (
        <span className="text-[11px] text-white/40">
          ước lượng
          <span className="sr-only"> — {LOW_CONFIDENCE_NOTE}</span>
        </span>
      )}
      {speechWpm !== null && (
        <span className="text-xs text-white/45">
          {speechWpm} từ/phút{wpmLabel(speechWpm)}
        </span>
      )}
      {verdictDisplay && (
        <span
          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${verdictDisplay.classes}`}
        >
          {verdictDisplay.label}
        </span>
      )}
    </div>
  );
}
