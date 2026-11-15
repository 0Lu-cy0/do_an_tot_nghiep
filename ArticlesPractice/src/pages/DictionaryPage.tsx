import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { VolumeX } from 'lucide-react';
import AppHeader from '../components/AppHeader';
import { useWordNavigation } from '../hooks/useWordNavigation';
import { useDictionaryHistory } from '../hooks/useDictionaryHistory';
import { useAuthStore } from '../stores/useAuthStore';
import DictionaryHistory from '../components/dictionary/DictionaryHistory';
import DictionaryBrowse from '../components/dictionary/DictionaryBrowse';
import MyDictionary from '../components/dictionary/MyDictionary';
import {
  CefrBadge,
  FamilySection,
  FormBanner,
  FormsChips,
} from '../components/dictionary/DictionaryExtras';
import { hasVisibleFamily, isCefrLevel } from '../utils/dictionaryLookup';
import { tuneWordAudio } from '../utils/wordAudio';
import { useAuthPrompt } from '../components/authprompt/AuthPrompt';
import { searchWordSuggestions, type WordSuggestion } from '../services/dictionary';
import { getWordSaved, setWordSaved, getWords } from '../services/vocab';
import {
  addWordToList,
  WordListApiError,
  type WordListSummary,
} from '../services/wordLists';
import WordListPicker from '../components/dictionary/WordListPicker';
import type { DictHistoryItem } from '../services/dictionaryHistory';
import { primaryButtonClassName } from '../components/ui/Button';

/**
 * Trang tra từ điển độc lập (route /dictionary) — user duyệt 2026-10-26.
 *
 * Trước đợt này, tra từ chỉ có qua popup trong bài luyện / sổ từ /
 * game — người học không có nơi tra chủ động một từ bất kỳ. Trang này
 * dùng lại NGUYÊN pipeline của popup (useWordNavigation +
 * DictionaryExtras + services/dictionary.lookupWord + nút Lưu qua
 * services/vocab) nên nghĩa, CEFR, họ từ ở đây luôn khớp những gì
 * thấy trong bài luyện; phần mới duy nhất là ô tìm kiếm có gợi ý theo
 * tiền tố (GET /api/wordchain/words/search) và khung trang.
 *
 * Liên kết sâu: ?word=<từ> — mở trang kèm từ thì tra ngay, mỗi lượt
 * tra cập nhật URL để quay lại/tiến được bằng nút của trình duyệt.
 */

// Nút phát âm: cùng mẫu với PronunciationButton của popup WordLookup
// (component đó là cục bộ của popup, không export — dựng bản tương
// đương tại đây thay vì sửa popup).
interface PronunciationButtonProps {
  audioUrl: string;
  /** Hệ số cân bằng âm lượng của audioUrl (payload tra từ); thiếu -> 1. */
  audioGain?: number;
  label: string;
}

function PronunciationButton({ audioUrl, audioGain, label }: PronunciationButtonProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // PERF: nạp trước phát âm ngay khi thẻ kết quả hiển thị, để cú bấm
  // không phải tạo Audio lạnh rồi mới bắt đầu tải.
  useEffect(() => {
    if (!audioUrl) {
      audioRef.current = null;
      return;
    }
    const audio = new Audio(audioUrl);
    audio.preload = 'auto';
    audioRef.current = audio;
    setIsPlaying(false);
    return () => {
      audio.pause();
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [audioUrl]);

  const handlePlay = () => {
    if (!audioUrl) return;

    let audio = audioRef.current;
    if (!audio) {
      audio = new Audio(audioUrl);
      audio.preload = 'auto';
      audioRef.current = audio;
    }

    audio.pause();
    audio.currentTime = 0;
    tuneWordAudio(audio, audioGain);
    setIsPlaying(true);

    audio.onended = () => {
      setIsPlaying(false);
    };
    audio.onerror = () => {
      setIsPlaying(false);
    };
    audio.play().catch((err) => {
      console.error('Audio playback failed:', err);
      setIsPlaying(false);
    });
  };

  return (
    <button
      type="button"
      onClick={handlePlay}
      aria-label={`Phát âm: ${label}`}
      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-all ${isPlaying
          ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-300 shadow-xs shadow-emerald-500/20'
          : 'border-white/10 bg-white/5 text-white/70 hover:border-white/20 hover:bg-white/10'
        }`}
    >
      <span className={isPlaying ? 'animate-pulse' : ''}>
        {isPlaying ? '⏸️' : '🔊'}
      </span>
      <span>{label}</span>
    </button>
  );
}

// ========================
// Thẻ kết quả tra từ
// ========================

interface DictionaryResultProps {
  rootWord: string;
  /** Tra một từ như một lượt tìm kiếm mới (reset ngăn xếp điều hướng). */
  onSearchWord: (word: string) => void;
  /** Ghi một lượt tra THÀNH CÔNG vào lịch sử (trang cha quyết tầng lưu). */
  onLookupSuccess: (word: string, cefr: string | null, gloss: string | null) => void;
  /** Khách bấm nút Lưu — handler DUY NHẤT ở trang cha (xem handleGuestSaveAttempt). */
  onGuestSaveAttempt: (word: string) => void;
  /** Da-4 chặng 7: lịch sử tra từ của trang cha (cùng nguồn với
   *  khối Lịch sử ở trạng thái chưa tra) — rail phải của thẻ kết
   *  quả hiển thị 5 từ tra gần nhất từ nguồn này. */
  historyItems: DictHistoryItem[];
}

function DictionaryResult({ rootWord, onSearchWord, onLookupSuccess, onGuestSaveAttempt, historyItems }: DictionaryResultProps) {
  const nav = useWordNavigation(rootWord);
  const { status, result } = nav;
  const displayWord = result?.word ?? nav.currentWord ?? rootWord;
  const account = useAuthStore((s) => s.account);
  const isLoggedIn = account !== null;

  // Ghi lịch sử tra từ: chỉ khi tra THÀNH CÔNG, mỗi TỪ PHÂN BIỆT tối
  // đa 1 lần trong cùng một mount (tra tiếp họ từ ghi từ mới; quay
  // lại từ cũ trong ngăn xếp không ghi lại; một lượt tìm mới = mount
  // mới = ghi tiếp — đúng ngữ nghĩa "tra lặp thì tăng số lần").
  const recordedWordsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (status !== 'success' || !result) return;
    if (recordedWordsRef.current.has(result.word)) return;
    recordedWordsRef.current.add(result.word);
    const viDefinition = result.definitions.find((d) => d.meaning_vi);
    const glossRaw = viDefinition?.meaning_vi ?? result.definitions[0]?.meaning_en ?? null;
    onLookupSuccess(result.word, result.cefr_level, glossRaw ? glossRaw.slice(0, 200) : null);
  }, [status, result, onLookupSuccess]);

  // Nút Lưu từ — trạng thái thật nằm ở server (is_saved trên thẻ
  // của người dùng). Trang này không ghi vết tra nên không nhận
  // được cờ saved từ recordLookup như popup trong bài; thay vào đó,
  // mỗi khi một thẻ từ hiển thị thành công, trạng thái được nạp từ
  // endpoint chỉ đọc GET /words/:word/favorite — nên mở lần đầu, mở
  // qua liên kết sâu, quay lại từ từ họ hàng hay tải lại trang đều
  // đúng ngay. Hai chốt chống ghi đè sai (cùng mẫu popup): response
  // nạp chỉ áp khi thẻ vẫn đang ở đúng từ đã hỏi, và người dùng chưa
  // tự tay bấm nút Lưu trong lúc chờ response. Khi bấm nút, trạng
  // thái vẫn lấy từ chính response của endpoint ghi như trước.
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const resultWord = result?.word ?? null;
  const resultWordRef = useRef<string | null>(null);
  resultWordRef.current = resultWord;
  const savedTouchedRef = useRef(false);
  useEffect(() => {
    setSaved(false);
    setSaving(false);
    savedTouchedRef.current = false;
  }, [resultWord]);

  useEffect(() => {
    // Khách chưa đăng nhập: endpoint favorite cần tài khoản — không
    // gọi (khỏi 401 vô ích), trạng thái coi như chưa lưu.
    if (!isLoggedIn) return;
    if (status !== 'success' || !resultWord) return;
    void getWordSaved(resultWord).then((current) => {
      if (current === null) return;
      if (resultWordRef.current !== resultWord) return;
      if (savedTouchedRef.current) return;
      setSaved(current);
    });
  }, [status, resultWord, isLoggedIn]);

  const handleToggleSaved = async () => {
    if (!resultWord || saving) return;
    // Khách bấm Lưu → điểm chạm DUY NHẤT dẫn qua handler của trang
    // cha (handleGuestSaveAttempt) — không rải logic ở đây.
    if (!isLoggedIn) {
      onGuestSaveAttempt(resultWord);
      return;
    }
    savedTouchedRef.current = true;
    setSaving(true);
    const next = await setWordSaved(resultWord, !saved);
    if (next !== null) setSaved(next);
    setSaving(false);
  };

  // "＋ Từ điển của tôi" (MY-DICTIONARY): cùng cơ chế với thẻ tra từ
  // WordLookup — mở bộ chọn danh sách, chọn xong thì thêm từ hiện
  // tại qua services/wordLists và hiện phản hồi tại chỗ dưới nút.
  // Đổi từ (điều hướng họ từ) thì đóng picker + xoá phản hồi cũ.
  const [listPickerOpen, setListPickerOpen] = useState(false);
  const [listFeedback, setListFeedback] = useState<
    { kind: 'ok' | 'info' | 'error'; text: string } | null
  >(null);
  useEffect(() => {
    setListPickerOpen(false);
    setListFeedback(null);
  }, [resultWord]);

  const handleAddToList = async (list: WordListSummary) => {
    if (!resultWord) return;
    setListFeedback({ kind: 'info', text: `Đang thêm vào danh sách “${list.name}”…` });
    try {
      const added = await addWordToList(list.id, resultWord);
      setListFeedback(
        added.added
          ? {
              kind: 'ok',
              text: `Đã thêm “${added.word ?? resultWord}” vào danh sách “${list.name}”.`,
            }
          : {
              kind: 'info',
              text: `“${added.word ?? resultWord}” đã có trong danh sách “${list.name}” rồi.`,
            },
      );
    } catch (err) {
      setListFeedback({
        kind: 'error',
        text:
          err instanceof WordListApiError
            ? err.message
            : 'Không thêm được từ vào danh sách. Hãy thử lại.',
      });
    }
  };

  // "Có thể bạn muốn tìm": khi tra không thấy, gợi ý các headword gần
  // nhất theo cùng tiền tố để người dùng bấm tra tiếp thay vì gõ lại.
  const [nearSuggestions, setNearSuggestions] = useState<WordSuggestion[]>([]);
  const failedWord = status === 'notfound' ? nav.currentWord : null;
  useEffect(() => {
    if (!failedWord) {
      setNearSuggestions([]);
      return;
    }
    let cancelled = false;
    void searchWordSuggestions(failedWord).then((list) => {
      if (!cancelled) setNearSuggestions(list);
    });
    return () => {
      cancelled = true;
    };
  }, [failedWord]);

  // Da-4 chặng 7 — hai khối phụ cho rail phải của thẻ kết quả, cả
  // hai đều từ dữ liệu THẬT sẵn có, fail-soft ẩn khối khi rỗng:
  // (1) "Đã tra gần đây": từ lịch sử trang cha truyền xuống, sắp
  //     lại theo lastAt giảm dần (đúng nghĩa "gần đây" bất kể chế
  //     độ sắp xếp của khối Lịch sử), loại từ đang xem, tối đa 5.
  // (2) "Từ đã lưu": 5 từ đầu của sổ Đã lưu (getWords 'saved') —
  //     chỉ khi đã đăng nhập; lỗi → để rỗng, không báo lỗi ở thẻ.
  const currentWordKey = (resultWord ?? displayWord).toLowerCase();
  const recentWords = [...historyItems]
    .sort((a, b) => b.lastAt - a.lastAt)
    .filter((item) => item.word.toLowerCase() !== currentWordKey)
    .slice(0, 5);
  const [savedWords, setSavedWords] = useState<string[]>([]);
  useEffect(() => {
    if (!isLoggedIn) return;
    let cancelled = false;
    getWords('saved', 1, 5)
      .then((page) => {
        if (!cancelled) setSavedWords(page.items.map((item) => item.word));
      })
      .catch(() => {
        if (!cancelled) setSavedWords([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn]);
  const savedWordsShown = savedWords
    .filter((word) => word.toLowerCase() !== currentWordKey)
    .slice(0, 5);

  return (
    <section
      aria-label={`Kết quả tra từ: ${displayWord}`}
      className="rounded-2xl border border-white/5 bg-[var(--surface)] p-5 sm:p-6"
    >
      {/* Đầu thẻ: nút quay lại (khi đã tra tiếp trong họ từ) + từ + CEFR */}
      <div className="flex items-center gap-1.5">
        {nav.canGoBack && (
          <button
            type="button"
            onClick={nav.goBack}
            aria-label="Quay lại từ trước"
            className="-ml-2 flex h-11 w-11 min-w-[44px] items-center justify-center rounded-lg text-lg leading-none text-white/70 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          >
            ←
          </button>
        )}
        <div aria-live="polite" className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h2 className="font-mono text-2xl font-bold text-white">{displayWord}</h2>
          {result?.cefr_level && (
            <CefrBadge
              level={result.cefr_level}
              inherited={result.level_inherited}
              suggested={result.cefr_suggested}
              rootWord={result.family_root}
            />
          )}
        </div>
      </div>

      {status === 'loading' && (
        <div className="py-6">
          <div className="flex items-center gap-2.5 text-white/70">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-emerald-400" />
            <span>Đang tra từ điển…</span>
          </div>
          <p className="mt-2 text-sm text-white/45">
            Từ đã có trong kho sẽ hiện gần như ngay. Từ chưa có trong kho cần được tra
            và dịch bổ sung nên có thể mất vài giây.
          </p>
        </div>
      )}

      {status === 'notfound' && (
        <div className="py-4">
          <p className="text-sm leading-relaxed text-amber-300/90">
            Chưa tìm thấy từ “{nav.currentWord ?? rootWord}” trong từ điển.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-white/55">
            Hãy kiểm tra lại chính tả, hoặc thử dạng gốc của từ (ví dụ: tra “run” thay
            cho “running” — các dạng biến hình thường được dẫn về từ gốc khi có trong kho).
          </p>
          {nearSuggestions.length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-white/45">
                Có thể bạn muốn tìm
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {nearSuggestions.map((s) => (
                  <button
                    key={s.word}
                    type="button"
                    onClick={() => onSearchWord(s.word)}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-sm text-white/85 transition-colors hover:border-emerald-400/40 hover:bg-emerald-500/10 hover:text-emerald-200 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-400/70"
                  >
                    <span>{s.word}</span>
                    {s.cefr_level && <CefrBadge level={s.cefr_level} size="mini" />}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {status === 'error' && (
        <div className="py-4" role="alert">
          <p className="text-sm text-red-300/90">
            {nav.errorMessage ?? 'Không tra được từ này lúc này.'}
          </p>
          <button
            type="button"
            onClick={nav.retry}
            className="mt-3 min-h-[44px] rounded-lg bg-white/5 px-4 py-2 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            Thử lại
          </button>
        </div>
      )}

      {status === 'success' && result && (
        <div className="mt-3">
          {result.form_of && (
            <FormBanner formOf={result.form_of} onNavigate={nav.navigate} />
          )}

          {/* Đợt APP-LAYOUT 2026-10-26: thẻ kết quả chia 2 cột ở
              màn rộng — cột chính là các định nghĩa; rail phải gồm
              phiên âm/phát âm, gia đình từ, các dạng khác và nút Lưu
              (trước đây mọi khối xếp chồng trong một cột hẹp). */}
          <div className="mt-3 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0 space-y-4">
          {/* Định nghĩa — nhóm theo loại từ liên tiếp, cùng mẫu popup */}
          {result.definitions.map((def, i) => {
            const showPos = i === 0 || result.definitions[i - 1].pos !== def.pos;
            return (
              <div key={i} className="space-y-1.5">
                {showPos && def.pos && (
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                    {def.pos}
                  </div>
                )}
                <div className="border-l-2 border-white/10 pl-3">
                  <p className="text-sm text-white/85">{def.meaning_en}</p>
                  {def.example && (
                    <p className="mt-1 text-xs italic text-white/60">"{def.example}"</p>
                  )}
                  {def.meaning_vi && (
                    <p className="mt-1 text-sm text-emerald-400/85">{def.meaning_vi}</p>
                  )}
                </div>
              </div>
            );
          })}
            </div>

            <div className="min-w-0 space-y-4">
          {result.phonetic && (
            <div className="font-mono text-sm text-emerald-400/80">{result.phonetic}</div>
          )}
          {result.audio_url ? (
            <div className="flex flex-wrap gap-2">
              <PronunciationButton audioUrl={result.audio_url} audioGain={result.audio_gain} label="Phát âm" />
            </div>
          ) : (
            // B8 (Đợt 3): từ chưa có audio thì nói rõ thay vì để nút
            // nghe biến mất lặng lẽ. Không làm TTS bù trong đợt này.
            // ĐỢT 2 — RÀ SOÁT UI/UX (điểm sót Đợt 1): bỏ emoji trong câu
            // chữ, dùng icon VolumeX inline như WordPopup đã làm cho
            // cùng thông báo này.
            <p className="flex items-center gap-1 text-xs text-white/45"><VolumeX size={12} aria-hidden="true" /> Chưa có audio cho từ này</p>
          )}

          {hasVisibleFamily(result.family) && (
            <FamilySection
              family={result.family}
              currentWord={result.word}
              onNavigate={nav.navigate}
            />
          )}

          <FormsChips forms={result.forms} />

          <button
            type="button"
            onClick={handleToggleSaved}
            disabled={saving}
            aria-pressed={saved}
            className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm disabled:opacity-60 ${
              saved
                ? 'border border-emerald-400/40 bg-emerald-500/15 font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25'
                : `font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`
            }`}
          >
            <span aria-hidden="true">{saved ? '★' : '☆'}</span>
            <span>{saving ? 'Đang lưu…' : saved ? 'Đã lưu — bấm để bỏ lưu' : 'Lưu từ này'}</span>
          </button>

          {/* MY-DICTIONARY: nút "＋ Từ điển của tôi" ngay dưới nút
              Lưu — mở bộ chọn danh sách để thêm từ đang hiển thị
              vào một danh sách cá nhân, phản hồi hiện tại chỗ dưới
              nút (cùng phong cách thẻ tra từ WordLookup). Chỉ hiện
              khi đã đăng nhập: danh sách cá nhân cần tài khoản,
              khách thì ẩn hẳn như các điểm chạm MY-DICTIONARY khác. */}
          {isLoggedIn && (
            <button
              type="button"
              onClick={() => setListPickerOpen(true)}
              aria-label="Thêm vào từ điển của tôi"
              title="Thêm vào từ điển của tôi"
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/85 transition-colors hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] hover:bg-[var(--accent-soft)] hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              ＋ Từ điển của tôi
            </button>
          )}

          {/* Phản hồi của hành động thêm vào "Từ điển của tôi" */}
          {listFeedback && (
            <p
              className={`text-sm ${
                listFeedback.kind === 'error'
                  ? 'text-red-300/90'
                  : listFeedback.kind === 'ok'
                    ? 'text-emerald-300/90'
                    : 'text-white/65'
              }`}
              role={listFeedback.kind === 'error' ? 'alert' : 'status'}
            >
              {listFeedback.text}
            </p>
          )}

          {/* Da-4 chặng 7: khối phụ rail — lịch sử tra gần đây +
              từ đã lưu (nguồn thật ở trên; rỗng thì ẩn cả khối). */}
          {recentWords.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-white/45">
                Đã tra gần đây
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {recentWords.map((item) => (
                  <button
                    key={item.word}
                    type="button"
                    onClick={() => onSearchWord(item.word)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[13px] text-white/80 transition-colors hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] hover:bg-[var(--accent-soft)] hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                  >
                    <span>{item.word}</span>
                    {isCefrLevel(item.cefr) && <CefrBadge level={item.cefr} size="mini" />}
                  </button>
                ))}
              </div>
            </div>
          )}

          {savedWordsShown.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-white/45">
                Từ đã lưu
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {savedWordsShown.map((word) => (
                  <button
                    key={word}
                    type="button"
                    onClick={() => onSearchWord(word)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[13px] text-white/80 transition-colors hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] hover:bg-[var(--accent-soft)] hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                  >
                    <span aria-hidden="true" className="text-[var(--accent)]">★</span>
                    <span>{word}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
            </div>
          </div>
        </div>
      )}

      {/* Bộ chọn danh sách (MY-DICTIONARY) — biến thể modal mặc
          định: thẻ chi tiết này là nội dung trang thường, không có
          tổ tiên nào mang backdrop-filter/transform tạo containing
          block bóp méo lớp phủ fixed (khác popup WordLookup, nơi
          chính khung popup có backdrop-filter nên phải dùng biến
          thể inline phủ trong khung; khối Duyệt trên cùng trang này
          cũng dùng modal). */}
      {listPickerOpen && (
        <WordListPicker
          title="Thêm vào danh sách"
          onSelect={(list) => void handleAddToList(list)}
          onClose={() => setListPickerOpen(false)}
        />
      )}
    </section>
  );
}

// ========================
// Trang Từ điển
// ========================

export default function DictionaryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const wordParam = searchParams.get('word');
  const { openAuthPrompt } = useAuthPrompt();

  const history = useDictionaryHistory();

  /**
   * ĐIỂM CHẠM DUY NHẤT cho hành động "khách bấm Lưu từ" ở trang Từ
   * điển: nút Lưu ở thẻ kết quả gọi handler này khi chưa đăng nhập.
   * Đợt TRẢI NGHIỆM KHÁCH (2026-10-26): thân handler mở hộp thoại
   * mời đăng nhập dùng chung ('dictionary-save') NGAY TẠI TRANG
   * thay vì điều hướng /login như đợt trước — hộp thoại tự lo nút
   * Đăng nhập/Đăng ký kèm state.from quay lại trang hiện tại.
   * Chữ ký handler giữ nguyên, mọi điểm chạm khác không phải sửa.
   */
  const handleGuestSaveAttempt = useCallback(
    (_word: string) => {
      openAuthPrompt('dictionary-save');
    },
    [openAuthPrompt],
  );

  const [rootWord, setRootWord] = useState<string | null>(wordParam);
  const [searchNonce, setSearchNonce] = useState(0);

  // DICTIONARY-LAYOUT (user duyệt Cách 1, 2026-11-04): ba mục phụ của
  // trang (Duyệt / Từ điển của tôi / Lịch sử) thành toggle accordion
  // trên cùng — mỗi lúc tối đa một panel mở, mặc định đóng hết để
  // vùng chính (kết quả tra) là thứ đầu tiên đập vào mắt.
  const [openPanel, setOpenPanel] = useState<'browse' | 'mine' | 'history' | null>(null);
  // Neo vùng chính: sau mỗi lượt tra, cuộn kết quả vào tầm mắt (kể
  // cả khi người dùng đang ở sâu trong panel vừa bị đóng).
  const resultAnchorRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState(wordParam ?? '');

  const [suggestions, setSuggestions] = useState<WordSuggestion[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const suggestSeqRef = useRef(0);
  // Từ vừa tra gần nhất: ô gợi ý không mở lại ngay cho chính từ đó.
  const lastSearchedRef = useRef((wordParam ?? '').toLowerCase());

  const runSearch = useCallback(
    (raw: string) => {
      const q = raw.trim();
      if (!q) return;
      lastSearchedRef.current = q.toLowerCase();
      setQuery(q);
      setSuggestions([]);
      setSuggestOpen(false);
      setHighlight(-1);
      setRootWord(q);
      // Mọi nguồn tra đều đi qua đây → luôn đóng mọi panel phụ để
      // kết quả là nội dung duy nhất ở vùng chính (DICTIONARY-LAYOUT).
      setOpenPanel(null);
      setSearchNonce((n) => n + 1);
      setSearchParams({ word: q });
    },
    [setSearchParams],
  );

  // Đồng bộ khi URL đổi từ bên ngoài (nút Quay lại/Tiến của trình
  // duyệt): từ trên URL trở thành lượt tra hiện tại.
  useEffect(() => {
    if ((wordParam ?? '') !== (rootWord ?? '')) {
      setRootWord(wordParam);
      setQuery(wordParam ?? '');
      setOpenPanel(null);
      lastSearchedRef.current = (wordParam ?? '').toLowerCase();
    }
  }, [wordParam, rootWord]);

  // Sau mỗi lượt tra (rootWord/searchNonce đổi — gồm cả tra lại cùng
  // một từ), cuộn vùng chính vào tầm mắt: panel vừa đóng làm trang
  // co lên, không cuộn thì kết quả có thể nằm ngoài khung hình.
  useEffect(() => {
    if (!rootWord) return;
    // Dấu ?. thứ hai: môi trường không có scrollIntoView (jsdom ở
    // test, trình duyệt rất cũ) thì bỏ qua thay vì ném lỗi effect.
    resultAnchorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [rootWord, searchNonce]);

  // Gợi ý theo tiền tố, debounce 200ms; seq chống phản hồi cũ về muộn
  // ghi đè danh sách của tiền tố mới hơn.
  useEffect(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2 || q === lastSearchedRef.current) {
      setSuggestions([]);
      setSuggestOpen(false);
      return;
    }
    const seq = ++suggestSeqRef.current;
    const timer = setTimeout(() => {
      void searchWordSuggestions(q).then((list) => {
        if (suggestSeqRef.current !== seq) return;
        setSuggestions(list);
        setHighlight(-1);
        setSuggestOpen(list.length > 0);
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && suggestions.length > 0) {
      e.preventDefault();
      setSuggestOpen(true);
      setHighlight((h) => Math.min(h + 1, suggestions.length - 1));
    } else if (e.key === 'ArrowUp' && suggestOpen) {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, -1));
    } else if (e.key === 'Enter' && suggestOpen && highlight >= 0 && suggestions[highlight]) {
      e.preventDefault();
      runSearch(suggestions[highlight].word);
    } else if (e.key === 'Escape' && suggestOpen) {
      setSuggestOpen(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (suggestOpen && highlight >= 0 && suggestions[highlight]) {
      runSearch(suggestions[highlight].word);
      return;
    }
    runSearch(query);
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <div className="pointer-events-none fixed inset-0">
        <div className="absolute left-1/4 top-0 h-96 w-96 rounded-full bg-[color-mix(in_srgb,var(--accent)_5%,transparent)] blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-[color-mix(in_srgb,var(--accent)_5%,transparent)] blur-[128px]" />
      </div>

      <AppHeader title="Từ điển" showBackButton />

      <main className="relative z-10 mx-auto max-w-[var(--container-content)] px-4 py-8 sm:px-6">
        {/* Đợt APP-LAYOUT 2026-10-26: bỏ wrapper max-w-3xl vốn bóp
            cả trang ở 768px giữa khung chung — nội dung nay dùng
            hết bề ngang khung; riêng khối tiêu đề giữ max-w-3xl
            cho dòng chữ dễ đọc. */}
        <div>
          <div className="mb-6 max-w-3xl">
            {/* ĐỢT 2 — RÀ SOÁT UI/UX (P3): tiêu đề trang dùng font-display (Space Grotesk) theo vai trò Specs giao, thay Inter thuần */}
            <h1 className="font-display text-2xl font-bold">Tra từ điển Anh – Việt</h1>
            <p className="mt-1 text-sm leading-relaxed text-white/60">
              Tra nghĩa, phát âm và cấp độ CEFR trong kho từ điển của ArticlesPractice.
              Bấm vào một từ trong họ từ để tra tiếp, và lưu từ hay vào sổ để học.
              Cấp có dấu <span className="font-semibold text-white/75">~</span> là cấp
              ước lượng — chưa đối chiếu danh sách chuẩn.
            </p>
          </div>

          {/* Ô tìm kiếm + hộp gợi ý theo tiền tố (combobox) */}
          <form role="search" onSubmit={handleSubmit} className="relative mb-6">
            <label htmlFor="dictionary-search-input" className="sr-only">
              Nhập từ tiếng Anh cần tra
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  id="dictionary-search-input"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  onFocus={() => {
                    if (suggestions.length > 0) setSuggestOpen(true);
                  }}
                  onBlur={() => setSuggestOpen(false)}
                  placeholder="Nhập từ tiếng Anh, ví dụ: resilient"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  role="combobox"
                  aria-expanded={suggestOpen}
                  aria-controls="dictionary-suggestions"
                  aria-activedescendant={
                    highlight >= 0 ? `dictionary-suggestion-${highlight}` : undefined
                  }
                  aria-autocomplete="list"
                  className="min-h-[48px] w-full rounded-xl border border-white/10 bg-[var(--surface)] px-4 py-3 text-[15px] text-white placeholder:text-white/35 focus:border-[color-mix(in_srgb,var(--accent)_60%,transparent)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                />
                {suggestOpen && suggestions.length > 0 && (
                  <ul
                    id="dictionary-suggestions"
                    role="listbox"
                    aria-label="Gợi ý từ"
                    className="absolute inset-x-0 top-full z-dropdown mt-2 overflow-hidden rounded-xl border border-white/10 bg-[var(--surface-raised)] shadow-2xl shadow-black/50"
                  >
                    {suggestions.map((s, i) => (
                      <li
                        key={s.word}
                        id={`dictionary-suggestion-${i}`}
                        role="option"
                        aria-selected={i === highlight}
                      >
                        <button
                          type="button"
                          // mousedown chạy trước blur của input: chọn ngay,
                          // không để blur đóng hộp gợi ý trước khi kịp bấm.
                          onMouseDown={(e) => {
                            e.preventDefault();
                            runSearch(s.word);
                          }}
                          onMouseEnter={() => setHighlight(i)}
                          className={`flex min-h-[44px] w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm transition-colors ${
                            i === highlight
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'text-white/80 hover:bg-white/5'
                          }`}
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
                className={`inline-flex min-h-[48px] shrink-0 items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                </svg>
                <span>Tra từ</span>
              </button>
            </div>
          </form>

          {/* DICTIONARY-LAYOUT (2026-11-04, user duyệt Cách 1):
              ba mục phụ gói thành hàng toggle ngay dưới ô tra, kết
              quả tra là vùng chính duy nhất. Các panel LUÔN mount —
              panel không active bọc `hidden` (tiền lệ SettingsModal)
              để giữ trạng thái nội bộ (lọc/trang của Duyệt, danh
              sách/chi tiết của Từ điển của tôi, kiểu sắp xếp của
              Lịch sử) và không nạp lại dữ liệu khi đóng/mở. */}

          {/* Dải chip "Đã tra gần đây": lối tra lại một chạm mà
              không cần mở panel Lịch sử; ẩn khi panel Lịch sử đang
              mở (nội dung đã có đầy đủ trong panel). */}
          {history.items.length > 0 && openPanel !== 'history' && (
            <div
              className="mb-4 flex items-center gap-2 overflow-x-auto whitespace-nowrap pb-1"
              aria-label="Đã tra gần đây"
            >
              <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-white/40">
                Đã tra gần đây:
              </span>
              {history.items.slice(0, 10).map((item) => (
                <button
                  key={item.word}
                  type="button"
                  onClick={() => runSearch(item.word)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span>{item.word}</span>
                  {isCefrLevel(item.cefr) && <CefrBadge level={item.cefr} size="mini" />}
                </button>
              ))}
            </div>
          )}

          {/* Hàng toggle accordion: bấm nút đang mở thì đóng, bấm
              nút khác thì chuyển panel. */}
          <div
            className="mb-6 flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Các mục phụ của trang Từ điển"
          >
            {(
              [
                { key: 'browse', label: 'Duyệt theo cấp độ', badge: null },
                { key: 'mine', label: 'Từ điển của tôi', badge: null },
                {
                  key: 'history',
                  label: 'Lịch sử tra từ',
                  badge: history.items.length > 0 ? history.items.length : null,
                },
              ] as const
            ).map(({ key, label, badge }) => {
              const open = openPanel === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-expanded={open}
                  aria-pressed={open}
                  aria-controls={`dictionary-panel-${key}`}
                  onClick={() => setOpenPanel(open ? null : key)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                    open
                      ? 'border-transparent bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10'
                  }`}
                >
                  <span>{label}</span>
                  {badge !== null && (
                    <span className="rounded-full bg-white/10 px-1.5 py-px text-[11px] font-semibold leading-tight">
                      {badge}
                    </span>
                  )}
                  <svg
                    className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
              );
            })}
          </div>

          {/* Vùng panel — ngay dưới hàng toggle. */}
          {/* Khối duyệt theo cấp độ (DICTIONARY-BROWSE-DESIGN mục 5):
              tự chứa trạng thái lọc của nó; bấm một dòng → runSearch
              đóng panel và tra ở vùng chính; khách bấm "+ Học từ" →
              điểm chạm duy nhất handleGuestSaveAttempt. */}
          <div
            id="dictionary-panel-browse"
            className={openPanel === 'browse' ? 'mb-6' : 'hidden'}
          >
            <DictionaryBrowse
              onSearchWord={runSearch}
              onGuestSaveAttempt={handleGuestSaveAttempt}
            />
          </div>

          {/* Mục "Từ điển của tôi" (MY-DICTIONARY): khách thấy thẻ
              mời đăng nhập (không gọi API), người dùng thấy danh
              sách của mình + chi tiết tại chỗ; bấm một từ trong chi
              tiết tra ở vùng chính qua runSearch như khối Duyệt. */}
          <div
            id="dictionary-panel-mine"
            className={openPanel === 'mine' ? 'mb-6' : 'hidden'}
          >
            <MyDictionary onSearchWord={runSearch} />
          </div>

          <div
            id="dictionary-panel-history"
            className={openPanel === 'history' ? 'mb-6' : 'hidden'}
          >
            <DictionaryHistory
              items={history.items}
              sort={history.sort}
              onSortChange={history.setSort}
              isLoggedIn={history.isLoggedIn}
              onSearchWord={runSearch}
              onClear={history.clear}
            />
          </div>

          {/* Vùng chính — neo cuộn tới sau mỗi lượt tra. Đang mở
              panel mà chưa tra thì để trống (panel là nội dung chính
              lúc đó); chưa tra + không mở panel: chưa có lịch sử thì
              hiện khối Lịch sử trạng thái trống (chip từ mẫu), đã có
              lịch sử thì một dòng gợi ý gọn. */}
          <div ref={resultAnchorRef} className="scroll-mt-24">
            {rootWord ? (
              <DictionaryResult
                key={`${rootWord}#${searchNonce}`}
                rootWord={rootWord}
                onSearchWord={runSearch}
                onLookupSuccess={history.record}
                onGuestSaveAttempt={handleGuestSaveAttempt}
                historyItems={history.items}
              />
            ) : openPanel === null ? (
              history.items.length === 0 ? (
                <DictionaryHistory
                  items={history.items}
                  sort={history.sort}
                  onSortChange={history.setSort}
                  isLoggedIn={history.isLoggedIn}
                  onSearchWord={runSearch}
                  onClear={history.clear}
                />
              ) : (
                <p className="rounded-xl border border-white/10 bg-[var(--surface)] px-4 py-3 text-sm text-white/60">
                  Chọn một từ trong Đã tra gần đây, mở Lịch sử, hoặc nhập từ mới ở ô trên để tra
                  nghĩa.
                </p>
              )
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}
