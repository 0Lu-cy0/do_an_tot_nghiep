import { useEffect, useRef, useState } from 'react';
import { CefrBadge } from './DictionaryExtras';
import { isCefrLevel } from '../../utils/dictionaryLookup';
import { getWordSaved, setWordSaved } from '../../services/vocab';
import {
  formatRelativeTime,
  HISTORY_DISPLAY_LIMIT,
  type DictHistoryItem,
  type DictHistorySort,
} from '../../services/dictionaryHistory';

/**
 * Khối "Lịch sử tra từ" ở trạng thái trống của trang Từ điển (đợt
 * "Từ điển mở cho khách + lịch sử tra từ", 2026-10-26) — thay hẳn
 * khối giải thích + lưới từ mẫu cũ. Hai trạng thái:
 *
 * - Chưa có lịch sử: thẻ gọn (icon đồng hồ + "Bạn chưa tra từ nào" +
 *   một dòng phụ + hàng chip từ mẫu thu gọn); khách chưa đăng nhập
 *   thêm dòng giải thích lịch sử lưu trên máy này.
 * - Đã có lịch sử: tiêu đề + nút chuyển [Gần đây | Tra nhiều nhất] +
 *   nút Xoá lịch sử (xác nhận inline hai bước theo tiền lệ ListPage);
 *   tối đa 12 mục — bấm mục tra lại ngay, mỗi mục có nút LƯU NHANH
 *   vào sổ từ khi đã đăng nhập.
 *
 * Dữ liệu + hành động đến từ useDictionaryHistory ở trang cha; khối
 * này chỉ trình bày.
 */

const SAMPLE_WORDS = ['serendipity', 'resilient', 'journey', 'curious'];

interface DictionaryHistoryProps {
  items: DictHistoryItem[];
  sort: DictHistorySort;
  onSortChange: (sort: DictHistorySort) => void;
  isLoggedIn: boolean;
  onSearchWord: (word: string) => void;
  onClear: () => void;
}

function ClockIcon() {
  return (
    <svg
      className="h-6 w-6"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z"
      />
    </svg>
  );
}

/**
 * Nút lưu nhanh của một mục lịch sử — cùng cơ chế với nút Lưu ở thẻ
 * kết quả: trạng thái thật nạp từ GET /words/:word/favorite, bấm thì
 * ghi qua POST favorite và lấy trạng thái từ chính response.
 */
function QuickSaveButton({ word }: { word: string }) {
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const wordRef = useRef(word);
  wordRef.current = word;
  const touchedRef = useRef(false);

  useEffect(() => {
    touchedRef.current = false;
    void getWordSaved(word).then((current) => {
      if (current === null) return;
      if (wordRef.current !== word) return;
      if (touchedRef.current) return;
      setSaved(current);
    });
  }, [word]);

  const handleToggle = async () => {
    if (saving) return;
    touchedRef.current = true;
    setSaving(true);
    const next = await setWordSaved(word, !saved);
    if (next !== null) setSaved(next);
    setSaving(false);
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={saving}
      aria-pressed={saved}
      aria-label={saved ? `Bỏ lưu từ ${word} khỏi sổ từ` : `Lưu nhanh từ ${word} vào sổ từ`}
      title={saved ? 'Đã lưu — bấm để bỏ lưu' : 'Lưu vào sổ từ'}
      className={`flex h-11 w-11 min-w-[44px] shrink-0 items-center justify-center rounded-lg text-base transition-colors disabled:opacity-60 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
        saved
          ? 'text-emerald-300 hover:bg-emerald-500/15'
          : 'text-white/45 hover:bg-white/10 hover:text-white/85'
      }`}
    >
      <span aria-hidden="true">{saved ? '★' : '☆'}</span>
    </button>
  );
}

export default function DictionaryHistory({
  items,
  sort,
  onSortChange,
  isLoggedIn,
  onSearchWord,
  onClear,
}: DictionaryHistoryProps) {
  const [confirmingClear, setConfirmingClear] = useState(false);
  const visibleItems = items.slice(0, HISTORY_DISPLAY_LIMIT);

  if (visibleItems.length === 0) {
    return (
      <section
        aria-label="Lịch sử tra từ"
        className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] p-5 sm:p-6"
      >
        <div className="flex items-start gap-3.5">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/5 text-white/50">
            <ClockIcon />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white/90">Bạn chưa tra từ nào</h2>
            <p className="mt-1 text-sm leading-relaxed text-white/55">
              Các từ bạn tra sẽ hiện ở đây để tra lại nhanh — gõ một từ vào ô tìm kiếm ở trên
              để bắt đầu.
            </p>
            {!isLoggedIn && (
              <p className="mt-2 text-xs leading-relaxed text-white/40">
                Lịch sử lưu trên máy này — đăng nhập để đồng bộ vào tài khoản.
              </p>
            )}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 pl-[3.375rem]">
          {SAMPLE_WORDS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => onSearchWord(w)}
              className="inline-flex min-h-[40px] items-center rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-sm text-white/85 transition-colors hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] hover:text-[var(--accent)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              {w}
            </button>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Lịch sử tra từ"
      className="rounded-2xl border border-white/5 bg-[var(--surface)] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-white/90">
          <span className="text-white/50">
            <ClockIcon />
          </span>
          Lịch sử tra từ
        </h2>
        <div className="ml-auto flex items-center gap-2">
          <div
            role="group"
            aria-label="Sắp xếp lịch sử"
            className="flex rounded-lg border border-white/10 bg-white/5 p-0.5"
          >
            {(
              [
                { value: 'recent', label: 'Gần đây' },
                { value: 'frequent', label: 'Tra nhiều nhất' },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => onSortChange(option.value)}
                aria-pressed={sort === option.value}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                  sort === option.value
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-white/60 hover:text-white/90'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          {!confirmingClear && (
            <button
              type="button"
              onClick={() => setConfirmingClear(true)}
              className="min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium text-white/50 transition-colors hover:bg-red-500/10 hover:text-red-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-red-400/70"
            >
              Xoá lịch sử
            </button>
          )}
        </div>
      </div>

      {confirmingClear && (
        <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2.5 text-sm">
          <p className="mb-2 text-red-200">
            Xoá toàn bộ lịch sử tra từ? Thao tác này không khôi phục được.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirmingClear(false);
                onClear();
              }}
              className="min-h-[40px] rounded-lg bg-red-500/80 px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-red-500 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-red-300"
            >
              Xoá hết
            </button>
            <button
              type="button"
              onClick={() => setConfirmingClear(false)}
              className="min-h-[40px] rounded-lg bg-white/5 px-3.5 py-1.5 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white/40"
            >
              Huỷ
            </button>
          </div>
        </div>
      )}

      <ul className="mt-3 divide-y divide-white/5">
        {visibleItems.map((item) => (
          <li key={item.word} className="flex items-center gap-1 py-1">
            <button
              type="button"
              onClick={() => onSearchWord(item.word)}
              aria-label={`Tra lại từ ${item.word}`}
              className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              <span className="shrink-0 font-mono text-[15px] font-semibold text-white/90">
                {item.word}
              </span>
              {isCefrLevel(item.cefr) && <CefrBadge level={item.cefr} size="mini" />}
              {item.gloss && (
                <span className="min-w-0 flex-1 truncate text-sm text-emerald-400/75">
                  {item.gloss}
                </span>
              )}
              <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-white/40">
                {item.count > 1 && <span aria-label={`Đã tra ${item.count} lần`}>×{item.count}</span>}
                <span>{formatRelativeTime(item.lastAt)}</span>
              </span>
            </button>
            {isLoggedIn && <QuickSaveButton word={item.word} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
