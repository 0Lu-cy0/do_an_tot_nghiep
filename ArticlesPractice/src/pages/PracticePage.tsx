import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { BookOpen, Eye, Headphones, Languages, Lightbulb, Lock, Pencil, Settings, Timer, Volume2, VolumeX, X } from 'lucide-react';
import type { Stats, PracticeMode, PracticeData, Progress, Segment } from '../types';
import { useTypingEngine } from '../hooks/useTypingEngine';
import {
  fetchServerProgress,
  putServerProgress,
  deleteServerProgress,
  reconcileProgress,
  localProgressToServer,
  hasTypedFrontier,
} from '../services/practiceProgress';
import { extractWordErrors } from '../utils/extractWordErrors';
import { effectiveArticleSpeed, effectiveArticleVolume } from '../utils/audioLevels';
import { useAudio } from '../hooks/useAudio';
import { useStallReplay } from '../hooks/useStallReplay';
import { useKeyboardSound } from '../hooks/useKeyboardSound';
import { SHORTCUT_ACTION_IDS, chordFromEvent, formatChord } from '../utils/shortcuts';
import { useSettings, useSettingsStore } from '../hooks/useSettings';
import { useNavPositionStore } from '../hooks/useNavPosition';
import AppHeader from '../components/AppHeader';
import ArticleExportButtons from '../components/ArticleExportButtons';
import DifficultyBadges from '../components/DifficultyBadges';
import TypingArea from '../components/TypingArea';
import AudioPlayer from '../components/AudioPlayer';
import StatsPanel from '../components/StatsPanel';
import ArticleQuiz from '../components/ArticleQuiz';
import ArticleExercises from '../components/ArticleExercises';
import { useAuthStore } from '../stores/useAuthStore';
import { useAuthPrompt } from '../components/authprompt/AuthPrompt';
import WordLookup from '../components/WordLookup';
import SettingsPanel from '../components/SettingsPanel';
import { primaryButtonClassName } from '../components/ui/Button';

export default function PracticePage() {
  const { articleId } = useParams<{ articleId: string }>();
  const navigate = useNavigate();

  // Data fetching state
  const [practiceData, setPracticeData] = useState<PracticeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Resume states
  const [resumeState, setResumeState] = useState<'checking' | 'show_modal' | 'ready'>('checking');
  const [savedProgress, setSavedProgress] = useState<any | null>(null);
  const [resumeSegmentIndex, setResumeSegmentIndex] = useState<number>(0);
  // Tiến trình theo tài khoản (migration 032): hoà giải lúc mở bài
  // phát hiện server đang giữ mốc completed của bài này → phiên
  // học mới phải gỡ mốc đó ở lượt lưu server đầu tiên (reset).
  const [progressResetPending, setProgressResetPending] = useState(false);
  // P2-6 (Đợt 4): quản lý focus cho modal Học tiếp — focus vào nút hành
  // động chính khi modal mở; Tab được giữ vòng trong hai nút của modal.
  const resumeDialogRef = useRef<HTMLDivElement>(null);
  const resumePrimaryRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (resumeState === 'show_modal') {
      resumePrimaryRef.current?.focus();
    }
  }, [resumeState]);

  const handleResumeDialogKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Esc trong modal = tiếp tục học (lựa chọn an toàn mặc định), không
      // bao giờ là mất tiến độ.
      e.preventDefault();
      handleResume();
      return;
    }
    if (e.key === 'Tab') {
      const buttons = resumeDialogRef.current?.querySelectorAll<HTMLButtonElement>('button');
      if (!buttons || buttons.length === 0) return;
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  // Tải dữ liệu bài (GET /api/practice/:id) — dùng cho lần mở bài
  // lẫn đường làm mới URL audio: URL ký sẵn hết hạn giữa buổi thì
  // tải lại để nhận audioUrl vừa được ký lại (xem handleRefreshAudioUrl).
  const fetchPracticeData = useCallback(async (): Promise<PracticeData> => {
    const res = await fetch(`/api/practice/${encodeURIComponent(articleId ?? '')}`, {
      credentials: 'include',
    });
    if (!res.ok) {
      // Backend error shape is { error: { code, message } } — reading
      // data.error directly would print "[object Object]" (FE-11)
      const data = await res.json().catch(() => null);
      throw new Error(
        data?.error?.message || data?.message || `Không tải được bài viết (${res.status})`
      );
    }
    return (await res.json()) as PracticeData;
  }, [articleId]);

  useEffect(() => {
    if (!articleId) {
      setError('Không có mã bài viết');
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function fetchArticle() {
      try {
        const data = await fetchPracticeData();
        // Hoà giải tiến trình server ↔ local TRƯỚC khi PracticeUI
        // (và engine) mount: bản thắng được gieo vào localStorage
        // để engine khôi phục bằng đúng cơ chế cũ, và effect quyết
        // định modal Học tiếp bên dưới cũng đọc từ bản đã gieo này.
        await reconcileAndSeedProgress(data.id);
        if (!cancelled) {
          setPracticeData(data);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Không tải được bài viết');
          setLoading(false);
        }
      }
    }

    /**
     * Tiến trình theo tài khoản (migration 032): server là nguồn
     * sự thật; localStorage là bộ đệm của engine trên thiết bị
     * này. Không hỏi được server (mạng lỗi) → giữ nguyên hành vi
     * local cũ, không gieo/đẩy mù. Xem services/practiceProgress.
     */
    async function reconcileAndSeedProgress(id: string) {
      const progressKey = `practice_progress_${id}`;
      const completedKey = `practice_completed_${id}`;
      let local: Progress | null = null;
      let localCompleted = false;
      try {
        const raw = localStorage.getItem(progressKey);
        if (raw) local = JSON.parse(raw) as Progress;
        localCompleted = !!localStorage.getItem(completedKey);
      } catch {
        local = null;
      }

      // B2: mode đang mở của bài — lấy từ CÙNG NGUỒN mà PracticeUI
      // chốt cho engine: store settings (useSettingsStore; hook
      // useSettings của PracticeUI cũng đọc store này). PracticeUI
      // snapshot settings.punctuationMode tại lần render đầu cho
      // đúng data.id này; trong lúc trang còn ở màn hình tải, không
      // bề mặt nào đổi được công tắc nên giá trị đọc ở đây và giá
      // trị snapshot của engine không thể lệch nhau.
      const currentMode = useSettingsStore.getState().settings.punctuationMode;

      let server;
      try {
        server = await fetchServerProgress(id, currentMode);
      } catch {
        return; // Không biết trạng thái server → để nguyên local.
      }

      const r = reconcileProgress(local, localCompleted, server, currentMode);
      try {
        if (r.effective) {
          localStorage.setItem(progressKey, JSON.stringify(r.effective));
        } else {
          localStorage.removeItem(progressKey);
        }
        if (r.completed && !localCompleted) {
          localStorage.setItem(
            completedKey,
            JSON.stringify({ completedAt: new Date().toISOString() })
          );
        }
      } catch {
        // localStorage không khả dụng — engine tự xử như cũ.
      }
      if (r.pushToServer) {
        // localProgressToServer đóng dấu punctuationMode TỪ BẢN
        // GHI: bản thắng cùng mode mang mode đang mở; bản bảo toàn
        // của mode kia mang mode của chính nó — đúng nhà của nó.
        void putServerProgress(
          id,
          localProgressToServer(r.pushToServer, { reset: r.pushReset || undefined })
        );
      }
      if (r.pushCompletedOnly) {
        // B2: bản completed-only thuộc về mode đang mở.
        void putServerProgress(id, {
          segmentIndex: 0,
          wordIndex: 0,
          punctuationMode: currentMode,
          correct: 0,
          wrong: 0,
          wrongWords: [],
          timeSpentSeconds: 0,
          completed: true,
        });
      }
      if (!cancelled) setProgressResetPending(r.pendingReset);
    }

    fetchArticle();
    return () => { cancelled = true; };
  }, [articleId, fetchPracticeData]);

  // Check progress once data is loaded
  useEffect(() => {
    if (practiceData) {
      const progressKey = `practice_progress_${practiceData.id}`;
      const raw = localStorage.getItem(progressKey);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.segmentIndex === 'number' && parsed.segmentIndex < practiceData.segments.length) {
            // P2-6 (Đợt 4) + B10 (2026-10-27): chỉ hiện modal khi có
            // FRONTIER ĐÃ GÕ THẬT của mode đang mở — bản đã gieo ở
            // localStorage lúc này luôn là bản hiệu lực của mode
            // đang mở (hoà giải B2 đã tách mode), nên điều kiện chỉ
            // còn là segmentIndex >= 1 || wordIndex >= 1 qua
            // hasTypedFrontier (định nghĩa dùng chung với thẻ thư
            // viện). BỎ nhánh timeSpent >= 30: buổi nghe-thuần (vd
            // 126 giây, chưa gõ chữ nào, frontier (0,0)) không còn
            // sinh modal; trường hợp đó vào thẳng buổi học, engine
            // tự khôi phục vị trí đã lưu như bình thường.
            const hasMeaningfulProgress = hasTypedFrontier({
              segmentIndex: parsed.segmentIndex,
              wordIndex: typeof parsed.wordIndex === 'number' ? parsed.wordIndex : 0,
            });
            if (hasMeaningfulProgress) {
              setSavedProgress(parsed);
              setResumeState('show_modal');
              return;
            }
          }
        } catch (e) {
          // Ignore
        }
      }
      setResumeState('ready');
    }
  }, [practiceData]);

  // Làm mới URL audio cho PracticeUI (useAudio.refreshUrl): tải lại
  // dữ liệu bài để lấy audioUrl ký mới, nhưng GIỮ NGUYÊN mảng
  // segments hiện tại (cùng identity) để engine gõ không bị dựng
  // lại giữa buổi. Lỗi/không có dữ liệu → null (hook tự rơi về báo
  // lỗi như cũ).
  const practiceDataRef = useRef(practiceData);
  practiceDataRef.current = practiceData;
  const handleRefreshAudioUrl = useCallback(async (): Promise<string | null> => {
    const current = practiceDataRef.current;
    if (!current) return null;
    try {
      const fresh = await fetchPracticeData();
      if (fresh.id !== current.id) return null;
      setPracticeData({ ...fresh, segments: current.segments });
      return fresh.audioUrl || null;
    } catch {
      return null;
    }
  }, [fetchPracticeData]);

  const handleResume = () => {
    if (savedProgress) {
      setResumeSegmentIndex(savedProgress.segmentIndex);
    }
    setResumeState('ready');
  };

  const handleRestart = () => {
    if (practiceData) {
      localStorage.removeItem(`practice_progress_${practiceData.id}`);
      localStorage.removeItem(`practice_completed_${practiceData.id}`);
      // Học lại từ đầu: xoá cả tiến trình phía server (nếu chỉ xoá
      // local, lần mở sau hoà giải sẽ gieo lại bản server cũ).
      // B2 — quyết định phạm vi: KHÔNG truyền mode = xoá CẢ HAI
      // mode. "Học lại từ đầu" ở đây là học lại toàn bài như người
      // dùng hiểu khi bấm nút này ở modal Học tiếp, không phải
      // chỉ học lại mode đang mở; giữ nguyên hành vi toàn bài.
      void deleteServerProgress(practiceData.id);
      setProgressResetPending(false);
    }
    setResumeSegmentIndex(0);
    setResumeState('ready');
  };

  const formatTimeSpent = (s: number) => {
    if (!s) return '0 giây';
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m} phút ${sec} giây` : `${sec} giây`;
  };

  const formatSavedAt = (savedAtStr: string) => {
    try {
      return new Date(savedAtStr).toLocaleString('vi-VN');
    } catch {
      return savedAtStr;
    }
  };

  // Loading state
  if (loading || (practiceData && resumeState === 'checking')) {
    return (
      <div className="min-h-screen bg-[var(--overlay)] flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-[var(--accent)] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-gray-400 text-sm">Đang tải bài luyện tập...</p>
        </div>
      </div>
    );
  }

  // Error state
  if (error || !practiceData) {
    return (
      <div className="min-h-screen bg-[var(--overlay)] flex items-center justify-center">
        <div className="text-center">
          <p className="text-red-400 mb-4">{error || 'Không tải được bài viết.'}</p>
          <button onClick={() => navigate('/create')} className="text-[var(--accent)] underline text-sm">
            Quay lại
          </button>
        </div>
      </div>
    );
  }

  // Render modal if progress exists
  if (resumeState === 'show_modal' && savedProgress) {
    const percent = practiceData.segments.length > 0
      ? Math.round((savedProgress.segmentIndex / practiceData.segments.length) * 100)
      : 0;
    return (
      <div
        className="min-h-screen bg-[var(--bg)] flex items-center justify-center p-4"
        onKeyDown={handleResumeDialogKeyDown}
      >
        {/* Background Gradients */}
        <div className="fixed inset-0 pointer-events-none">
          <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] rounded-full blur-[128px]" />
          <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-white/[0.04] rounded-full blur-[128px]" />
        </div>

        <div
          ref={resumeDialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="resume-dialog-title"
          className="relative z-10 w-full max-w-md rounded-2xl border border-white/10 bg-[color-mix(in_srgb,var(--surface-raised)_90%,transparent)] p-6 shadow-2xl backdrop-blur-md animate-in fade-in duration-300"
        >
          <h2 id="resume-dialog-title" className="text-xl font-bold text-white mb-4 flex items-center gap-2">
            <BookOpen size={20} aria-hidden="true" /> Bạn đang học dở bài này
          </h2>

          <div className="space-y-3 mb-6 p-4 rounded-xl bg-white/5 border border-white/5 text-sm text-white/70 font-medium">
            <div className="flex justify-between">
              <span>Tiến độ:</span>
              <span className="text-amber-300">{savedProgress.segmentIndex}/{practiceData.segments.length} câu ({percent}%)</span>
            </div>
            <div className="flex justify-between">
              <span>Thời gian đã học:</span>
              <span className="text-white">{formatTimeSpent(savedProgress.timeSpent)}</span>
            </div>
            <div className="flex justify-between">
              <span>Lưu lúc:</span>
              <span className="text-white/50">{formatSavedAt(savedProgress.savedAt)}</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              ref={resumePrimaryRef}
              onClick={handleResume}
              className={`flex-1 px-4 py-2.5 rounded-xl font-semibold flex items-center justify-center gap-1.5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
            >
              <span>▶</span> Học tiếp
            </button>
            <button
              onClick={handleRestart}
              className="flex-1 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white/80 hover:text-white hover:bg-white/10 transition-all flex items-center justify-center gap-1.5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              <span>↺</span> Học lại từ đầu
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <PracticeUI
      data={practiceData}
      resumeSegmentIndex={resumeSegmentIndex}
      progressResetPending={progressResetPending}
      onRefreshAudioUrl={handleRefreshAudioUrl}
    />
  );
}

// ─── Practice UI (extracted from old App.tsx) ────────────────

interface PracticeUIProps {
  data: PracticeData;
  resumeSegmentIndex?: number;
  /** Server đang giữ mốc completed cho bài này: lượt lưu tiến trình đầu tiên của phiên phải kèm reset để gỡ mốc đó. */
  progressResetPending?: boolean;
  /** Xin URL audio ký mới khi URL hiện tại chết giữa buổi (useAudio.refreshUrl). */
  onRefreshAudioUrl?: () => Promise<string | null>;
}

function PracticeUI({ data, resumeSegmentIndex, progressResetPending, onRefreshAudioUrl }: PracticeUIProps) {
  const navigate = useNavigate();
  // Đợt TRẢI NGHIỆM KHÁCH: khách (không account, đã kiểm tra phiên
  // xong) KHÔNG thấy ArticleQuiz + ArticleExercises ở màn hoàn
  // thành — hai khối đó dùng endpoint tài khoản (trần AI theo tài
  // khoản); thay bằng thẻ khoá mở hộp thoại 'practice-extras'.
  const account = useAuthStore((s) => s.account);
  const isAuthLoading = useAuthStore((s) => s.isLoading);
  const isGuest = !account && !isAuthLoading;
  const { openAuthPrompt } = useAuthPrompt();
  const { settings, updateSettings, resetSettings } = useSettings();
  // Vị trí thanh điều hướng: chỉ subscribe đúng giá trị position
  // để quyết offset của wrapper sticky bên dưới (xem hợp đồng ở đó).
  const navPosition = useNavPositionStore((s) => s.position);
  const [mode, setMode] = useState<PracticeMode>(settings.defaultMode);
  const [allowHoverTip, setAllowHoverTip] = useState(settings.allowHoverTipDefault);
  const [showTranslation, setShowTranslation] = useState(settings.showTranslationDefault);
  const [stats, setStats] = useState<Stats | null>(null);
  // ĂN MỪNG (Đợt 1, 2026-11-17): cờ "vừa hoàn thành trong phiên
  // này" — CHỈ bật ở handleComplete (đường hoàn thành trực tiếp)
  // và tắt khi luyện lại. StatsPanel dùng cờ này để quyết có bắn
  // hiệu ứng ăn mừng không; màn kết quả dựng lại ngoài đường này
  // (mở lại bài đã xong) không có cờ → không bắn lại.
  const [justCompleted, setJustCompleted] = useState(false);
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [lookupPosition, setLookupPosition] = useState<{ x: number; y: number } | null>(null);
  // TT-05: ngữ cảnh của lượt tra hiện tại (bài/đoạn/câu gốc) — TypingArea
  // gửi kèm khi bấm từ; WordLookup dùng để ghi vết tra sau khi tra
  // thành công. Đóng popup là xoá kèm.
  const [lookupContext, setLookupContext] = useState<{
    articleId: string | null;
    segmentIndex: number | null;
    sentence: string | null;
  } | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Thu gọn "chrome" trang luyện (2026-11-04, user yêu cầu): thu
  // gọn wrapper sticky (header + toolbar + tiến độ) để tập trung
  // gõ — CÓ animation trượt thu/mở (vỏ shell max-height), không
  // cắt cảnh đột ngột. Chỉ là trạng thái của phiên (không lưu cài
  // đặt); hiệu lực thật là chromeHidden (màn kết quả luôn thắng)
  // — xem khối đo bên dưới. Rail phiên KHÔNG còn thu theo chrome:
  // nó có công tắc riêng railCollapsed ngay dưới (user yêu cầu
  // tách riêng cùng ngày).
  const [chromeCollapsed, setChromeCollapsed] = useState(false);
  // Thu gọn RAIL phiên — công tắc RIÊNG tách khỏi chrome
  // (2026-11-04): nút ẩn/hiện nằm trên chính rail + hành động
  // phím tắt toggleRail (mặc định chưa gán). Cũng chỉ là trạng
  // thái của phiên, không lưu cài đặt; hiệu lực thật là
  // railHidden — xem khối render của aside.
  const [railCollapsed, setRailCollapsed] = useState(false);
  // Impl-11 (FE-05 phần trang): thông báo lỗi âm thanh từ useAudio.onError —
  // trước đây hook đã báo lỗi nhưng trang không nối nên lỗi bị im lặng.
  const [audioError, setAudioError] = useState<string | null>(null);

  const handleAudioError = useCallback((message: string) => {
    setAudioError(message || 'Không phát được âm thanh. Vui lòng thử lại sau.');
  }, []);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval>>();
  const [displayTime, setDisplayTime] = useState(0);
  // Đợt 2 (P0-1): khoá ghi attempt — mỗi lần hoàn thành chỉ POST đúng một
  // lần, chống nhân đôi khi re-render/StrictMode gọi lại handleComplete.
  const attemptRecordedRef = useRef(false);

  // Tiến trình theo tài khoản (migration 032): engine phát sự kiện
  // mỗi lần ghi bản ghi local → đẩy bản mới nhất lên server. Lượt
  // thường gom 1 giây (bản ghi local vốn đã debounce 500ms ở
  // useProgress); lượt chốt lúc ẩn tab/rời trang gửi NGAY bằng
  // keepalive. pendingReset: server đang giữ mốc completed của
  // bài này → lượt đẩy đầu tiên của phiên kèm reset:true để gỡ
  // mốc, nếu không quy tắc đơn điệu phía server sẽ nuốt tiến
  // trình phiên mới (vị trí thấp hơn bản đã hoàn thành).
  const pendingResetRef = useRef(progressResetPending ?? false);
  useEffect(() => {
    if (progressResetPending) pendingResetRef.current = true;
  }, [progressResetPending]);
  const progressPushTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const latestProgressRef = useRef<Progress | null>(null);
  const sendProgressToServer = useCallback(
    (progress: Progress, keepalive: boolean) => {
      const reset = pendingResetRef.current;
      pendingResetRef.current = false;
      void putServerProgress(
        data.id,
        localProgressToServer(progress, { reset: reset || undefined }),
        { keepalive }
      );
    },
    [data.id]
  );
  const handleProgressSaved = useCallback(
    (progress: Progress, event: { immediate: boolean }) => {
      latestProgressRef.current = progress;
      if (event.immediate) {
        if (progressPushTimerRef.current) {
          clearTimeout(progressPushTimerRef.current);
          progressPushTimerRef.current = undefined;
        }
        sendProgressToServer(progress, true);
        return;
      }
      if (progressPushTimerRef.current) return; // đang trong cửa sổ gom — ref đã giữ bản mới nhất
      progressPushTimerRef.current = setTimeout(() => {
        progressPushTimerRef.current = undefined;
        const latest = latestProgressRef.current;
        if (latest) sendProgressToServer(latest, false);
      }, 1000);
    },
    [sendProgressToServer]
  );
  useEffect(() => {
    return () => {
      if (progressPushTimerRef.current) clearTimeout(progressPushTimerRef.current);
    };
  }, []);

  // P1-5 (Đợt 3): đồng bộ seek ↔ vị trí gõ. useAudio được khởi tạo TRƯỚC
  // engine nên onSeek đi qua ref trung gian — handler thật được gán sau
  // khi engine tồn tại (bên dưới, cạnh engineRef). seekSyncRef đánh dấu
  // lần đổi câu do người dùng tua (không phải do gõ) để handleSegmentChange
  // chỉ đồng bộ biên câu của player, giữ nguyên trạng thái phát/tạm dừng.
  const seekSyncRef = useRef(false);
  const seekSyncHandlerRef = useRef<(timeSeconds: number) => void>(() => {});

  // Làm mới URL audio khi URL ký sẵn chết giữa buổi: prop đi qua ref
  // + callback ổn định (cùng mẫu seekSyncHandlerRef) để useAudio
  // luôn gọi đúng bản mới nhất, không giữ closure cũ.
  const refreshAudioUrlRef = useRef(onRefreshAudioUrl);
  refreshAudioUrlRef.current = onRefreshAudioUrl;
  const handleRefreshAudioUrlStable = useCallback(
    () => refreshAudioUrlRef.current?.() ?? Promise.resolve(null),
    []
  );

  // ĐX-3: trang tiêu thụ onSegmentEnd của useAudio qua ref trung
  // gian (cùng mẫu seekSyncHandlerRef ở trên) — handler thật cần
  // engineRef + hook chờ-gõ, cả hai đều được tạo SAU useAudio.
  const stallBoundaryHandlerRef = useRef<() => void>(() => {});

  const [audioMode, setAudioMode] = useState<'continuous' | 'segmented'>(
    settings.audioModeDefault ?? 'continuous'
  );

  const handleAudioModeChange = useCallback(() => {
    const nextMode = audioMode === 'continuous' ? 'segmented' : 'continuous';
    setAudioMode(nextMode);
    updateSettings({ audioModeDefault: nextMode });
  }, [audioMode, updateSettings]);

  // PM-01: chế độ "Gõ cả dấu câu" được CHỐT tại thời điểm mở bài (theo
  // đúng data.id đang hiển thị). Người dùng đổi công tắc giữa buổi —
  // ở trang này hay ở Cài đặt — thì buổi hiện tại vẫn gõ theo chế độ đã
  // chốt (engine không parse lại giữa chừng, attempt ghi đúng chế độ
  // đã thật sự dùng); giá trị mới áp dụng từ bài tiếp theo mở ra.
  const punctSnapshotRef = useRef<{ articleId: string; enabled: boolean } | null>(null);
  if (punctSnapshotRef.current === null || punctSnapshotRef.current.articleId !== data.id) {
    punctSnapshotRef.current = { articleId: data.id, enabled: settings.punctuationMode };
  }
  const sessionPunctuationMode = punctSnapshotRef.current.enabled;

  // Audio — gói âm thanh theo kênh (2026-10-26): player khởi tạo bằng
  // giá trị HIỆU DỤNG (tổng × kênh bài viết); các control trên player
  // vẫn là điều khiển theo buổi như quy ước cũ.
  const audio = useAudio({
    initialSpeed: effectiveArticleSpeed(settings),
    initialVolume: effectiveArticleVolume(settings),
    mode: audioMode,
    onError: handleAudioError,
    onSeek: (timeSeconds) => seekSyncHandlerRef.current(timeSeconds),
    // ĐX-3: audio vừa dừng ở biên câu → báo hook chờ-gõ (chỉ Liền
    // mạch mới có tác dụng; hook tự gác chế độ). Trước đợt này trang
    // không truyền onSegmentEnd nên khoảng lặng ở biên là vô hạn.
    onSegmentEnd: () => stallBoundaryHandlerRef.current(),
    refreshUrl: handleRefreshAudioUrlStable,
  });

  // Keyboard sounds
  const keyboardSound = useKeyboardSound(settings.keyboardSoundEnabled);

  useEffect(() => {
    keyboardSound.setEnabled(settings.keyboardSoundEnabled);
  }, [keyboardSound, settings.keyboardSoundEnabled]);

  // ĐX-3: hook chờ-gõ ở biên câu (chỉ Liền mạch) — audio dừng ở
  // biên mà người học kẹt 15 giây không gõ phím nào thì tự phát lại
  // câu đang chờ, tối đa 2 lần/đợt kẹt. enabled = buổi chưa hoàn
  // thành (stats lên = buổi đã xong, AudioPlayer cũng đã gỡ).
  const stallReplay = useStallReplay({
    mode: audioMode,
    enabled: !stats,
    isPlaying: audio.isPlaying,
    onReplay: () => audio.replaySegment(),
  });

  // Handle segment change — play audio
  const handleSegmentChange = useCallback((segIdx: number) => {
    // ĐX-3: chuyển câu = huỷ đợt chờ-gõ của câu cũ (hook tự đặt lại
    // bộ đếm); biên câu mới khi phát xong sẽ dựng đợt chờ mới.
    stallReplay.notifySegmentChange(segIdx);
    const segment = data.segments[segIdx];
    if (segment) {
      // Chuyển câu mới = một lần thử audio mới: xoá banner lỗi cũ, nếu vẫn
      // lỗi thì onError sẽ hiện lại.
      setAudioError(null);
      if (seekSyncRef.current) {
        // P1-5: đổi câu do người dùng TUA ở chế độ Liền mạch — vị trí phát
        // đã nằm trong câu đích rồi; chỉ nạp lại biên câu cho player và
        // giữ nguyên trạng thái đang phát/tạm dừng (loadSegment không tự
        // play/pause), không áp quy tắc autoPlay của luồng gõ.
        seekSyncRef.current = false;
        audio.loadSegment(segment, data.audioUrl || '');
      } else if (settings.autoPlayOnSegmentChange) {
        audio.playSegment(segment, data.audioUrl || '');
      } else {
        audio.loadSegment(segment, data.audioUrl || '');
      }
    }
  }, [audio, data, settings.autoPlayOnSegmentChange, stallReplay]);

  // Load initial segment on mount/ready — CHỐT CHẶN: chỉ chạy khi
  // (bài, điểm học tiếp) THẬT SỰ đổi so với lần đã khởi tạo. Sau khi
  // làm mới URL audio, data.audioUrl đổi nhưng buổi học không đổi:
  // chạy lại effect này sẽ nạp/phát lại câu resumeSegmentIndex (sai
  // câu đang học), nên cặp đã xử lý được ghi vào ref để chặn.
  const initializedForRef = useRef<{ articleId: string; resumeIndex: number } | null>(null);
  useEffect(() => {
    const segIdx = resumeSegmentIndex ?? 0;
    const prevInit = initializedForRef.current;
    if (prevInit && prevInit.articleId === data.id && prevInit.resumeIndex === segIdx) {
      return;
    }
    initializedForRef.current = { articleId: data.id, resumeIndex: segIdx };
    const segment = data.segments[segIdx];
    if (segment) {
      if (settings.autoPlayOnSegmentChange) {
        audio.playSegment(segment, data.audioUrl || '');
      } else {
        audio.loadSegment(segment, data.audioUrl || '');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.audioUrl, resumeSegmentIndex]);

  // Handle practice complete
  const handleComplete = useCallback((s: Stats, segments?: Segment[]) => {
    // ĐX-3: buổi kết thúc — huỷ đợt chờ-gõ ngay (hook cũng tự vô
    // hiệu qua enabled=!stats sau render này; huỷ tại đây để không
    // còn hẹn giờ nào sống sót qua khoảnh khắc hoàn thành).
    stallReplay.notifyUserControl();
    setStats(s);
    setJustCompleted(true);
    clearInterval(elapsedTimerRef.current);
    // Gói âm thanh: chuông nhẹ khi hoàn thành bài (kênh hiệu ứng; hook
    // tự gác công tắc hiệu ứng). Chỉ phát ở đây — một lần mỗi buổi.
    // ĂN MỪNG (Đợt 1): đạt 100% là tầng cao nhất → tiếng ăn mừng
    // THAY chuông hoàn thành thường; dưới 100% giữ chuông vốn có.
    if (s.accuracy >= 100) {
      keyboardSound.playCelebrationSound();
    } else {
      keyboardSound.playCompleteChime();
    }
    // Đợt 2 (P0-1): ghi lượt luyện lên server để trang Thống kê có dữ liệu
    // thật. Fire-and-forget: lỗi mạng nuốt im lặng (không toast, không
    // chặn luồng luyện) — thống kê chỉ là ghi nhận phụ. durationSeconds
    // lấy từ Stats.timeSpent (thời gian buổi, giây) do engine tính.
    if (!attemptRecordedRef.current) {
      attemptRecordedRef.current = true;
      // TT-02 đợt 1: trích chi tiết lỗi theo từ từ segments chốt mà
      // engine trao kèm — rỗng thì BỎ trường khỏi body (server hiểu
      // là attempt không có chi tiết, tương thích ngược hoàn toàn).
      const wordErrors = segments ? extractWordErrors(segments, sessionPunctuationMode) : [];
      void fetch(`/api/practice/${encodeURIComponent(data.id)}/attempts`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accuracy: s.accuracy,
          durationSeconds: s.timeSpent,
          wordsPerMinute: s.wordsPerMinute,
          totalWords: s.totalWords,
          correctWords: s.correctWords,
          wrongWords: s.wrongWords,
          // PM-01: ghi kèm chế độ gõ dấu câu ĐÃ CHỐT của buổi này để
          // thống kê về sau phân biệt được hai thước đo khắt khe khác
          // nhau (trang Thống kê chưa đổi đợt này — chỉ lưu dữ liệu).
          punctuationMode: sessionPunctuationMode,
          ...(wordErrors.length > 0 ? { wordErrors } : {}),
        }),
      }).catch(() => {
        // Bỏ qua: mất một attempt không được ảnh hưởng buổi luyện.
      });
      // Tiến trình theo tài khoản: chốt mốc hoàn thành phía server
      // (thay dấu practice_completed_ chỉ ở localStorage trước đây).
      // Vị trí chốt = cuối bài; thống kê lấy từ Stats của buổi.
      void putServerProgress(data.id, {
        segmentIndex: data.segments.length,
        wordIndex: 0,
        punctuationMode: sessionPunctuationMode,
        correct: s.correctWords,
        wrong: s.wrongWords,
        wrongWords: wordErrors.map((e) => e.word),
        timeSpentSeconds: s.timeSpent,
        completed: true,
        ...(pendingResetRef.current ? { reset: true } : {}),
      });
      pendingResetRef.current = false;
    }
  }, [data.id, data.segments.length, sessionPunctuationMode, keyboardSound, stallReplay]);

  // Vá 2026-10-26 (sau kiểm chứng trực quan đợt phím tắt tự sửa):
  // khai báo cho engine MỌI tổ hợp đã gán trong bảng phím tắt của
  // người dùng để engine nhường hẳn — trước đây tổ hợp Shift+ký tự
  // (vd Shift+K gán cho Phát/dừng) bị engine nuốt thành ký tự gõ đỏ
  // vì listener engine đăng ký trước handler trang bên dưới, trang
  // preventDefault đến sau cũng không rút lại được. Chuẩn hoá bằng
  // đúng chordFromEvent mà handler trang dùng để dispatch, nên hai
  // phía không bao giờ lệch nhau về "phím này có phải phím tắt X".
  const isReservedChord = useCallback((e: KeyboardEvent) => {
    const chord = chordFromEvent(e);
    if (!chord) return false;
    return SHORTCUT_ACTION_IDS.some((id) => settings.shortcuts[id] === chord);
  }, [settings.shortcuts]);

  // Typing engine
  const engine = useTypingEngine({
    segments: data.segments as unknown as import('../types').Segment[],
    articleId: data.id,
    punctuationMode: sessionPunctuationMode,
    onSegmentChange: handleSegmentChange,
    onComplete: handleComplete,
    // ĐX-3: mọi phím gõ engine xử lý (đúng/sai/trung tính — gồm cả
    // Backspace qua onNeutralKey) đều là "hoạt động gõ": báo hook
    // chờ-gõ đặt lại đợt kẹt, để 15 giây lặng được tính từ phím gần
    // nhất chứ không phải từ lúc chạm biên câu.
    onCorrectKey: () => {
      stallReplay.notifyActivity();
      keyboardSound.playKeySound();
    },
    onWrongKey: () => {
      stallReplay.notifyActivity();
      keyboardSound.playBeep();
    },
    // KEY-SOUND-GAPS: Backspace + Space/dấu phẩy ở input rỗng cũng
    // phát tiếng click phím (playKeySound tự gác bởi công tắc tiếng
    // phím như mọi tiếng click khác).
    onNeutralKey: () => {
      stallReplay.notifyActivity();
      keyboardSound.playKeySound();
    },
    isReservedChord,
    onProgressSaved: handleProgressSaved,
  });

  // FE-06 (page part): `engine` is a new object on every render, so an effect
  // depending on [engine] kept clearing/creating the display interval on each
  // keystroke, and handleRestart added a SECOND interval without clearing the
  // first. Keep exactly one interval: it reads the elapsed time through a ref,
  // and every (re)start clears the previous interval first.
  const engineRef = useRef(engine);
  useEffect(() => {
    engineRef.current = engine;
  });

  // P1-5: handler seek thật — suy ra câu chứa thời điểm vừa tua tới (câu
  // đầu tiên kết thúc sau thời điểm đó; khoảng lặng giữa hai câu tính cho
  // câu sắp tới; tua quá cuối bài thì về câu cuối) rồi nhờ engine nhảy vị
  // trí gõ sang đó. Gán mỗi lần render để luôn đọc engine mới nhất qua
  // engineRef; chỉ chạy khi người dùng thật sự tua (useAudio.onSeek).
  seekSyncHandlerRef.current = (timeSeconds: number) => {
    const segs = data.segments;
    if (segs.length === 0) return;
    let targetIdx = segs.findIndex(s => timeSeconds < s.endTime);
    if (targetIdx === -1) targetIdx = segs.length - 1;
    const eng = engineRef.current;
    if (eng.isEnd || targetIdx === eng.segmentIndex) return;
    seekSyncRef.current = true;
    eng.jumpToSegment(targetIdx);
    // jumpToSegment gọi onSegmentChange đồng bộ khi thật sự đổi câu và
    // handleSegmentChange đã tự xoá cờ; nếu vị trí chuẩn hoá quay về câu
    // cũ (không đổi câu) thì xoá cờ ở đây để lần đổi câu do gõ sau đó
    // không bị hiểu nhầm là do tua.
    seekSyncRef.current = false;
  };

  // ĐX-3: handler biên câu thật cho onSegmentEnd (đi qua
  // stallBoundaryHandlerRef vì useAudio tạo trước engine): câu vừa
  // dừng ở biên chính là câu gõ hiện tại — đọc segmentIndex qua
  // engineRef như handler seek ở trên.
  stallBoundaryHandlerRef.current = () => {
    stallReplay.notifyBoundary(engineRef.current.segmentIndex);
  };

  const startElapsedTimer = useCallback(() => {
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = setInterval(() => {
      setDisplayTime(engineRef.current.getElapsedTime());
    }, 1000);
  }, []);

  // Timer display — created once on mount, cleaned up on unmount
  useEffect(() => {
    startElapsedTimer();
    return () => {
      if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    };
  }, [startElapsedTimer]);

  // Global keyboard shortcuts — BẢNG GÁN NGƯỜI DÙNG SỬA ĐƯỢC (đợt
  // phím tắt tự sửa 2026-10-26): listener trang là nơi DUY NHẤT thực
  // thi các hành động điều khiển (engine với Tab/Escape chỉ
  // preventDefault rồi "nhường parent", xem Impl-11 cũ). Tổ hợp được
  // chuẩn hoá bằng chordFromEvent (utils/shortcuts) — cùng hàm ô bắt
  // phím trong Cài đặt dùng — rồi tra trong settings.shortcuts.
  // Phía "không gõ" do ENGINE tự chốt qua isReservedChord (xem chỗ
  // tạo engine): listener này đăng ký sau engine nên không tự mình
  // chặn được ký tự — engine phải nhường từ phía nó.
  // Mặc định giữ đúng hành vi cũ: Tab = nghe lại câu, Esc = gợi ý.
  // Bộ guard giữ nguyên như trước (panel Cài đặt đang mở, IME, target
  // là ô nhập hoặc trong [role="dialog"]). Khác biệt có chủ đích duy
  // nhất so với bản cứng cũ: Shift+Tab KHÔNG còn kích hoạt "nghe lại"
  // (nó là phím lùi focus chuẩn — bản cũ cướp mất); muốn gán thì gán
  // tường minh 'Shift+Tab' trong Cài đặt.
  const hintTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  // C-08: phản hồi khi bấm Enter ở Nghe chép — engine cố ý để Enter
  // "do nothing" (không có khái niệm nộp bài: mỗi ký tự gõ vào là ăn
  // ngay và gõ hết câu là tự sang câu tiếp), nhưng trước đây trang
  // cũng im lặng nên người học tưởng phím/web bị đơ.
  const [enterNotice, setEnterNotice] = useState(false);
  const enterNoticeTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (settingsOpen) return;
      if (e.metaKey || e.isComposing) return;
      if (e.key === 'Dead' || e.key === 'Process') return;
      const target = e.target as HTMLElement | null;
      if (
        target
        && (target.tagName === 'INPUT'
          || target.tagName === 'TEXTAREA'
          || target.tagName === 'SELECT'
          || target.isContentEditable
          || target.closest?.('[role="dialog"]'))
      ) {
        return;
      }
      // C-08 giữ nguyên: Enter TRƠN ở Nghe chép → chỉ hiện thông báo
      // (Enter không có vai trò nộp bài; engine chấm từng ký tự ngay
      // lúc gõ). Tổ hợp có modifier (vd Ctrl+Enter nếu được gán) đi
      // tiếp xuống dispatcher bên dưới như mọi phím tắt khác.
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.shiftKey && mode === 'dictation') {
        setEnterNotice(true);
        if (enterNoticeTimeoutRef.current) clearTimeout(enterNoticeTimeoutRef.current);
        enterNoticeTimeoutRef.current = setTimeout(() => setEnterNotice(false), 2500);
        return;
      }
      const chord = chordFromEvent(e);
      if (!chord) return;
      const action = SHORTCUT_ACTION_IDS.find((id) => settings.shortcuts[id] === chord);
      if (!action) return;
      const eng = engineRef.current;
      switch (action) {
        case 'replay':
          e.preventDefault();
          // ĐX-3: người học tự nghe lại = điều khiển thủ công —
          // huỷ đợt chờ-gõ đang hẹn (nếu có) và đặt lại bộ đếm.
          stallReplay.notifyUserControl();
          audio.replaySegment();
          break;
        case 'hint':
          // Show hint (briefly show the word in dictation mode)
          e.preventDefault();
          setShowHint(true);
          if (hintTimeoutRef.current) clearTimeout(hintTimeoutRef.current);
          hintTimeoutRef.current = setTimeout(() => setShowHint(false), 1500);
          break;
        case 'playPause':
          e.preventDefault();
          // ĐX-3: tự bấm phát/dừng thì hook chờ-gõ không được tự
          // phát lại sau lưng — huỷ đợt chờ + đặt lại bộ đếm.
          stallReplay.notifyUserControl();
          audio.togglePlay();
          break;
        case 'prevSentence':
          e.preventDefault();
          if (eng.segmentIndex > 0) eng.jumpToSegment(eng.segmentIndex - 1);
          break;
        case 'nextSentence':
          e.preventDefault();
          if (eng.segmentIndex < eng.segments.length - 1) {
            eng.jumpToSegment(eng.segmentIndex + 1);
          }
          break;
        case 'toggleChrome':
          // Thu gọn/mở lại chrome trang luyện (mặc định F2):
          // preventDefault để trình duyệt không cướp phím chức
          // năng cho việc khác. Hiệu lực hiển thị qua chromeHidden
          // (màn kết quả luôn hiện wrapper như cũ). Từ lượt tách
          // rail (2026-11-04) F2 CHỈ động vào chrome, không ẩn
          // rail nữa.
          e.preventDefault();
          setChromeCollapsed((prev) => !prev);
          break;
        case 'toggleRail':
          // Ẩn/hiện rail phiên — công tắc riêng tách khỏi chrome
          // (mặc định chưa gán, user tự gán trong Cài đặt nếu
          // muốn). Mọi guard ở đầu handler (panel Cài đặt đang
          // mở, IME, focus ô nhập/dialog, chord hợp lệ) áp dụng
          // y hệt toggleChrome vì dùng chung dispatcher này.
          e.preventDefault();
          setRailCollapsed((prev) => !prev);
          break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
      if (hintTimeoutRef.current) clearTimeout(hintTimeoutRef.current);
      if (enterNoticeTimeoutRef.current) clearTimeout(enterNoticeTimeoutRef.current);
    };
  }, [audio, settingsOpen, mode, settings.shortcuts, stallReplay]);

  // Word lookup — TT-05: nhận kèm ngữ cảnh câu từ TypingArea để popup
  // ghi vết tra (từ + bài + câu gốc) khi tra thành công.
  const handleWordClick = useCallback((
    word: string,
    event: React.MouseEvent,
    context?: { segmentIndex: number; sentence: string },
  ) => {
    setLookupWord(word);
    setLookupPosition({ x: event.clientX, y: event.clientY });
    setLookupContext({
      articleId: data.id,
      segmentIndex: context?.segmentIndex ?? null,
      sentence: context?.sentence ?? null,
    });
  }, [data.id]);

  const closeLookup = useCallback(() => {
    setLookupWord(null);
    setLookupPosition(null);
    setLookupContext(null);
  }, []);

  // P2-5 (Đợt 4): đóng popup tra từ khi CÂU LUYỆN thay đổi. Popup neo
  // theo toạ độ click (position:fixed) trong khi trang tự cuộn theo vị
  // trí gõ — giữ popup mở qua lần đổi câu khiến nó "trôi" xa khỏi từ vừa
  // tra và che chữ đang gõ (C7). Đổi câu = đã sang ngữ cảnh mới, đóng là
  // đúng kỳ vọng "tra xong câu này".
  const prevSegmentIndexRef = useRef(engine.segmentIndex);
  useEffect(() => {
    if (prevSegmentIndexRef.current !== engine.segmentIndex) {
      prevSegmentIndexRef.current = engine.segmentIndex;
      closeLookup();
    }
  }, [engine.segmentIndex, closeLookup]);

  // P2-7 (Đợt 4): đệm đáy nội dung theo chiều cao THẬT của thanh player
  // cố định. pb-28 cố định trước đây không khớp khi player cao/thấp khác
  // theo breakpoint (C12) — đo trực tiếp bằng ResizeObserver, pb-28 chỉ
  // còn là giá trị dự phòng trước lần đo đầu tiên.
  const playerBarRef = useRef<HTMLDivElement>(null);
  const [playerBarHeight, setPlayerBarHeight] = useState(0);
  useEffect(() => {
    const el = playerBarRef.current;
    if (!el) {
      setPlayerBarHeight(0);
      return;
    }
    const measure = () => setPlayerBarHeight(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stats]);

  // Thu gọn chrome (2026-11-04): trạng thái thu gọn CHỈ có hiệu
  // lực trong phiên — màn kết quả (stats) luôn hiện lại wrapper
  // như cũ (điều hướng/nút làm lại nằm ở đó), nên cổng hiệu lực
  // là !stats.
  const chromeHidden = chromeCollapsed && !stats;
  // Rail ẩn theo công tắc RIÊNG railCollapsed (tách khỏi chrome
  // 2026-11-04): màn kết quả không render rail nên cổng !stats ở
  // đây chỉ để đồng nhất cách tính hiệu lực với chromeHidden.
  const railHidden = railCollapsed && !stats;

  // Chiều cao NỘI DUNG của wrapper sticky, đo qua scrollHeight
  // của chính wrapper (vỏ shell): scrollHeight luôn là chiều cao
  // nội dung đầy đủ dù max-height đang kẹp ở 0 khi thu gọn, nên
  // một số đo này phục vụ cả hai việc — (a) max-height đích của
  // animation thu/mở vỏ shell và (b) đỉnh rail (rail bám ngay
  // dưới đáy wrapper). Nội dung wrapper thay đổi chiều cao theo
  // cấu hình (huy hiệu độ khó ở câu đầu, chú thích dấu câu,
  // khách/đăng nhập…) nên không chốt cứng được — đo thật bằng
  // ResizeObserver đúng tiền lệ playerBarHeight ở trên; khi thu
  // gọn, chiều cao HIỆU DỤNG của wrapper là 0 (xem railTopPx).
  const chromeShellRef = useRef<HTMLDivElement>(null);
  const [chromeContentHeight, setChromeContentHeight] = useState(0);
  useEffect(() => {
    const el = chromeShellRef.current;
    if (!el) {
      setChromeContentHeight(0);
      return;
    }
    const measure = () => setChromeContentHeight(el.scrollHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chromeCollapsed, stats]);

  // Offset dính của wrapper: nav ở vị trí 'top' thì wrapper dính
  // ngay dưới AppTopBar, tức offset = var(--header-h) (token cố
  // định trong index.css — đọc qua CSS var để không lệch khi
  // token đổi, đọc không được thì dùng 69px như token hiện tại);
  // nav ở hai bên thì wrapper dính sát đỉnh (offset 0).
  const headerOffsetPx = useMemo(() => {
    if (navPosition !== 'top') return 0;
    const raw = window
      .getComputedStyle(document.documentElement)
      .getPropertyValue('--header-h');
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 69;
  }, [navPosition]);
  // Đỉnh rail: ngay dưới đáy wrapper + 1rem — khi chrome thu gọn,
  // wrapper cao hiệu dụng 0 nên rail neo ngay dưới offset dính;
  // khi mở, rail trượt về dưới đáy nội dung đo thật. Đỉnh này
  // KHÔNG phụ thuộc railCollapsed: rail ẩn tại chỗ bằng
  // opacity/transform nên vị trí phải giữ nguyên để lúc mở lại
  // rail về đúng chỗ cũ (và mấu "Hiện thanh phiên" đứng đúng vị
  // trí rail).
  const railTopPx = headerOffsetPx + (chromeHidden ? 0 : chromeContentHeight) + 16;

  // Vị trí nút toggle thu gọn chrome: nút là MỘT phần tử fixed
  // duy nhất cho cả hai trạng thái (user phản hồi bản đầu: nút
  // chevron trong toolbar và chip "Hiện thanh" ở góc trên-phải
  // lệch nhau cả x lẫn y nên đổi trạng thái là nút "nhảy" chỗ).
  // Neo đúng vị trí chevron cũ — mép phải hàng toolbar, canh
  // giữa theo chiều dọc hàng — bằng ĐO THẬT rect của hàng
  // toolbar: wrapper sticky nên khi dính, rect không đổi theo
  // cuộn; lúc chưa cuộn vị trí tự nhiên cũng trùng vị trí dính.
  // CHỈ đo khi đang MỞ: lúc thu gọn, hàng toolbar di chuyển
  // theo animation của vỏ shell nên số đo phải ĐÓNG BĂNG ở lần
  // đo cuối lúc mở. Chưa đo được thì nút chưa render (tránh
  // nháy sai chỗ ở khung hình đầu).
  const toolbarRowRef = useRef<HTMLDivElement>(null);
  const [chromeTogglePos, setChromeTogglePos] = useState<{
    top: number;
    right: number;
  } | null>(null);
  useEffect(() => {
    if (chromeHidden) return;
    const el = toolbarRowRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setChromeTogglePos({
        top: rect.top + rect.height / 2,
        right: window.innerWidth - rect.right,
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [chromeHidden, stats, navPosition]);

  // Neo NGANG của rail: theo mép phải SÂN KHẤU đo thật, KHÔNG
  // theo tâm viewport (user báo tiếp 2026-11-04 kèm ảnh: công
  // thức right theo 50% viewport giả định sân khấu nằm giữa
  // viewport, nhưng sân khấu thật ra nằm giữa CỘT NỘI DUNG bên
  // cạnh Sidebar — sidebar đẩy mép phải sân khấu lệch phải, ăn
  // hết khe 32px dự tính, có lúc rail ĐÈ lên chữ sân khấu, lộ
  // rõ vì nền thẻ rail trong suốt 3%). Đo rect.right của <main>
  // (hộp sân khấu --container-content): ResizeObserver của
  // chính main kêu liên tục trong lúc sidebar thu/mở (cột nội
  // dung đổi bề ngang theo transition của app shell) + đo lại
  // khi mount và khi cửa sổ resize. Chưa đo được → chưa render
  // rail; đo rồi mà không đủ chỗ thật → ẩn rail hẳn thay vì
  // để đè chữ (xem cổng render của aside).
  const stageRef = useRef<HTMLElement>(null);
  const [stageRightPx, setStageRightPx] = useState<number | null>(null);
  const [viewportWidthPx, setViewportWidthPx] = useState(0);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      setStageRightPx(el.getBoundingClientRect().right);
      setViewportWidthPx(window.innerWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  // Rail rộng w-[14rem] = 224px, đặt cách mép phải sân khấu
  // 32px như hình học dự định ban đầu; chừa tối thiểu 8px tới
  // mép phải viewport.
  const railLeftPx = stageRightPx !== null ? stageRightPx + 32 : null;
  const railFits =
    railLeftPx !== null && railLeftPx + 224 <= viewportWidthPx - 8;

  // PRACTICE-RAIL-WIDTH (2026-11-04, user duyệt "hạ ngưỡng +
  // tự chừa chỗ"): ngưỡng rail hạ 1920 → 1400 (cổng class của
  // rail/nút Ẩn/mấu Hiện nay là max-[1399px]:hidden). Riêng
  // khoảng 1400–1919, sân khấu 1280px căn giữa KHÔNG tự chừa
  // đủ 264px cho rail (ở 1400 lề mỗi bên chỉ ~60px) nên vùng
  // nội dung tự chừa một dải 264px ở mép phải (= khe 32 +
  // rail 224 + 8px thở): pr-[264px] áp lên div gốc .app (mọi
  // khối trong dòng chảy — wrapper sticky, banner lỗi, <main>,
  // footer — cùng lùi mép phải) và lên chính thanh player
  // fixed ở đáy (fixed neo viewport nên phải co riêng). Nhờ
  // đã chừa, phép đo stageRightPx sẵn có tự cho railLeft +
  // 224 = vw − 8 đúng thiết kế, railFits vẫn là chốt chặn
  // cuối. ≥1920: KHÔNG chừa (lề tự nhiên 320 ≥ 264 — giữ
  // nguyên hệt bản cũ); <1400: không rail, không chừa. Chừa
  // chỗ CHỈ theo bề ngang cửa sổ, KHÔNG theo railCollapsed —
  // thu/mở rail thì sân khấu không nhảy ngang.
  const railReserved = viewportWidthPx >= 1400 && viewportWidthPx < 1920;

  // Restart — reuse the single display interval (startElapsedTimer clears the
  // previous one first, e.g. after handleComplete stopped it); never stack a
  // second interval here (FE-06).
  const handleRestart = useCallback(() => {
    // ĐX-3: buổi mới — huỷ mọi đợt chờ-gõ còn sót của buổi cũ.
    stallReplay.notifyUserControl();
    setStats(null);
    setJustCompleted(false);
    // Buổi mới bắt đầu với chrome + rail hiện đầy đủ như mặc định.
    setChromeCollapsed(false);
    setRailCollapsed(false);
    // Buổi luyện mới: lần hoàn thành tiếp theo là một attempt mới.
    attemptRecordedRef.current = false;
    engine.reset();
    // Học lại từ đầu: xoá tiến trình phía server như ở modal Học
    // tiếp — nếu không, hoà giải lần mở sau sẽ gieo lại bản cũ.
    // B2: không truyền mode = xoá CẢ HAI mode, khớp quyết định
    // phạm vi "học lại từ đầu toàn bài" ở modal Học tiếp.
    void deleteServerProgress(data.id);
    pendingResetRef.current = false;
    setDisplayTime(0);
    startElapsedTimer();
  }, [engine, startElapsedTimer, data.id, stallReplay]);

  // Replay current segment
  const handleReplay = useCallback(() => {
    // ĐX-3: bấm nút nghe lại = điều khiển thủ công — huỷ đợt
    // chờ-gõ đang hẹn và đặt lại bộ đếm như đường phím tắt.
    stallReplay.notifyUserControl();
    audio.replaySegment();
  }, [audio, stallReplay]);

  // ĐX-3: nút phát/dừng trên player cũng là điều khiển thủ công —
  // gói togglePlay để hook chờ-gõ huỷ đợt chờ + đặt lại bộ đếm,
  // tránh tự phát lại ngay sau khi người học vừa chủ động dừng.
  const handlePlayPause = useCallback(() => {
    stallReplay.notifyUserControl();
    audio.togglePlay();
  }, [audio, stallReplay]);

  // ĐX-3: tua thanh player cũng là điều khiển audio thủ công —
  // gói seek cùng lý do với handlePlayPause ở trên. (Ở Liền mạch,
  // seek còn đổi câu qua onSeek → notifySegmentChange cũng đặt
  // lại; gói này phủ trường hợp tua trong cùng một câu.)
  const handleSeek = useCallback((fraction: number) => {
    stallReplay.notifyUserControl();
    audio.seek(fraction);
  }, [audio, stallReplay]);

  // ĐX-2: handler nhảy câu ỔN ĐỊNH truyền xuống TypingArea (đã memo
  // hoá) — đi qua engineRef như handler seek của trang, thay cho
  // arrow nội tuyến tạo identity mới mỗi render làm memo vô hiệu.
  const handleJumpToSegment = useCallback((targetIdx: number) => {
    engineRef.current.jumpToSegment(targetIdx);
  }, []);

  const formatElapsed = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  // P1-4 (Đợt 3): tiến độ tổng thể buổi học — dữ liệu đã có sẵn trong
  // engine (câu hiện tại / tổng câu), không thêm request nào. % tính theo
  // số câu ĐÃ hoàn thành (câu đang gõ chưa tính), khớp cách tính ở modal
  // Học tiếp; hoàn thành buổi thì chốt 100%.
  const totalSentences = engine.segments.length;
  const completedSentences = engine.isEnd
    ? totalSentences
    : Math.min(engine.segmentIndex, totalSentences);
  const sessionPercent = totalSentences > 0
    ? Math.round((completedSentences / totalSentences) * 100)
    : 0;
  const currentSentence = engine.isEnd
    ? totalSentences
    : Math.min(engine.segmentIndex + 1, totalSentences);

  // Da-4 chặng 8 (7.4): số liệu phiên TRỰC TIẾP cho các thanh phiên
  // (≥lg) và rail phải (≥1920px) — đếm từ ĐÃ CHỐT (đúng/sai); từ
  // đang gõ dở chưa chốt và từ bị bỏ qua 'skipped' không vào mẫu số
  // độ chính xác — cùng tinh thần cách tính accuracy của buổi. Từ
  // đã gõ sai lấy từ wrongWordsSet (Set giữ thứ tự chèn; danh sách
  // hiển thị là tối đa 50 từ ở CUỐI tập, đảo ngược để gần nhất đứng
  // trước — 50 chỉ là trần chống phình bộ nhớ của phiên dài, KHÔNG
  // phải số dòng hiển thị: ô danh sách trong rail cao cố định ~8
  // dòng và cuộn bên trong, xem thẻ "Từ đã gõ sai" ở khối render).
  // ĐX-2 (rà soát gõ đoạn văn 2026-11-20): bản cũ QUÉT LẠI status
  // của mọi từ trong engine.segments ở mỗi lần render — chi phí
  // O(toàn bài) sau từng phím gõ. Nay đọc thẳng bộ đếm chốt điểm
  // FE-01 của engine (correctCount/wrongCount): đó là nguồn engine
  // tự duy trì tăng dần theo từng lần chốt/huỷ chốt và cũng là
  // nguồn của thống kê cuối buổi, nên số trực tiếp nay KHỚP tuyệt
  // đối với số cuối buổi theo đúng định nghĩa cũ (từ 'pending' /
  // 'skipped' chưa từng vào bộ đếm). Danh sách từ sai được memo
  // hoá: Set của engine bị mutate tại chỗ khi thêm từ sai và chỉ
  // thay identity lúc khởi tạo/khôi phục, nên deps gồm cả size để
  // bắt đúng lần thêm từ sai mới giữa hai render.
  const correctWords = engine.correctCount;
  const wrongWords = engine.wrongCount;
  const judgedWords = correctWords + wrongWords;
  const liveAccuracy = judgedWords > 0 ? Math.round((correctWords / judgedWords) * 100) : null;
  const wrongWordsSetSize = engine.wrongWordsSet.size;
  const recentWrongWords = useMemo(
    () => Array.from(engine.wrongWordsSet).slice(-50).reverse(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine.wrongWordsSet, wrongWordsSetSize]
  );
  // Tổng số từ sai phân biệt của cả phiên (chân ô "Từ đã gõ sai"
  // dùng để nói thật khi danh sách dài hơn phần đang thấy).
  const wrongWordsTotal = wrongWordsSetSize;

  return (
    <div className={`app relative min-h-screen bg-[var(--bg)] text-white font-size-${settings.fontSize}${railReserved ? ' pr-[264px]' : ''}`}>
      {/* Gradient background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-white/[0.04] rounded-full blur-[128px]" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-white/[0.03] rounded-full blur-[200px]" />
      </div>

      {/* Header + Toolbar DÍNH ĐỈNH khi cuộn (user yêu cầu 2026-10-25):
          cả hai được bọc trong MỘT wrapper sticky để đứng yên như một
          khối thống nhất ở đỉnh màn hình khi kéo trang xuống, thay vì
          trôi đi cùng nội dung. Wrapper dùng token z-sticky (30) của
          thang z-index thống nhất (UI-03): trên nội dung câu luyện
          (z-10), dưới sidebar (40), nền modal cài đặt (50), modal (60)
          và popup tra từ (70) — mọi lớp phủ vẫn hiện trên khối dính.
          Nền đặt ở wrapper bằng token --overlay (đặc ~80%, trong
          index.css vốn khai cho "header dính") + backdrop-blur: toolbar
          có bg-white/[0.02] gần như trong suốt, nếu không có nền wrapper
          thì chữ câu luyện cuộn qua sẽ xuyên thấu gây rối mắt; AppHeader
          giữ nguyên bg/blur của nó bên trong nên lúc ở đỉnh trang giao
          diện không thay đổi. KHÔNG cho AppHeader tự sticky: component
          dùng chung cho mọi trang (Danh sách/Học từ/Tạo bài/Cài đặt…)
          mà chỉ trang luyện cần hành vi này.
          HỢP ĐỒNG với AppTopBar (đợt VỊ TRÍ THANH ĐIỀU HƯỚNG): ở
          chế độ vị trí 'top', AppTopBar là sticky z-sidebar (40) —
          trên wrapper này (z-sticky 30) — và có chiều cao cố định
          đúng var(--header-h) (không flex-wrap, nav cuộn ngang).
          Wrapper vì thế offset xuống top-[var(--header-h)] để dính
          ngay DƯỚI top bar thay vì bị nó che; ở 'left'/'right'
          không có thanh ngang nên giữ top-0 như cũ.
          Từ 2026-10-26 (user duyệt): cụm huy hiệu độ khó TT-04 và
          thanh tiến độ buổi học cũng nằm TRONG wrapper này. Huy hiệu
          được đưa vào cùng tiến độ để giữ nguyên thứ tự hiển thị
          (huy hiệu trên, tiến độ dưới) như khi cả hai còn ở ngoài —
          nếu chỉ đưa tiến độ vào, thứ tự sẽ đảo khi cả hai cùng hiện
          ở đầu buổi. Điều kiện hiển thị của từng khối không đổi.
          Từ 2026-11-04: wrapper KHÔNG rời DOM khi thu gọn
          chrome nữa — chính wrapper là VỎ SHELL: overflow-hidden
          + max-height chuyển động từ chiều cao nội dung ĐO THẬT
          (chromeContentHeight qua chromeShellRef, xem khối đo)
          về 0, kèm mờ dần, nên nội dung bên dưới trượt lên/xuống
          mượt đúng cảm giác "thu gọn" (user phản hồi bản đầu cắt
          cảnh đột ngột như ẩn/hiện). Số đo nội dung đó cũng là
          căn cứ đỉnh rail phiên. Mở/thu bằng MỘT nút toggle
          fixed duy nhất (neo tại vị trí chevron cũ ở mép phải
          hàng toolbar ở cả hai trạng thái) hoặc phím
          toggleChrome. */}
      <div
        ref={chromeShellRef}
        data-chrome-shell=""
        aria-hidden={chromeHidden || undefined}
        className={`sticky ${navPosition === 'top' ? 'top-[var(--header-h)]' : 'top-0'} z-sticky bg-[var(--overlay)] backdrop-blur-sm overflow-hidden motion-safe:transition-[max-height,opacity,visibility] motion-safe:duration-300 motion-safe:ease-in-out ${chromeHidden ? 'pointer-events-none' : ''}`}
        style={{
          maxHeight: chromeHidden
            ? '0px'
            : chromeContentHeight > 0
              ? `${chromeContentHeight}px`
              : undefined,
          opacity: chromeHidden ? 0 : 1,
          visibility: chromeHidden ? 'hidden' : 'visible',
        }}
      >
      {/* Header */}
      <AppHeader
        title={data.title}
        showBackButton
        rightContent={
          <>
            <span className="hidden sm:inline-flex items-center gap-1 text-sm text-white/40 font-mono"><Timer size={14} aria-hidden="true" /> {formatElapsed(displayTime)}</span>
            {/* Xuất bài ra PDF/Word (đợt TTS): đặt TRƯỚC nút cài đặt,
                đồng hồ + nút cài đặt giữ nguyên vị trí tương đối. */}
            <ArticleExportButtons articleId={data.id} title={data.title} size="sm" />
            <button
              onClick={() => setSettingsOpen(true)}
              className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-lg bg-white/5 hover:bg-[var(--accent-soft)] text-white/55 hover:text-[var(--accent)] flex items-center justify-center transition-colors"
              title="Cài đặt"
            >
              <Settings size={20} />
            </button>
          </>
        }
      />

      {/* Toolbar — Da-4 chặng 8 (7.4): các thanh PHIÊN nới ra hết
          khung nội dung ở ≥lg (cùng bề rộng AppHeader phía trên);
          sân khấu bên dưới cũng dùng cùng token ở ≥lg từ lượt nới
          theo số đo DailyDictation (user, 2026-10-27).
          Chỉ trong phiên (!stats) như huy hiệu độ khó + tiến độ
          buổi ngay dưới: màn kết quả không còn việc gì cho các nút
          phiên (chế độ/dịch/phím/dấu câu) — để nguyên thì chúng
          chèn ép đầu màn kết quả (user báo 2026-11-16). AppHeader
          ở trên KHÔNG thuộc cổng này (điều hướng/nút làm lại nằm
          ở đó nên màn kết quả vẫn cần). */}
      {!stats && (
      <div className="relative z-10 border-b border-white/5 bg-white/[0.02]">
        <div className="max-w-4xl mx-auto px-6 py-3 lg:max-w-[var(--container-content)]">
          <div ref={toolbarRowRef} className="flex items-center gap-3 flex-wrap sm:flex-nowrap sm:overflow-visible overflow-x-auto">
            {/* Mode toggle */}
            <div className="flex rounded-lg bg-white/5 border border-white/10 overflow-hidden">
              <button
                onClick={() => setMode('follow')}
                className={`px-3 py-2 min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold transition-all ${
                  mode === 'follow'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-white/40 hover:text-white/60'
                }`}
              >
                <Eye size={14} aria-hidden="true" /> Gõ theo
              </button>
              <button
                onClick={() => setMode('dictation')}
                className={`px-3 py-2 min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold transition-all ${
                  mode === 'dictation'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-white/40 hover:text-white/60'
                }`}
              >
                <Headphones size={14} aria-hidden="true" /> Nghe chép
              </button>
            </div>

            {/* Translation toggle — C-11: trước đây nút không ghi
                trạng thái (không aria-pressed, không chữ Bật/Tắt, chỉ
                khác màu nền nên khó nhận biết đang bật hay tắt). Nay
                ghi rõ trạng thái như các công tắc khác trên thanh này. */}
            <button
              onClick={() => setShowTranslation(!showTranslation)}
              aria-pressed={showTranslation}
              title={showTranslation ? 'Đang hiện bản dịch tiếng Việt — nhấn để ẩn' : 'Đang ẩn bản dịch tiếng Việt — nhấn để hiện'}
              className={`px-3 py-2 min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border transition-all ${
                showTranslation
                  ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                  : 'bg-white/5 border-white/10 text-white/40 hover:text-white/60'
              }`}
            >
              <Languages size={14} aria-hidden="true" /> Dịch: {showTranslation ? 'Bật' : 'Tắt'}
            </button>

            {/* Keyboard sound toggle */}
            <button
              onClick={() => keyboardSound.toggle()}
              className={`px-3 py-2 min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border transition-all ${
                keyboardSound.enabled
                  ? 'bg-amber-500/20 border-amber-500/30 text-amber-300'
                  : 'bg-white/5 border-white/10 text-white/40 hover:text-white/60'
              }`}
            >
              {keyboardSound.enabled ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />} Phím
            </button>

            {/* PM-01: gạt nhanh "Gõ cả dấu câu". Nút gạt đổi giá trị
                CÀI ĐẶT (đồng bộ với trang Cài đặt qua store chung);
                buổi đang gõ giữ chế độ đã chốt lúc mở bài nên chú
                thích dưới nút nói rõ hệ quả + khi nào áp dụng, tránh
                người dùng tưởng bật là bài hiện tại đổi ngay. */}
            <div className="flex flex-col gap-1 shrink-0">
              <button
                onClick={() => updateSettings({ punctuationMode: !settings.punctuationMode })}
                aria-pressed={settings.punctuationMode}
                className={`px-3 py-2 min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border transition-all ${
                  settings.punctuationMode
                    ? 'bg-rose-500/20 border-rose-500/30 text-rose-300'
                    : 'bg-white/5 border-white/10 text-white/40 hover:text-white/60'
                }`}
              >
                <Pencil size={14} aria-hidden="true" /> Dấu câu: {settings.punctuationMode ? 'Bật' : 'Tắt'}
              </button>
              <span className="text-xs leading-tight text-white/35 max-w-[200px]">
                Bật: phải gõ cả dấu câu cuối từ — điểm khắt khe hơn.
                {settings.punctuationMode !== sessionPunctuationMode && ' Áp dụng từ bài tiếp theo.'}
              </span>
            </div>

            {/* Hover tip toggle */}
            {mode === 'dictation' && (
              <button
                onClick={() => setAllowHoverTip(!allowHoverTip)}
                className={`px-3 py-2 min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border transition-all ${
                  allowHoverTip
                    ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                    : 'bg-white/5 border-white/10 text-white/40 hover:text-white/60'
                }`}
              >
                <Lightbulb size={14} aria-hidden="true" /> Gợi ý khi di chuột: {allowHoverTip ? 'Bật' : 'Tắt'}
              </button>
            )}

            <button
              onClick={() => setSettingsOpen(true)}
              className="px-3 py-2 min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border bg-white/5 border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all sm:hidden"
            >
              <Settings size={14} aria-hidden="true" /> Cài đặt
            </button>

            <div className="flex-1" />

            {/* Keyboard shortcuts hint — đọc từ bảng gán người dùng
                sửa được (settings.shortcuts); hành động chưa gán thì
                không hiện gợi ý phím cho hành động đó. */}
            <div className="hidden md:flex items-center gap-2 text-xs text-white/20">
              {settings.shortcuts.replay && (
                <>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10">{formatChord(settings.shortcuts.replay)}</kbd>
                  <span>Phát lại</span>
                </>
              )}
              {settings.shortcuts.hint && (
                <>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 ml-2">{formatChord(settings.shortcuts.hint)}</kbd>
                  {/* P2-9: ghi rõ gợi ý chỉ có tác dụng ở Nghe chép — ở Gõ theo
                      trước đây bấm phím gợi ý không có phản hồi gì mà gợi ý phím vẫn
                      ghi chung chung "Gợi ý" (C14). */}
                  <span>Gợi ý (Nghe chép)</span>
                </>
              )}
            </div>

            {/* Giữ chỗ cho nút toggle thu gọn chrome (2026-11-04):
                nút THẬT là phần tử fixed duy nhất neo đúng vị trí
                này (mép phải hàng toolbar) ở CẢ hai trạng thái
                thu/mở — xem khối nút toggle ngay dưới wrapper —
                nên trong hàng chỉ còn spacer đúng kích thước nút
                cũ (38×40px) để bố cục toolbar không xô lệch giữa
                hai trạng thái. Chỉ trong phiên như nút cũ. */}
            {!stats && (
              <span aria-hidden="true" className="shrink-0 inline-block w-[38px] h-[40px]" />
            )}
          </div>
        </div>
      </div>
      )}

      {/* TT-04 (mục 7.3): cụm huy hiệu độ khó ở đầu trang luyện —
          chỉ khi buổi CHƯA bắt đầu (chưa qua câu đầu, chưa có kết
          quả cuối buổi): đây là thông tin "bài này có vừa sức không"
          để quyết định học hay không, không chen vào trạng thái
          đang gõ. */}
      {!stats && engine.segmentIndex === 0 && data.difficulty && (
        <div className="relative z-10 border-b border-white/5 bg-white/[0.02]">
          <div className="max-w-4xl mx-auto px-6 py-2.5 lg:max-w-[var(--container-content)]">
            <DifficultyBadges difficulty={data.difficulty} />
          </div>
        </div>
      )}

      {/* Session progress (P1-4, Đợt 3) — thanh tiến độ tổng thể buổi học
          ngay dưới toolbar: câu hiện tại/tổng câu + % đã hoàn thành.
          Từ 2026-10-26 khối này nằm TRONG wrapper sticky ở trên (user
          duyệt) nên cuộn trang vẫn thấy tiến độ buổi học; trước đó nó
          nằm ngoài wrapper và trôi đi cùng nội dung. */}
      {!stats && totalSentences > 0 && (
        <div className="relative z-10 border-b border-white/5 bg-white/[0.02]">
          <div className="max-w-4xl mx-auto px-6 pt-2.5 pb-2.5 lg:max-w-[var(--container-content)]">
            <div className="flex items-center justify-between text-xs text-white/40 mb-1.5">
              <span>Tiến độ buổi học</span>
              <span className="font-mono tabular-nums">
                Câu {currentSentence}/{totalSentences} · {sessionPercent}%
                {/* Da-4 chặng 8 (7.4): số liệu phiên trực tiếp lên
                    thanh khi thanh đã nới hết khung (≥lg) — dưới lg
                    thanh hẹp, giữ đúng hai số gốc. */}
                <span className="hidden lg:inline">
                  {' · '}
                  <span className="text-[var(--state-correct)]">Đúng {correctWords}</span>
                  {' · '}
                  <span className={wrongWords > 0 ? 'text-[var(--state-error)]' : undefined}>
                    Sai {wrongWords}
                  </span>
                  {liveAccuracy != null && ` · Chính xác ${liveAccuracy}%`}
                </span>
              </span>
            </div>
            <div
              className="h-1 rounded-full bg-white/10 overflow-hidden"
              role="progressbar"
              aria-label="Tiến độ buổi học"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={sessionPercent}
              aria-valuetext={`Câu ${currentSentence} trên ${totalSentences}, đã hoàn thành ${sessionPercent}%`}
            >
              <div
                className="h-full bg-[var(--accent)] rounded-full transition-[width] duration-300"
                style={{ width: `${sessionPercent}%` }}
              />
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Nút toggle thu gọn chrome (2026-11-04): MỘT nút fixed
          duy nhất cho CẢ hai trạng thái — thay cho cặp chevron
          trong toolbar + chip "Hiện thanh" ở góc trên-phải của
          bản đầu (hai vị trí lệch nhau, user phản hồi nút phải
          ở hai vị trí TƯƠNG ỨNG — tức cùng một chỗ). Vị trí lấy
          từ chromeTogglePos: đo thật rect hàng toolbar khi đang
          mở (đóng băng lúc thu gọn), nút canh giữa theo chiều
          dọc hàng toolbar bằng translateY(-50%). Chevron là MỘT
          svg hướng lên, xoay 180° (có transition) khi thu gọn
          thành hướng xuống. Chỉ hiện trong phiên (!stats) và
          sau khi đã đo được vị trí; cùng hành động với phím
          toggleChrome (mặc định F2, đổi được trong Cài đặt). */}
      {!stats && chromeTogglePos && (
        <button
          type="button"
          onClick={() => setChromeCollapsed((prev) => !prev)}
          aria-label={chromeHidden ? 'Hiện thanh công cụ' : 'Thu gọn thanh công cụ'}
          title={
            settings.shortcuts.toggleChrome
              ? `${chromeHidden ? 'Hiện thanh công cụ' : 'Thu gọn thanh công cụ'} (${formatChord(settings.shortcuts.toggleChrome)})`
              : chromeHidden
                ? 'Hiện thanh công cụ'
                : 'Thu gọn thanh công cụ'
          }
          className="fixed z-50 shrink-0 px-2.5 py-2 min-h-[40px] inline-flex items-center justify-center rounded-lg border border-white/10 bg-[var(--overlay)] backdrop-blur-sm text-white/55 shadow-lg transition-colors hover:bg-white/10 hover:text-white"
          style={{
            top: chromeTogglePos.top,
            right: chromeTogglePos.right,
            transform: 'translateY(-50%)',
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={`motion-safe:transition-transform motion-safe:duration-300 ${chromeHidden ? 'rotate-180' : ''}`}
          >
            <path d="m18 15-6-6-6 6" />
          </svg>
        </button>
      )}

      {/* Audio error banner — nối từ useAudio.onError (Impl-11) */}
      {audioError && !stats && (
        <div className="relative z-10 max-w-4xl mx-auto px-6 mt-4 lg:max-w-[var(--container-content)]" role="alert">
          <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/25 text-red-200 text-sm">
            <VolumeX size={16} aria-hidden="true" />
            <p className="flex-1">
              {audioError} Bạn vẫn có thể luyện gõ mà không cần âm thanh.
            </p>
            <button
              onClick={() => setAudioError(null)}
              aria-label="Đóng thông báo lỗi âm thanh"
              className="flex shrink-0 w-6 h-6 items-center justify-center rounded-md text-red-300/70 hover:text-red-100 hover:bg-red-500/20 transition-colors"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Da-4 chặng 8 (7.4) + nới sân khấu theo DailyDictation
          (user, 2026-10-27): RAIL PHẢI thông tin phiên — chỉ hiện
          khi khoảng trống mỗi bên sân khấu ≥200px, cổng giữ nguyên
          min-[1920px]. Hình học dự định: sân khấu dùng
          --container-content (80rem); rail rộng 14rem, mép trái
          cách mép phải sân khấu đúng 32px.
          Chuỗi vá 2026-11-04 (user báo trên live kèm ảnh, ba
          lượt): (1) bản absolute neo theo div gốc bị Sidebar đẩy
          lệch làm rail tràn mép phải viewport → đổi sang fixed.
          (2) top chốt theo --header-h làm đỉnh rail chui DƯỚI
          wrapper sticky (z-30 + backdrop-blur) khi cuộn → top
          lấy từ railTopPx: offset dính của wrapper + chiều cao
          nội dung wrapper ĐO THẬT (chromeContentHeight) + 1rem;
          max-h tính lại từ chính top đó (chừa ~7rem cho thanh
          player cố định ở đáy). (3) BÀI HỌC NEO NGANG: công thức
          right theo tâm VIEWPORT (50%−56rem) vẫn sai — sân khấu
          nằm giữa CỘT NỘI DUNG cạnh Sidebar chứ không giữa
          viewport, nên mép phải sân khấu lệch phải theo trạng
          thái sidebar (thu gọn ~60px, mở rộng ~250px), ăn hết
          khe 32px, có lúc rail ĐÈ lên chữ sân khấu (thấy xuyên
          qua vì nền thẻ chỉ đặc 3%). Nay rail neo bằng LEFT =
          mép phải sân khấu ĐO THẬT (stageRightPx qua rect của
          <main>, xem khối đo) + 32px; chưa đo được thì chưa
          render, đo rồi mà không đủ chỗ thật (left + 224px >
          bề ngang viewport − 8px) thì ẨN rail hẳn thay vì đè
          chữ. Cổng class min-[1920px] giữ nguyên (nay viết
          ngược thành max-[1919px]:hidden để aside không rời
          DOM khi thu gọn rail — thu gọn bằng bộ transition
          opacity/transform/visibility: mờ + trượt nhẹ sang
          phải + invisible + pointer-events-none). Từ lượt
          tách công tắc (2026-11-04) tín hiệu ẩn là railHidden
          (railCollapsed riêng), KHÔNG còn chromeHidden: F2/
          chevron chỉ thu thanh trên, rail thu bằng nút riêng
          ngay dưới đây. Đã rà toàn bộ
          tổ tiên: không phần tử nào tạo containing block cho
          fixed nên fixed neo viewport thật. Rail không nằm
          trong dòng chảy — không đẩy sân khấu; chỉ render
          trong phiên (chưa có stats).
          PRACTICE-RAIL-WIDTH (2026-11-04): cổng class hạ từ
          max-[1919px]:hidden xuống max-[1399px]:hidden — rail
          hiện từ cửa sổ 1400px; khoảng 1400–1919 vùng nội
          dung tự chừa 264px ở mép phải (xem railReserved ở
          khối đo) nên phép đo stageRightPx tự cho rail nằm
          gọn trong dải đã chừa, mép phải rail cách mép cửa
          sổ đúng 8px; ≥1920 giữ nguyên, không chừa. */}
      {/* Nút ẩn/hiện RIÊNG của rail (2026-11-04, tách khỏi nút
          chrome): cùng cổng render với aside (trong phiên + đo
          được vị trí + đủ chỗ) và cùng cổng class
          max-[1399px]:hidden (PRACTICE-RAIL-WIDTH). Đang hiện → nút chevron-phải nhỏ
          ở góc trên-phải BÊN TRONG rail (z-20, trên aside z-10);
          đang ẩn → mấu chevron-trái ở đúng vị trí rail (mép trái
          + đỉnh rail) để mở lại tại chỗ. Cùng hành động với phím
          toggleRail (mặc định chưa gán). */}
      {!stats && railFits && !railHidden && (
        <button
          type="button"
          onClick={() => setRailCollapsed(true)}
          aria-label="Ẩn thanh phiên"
          title={
            settings.shortcuts.toggleRail
              ? `Ẩn thanh phiên (${formatChord(settings.shortcuts.toggleRail)})`
              : 'Ẩn thanh phiên'
          }
          className="fixed z-20 shrink-0 w-8 h-8 inline-flex items-center justify-center rounded-lg border border-white/10 bg-[var(--overlay)] backdrop-blur-sm text-white/55 shadow-lg motion-safe:transition motion-safe:duration-200 hover:bg-white/10 hover:text-white max-[1399px]:hidden"
          style={{
            left: (railLeftPx ?? 0) + 224 - 40,
            top: railTopPx + 8,
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      )}
      {!stats && railFits && railHidden && (
        <button
          type="button"
          onClick={() => setRailCollapsed(false)}
          aria-label="Hiện thanh phiên"
          title={
            settings.shortcuts.toggleRail
              ? `Hiện thanh phiên (${formatChord(settings.shortcuts.toggleRail)})`
              : 'Hiện thanh phiên'
          }
          className="fixed z-20 shrink-0 px-2 py-2 min-h-[40px] inline-flex items-center justify-center rounded-lg border border-white/10 bg-[var(--overlay)] backdrop-blur-sm text-white/55 shadow-lg motion-safe:transition motion-safe:duration-200 hover:bg-white/10 hover:text-white max-[1399px]:hidden"
          style={{
            left: railLeftPx ?? undefined,
            top: railTopPx,
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
      )}
      {!stats && railFits && (
        <aside
          aria-label="Thông tin phiên luyện"
          aria-hidden={railHidden || undefined}
          className={`fixed z-10 w-[14rem] overflow-y-auto max-[1399px]:hidden motion-safe:transition-[opacity,transform,visibility] motion-safe:duration-300 ${
            railHidden
              ? 'opacity-0 translate-x-3 invisible pointer-events-none'
              : 'opacity-100 translate-x-0 visible'
          }`}
          style={{
            left: railLeftPx ?? undefined,
            top: railTopPx,
            maxHeight: `calc(100dvh - ${railTopPx}px - 7rem)`,
          }}
        >
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
              Phiên luyện
            </h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-white/50">Câu</dt>
                <dd className="font-mono tabular-nums text-white/90">
                  {currentSentence}/{totalSentences}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-white/50">Tiến độ</dt>
                <dd className="font-mono tabular-nums text-white/90">{sessionPercent}%</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-white/50">Từ đúng</dt>
                <dd className="font-mono tabular-nums text-[var(--state-correct)]">{correctWords}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-white/50">Từ sai</dt>
                <dd
                  className={`font-mono tabular-nums ${
                    wrongWords > 0 ? 'text-[var(--state-error)]' : 'text-white/90'
                  }`}
                >
                  {wrongWords}
                </dd>
              </div>
              {liveAccuracy != null && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-white/50">Chính xác</dt>
                  <dd className="font-mono tabular-nums text-white/90">{liveAccuracy}%</dd>
                </div>
              )}
            </dl>
          </div>

          {recentWrongWords.length > 0 && (
            <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                Từ đã gõ sai
              </h2>
              {/* Chiều cao CỐ ĐỊNH ~8 dòng + cuộn bên trong
                  (2026-11-04, user chốt): bản cũ cắt cứng 8 từ;
                  nay giữ tới 50 từ nhưng ô không được dài ra —
                  max-h = 8 dòng × 1.25rem (text-sm/line-height)
                  + 7 khoảng × 0.375rem (space-y-1.5) = 12.625rem,
                  đúng chiều cao ô lúc còn hiển thị 8 từ. Thanh
                  trượt mảnh là style cuộn toàn cục ở index.css
                  (scrollbar-width: thin + ::-webkit-scrollbar)
                  nên chỉ cần overflow-y-auto. pr-1.5 để chữ
                  không dính sát thanh trượt. */}
              <ul
                data-wrong-words-scroll=""
                className="mt-3 max-h-[12.625rem] space-y-1.5 overflow-y-auto pr-1.5"
              >
                {recentWrongWords.map((word) => (
                  <li key={word} className="font-mono text-sm text-white/80">
                    {word}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs leading-relaxed text-white/40">
                {wrongWordsTotal > 8
                  ? `Cuộn để xem thêm — tổng ${wrongWordsTotal} từ sai trong phiên này.`
                  : 'Các từ đã gõ sai trong phiên này.'}
              </p>
            </div>
          )}
        </aside>
      )}

      {/* Main content — P2-7: padding-bottom theo chiều cao player đo
          thật (cộng 24px khoảng thở); chưa đo được thì giữ pb-28 dự phòng.
          stageRef (2026-11-04): mép phải của <main> là căn cứ neo
          ngang cho rail phiên (xem khối đo stageRightPx). */}
      <main
        ref={stageRef}
        className="relative z-10 max-w-4xl mx-auto px-6 py-8 pb-28 lg:max-w-[var(--container-content)]"
        style={!stats && playerBarHeight > 0 ? { paddingBottom: playerBarHeight + 24 } : undefined}
      >
        {stats ? (
          <>
            <StatsPanel
              stats={stats}
              wrongWords={Array.from(engine.wrongWordsSet)}
              justCompleted={justCompleted}
              onRestart={handleRestart}
              onChooseAnother={() => navigate('/')}
            />
            {isGuest ? (
              /* Thẻ khoá cho khách thay hai khối tài khoản bên dưới. */
              <section
                aria-label="Quiz và Bài tập mở rộng"
                className="mt-6 rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6 text-center"
              >
                <div className="mb-3 flex justify-center" aria-hidden="true"><Lock size={24} /></div>
                <h2 className="text-base font-semibold text-white">
                  Quiz và Bài tập mở rộng là tính năng tài khoản
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-white/55">
                  Sau mỗi bài luyện, tài khoản có thêm quiz kiểm tra hiểu bài và các bài tập
                  sắp xếp câu, điền từ, tìm lỗi — sinh từ chính nội dung bài này.
                </p>
                <button
                  type="button"
                  onClick={() => openAuthPrompt('practice-extras')}
                  className={`mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl px-6 py-3 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
                >
                  Mở khoá Quiz &amp; Bài tập
                </button>
              </section>
            ) : (
              /* Bố cục kết quả (2026-11-16, user duyệt phương án hai cột):
                 ≥lg Quiz + Bài tập thành lưới hai cột — Quiz trái, Bài tập
                 phải, items-start (không ép hai cột cao bằng nhau); dưới
                 lg giữ nguyên một cột xếp chồng như trước. Cả hai khối
                 mang sẵn mt-8 ở thẻ gốc nên đỉnh hai cột tự thẳng hàng,
                 gap-x-8 theo đúng nhịp dọc mt-8 của trang. */
              <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8">
                {/* TT-03: khối kiểm tra hiểu bài — ngay dưới StatsPanel,
                    trong cùng trạng thái hoàn thành; không nhét vào
                    StatsPanel (panel đó chỉ hiển thị kết quả gõ). */}
                <ArticleQuiz articleId={data.id} />
                {/* Gói bài tập nhẹ (2026-10-26): 4 dạng bài sinh từ câu
                    của chính bài này, đặt dưới khối quiz, thuần client.
                    Nghe lại câu dùng đúng cơ chế phát theo câu của trang
                    (useAudio.playSegment qua gói âm thanh hiện có). */}
                <ArticleExercises
                  articleId={data.id}
                  sentences={data.segments}
                  onPlaySentence={(sentenceIndex) => {
                    const segment = data.segments[sentenceIndex];
                    if (segment) audio.playSegment(segment, data.audioUrl || '');
                  }}
                />
              </div>
            )}
          </>
        ) : (
          <>
            {/* Typing area */}
            <TypingArea
              segments={engine.segments}
              segmentIndex={engine.segmentIndex}
              wordIndex={engine.wordIndex}
              charIndex={engine.charIndex}
              isSpace={engine.isSpace}
              isEnd={engine.isEnd}
              mode={showHint ? 'follow' : mode}
              showTranslation={showTranslation}
              onWordClick={handleWordClick}
              allowHoverTip={allowHoverTip}
              onJumpToSegment={handleJumpToSegment}
            />

            {/* Hint overlay for Escape key */}
            {showHint && mode === 'dictation' && (
              <div className="fixed top-20 left-1/2 -translate-x-1/2 px-4 py-2 bg-amber-500/20 border border-amber-500/30 rounded-lg text-amber-300 text-sm animate-in z-50 inline-flex items-center gap-1.5">
                <Lightbulb size={16} aria-hidden="true" /> Đang hiện gợi ý...
              </div>
            )}

            {/* C-08: phản hồi khi bấm Enter ở Nghe chép */}
            {enterNotice && mode === 'dictation' && (
              <div
                role="status"
                className="fixed top-20 left-1/2 -translate-x-1/2 px-4 py-2 bg-sky-500/20 border border-sky-500/30 rounded-lg text-sky-200 text-sm animate-in z-50 max-w-md text-center"
              >
                ⌨️ Không cần bấm Enter để nộp — cứ gõ tiếp, gõ hết câu là tự sang câu tiếp. Phím nghe lại câu / xem gợi ý xem trong Cài đặt → Phím tắt.
              </div>
            )}
          </>
        )}
      </main>

      {/* Word lookup popup */}
      <WordLookup
        word={lookupWord}
        position={lookupPosition}
        onClose={closeLookup}
        context={lookupContext}
      />

      <SettingsPanel
        isOpen={settingsOpen}
        settings={settings}
        onUpdate={updateSettings}
        onReset={resetSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Audio player — fixed bottom bar. PRACTICE-RAIL-WIDTH:
          thanh neo fixed theo viewport nên dải chừa 264px phải
          áp lên CHÍNH thanh (pr) để khối trong của nó cùng mép
          phải mới với sân khấu, không lệch cột thị giác. */}
      {!stats && (
        <div ref={playerBarRef} className={`fixed bottom-0 left-0 right-0 z-40 border-t border-white/10 bg-[color-mix(in_srgb,var(--bg)_95%,transparent)] backdrop-blur-md animate-in fade-in duration-300 ${isGuest ? 'md:left-0' : 'md:left-[60px]'}${railReserved ? ' pr-[264px]' : ''}`}>
          <div className="max-w-4xl mx-auto px-6 py-3 lg:max-w-[var(--container-content)]">
            <AudioPlayer
              isPlaying={audio.isPlaying}
              speed={audio.speed}
              volume={audio.volume}
              currentTime={audio.currentTime}
              duration={audio.duration}
              progress={audio.progress}
              onPlayPause={handlePlayPause}
              onReplay={handleReplay}
              onSpeedChange={audio.changeSpeed}
              onVolumeChange={audio.changeVolume}
              onSeek={handleSeek}
              audioMode={audioMode}
              onAudioModeChange={handleAudioModeChange}
              segmentIndex={engine.segmentIndex}
              totalSegments={totalSentences}
            />
          </div>
        </div>
      )}

      {/* Footer — only visible when practice is completed (to prevent fixed player overlap) */}
      {stats && (
        <footer className="relative z-10 mt-auto border-t border-white/5 py-4">
          <div className="max-w-4xl mx-auto px-6 text-center text-xs text-white/20 lg:max-w-[var(--container-content)]">
            Articles Practice • Luyện gõ bài viết tiếng Anh
          </div>
        </footer>
      )}
    </div>
  );
}
