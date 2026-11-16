/**
 * WordChainDisplay — shows the chain of words played so far
 *
 * PHA 1 (ván Học từ mới có cấp): khi được truyền chainMeta +
 * onOpenWordPopup, mỗi chip thành nút tương tác — hiện nhãn cấp thật
 * ("river · A1"), huy hiệu nối chữ hiếm, dấu phao đổi chữ, nhãn "Đoạn N"
 * khi chuỗi đã đứt; rê chuột → tooltip nghĩa nhanh (endpoint lookup sẵn
 * có, cache trong phiên chơi, vá nhãn cấp còn thiếu qua store), bấm →
 * GameScreen mở WordPopup nghĩa đầy đủ. Tra nghĩa KHÔNG ghi vết vào hệ
 * học từ TT-01 và không can thiệp đồng hồ lượt. Ván luật cũ (không
 * truyền hai prop trên) giữ nguyên chip tĩnh như trước.
 */

import { useEffect, useRef, useState } from 'react';
import type { ChainWordMeta } from '../../stores/wordChainStore';
import { lookupWord } from '../../services/dictionary';
import { useWordChainStore } from '../../stores/wordChainStore';
import { foldDiacritics } from '../../utils/foldDiacritics';
import { prefersReducedMotion } from '../../utils/theme';
import { IconLifeRing, IconSparkles } from './icons';

interface WordChainDisplayProps {
  chain: string[];
  className?: string;
  /** Meta học song song với chain (cùng chỉ số) — chỉ ván có cấp. */
  chainMeta?: ChainWordMeta[];
  /** Mở popup nghĩa đầy đủ cho một từ tại vị trí neo (tọa độ click). */
  onOpenWordPopup?: (word: string, anchor: { x: number; y: number }) => void;
  /**
   * ĂN MỪNG ĐỢT 3 (C1 phụ): khi được truyền id người chơi, các
   * chip nối chữ hiếm CỦA NGƯỜI ĐÓ phát sáng viền một nhịp lúc
   * component mount. CHỈ màn kết quả (ResultsScreen) truyền —
   * trong ván (GameScreen) không truyền nên chip giữ nguyên,
   * không chen vào bề mặt đang tính giờ.
   */
  celebrateRareForPlayerId?: string | null;
}

type TooltipEntry =
  | { status: 'loading' }
  | { status: 'ok'; phonetic: string | null; viMeaning: string | null }
  | { status: 'notfound' };

const NOT_FOUND_LABEL = 'Chưa có nghĩa của từ này trong từ điển';

function GradedChainChip({
  word,
  meta,
  author,
  isFirst,
  isLast,
  onOpenWordPopup,
  tooltipCache,
  ensureTooltip,
  celebrateRare = false,
  pulseDelayMs = 0,
}: {
  word: string;
  meta?: ChainWordMeta;
  /** B-26 (Đợt B): người đã nộp từ này — hiện avatar nhỏ trên chip. */
  author?: { displayName: string; avatar: string } | null;
  isFirst: boolean;
  isLast: boolean;
  /** Thiếu prop này (màn kết quả) → chip tĩnh có trang trí, không tra cứu. */
  onOpenWordPopup?: (word: string, anchor: { x: number; y: number }) => void;
  tooltipCache: Map<string, TooltipEntry>;
  ensureTooltip: (word: string) => void;
  /** Đợt 3: chip này là nối chữ hiếm của chính người xem ở màn kết quả → phát sáng viền một nhịp khi mount. */
  celebrateRare?: boolean;
  /** Đợt 3: trễ so le giữa các chip nối hiếm (ms) để nhịp sáng chạy lần lượt thay vì đồng loạt. */
  pulseDelayMs?: number;
}) {
  const [hovered, setHovered] = useState(false);
  const hoverTimer = useRef<number | null>(null);
  const entry = tooltipCache.get(word);
  const interactive = !!onOpenWordPopup;

  // Đợt 3: nhịp sáng viền cho chip nối hiếm của chính người xem
  // ở màn kết quả — một vòng viền hổ phách (cùng tông icon ✨)
  // nở nhẹ + mờ dần quanh chip, CHỈ animate transform/opacity
  // theo ngân sách chuyển động của thiết kế (cấm animate
  // box-shadow), chạy đúng một lần khi chip mount, gác
  // prefers-reduced-motion.
  const pulseRingRef = useRef<HTMLSpanElement>(null);
  const pulsedRef = useRef(false);
  useEffect(() => {
    if (!celebrateRare || pulsedRef.current) return;
    if (prefersReducedMotion()) return;
    const el = pulseRingRef.current;
    if (!el || typeof el.animate !== 'function') return;
    pulsedRef.current = true;
    try {
      el.animate(
        [
          { opacity: 0, transform: 'scale(0.95)' },
          { opacity: 1, transform: 'scale(1.05)', offset: 0.35 },
          { opacity: 0, transform: 'scale(1.12)' },
        ],
        { duration: 750, delay: pulseDelayMs, easing: 'ease-out', fill: 'forwards' },
      );
    } catch {
      // WAAPI lỗi hiếm — bỏ qua, chip tĩnh vẫn hiển thị như cũ.
    }
  }, [celebrateRare, pulseDelayMs]);

  const handleEnter = () => {
    if (!interactive) return;
    ensureTooltip(word);
    // Trì hoãn mở tooltip một nhịp để lướt qua chuỗi không nhấp nháy.
    hoverTimer.current = window.setTimeout(() => setHovered(true), 200);
  };
  const handleLeave = () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    setHovered(false);
  };
  useEffect(
    () => () => {
      if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    },
    [],
  );

  const chipClassName = `inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-sm font-medium transition-all ${
    interactive ? 'cursor-pointer hover:ring-1 hover:ring-white/25' : ''
  }
    ${isLast
      ? 'bg-[rgb(var(--wc-accent-rgb)/0.2)] text-[var(--wc-accent-text-soft)] border border-[rgb(var(--wc-accent-rgb)/0.3)] ring-1 ring-[rgb(var(--wc-accent-rgb)/0.2)]'
      : isFirst
        ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
        : 'bg-white/5 text-gray-300 border border-white/10'
    }
  `;
  const decorations = (
    <>
      {author && (
        <span className="text-xs leading-none" title={`Từ của ${author.displayName}`}>
          {author.avatar}
        </span>
      )}
      <span>{word}</span>
      {meta?.level && (
        <span className="text-[10px] font-bold tracking-wide opacity-80">· {meta.level}</span>
      )}
      {meta?.rareConnection && (
        <span className="inline-flex items-center" title="Nối chữ hiếm">
          <IconSparkles className="w-3.5 h-3.5 text-amber-400" />
          <span className="sr-only">Nối chữ hiếm</span>
        </span>
      )}
      {meta?.viaLifeline && (
        // B-09 (Đợt B): trước đây nhãn phao chỉ là icon + chữ cho
        // trình đọc màn hình — người xem thường không thấy nên tưởng
        // luật nối thường đã được tuân thủ. Nay hiện chữ "qua phao"
        // nhìn thấy được ngay trên chip.
        <span className="inline-flex items-center gap-0.5" title="Từ qua phao đổi chữ — không cần bắt đầu bằng chữ yêu cầu">
          <IconLifeRing className="w-3.5 h-3.5 text-sky-400" />
          <span className="text-xs font-semibold text-sky-300">qua phao</span>
        </span>
      )}
    </>
  );

  return (
    <span className="relative inline-flex">
      {celebrateRare && (
        <span
          ref={pulseRingRef}
          aria-hidden="true"
          data-rare-pulse-ring=""
          className="pointer-events-none absolute -inset-[3px] rounded-[10px] border-2 border-amber-300 opacity-0"
        />
      )}
      {interactive ? (
        <button
          type="button"
          onClick={(e) => onOpenWordPopup(word, { x: e.clientX, y: e.clientY })}
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
          onFocus={handleEnter}
          onBlur={handleLeave}
          aria-label={`Từ ${word}${meta?.level ? `, cấp ${meta.level}` : ''}. Bấm để xem nghĩa.`}
          className={chipClassName}
        >
          {decorations}
        </button>
      ) : (
        <span className={chipClassName}>{decorations}</span>
      )}
      {interactive && hovered && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 block w-max max-w-[230px] -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-2 text-left text-xs leading-relaxed text-white shadow-lg ring-1 ring-white/15"
        >
          {!entry || entry.status === 'loading' ? (
            <span className="text-slate-300">Đang tra nghĩa…</span>
          ) : entry.status === 'notfound' ? (
            <span>{NOT_FOUND_LABEL}</span>
          ) : (
            <span className="block">
              <span className="font-semibold">{word}</span>
              {entry.phonetic && <span className="ml-1.5 text-slate-300">{entry.phonetic}</span>}
              {entry.viMeaning ? (
                <span className="mt-0.5 block text-slate-100">{entry.viMeaning}</span>
              ) : (
                <span className="mt-0.5 block text-slate-300">{NOT_FOUND_LABEL}</span>
              )}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export default function WordChainDisplay({ chain, className = '', chainMeta, onOpenWordPopup, celebrateRareForPlayerId }: WordChainDisplayProps) {
  const patchChainWordLevel = useWordChainStore((s) => s.patchChainWordLevel);
  // B-26 (Đợt B): tra người nộp theo playerId trong chainMeta để hiện
  // avatar trên chip — trước đây chuỗi không ghi từ nào là của ai.
  const players = useWordChainStore((s) => s.players);
  // Ván luật cũ không được truyền chainMeta qua prop — vẫn lấy
  // playerId từ chainMeta của store (song song 1-1 với chuỗi ván vừa chơi).
  const storeChainMeta = useWordChainStore((s) => s.chainMeta);
  const authorOf = (playerId?: string | null) => {
    if (!playerId) return null;
    const p = players.find((pl) => pl.id === playerId);
    return p ? { displayName: p.displayName, avatar: p.avatar } : null;
  };

  // Cache tra nghĩa nhanh trong PHIÊN chơi (component sống suốt ván):
  // từ đã tra không gọi lại endpoint. Phiên bản state chỉ để ép render
  // lại khi một lượt tra hoàn tất.
  const tooltipCacheRef = useRef<Map<string, TooltipEntry>>(new Map());
  const [, setCacheVersion] = useState(0);

  const ensureTooltip = (word: string) => {
    const cache = tooltipCacheRef.current;
    if (cache.has(word)) return;
    cache.set(word, { status: 'loading' });
    lookupWord(word)
      .then((outcome) => {
        if (outcome.status === 'success') {
          const result = outcome.result;
          const vi =
            result.definitions.find((d) => d.meaning_vi)?.meaning_vi ??
            result.definitions[0]?.meaning_vi ??
            result.definitions[0]?.meaning_en ??
            null;
          cache.set(word, { status: 'ok', phonetic: result.phonetic, viMeaning: vi });
          // Vá nhãn cấp còn thiếu trên chip bằng cấp thật của từ điển.
          if (result.cefr_level) patchChainWordLevel(word, result.cefr_level);
        } else if (outcome.status === 'notfound') {
          cache.set(word, { status: 'notfound' });
        } else {
          // Lỗi mạng: không cache để lần rê chuột sau thử lại.
          cache.delete(word);
        }
        setCacheVersion((v) => v + 1);
      })
      .catch(() => {
        cache.delete(word);
        setCacheVersion((v) => v + 1);
      });
  };

  if (chain.length === 0) return null;

  // Có chainMeta = ván có cấp (chip có nhãn cấp/đoạn); có thêm
  // onOpenWordPopup = đang trong ván (chip tương tác + tra nghĩa).
  const graded = chainMeta !== undefined;
  const segmentOf = (i: number) => chainMeta?.[i]?.segment ?? 1;
  const hasMultipleSegments = graded && chain.some((_, i) => segmentOf(i) > 1);

  // Đợt 3: thứ tự nhịp sáng của từng chip nối hiếm thuộc về
  // người được vinh danh — đếm tăng dần theo vị trí trong chuỗi
  // để các chip sáng lần lượt (so le 140ms/chip, trần 8 nhịp).
  let rarePulseOrdinal = 0;
  const rarePulseFor = (i: number): { celebrateRare: boolean; pulseDelayMs: number } => {
    const meta = chainMeta?.[i];
    if (
      !celebrateRareForPlayerId ||
      !meta?.rareConnection ||
      meta.playerId !== celebrateRareForPlayerId
    ) {
      return { celebrateRare: false, pulseDelayMs: 0 };
    }
    const delay = Math.min(rarePulseOrdinal, 8) * 140;
    rarePulseOrdinal += 1;
    return { celebrateRare: true, pulseDelayMs: delay };
  };

  return (
    <div className={`flex flex-wrap gap-1.5 items-center ${className}`}>
      {chain.map((word, i) => {
        const isFirst = i === 0;
        const isLast = i === chain.length - 1;
        // Huy hiệu chữ kết thúc = chữ yêu cầu của nước sau: gập dấu
        // như luật server ("café" → "E", không phải "É", 2026-11-16).
        const lastChar = foldDiacritics(word.charAt(word.length - 1)).toUpperCase();
        const segmentBreak = hasMultipleSegments && i > 0 && segmentOf(i) !== segmentOf(i - 1);

        return (
          <span key={`${word}-${i}`} className="flex items-center gap-0.5">
            {hasMultipleSegments && (isFirst || segmentBreak) && (
              <span className="mr-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-bold text-amber-300 ring-1 ring-amber-500/25">
                Đoạn {segmentOf(i)}
              </span>
            )}
            {graded ? (
              <GradedChainChip
                word={word}
                meta={chainMeta?.[i]}
                author={authorOf(chainMeta?.[i]?.playerId)}
                isFirst={isFirst}
                isLast={isLast}
                onOpenWordPopup={onOpenWordPopup}
                tooltipCache={tooltipCacheRef.current}
                ensureTooltip={ensureTooltip}
                {...rarePulseFor(i)}
              />
            ) : (
              (() => {
                // Nhánh chip thường (không chainMeta): trước đây là
                // <span> tĩnh vô điều kiện nên ở màn tổng kết/hồ sơ
                // bấm vào từ không mở được popup. Khi bề mặt truyền
                // onOpenWordPopup thì chip thành <button> (đúng class
                // chip hiện tại + cursor/hover như chip graded);
                // không có prop → giữ nguyên <span> tĩnh.
                const chipClassName = `inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-sm font-medium transition-all
                  ${onOpenWordPopup ? 'cursor-pointer hover:ring-1 hover:ring-white/25' : ''}
                  ${isLast
                    ? 'bg-[rgb(var(--wc-accent-rgb)/0.2)] text-[var(--wc-accent-text-soft)] border border-[rgb(var(--wc-accent-rgb)/0.3)] ring-1 ring-[rgb(var(--wc-accent-rgb)/0.2)]'
                    : isFirst
                      ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                      : 'bg-white/5 text-gray-300 border border-white/10'
                  }
                `;
                const author = authorOf(storeChainMeta?.[i]?.playerId);
                const chipContent = (
                  <>
                    {author ? (
                      <span className="text-xs leading-none" title={`Từ của ${author.displayName}`}>
                        {author.avatar}
                      </span>
                    ) : null}
                    {word}
                  </>
                );
                return onOpenWordPopup ? (
                  <button
                    type="button"
                    onClick={(e) => onOpenWordPopup(word, { x: e.clientX, y: e.clientY })}
                    aria-label={`Từ ${word}. Bấm để xem nghĩa.`}
                    className={chipClassName}
                  >
                    {chipContent}
                  </button>
                ) : (
                  <span className={chipClassName}>{chipContent}</span>
                );
              })()
            )}
            {!isLast && (() => {
              // B-20 (Đợt B): chữ nối là LUẬT người chơi phải theo —
              // trước đây vòng tròn 16px/chữ 10px rất khó đọc. Tăng
              // lên 22px, chữ 12px, nền + viền đậm hơn cho tương phản.
              // B-09: nếu từ KẾ TIẾP qua phao, chữ nối này KHÔNG áp
              // dụng cho từ đó — vòng tròn chuyển tông trời (màu phao)
              // kèm title nói rõ, tránh tưởng luật thường đã bị phá
              // hoặc đã được tuân thủ.
              const nextViaLifeline = graded && chainMeta?.[i + 1]?.viaLifeline === true;
              return (
                <span className="mx-1 inline-flex">
                  <span
                    title={nextViaLifeline
                      ? `Từ tiếp theo được nộp qua phao nên không cần bắt đầu bằng “${lastChar}”`
                      : `Từ tiếp theo phải bắt đầu bằng “${lastChar}”`}
                    className={`inline-flex w-[22px] h-[22px] items-center justify-center rounded-full text-xs font-bold ring-1 ${
                      nextViaLifeline
                        ? 'bg-sky-500/20 text-sky-200 ring-sky-400/40'
                        : 'bg-[rgb(var(--wc-accent-rgb)/0.18)] text-[var(--wc-accent-text)] ring-[rgb(var(--wc-accent-rgb)/0.35)]'
                    }`}
                  >
                    {lastChar}
                  </span>
                </span>
              );
            })()}
          </span>
        );
      })}
    </div>
  );
}
