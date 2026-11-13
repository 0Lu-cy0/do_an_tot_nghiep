/**
 * Bộ chọn danh sách từ cá nhân dùng chung (MY-DICTIONARY): liệt kê
 * các danh sách của chính người dùng + tạo mới ngay tại chỗ. Ba bề
 * mặt dùng lại: nút "＋ Thêm tập này" ở khối Duyệt, nút "＋ Từ điển
 * của tôi" ở thẻ tra từ, (và mọi điểm chạm sau này muốn đưa gì đó
 * vào một danh sách).
 *
 * Picker CHỈ làm việc chọn: nạp danh sách khi mở, người dùng bấm
 * một danh sách (hoặc tạo mới — tạo xong coi như đã chọn danh sách
 * đó) thì gọi onSelect(list) rồi onClose; hành động thêm thật +
 * phản hồi kết quả thuộc về nơi gọi (mỗi bề mặt có chỗ hiện phản
 * hồi riêng). Việc nạp/tạo đi qua services/wordLists và ném
 * WordListApiError — picker hiện message tiếng Việt của server.
 *
 * Hai biến thể trình bày:
 * - 'modal' (mặc định): lớp phủ giữa màn hình theo khuôn
 *   FeedbackDialog (z-modal, nền mờ, đóng bằng nền/X/Escape).
 * - 'inline': phủ kín phần tử cha có position (thẻ tra từ WordLookup
 *   là popup nhỏ — modal giữa màn hình sẽ bị backdrop-filter của
 *   chính popup bóp méo, nên picker phủ ngay trong khung popup).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import {
  createWordList,
  getWordLists,
  WordListApiError,
  type WordListSummary,
} from '../../services/wordLists';
import { primaryButtonClassName } from '../ui/Button';

export interface WordListPickerProps {
  /** Tiêu đề hiển thị trên đầu bộ chọn. */
  title?: string;
  variant?: 'modal' | 'inline';
  /** Chọn một danh sách có sẵn hoặc vừa tạo mới thành công. */
  onSelect: (list: WordListSummary) => void;
  onClose: () => void;
}

export default function WordListPicker({
  title = 'Thêm vào danh sách',
  variant = 'modal',
  onSelect,
  onClose,
}: WordListPickerProps) {
  const [lists, setLists] = useState<WordListSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Đóng bằng Escape: bắt ở pha capture + stopPropagation để không
  // rò ra các lớp phủ phía sau (vd thẻ tra từ cũng nghe Escape).
  // Riêng WordLookup còn có chốt riêng ở handler của nó vì handler
  // đó đăng ký trước picker (cùng pha, chạy theo thứ tự đăng ký).
  // ĐỢT 3 — BIG UPDATE: chốt này CHỈ còn áp cho biến thể 'inline'
  // (phủ trong thẻ tra từ, không phải Dialog thật). Biến thể
  // 'modal' nay là Base UI Dialog — Esc do Dialog đảm nhiệm (chỉ
  // đóng lớp trên cùng, không rò ra sau).
  useEffect(() => {
    if (variant !== 'inline') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose, variant]);

  useEffect(() => {
    let cancelled = false;
    setLists(null);
    setLoadError(null);
    void getWordLists()
      .then((result) => {
        if (!cancelled) setLists(result);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(
          err instanceof WordListApiError
            ? err.message
            : 'Không tải được danh sách của bạn. Hãy thử lại.',
        );
      });
    return () => {
      cancelled = true;
    };
  }, [reloadNonce]);

  const handleCreate = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const name = newName.trim();
      if (!name || creating) return;
      setCreating(true);
      setCreateError(null);
      try {
        const list = await createWordList(name);
        if (!mountedRef.current) return;
        onSelect(list);
        onClose();
      } catch (err) {
        if (!mountedRef.current) return;
        setCreateError(
          err instanceof WordListApiError
            ? err.message
            : 'Không tạo được danh sách. Hãy thử lại.',
        );
      } finally {
        if (mountedRef.current) setCreating(false);
      }
    },
    [newName, creating, onSelect, onClose],
  );

  const handlePick = useCallback(
    (list: WordListSummary) => {
      onSelect(list);
      onClose();
    },
    [onSelect, onClose],
  );

  // ĐỢT 3 — BIG UPDATE: biến thể 'modal' dùng các part của Base UI
  // Dialog (Title/Close để ARIA được nối đúng), biến thể 'inline'
  // giữ thẻ thường như cũ — cùng một nội dung, hai cách bọc.
  const renderContent = (asDialog: boolean) => (
    <>
      <div className="flex shrink-0 items-center gap-2 px-5 pb-2 pt-4">
        {asDialog ? (
          <>
            <Dialog.Title className="min-w-0 flex-1 truncate text-base font-semibold text-white">
              {title}
            </Dialog.Title>
            <Dialog.Close
              aria-label="Đóng chọn danh sách"
              className="-mr-2 flex h-11 w-11 min-w-[44px] items-center justify-center rounded-lg text-xl leading-none text-white/70 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              ×
            </Dialog.Close>
          </>
        ) : (
          <>
            <h3 className="min-w-0 flex-1 truncate text-base font-semibold text-white">{title}</h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng chọn danh sách"
              className="-mr-2 flex h-11 w-11 min-w-[44px] items-center justify-center rounded-lg text-xl leading-none text-white/70 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              ×
            </button>
          </>
        )}
      </div>

      <div className="min-h-0 overflow-y-auto px-5 pb-5 pt-1">
        {lists === null && !loadError && (
          <div className="flex items-center gap-2 py-3 text-sm text-white/70" aria-live="polite">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-[var(--accent)]" />
            <span>Đang tải danh sách…</span>
          </div>
        )}

        {loadError && (
          <div className="py-2" role="alert">
            <p className="text-sm text-red-300/90">{loadError}</p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="mt-2 min-h-[40px] rounded-lg bg-white/5 px-4 py-2 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              Thử lại
            </button>
          </div>
        )}

        {lists !== null && lists.length === 0 && (
          <p className="py-1 text-sm leading-relaxed text-white/60">
            Bạn chưa có danh sách nào. Tạo danh sách đầu tiên ngay bên dưới.
          </p>
        )}

        {lists !== null && lists.length > 0 && (
          <ul className="divide-y divide-white/5">
            {lists.map((list) => (
              <li key={list.id}>
                <button
                  type="button"
                  onClick={() => handlePick(list)}
                  className="flex min-h-[48px] w-full items-center gap-2 rounded-md px-1 py-2 text-left transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">
                    {list.name}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-white/45">
                    {list.wordCount.toLocaleString('vi-VN')} từ
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={handleCreate} className="mt-4 border-t border-white/5 pt-4">
          <label
            htmlFor="word-list-picker-new-name"
            className="text-xs font-semibold uppercase tracking-wider text-white/45"
          >
            Tạo danh sách mới
          </label>
          <div className="mt-2 flex gap-2">
            <input
              id="word-list-picker-new-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Tên danh sách, ví dụ: Từ vựng IELTS"
              maxLength={60}
              autoComplete="off"
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-sm text-white placeholder:text-white/35 focus:border-[color-mix(in_srgb,var(--accent)_60%,transparent)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            />
            <button
              type="submit"
              disabled={creating || newName.trim() === ''}
              className={`inline-flex min-h-[44px] shrink-0 items-center rounded-xl px-4 py-2 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-60 ${primaryButtonClassName}`}
            >
              {creating ? 'Đang tạo…' : 'Tạo'}
            </button>
          </div>
          {createError && (
            <p className="mt-2 text-sm text-red-300/90" role="alert">
              {createError}
            </p>
          )}
        </form>
      </div>
    </>
  );

  if (variant === 'inline') {
    return (
      <div
        role="dialog"
        aria-modal="false"
        aria-label={title}
        className="absolute inset-0 z-10 flex flex-col overflow-hidden bg-[var(--surface-raised)]"
      >
        {renderContent(false)}
      </div>
    );
  }

  // ĐỢT 3 — BIG UPDATE: biến thể modal chuyển sang Base UI Dialog
  // (focus trap, Esc, bấm nền mờ, khoá cuộn, trả focus do Base UI
  // lo — thay nút nền toàn màn hình kiêm nút đóng trước đây; hình
  // giữ nguyên). Component vẫn do phía gọi gắn/gỡ như cũ nên Root
  // mở hằng số, onOpenChange(false) → onClose để phía gọi gỡ.
  return (
    <Dialog.Root
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-modal bg-black/60 backdrop-blur-sm" />
        <Dialog.Popup
          aria-modal={true}
          className="fixed left-1/2 top-1/2 z-modal flex max-h-[85vh] w-[calc(100%-2rem)] max-w-md [translate:-50%_-50%] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--surface-raised)] shadow-2xl shadow-black/50"
        >
          {renderContent(true)}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
