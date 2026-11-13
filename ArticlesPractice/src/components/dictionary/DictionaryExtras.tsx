/**
 * Các khối hiển thị bổ sung cho popup tra từ, dùng chung bởi
 * WordLookup (Luyện tập) và WordPopup (Word Chain):
 * huy hiệu CEFR, banner biến hình ngữ pháp, khối "Gia đình từ", chips dạng khác.
 * Đặc tả: dictionary-data/design/POPUP-FAMILY-DESIGN.md (mục 1, 2).
 */

import { memo, useCallback, useEffect, useState } from 'react';
import type { CefrLevel, FamilyMember, WordFamilyInfo, WordFormInfo } from '../../types';
import {
  CEFR_BADGE_CLASSES,
  cefrBadgeAriaLabel,
  cefrBadgeTooltip,
  familyView,
  formTagLabelVi,
} from '../../utils/dictionaryLookup';

// ========================
// Huy hiệu CEFR
// ========================

interface CefrBadgeProps {
  level: CefrLevel;
  inherited?: boolean;
  /** CEFR GĐ1: cấp ƯỚC LƯỢNG do máy gán (cefr_suggested) — hiển thị
   *  phân biệt như inherited: dấu ~ + viền đứt + tooltip trung thực. */
  suggested?: boolean;
  rootWord?: string | null;
  /** 'md' ở header popup (có tooltip + focus được), 'mini' trong hàng gia đình từ. */
  size?: 'md' | 'mini';
}

export function CefrBadge({ level, inherited = false, suggested = false, rootWord, size = 'md' }: CefrBadgeProps) {
  const classes = CEFR_BADGE_CLASSES[level];
  const approximate = inherited || suggested;
  const dashed = approximate ? ' border-dashed' : '';
  const text = approximate ? `~${level}` : level;

  if (size === 'mini') {
    return (
      <span
        aria-hidden="true"
        className={`shrink-0 rounded-full border px-1.5 py-px text-[10px] font-semibold leading-tight ${classes}${dashed}`}
      >
        {text}
      </span>
    );
  }

  return (
    <span
      tabIndex={0}
      aria-label={cefrBadgeAriaLabel(level, inherited, rootWord, suggested)}
      className="group relative inline-flex shrink-0 rounded-full focus:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-400/70"
    >
      <span
        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight ${classes}${dashed}`}
      >
        {text}
      </span>
      <span
        role="tooltip"
        className="pointer-events-none absolute left-1/2 top-full z-10 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-black/90 px-2 py-1 text-[11px] font-normal text-white/85 opacity-0 shadow-lg shadow-black/40 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        {cefrBadgeTooltip(level, inherited, rootWord, suggested)}
      </span>
    </span>
  );
}

// ========================
// Banner biến hình ngữ pháp
// ========================

interface FormBannerProps {
  formOf: WordFormInfo;
  onNavigate: (word: string) => void;
}

export function FormBanner({ formOf, onNavigate }: FormBannerProps) {
  return (
    <div
      role="note"
      className="rounded-lg bg-violet-500/10 px-3 py-2 text-[12.5px] leading-relaxed text-violet-300"
    >
      <span className="font-medium text-violet-200">{formOf.input_form}</span>
      {' — dạng '}
      {formTagLabelVi(formOf.form_tag)}
      {' của '}
      <button
        type="button"
        onClick={() => onNavigate(formOf.lemma)}
        className="font-medium text-emerald-300 underline decoration-emerald-400/50 underline-offset-2 transition-colors hover:text-emerald-200 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-400/70 rounded-xs"
      >
        {formOf.lemma} →
      </button>
    </div>
  );
}

// ========================
// Khối "Gia đình từ"
// ========================

interface FamilyRowProps {
  word: string;
  pos: string | null;
  glossVi: string | null;
  glossEn: string | null;
  cefrLevel: CefrLevel | null;
  levelInherited: boolean;
  isCurrent: boolean;
  isRoot?: boolean;
  onSelect: (word: string) => void;
}

const FamilyRow = memo(function FamilyRow({
  word,
  pos,
  glossVi,
  glossEn,
  cefrLevel,
  levelInherited,
  isCurrent,
  isRoot = false,
  onSelect,
}: FamilyRowProps) {
  const gloss = glossVi ?? glossEn;
  const glossIsFallback = !glossVi && !!glossEn;

  const content = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {isCurrent && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />}
        <span className="truncate text-sm font-medium text-white/90">{word}</span>
        {pos && (
          <span className="shrink-0 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 max-[359px]:hidden">
            {pos}
          </span>
        )}
        {isRoot && (
          <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-white/40">
            Từ gốc
          </span>
        )}
        <span className="ml-auto shrink-0">
          {cefrLevel && (
            <CefrBadge level={cefrLevel} inherited={levelInherited} size="mini" />
          )}
        </span>
      </span>
      {gloss && (
        <span
          className={`block truncate text-[12.5px] ${glossIsFallback ? 'text-white/45' : 'text-white/60'}`}
        >
          {gloss}
        </span>
      )}
    </>
  );

  const rowClasses =
    'flex min-h-[44px] w-full flex-col justify-center gap-0.5 px-3 py-2 text-left';

  if (isCurrent) {
    return (
      <div aria-current="true" className={`${rowClasses} bg-white/5`}>
        {content}
      </div>
    );
  }

  const ariaLabel = cefrLevel
    ? `Tra từ ${word}, trình độ ${levelInherited ? 'khoảng ' : ''}${cefrLevel}`
    : `Tra từ ${word}`;

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={() => onSelect(word)}
      className={`${rowClasses} transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400/70`}
    >
      {content}
    </button>
  );
});

interface FamilySectionProps {
  family: WordFamilyInfo;
  currentWord: string;
  onNavigate: (word: string) => void;
}

export function FamilySection({ family, currentWord, onNavigate }: FamilySectionProps) {
  const [expanded, setExpanded] = useState(false);

  // Mở rộng là state cục bộ của một lượt xem từ — điều hướng sang từ khác thì gấp lại.
  useEffect(() => {
    setExpanded(false);
  }, [family.root, currentWord]);

  const handleSelect = useCallback(
    (w: string) => onNavigate(w),
    [onNavigate],
  );

  const view = familyView(family, expanded);
  const currentLower = currentWord.toLowerCase();
  const rootIsCurrent = family.root.toLowerCase() === currentLower;

  return (
    <div className="border-t border-white/5 pt-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/50">
        Gia đình từ · {Math.max(family.total, family.members.length)}
      </div>
      <nav
        aria-label={`Gia đình từ của ${family.root}`}
        className="overflow-hidden rounded-lg border border-white/5"
      >
        <div className="divide-y divide-white/5">
          <FamilyRow
            word={family.root}
            pos={family.root_pos}
            glossVi={family.root_gloss_vi}
            glossEn={family.root_gloss_en}
            cefrLevel={family.root_cefr_level}
            levelInherited={false}
            isCurrent={rootIsCurrent}
            isRoot
            onSelect={handleSelect}
          />
          {view.shown.map((member: FamilyMember) => (
            <FamilyRow
              key={`${member.word}-${member.pos ?? ''}`}
              word={member.word}
              pos={member.pos}
              glossVi={member.gloss_vi}
              glossEn={member.gloss_en}
              cefrLevel={member.cefr_level}
              levelInherited={member.level_inherited}
              isCurrent={member.word.toLowerCase() === currentLower}
              onSelect={handleSelect}
            />
          ))}
        </div>
        {view.canExpand && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="min-h-[44px] w-full border-t border-white/5 px-3 py-2.5 text-center text-sm text-emerald-300 transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400/70"
          >
            Xem thêm {view.remaining} từ trong gia đình
          </button>
        )}
        {view.canCollapse && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="min-h-[44px] w-full border-t border-white/5 px-3 py-2.5 text-center text-sm text-emerald-300 transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400/70"
          >
            Thu gọn
          </button>
        )}
      </nav>
    </div>
  );
}

// ========================
// Chips các dạng khác (tĩnh, chỉ để nhận diện)
// ========================

export function FormsChips({ forms }: { forms: string[] }) {
  if (forms.length === 0) return null;
  return (
    <p className="text-xs leading-relaxed text-white/50">
      <span className="font-medium text-white/60">Các dạng khác:</span> {forms.join(' · ')}
    </p>
  );
}
