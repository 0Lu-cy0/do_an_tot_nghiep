import StudyTypingStage from './StudyTypingStage';
import StudyIdentifyStage from './StudyIdentifyStage';
import WordTagChips from './WordTagChips';
import WordCefrBadge from './WordCefrBadge';
import type { SelfRating, VocabSessionItem } from '../../services/vocab';

/**
 * Thẻ học của MỘT từ trong phiên: khung hiển thị (nhãn dạng bài +
 * nguồn từ) và điều phối theo item.stage hiện tại do server giữ —
 * ba stage gõ qua StudyTypingStage (engine Practice), stage tự kiểm
 * tra qua StudyIdentifyStage. Parent remount bằng key nên state của
 * từng stage luôn mới.
 */

export const STAGE_LABELS: Record<string, string> = {
  follow: 'Gõ theo',
  listen: 'Nghe – gõ',
  spell: 'Chép chính tả',
  identify: 'Tự kiểm tra',
};

export const KIND_LABELS: Record<string, string> = {
  new: 'Từ mới',
  review: 'Từ ôn',
  lookup: 'Từ đã tra',
  drill: 'Luyện mẫu lỗi',
};

interface StudyCardProps {
  item: VocabSessionItem;
  sessionId: string;
  submitting: boolean;
  onWrongKey: () => void;
  onTypingDone: () => void;
  onIdentifySubmit: (rating: SelfRating) => void;
}

export default function StudyCard({
  item,
  sessionId,
  submitting,
  onWrongKey,
  onTypingDone,
  onIdentifySubmit,
}: StudyCardProps) {
  return (
    <div className="study-card rounded-2xl border border-white/10 bg-[#111122] p-6 sm:p-8">
      <div className="mb-5 flex flex-wrap items-center justify-center gap-2">
        <span className="rounded-full border border-violet-400/40 bg-violet-500/15 px-3 py-1 text-xs font-semibold text-violet-200">
          {STAGE_LABELS[item.stage] ?? item.stage}
        </span>
        <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-white/60">
          {KIND_LABELS[item.kind] ?? item.kind}
        </span>
        <WordCefrBadge level={item.card?.cefr_level} suggested={item.card?.cefr_suggested} size="md" />
        {item.isRetry && (
          <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-200">
            Vòng gặp lại
          </span>
        )}
      </div>

      {(item.card?.tags?.length ?? 0) > 0 && (
        <div className="-mt-3 mb-5 flex flex-wrap justify-center">
          <WordTagChips tags={item.card?.tags} />
        </div>
      )}

      {item.stage === 'identify' ? (
        <StudyIdentifyStage item={item} submitting={submitting} onSubmit={onIdentifySubmit} />
      ) : (
        <StudyTypingStage
          item={item}
          stage={item.stage}
          engineScope={`vocab-${sessionId}-${item.id}-${item.stage}${item.isRetry ? '-retry' : ''}`}
          onWrongKey={onWrongKey}
          onDone={onTypingDone}
        />
      )}

      {item.sentence && item.stage === 'follow' && (
        <p className="mx-auto mt-6 max-w-md text-center text-sm italic leading-relaxed text-white/45">
          Câu gốc bạn đã gặp: “{item.sentence}”
        </p>
      )}
    </div>
  );
}
