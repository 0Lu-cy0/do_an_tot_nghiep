/**
 * Mục "Từ điển của tôi" của trang Từ điển (MY-DICTIONARY, Cách 1):
 * danh sách từ cá nhân của người học — tạo danh sách, thêm từng từ
 * (ô gợi ý như ô tra từ), thêm cả tập đã lọc (ở khối Duyệt), và học
 * theo danh sách trong Học từ.
 *
 * Kỷ luật của mục:
 * - Khách chưa đăng nhập: chỉ hiện thẻ mời đăng nhập, KHÔNG gọi bất
 *   kỳ API word-lists nào (component con của khách không mount cây
 *   đã-đăng-nhập).
 * - Chi tiết danh sách là trạng thái xem ngay trong mục (không đổi
 *   route): đổi tên, xoá (xác nhận hai bước tại chỗ), gỡ từ, phân
 *   trang "Tải thêm" theo cursor của hợp đồng.
 * - Học theo danh sách đi đúng khuôn drill TT-02: createSession với
 *   sources.wordListId (server tự đọc items, không trừ liều); nếu
 *   server trả phiên mở sẵn có của nguồn khác (bất biến một-phiên-
 *   mở) thì KHÔNG nhảy vào nhầm — hiện thông báo kèm lối vào phiên
 *   đang mở, đúng hành vi ErrorDiagnosisPanel.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CefrBadge } from './DictionaryExtras';
import { useAuthPrompt } from '../authprompt/AuthPrompt';
import { useAuthStore } from '../../stores/useAuthStore';
import { createSession, VocabApiError } from '../../services/vocab';
import { searchWordSuggestions, type WordSuggestion } from '../../services/dictionary';
import {
  addWordToList,
  createWordList,
  deleteWordList,
  getWordListWords,
  getWordLists,
  removeWordFromList,
  renameWordList,
  WordListApiError,
  type WordListSummary,
  type WordListWord,
} from '../../services/wordLists';
import { isCefrLevel } from '../../utils/dictionaryLookup';
import { tuneWordAudio } from '../../utils/wordAudio';
import { primaryButtonClassName } from '../ui/Button';

// ========================
// Học theo danh sách (khuôn drill TT-02)
// ========================

function useWordListStudy() {
  const navigate = useNavigate();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blockedSessionId, setBlockedSessionId] = useState<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const start = useCallback(
    async (list: WordListSummary) => {
      setBusyId(list.id);
      setError(null);
      setBlockedSessionId(null);
      try {
        const payload = await createSession({ wordListId: list.id });
        if (!mountedRef.current) return;
        const sc = payload.session.sourceConfig;
        // Phiên đúng yêu cầu: nguồn word_list (server ghi kind hoặc
        // source tuỳ bản) và — khi payload mang listId — đúng danh
        // sách vừa bấm. Khác đi = phiên mở sẵn có của nguồn khác.
        const isRequested =
          !!sc &&
          (sc.kind === 'word_list' || sc.source === 'word_list') &&
          (sc.listId === undefined || sc.listId === list.id);
        if (isRequested) {
          navigate(`/learn/session/${payload.session.id}`);
        } else {
          setBlockedSessionId(payload.session.id);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof VocabApiError
            ? err.message
            : 'Không tạo được phiên học. Hãy thử lại.',
        );
      } finally {
        if (mountedRef.current) setBusyId(null);
      }
    },
    [navigate],
  );

  const goOpenSession = useCallback(
    (sessionId: string) => navigate(`/learn/session/${sessionId}`),
    [navigate],
  );

  return { busyId, error, blockedSessionId, start, goOpenSession };
}

type StudyControls = ReturnType<typeof useWordListStudy>;

function StudyNotice({ study }: { study: StudyControls }) {
  if (!study.error && !study.blockedSessionId) return null;
  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-white/5 px-4 py-3" role="alert">
      {study.error && <p className="text-sm text-red-300/90">{study.error}</p>}
      {study.blockedSessionId && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-white/75">
            Bạn đang có một phiên học chưa xong. Học xong (hoặc bỏ) phiên đó rồi quay lại
            học danh sách này nhé.
          </p>
          <button
            type="button"
            onClick={() => study.goOpenSession(study.blockedSessionId!)}
            className="inline-flex min-h-[40px] items-center rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            Vào phiên đang mở
          </button>
        </div>
      )}
    </div>
  );
}

// ========================
// Các mẩu hiển thị dùng chung
// ========================

/** Chip cấp cho hàng từ: A1–C1 qua CefrBadge chung; C2 dùng huy
 *  hiệu tĩnh như khối Duyệt (thang chung của app chỉ tới C1). */
function WordListCefrChip({ word }: { word: WordListWord }) {
  if (!word.cefrLevel) return null;
  if (isCefrLevel(word.cefrLevel)) {
    return <CefrBadge level={word.cefrLevel} />;
  }
  return (
    <span className="shrink-0 rounded-full border border-rose-400/30 bg-rose-400/15 px-2 py-0.5 text-[11px] font-semibold leading-tight text-rose-300">
      {word.cefrLevel}
    </span>
  );
}

/** Nút nghe của hàng từ — cùng mẫu nút duyệt: Audio lười ở cú bấm
 *  đầu, tuneWordAudio áp hệ số cân bằng loudness của chính file. */
function WordRowPronunciationButton({ word }: { word: WordListWord }) {
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  if (!word.audioUrl) return null;
  const audioUrl = word.audioUrl;

  const handlePlay = () => {
    let audio = audioRef.current;
    if (!audio) {
      audio = new Audio(audioUrl);
      audio.preload = 'auto';
      audioRef.current = audio;
    }
    audio.pause();
    audio.currentTime = 0;
    tuneWordAudio(audio, word.audioGain);
    setIsPlaying(true);
    audio.onended = () => setIsPlaying(false);
    audio.onerror = () => setIsPlaying(false);
    audio.play().catch((err) => {
      console.error('Audio playback failed:', err);
      setIsPlaying(false);
    });
  };

  return (
    <button
      type="button"
      onClick={handlePlay}
      aria-label={`Phát âm: ${word.word}`}
      className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
        isPlaying
          ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-300'
          : 'border-white/10 bg-white/5 text-white/70 hover:border-white/20 hover:bg-white/10'
      }`}
    >
      <span className={isPlaying ? 'animate-pulse' : ''} aria-hidden="true">
        {isPlaying ? '⏸️' : '🔊'}
      </span>
      <span>Nghe</span>
    </button>
  );
}

const secondaryButtonClassName =
  'inline-flex min-h-[40px] items-center rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50';

// ========================
// Chi tiết một danh sách
// ========================

interface WordListDetailProps {
  list: WordListSummary;
  onBack: () => void;
  /** Bấm vào một từ → tra ở khối kết quả của trang cha. */
  onSearchWord: (word: string) => void;
  /** Sau mỗi thay đổi (thêm/gỡ/đổi tên) để trang cha đồng bộ thẻ. */
  onListsChanged: () => void;
  onRenamed: (list: WordListSummary) => void;
  onDeleted: () => void;
  study: StudyControls;
}

function WordListDetail({
  list,
  onBack,
  onSearchWord,
  onListsChanged,
  onRenamed,
  onDeleted,
  study,
}: WordListDetailProps) {
  const [words, setWords] = useState<WordListWord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingWords, setLoadingWords] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [wordsError, setWordsError] = useState<string | null>(null);
  const [wordCount, setWordCount] = useState(list.wordCount);

  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'info' | 'error'; text: string } | null>(null);

  // Đổi tên tại chỗ.
  const [renaming, setRenaming] = useState(false);
  const [nameInput, setNameInput] = useState(list.name);
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  // Xoá danh sách: xác nhận hai bước tại chỗ (không hộp thoại hệ thống).
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Ô thêm từ + gợi ý theo tiền tố (cùng khuôn ô tra từ của trang).
  const [addInput, setAddInput] = useState('');
  const [suggestions, setSuggestions] = useState<WordSuggestion[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const suggestSeqRef = useRef(0);

  const [removingWord, setRemovingWord] = useState<string | null>(null);

  const reloadWords = useCallback(async () => {
    setLoadingWords(true);
    setWordsError(null);
    try {
      const page = await getWordListWords(list.id);
      setWords(page.words);
      setNextCursor(page.nextCursor);
    } catch (err) {
      setWordsError(
        err instanceof WordListApiError
          ? err.message
          : 'Không tải được các từ trong danh sách. Hãy thử lại.',
      );
    } finally {
      setLoadingWords(false);
    }
  }, [list.id]);

  // Nạp trang từ đầu khi mở một danh sách; số từ hiển thị đồng bộ
  // theo summary của trang cha (mọi thay đổi trong chi tiết đều gọi
  // onListsChanged để trang cha nạp lại summary), cộng/trừ tại chỗ
  // ở các handler thêm/gỡ chỉ để phản hồi tức thì trước vòng nạp đó.
  useEffect(() => {
    void reloadWords();
  }, [list.id, reloadWords]);

  useEffect(() => {
    setWordCount(list.wordCount);
  }, [list.id, list.wordCount]);

  useEffect(() => {
    const q = addInput.trim().toLowerCase();
    if (q.length < 2) {
      setSuggestions([]);
      setSuggestOpen(false);
      return;
    }
    const seq = ++suggestSeqRef.current;
    const timer = setTimeout(() => {
      void searchWordSuggestions(q).then((result) => {
        if (suggestSeqRef.current !== seq) return;
        setSuggestions(result);
        setSuggestOpen(result.length > 0);
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [addInput]);

  const handleLoadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await getWordListWords(list.id, nextCursor);
      setWords((prev) => [...prev, ...page.words]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text:
          err instanceof WordListApiError
            ? err.message
            : 'Không tải thêm được. Hãy thử lại.',
      });
    } finally {
      setLoadingMore(false);
    }
  }, [list.id, nextCursor, loadingMore]);

  const handleAddWord = useCallback(
    async (raw: string) => {
      const word = raw.trim();
      if (!word || adding) return;
      setAdding(true);
      setFeedback(null);
      setSuggestOpen(false);
      try {
        const result = await addWordToList(list.id, word);
        if (result.added) {
          setFeedback({
            kind: 'ok',
            text: `Đã thêm “${result.word ?? word}” vào danh sách.`,
          });
          setWordCount((c) => c + 1);
          setAddInput('');
          setSuggestions([]);
          await reloadWords();
          onListsChanged();
        } else {
          setFeedback({
            kind: 'info',
            text: `“${result.word ?? word}” đã có trong danh sách rồi.`,
          });
        }
      } catch (err) {
        setFeedback({
          kind: 'error',
          text:
            err instanceof WordListApiError
              ? err.message
              : 'Không thêm được từ này. Hãy thử lại.',
        });
      } finally {
        setAdding(false);
      }
    },
    [adding, list.id, reloadWords, onListsChanged],
  );

  const handleRemoveWord = useCallback(
    async (word: string) => {
      if (removingWord) return;
      setRemovingWord(word);
      setFeedback(null);
      try {
        await removeWordFromList(list.id, word);
        setWords((prev) => prev.filter((item) => item.word !== word));
        setWordCount((c) => Math.max(0, c - 1));
        onListsChanged();
      } catch (err) {
        setFeedback({
          kind: 'error',
          text:
            err instanceof WordListApiError
              ? err.message
              : 'Không gỡ được từ này. Hãy thử lại.',
        });
      } finally {
        setRemovingWord(null);
      }
    },
    [list.id, removingWord, onListsChanged],
  );

  const handleRename = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const name = nameInput.trim();
      if (!name || renameBusy) return;
      setRenameBusy(true);
      setRenameError(null);
      try {
        const updated = await renameWordList(list.id, name);
        onRenamed(updated);
        setRenaming(false);
      } catch (err) {
        setRenameError(
          err instanceof WordListApiError
            ? err.message
            : 'Không đổi tên được. Hãy thử lại.',
        );
      } finally {
        setRenameBusy(false);
      }
    },
    [list.id, nameInput, renameBusy, onRenamed],
  );

  const handleDelete = useCallback(async () => {
    if (!deleteArmed) {
      setDeleteArmed(true);
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteWordList(list.id);
      onDeleted();
    } catch (err) {
      setDeleteError(
        err instanceof WordListApiError ? err.message : 'Không xoá được danh sách. Hãy thử lại.',
      );
      setDeleting(false);
    }
  }, [deleteArmed, list.id, onDeleted]);

  const studyBusy = study.busyId === list.id;

  return (
    <div>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 py-2 text-sm text-white/70 transition-colors hover:bg-white/5 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
      >
        <span aria-hidden="true">←</span>
        <span>Tất cả danh sách</span>
      </button>

      <div className="mt-1 flex flex-wrap items-center gap-3">
        <h3 className="min-w-0 text-xl font-bold text-white">{list.name}</h3>
        <span className="text-sm tabular-nums text-white/50">
          {wordCount.toLocaleString('vi-VN')} từ
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void study.start(list)}
            disabled={studyBusy || wordCount === 0}
            title={wordCount === 0 ? 'Danh sách chưa có từ nào' : undefined}
            className={`inline-flex min-h-[44px] items-center rounded-xl px-5 py-2.5 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-60 ${primaryButtonClassName}`}
          >
            {studyBusy ? 'Đang tạo phiên…' : 'Học danh sách này'}
          </button>
        </div>
      </div>
      {wordCount === 0 && (
        <p className="mt-1 text-sm text-white/50">
          Danh sách chưa có từ nào — thêm từ ở ô dưới đây để bắt đầu học.
        </p>
      )}

      <StudyNotice study={study} />

      {/* Ô thêm từ với gợi ý */}
      <form
        className="relative mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          void handleAddWord(addInput);
        }}
      >
        <label htmlFor="word-list-add-input" className="sr-only">
          Thêm từ vào danh sách {list.name}
        </label>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1 sm:max-w-md">
            <input
              id="word-list-add-input"
              type="text"
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              onFocus={() => {
                if (suggestions.length > 0) setSuggestOpen(true);
              }}
              onBlur={() => setSuggestOpen(false)}
              placeholder="Gõ từ tiếng Anh để thêm, ví dụ: resilient"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="min-h-[44px] w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[color-mix(in_srgb,var(--accent)_60%,transparent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            />
            {suggestOpen && suggestions.length > 0 && (
              <ul
                role="listbox"
                aria-label="Gợi ý từ để thêm"
                className="absolute inset-x-0 top-full z-dropdown mt-2 overflow-hidden rounded-xl border border-white/10 bg-[var(--surface-raised)] shadow-2xl shadow-black/50"
              >
                {suggestions.map((s) => (
                  <li key={s.word} role="option" aria-selected={false}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        void handleAddWord(s.word);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-white/80 transition-colors hover:bg-white/5"
                    >
                      <span className="min-w-0 flex-1 truncate">{s.word}</span>
                      {s.cefr_level && <CefrBadge level={s.cefr_level} size="mini" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="submit"
            disabled={adding || addInput.trim() === ''}
            className={`${secondaryButtonClassName} min-h-[44px] shrink-0 rounded-xl px-4`}
          >
            {adding ? 'Đang thêm…' : 'Thêm từ'}
          </button>
        </div>
      </form>

      {feedback && (
        <p
          className={`mt-3 text-sm ${
            feedback.kind === 'error'
              ? 'text-red-300/90'
              : feedback.kind === 'ok'
                ? 'text-emerald-300/90'
                : 'text-white/65'
          }`}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          {feedback.text}
        </p>
      )}

      {/* Danh sách từ dạng hàng */}
      {loadingWords && (
        <div className="flex items-center gap-2.5 py-6 text-white/70" aria-live="polite">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-[var(--accent)]" />
          <span>Đang tải các từ…</span>
        </div>
      )}

      {!loadingWords && wordsError && (
        <div className="py-6" role="alert">
          <p className="text-sm text-red-300/90">{wordsError}</p>
          <button type="button" onClick={() => void reloadWords()} className={`${secondaryButtonClassName} mt-3`}>
            Thử lại
          </button>
        </div>
      )}

      {!loadingWords && !wordsError && words.length === 0 && (
        <p className="py-6 text-sm leading-relaxed text-white/60">
          Danh sách đang trống. Thêm từ bằng ô ở trên, hoặc quay lại khối Duyệt và bấm
          “＋ Thêm tập này vào từ điển của tôi” để đổ cả tập đã lọc vào đây.
        </p>
      )}

      {!loadingWords && !wordsError && words.length > 0 && (
        <ul className="mt-2 divide-y divide-white/5">
          {words.map((item) => (
            <li key={item.word} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <button
                type="button"
                onClick={() => onSearchWord(item.word)}
                aria-label={`Tra từ ${item.word}`}
                className="flex min-h-[40px] min-w-0 items-baseline gap-2 rounded-md text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                <span className="font-mono text-[15px] font-semibold text-white hover:text-[var(--accent)]">
                  {item.word}
                </span>
                {item.phonetic && (
                  <span className="font-mono text-[13px] text-emerald-400/80">{item.phonetic}</span>
                )}
              </button>
              <WordRowPronunciationButton word={item} />
              {item.glossVi && <span className="min-w-0 text-sm text-white/70">{item.glossVi}</span>}
              <WordListCefrChip word={item} />
              <button
                type="button"
                onClick={() => void handleRemoveWord(item.word)}
                disabled={removingWord !== null}
                aria-label={`Gỡ từ ${item.word} khỏi danh sách`}
                className="ml-auto inline-flex min-h-[40px] shrink-0 items-center rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-sm text-white/70 transition-colors hover:border-red-400/40 hover:bg-red-500/10 hover:text-red-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-60"
              >
                {removingWord === item.word ? 'Đang gỡ…' : 'Gỡ'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {!loadingWords && !wordsError && nextCursor && (
        <div className="mt-4 border-t border-white/5 pt-4">
          <button
            type="button"
            onClick={() => void handleLoadMore()}
            disabled={loadingMore}
            className={secondaryButtonClassName}
          >
            {loadingMore ? 'Đang tải…' : 'Tải thêm'}
          </button>
        </div>
      )}

      {/* Đổi tên / Xoá danh sách */}
      <div className="mt-8 border-t border-white/10 pt-5">
        {renaming ? (
          <form onSubmit={handleRename} className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1 sm:max-w-xs">
              <label htmlFor="word-list-rename-input" className="sr-only">
                Tên mới cho danh sách
              </label>
              <input
                id="word-list-rename-input"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                maxLength={60}
                autoComplete="off"
                className="min-h-[44px] w-full rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-sm text-white focus:border-[color-mix(in_srgb,var(--accent)_60%,transparent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              />
              {renameError && (
                <p className="mt-2 text-sm text-red-300/90" role="alert">
                  {renameError}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={renameBusy || nameInput.trim() === ''}
              className={`inline-flex min-h-[44px] items-center rounded-xl px-4 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-60 ${primaryButtonClassName}`}
            >
              {renameBusy ? 'Đang lưu…' : 'Lưu tên'}
            </button>
            <button
              type="button"
              onClick={() => {
                setRenaming(false);
                setNameInput(list.name);
                setRenameError(null);
              }}
              className={`${secondaryButtonClassName} min-h-[44px] rounded-xl`}
            >
              Huỷ
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setNameInput(list.name);
                setRenameError(null);
                setRenaming(true);
              }}
              className={secondaryButtonClassName}
            >
              Đổi tên
            </button>
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={deleting}
              className={`inline-flex min-h-[40px] items-center rounded-lg border px-4 py-2 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-60 ${
                deleteArmed
                  ? 'border-red-400/60 bg-red-500/20 font-semibold text-red-200 hover:bg-red-500/30'
                  : 'border-white/10 bg-white/5 text-white/70 hover:border-red-400/40 hover:text-red-300'
              }`}
            >
              {deleting
                ? 'Đang xoá…'
                : deleteArmed
                  ? 'Bấm lần nữa để xác nhận xoá'
                  : 'Xoá danh sách'}
            </button>
            {deleteArmed && !deleting && (
              <button
                type="button"
                onClick={() => setDeleteArmed(false)}
                className={secondaryButtonClassName}
              >
                Huỷ xoá
              </button>
            )}
          </div>
        )}
        {deleteArmed && (
          <p className="mt-2 text-xs leading-relaxed text-red-300/70">
            Xoá danh sách sẽ gỡ toàn bộ từ trong danh sách này (tiến độ học của từng từ
            trong Học từ vẫn giữ nguyên).
          </p>
        )}
        {deleteError && (
          <p className="mt-2 text-sm text-red-300/90" role="alert">
            {deleteError}
          </p>
        )}
      </div>
    </div>
  );
}

// ========================
// Cây đã đăng nhập: lưới thẻ + tạo + chi tiết
// ========================

function LoggedInMyDictionary({ onSearchWord }: { onSearchWord: (word: string) => void }) {
  const study = useWordListStudy();
  const [lists, setLists] = useState<WordListSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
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

  const refreshLists = useCallback(() => setReloadNonce((n) => n + 1), []);

  const handleCreate = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const name = createName.trim();
      if (!name || creating) return;
      setCreating(true);
      setCreateError(null);
      try {
        const created = await createWordList(name);
        setLists((prev) => [created, ...(prev ?? [])]);
        setCreateName('');
        setCreateOpen(false);
      } catch (err) {
        setCreateError(
          err instanceof WordListApiError
            ? err.message
            : 'Không tạo được danh sách. Hãy thử lại.',
        );
      } finally {
        setCreating(false);
      }
    },
    [createName, creating],
  );

  const selected = lists?.find((item) => item.id === selectedId) ?? null;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-white">Từ điển của tôi</h2>
          <p className="mt-1 text-sm leading-relaxed text-white/55">
            Gom các từ bạn muốn học vào danh sách riêng — thêm từng từ, đổ cả tập đã lọc
            ở khối Duyệt, rồi học thẳng danh sách trong Học từ.
          </p>
        </div>
        {!selected && (
          <button
            type="button"
            onClick={() => {
              setCreateOpen((open) => !open);
              setCreateError(null);
            }}
            aria-expanded={createOpen}
            className={`inline-flex min-h-[44px] shrink-0 items-center rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
          >
            ＋ Tạo danh sách
          </button>
        )}
      </div>

      {createOpen && !selected && (
        <form onSubmit={handleCreate} className="mt-4 flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1 sm:max-w-xs">
            <label htmlFor="my-dictionary-new-name" className="sr-only">
              Tên danh sách mới
            </label>
            <input
              id="my-dictionary-new-name"
              type="text"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="Tên danh sách, ví dụ: Từ vựng IELTS"
              maxLength={60}
              autoComplete="off"
              className="min-h-[44px] w-full rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-sm text-white placeholder:text-white/35 focus:border-[color-mix(in_srgb,var(--accent)_60%,transparent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            />
            {createError && (
              <p className="mt-2 text-sm text-red-300/90" role="alert">
                {createError}
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={creating || createName.trim() === ''}
            className={`inline-flex min-h-[44px] items-center rounded-xl px-4 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-60 ${primaryButtonClassName}`}
          >
            {creating ? 'Đang tạo…' : 'Tạo danh sách'}
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(false)}
            className={`${secondaryButtonClassName} min-h-[44px] rounded-xl`}
          >
            Huỷ
          </button>
        </form>
      )}

      {selected ? (
        <div className="mt-4">
          <WordListDetail
            key={selected.id}
            list={selected}
            onBack={() => setSelectedId(null)}
            onSearchWord={onSearchWord}
            onListsChanged={refreshLists}
            onRenamed={(updated) =>
              setLists((prev) => (prev ?? []).map((item) => (item.id === updated.id ? updated : item)))
            }
            onDeleted={() => {
              setSelectedId(null);
              refreshLists();
            }}
            study={study}
          />
        </div>
      ) : (
        <>
          <StudyNotice study={study} />

          {lists === null && !loadError && (
            <div className="flex items-center gap-2.5 py-6 text-white/70" aria-live="polite">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-[var(--accent)]" />
              <span>Đang tải danh sách của bạn…</span>
            </div>
          )}

          {loadError && (
            <div className="py-6" role="alert">
              <p className="text-sm text-red-300/90">{loadError}</p>
              <button type="button" onClick={refreshLists} className={`${secondaryButtonClassName} mt-3`}>
                Thử lại
              </button>
            </div>
          )}

          {lists !== null && lists.length === 0 && (
            <p className="py-6 text-sm leading-relaxed text-white/60">
              Bạn chưa có danh sách nào. Bấm “＋ Tạo danh sách” để bắt đầu, hoặc lướt khối
              Duyệt phía trên và đổ cả một tập đã lọc vào danh sách.
            </p>
          )}

          {lists !== null && lists.length > 0 && (
            <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {lists.map((list) => (
                <li
                  key={list.id}
                  className="flex flex-col rounded-xl border border-white/10 bg-white/[0.03] p-4"
                >
                  <p className="truncate text-[15px] font-semibold text-white" title={list.name}>
                    {list.name}
                  </p>
                  <p className="mt-1 text-sm tabular-nums text-white/50">
                    {list.wordCount.toLocaleString('vi-VN')} từ
                  </p>
                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => void study.start(list)}
                      disabled={study.busyId === list.id || list.wordCount === 0}
                      title={list.wordCount === 0 ? 'Danh sách chưa có từ nào' : undefined}
                      className={`inline-flex min-h-[40px] flex-1 items-center justify-center rounded-lg px-3 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-60 ${primaryButtonClassName}`}
                    >
                      {study.busyId === list.id ? 'Đang tạo phiên…' : 'Học'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedId(list.id)}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                    >
                      Mở
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ========================
// Mục "Từ điển của tôi"
// ========================

export interface MyDictionaryProps {
  /** Bấm vào một từ trong chi tiết → tra ở khối kết quả của trang cha. */
  onSearchWord: (word: string) => void;
}

export default function MyDictionary({ onSearchWord }: MyDictionaryProps) {
  const account = useAuthStore((s) => s.account);
  const { openAuthPrompt } = useAuthPrompt();
  const isLoggedIn = account !== null;

  return (
    <section
      aria-label="Từ điển của tôi"
      className="mb-6 rounded-2xl border border-white/5 bg-[var(--surface)] p-5 sm:p-6"
    >
      {isLoggedIn ? (
        <LoggedInMyDictionary onSearchWord={onSearchWord} />
      ) : (
        <div>
          <h2 className="text-lg font-semibold text-white">Từ điển của tôi</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-white/55">
            Đăng nhập để tự gom các từ bạn muốn học thành danh sách riêng — thêm từng từ,
            đổ cả tập đã lọc ở khối Duyệt, rồi học thẳng danh sách đó trong Học từ.
          </p>
          <button
            type="button"
            onClick={() => openAuthPrompt('word-lists')}
            className={`mt-4 inline-flex min-h-[44px] items-center rounded-xl px-5 py-2.5 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
          >
            Đăng nhập để tạo từ điển riêng
          </button>
        </div>
      )}
    </section>
  );
}
