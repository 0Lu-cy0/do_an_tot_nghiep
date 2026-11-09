/**
 * Store phiên học từ vựng (TT-01 đợt 3) — Zustand KHÔNG persist:
 * server là nguồn sự thật duy nhất (thiết kế mục 6.4); store chỉ giữ
 * bản RAM của phiên đang mở + bộ đếm sai của stage hiện tại + mốc
 * thời gian bắt đầu stage để tính durationMs khi nộp kết quả.
 * Mất store (tải lại trang) thì nạp lại nguyên trạng từ
 * GET /sessions/:id — item/stage/wrongTimes đều đã ở server.
 *
 * Hợp đồng nộp kết quả được khoá tại đây:
 * - stage gõ (follow/listen/spell): wrongTimes = số lần onWrongKey
 *   của riêng stage đó (kể cả follow — server tự lọc khi chấm hạng).
 * - stage identify: wrongTimes LUÔN = 0 kèm selfRating; server tự
 *   cộng 1 sai đã lọc khi 'dontknow' (đợt 2/023 đã khoá phía server).
 */

import { create } from 'zustand';
import {
  getToday as apiGetToday,
  getStats as apiGetStats,
  getProgress as apiGetProgress,
  getTags as apiGetTags,
  getVocabSettings as apiGetSettings,
  updateVocabSettings as apiUpdateSettings,
  createSession as apiCreateSession,
  getSession as apiGetSession,
  submitItemResult as apiSubmitItemResult,
  completeSession as apiCompleteSession,
  abandonSession as apiAbandonSession,
  VocabApiError,
  type SelfRating,
  type SessionSources,
  type SubmitResultResponse,
  type VocabSessionInfo,
  type VocabSessionItem,
  type VocabSessionPayload,
  type VocabSettings,
  type VocabStats,
  type VocabProgress,
  type VocabTag,
  type VocabToday,
} from '../services/vocab';

export interface StageFeedback {
  itemId: string;
  word: string;
  grade: number | null;
  gradeLabel: string | null;
  nextDueAt: string | null;
  /** Số sai ĐÃ LỌC của item do server trả về trong response result. */
  filteredWrong: number;
  mastered: boolean;
}

/** Item đang học: item 'in_progress' đầu tiên theo position, nếu không có thì item 'pending' đầu tiên. */
export function pickCurrentItem(items: VocabSessionItem[]): VocabSessionItem | null {
  const sorted = [...items].sort((a, b) => a.position - b.position);
  return (
    sorted.find((i) => i.status === 'in_progress') ??
    sorted.find((i) => i.status === 'pending') ??
    null
  );
}

export interface SessionSummary {
  totalItems: number;
  doneItems: number;
  newCount: number;
  reviewCount: number;
  lookupCount: number;
  /** Tổng số sai đã lọc của các item đã chốt (không tính vòng làm lại). */
  totalWrong: number;
  totalDurationMs: number;
  worstWord: { word: string; wrongTimes: number } | null;
}

/** Số liệu màn tổng kết phiên — suy thuần từ items, không cần API thêm. */
export function sessionSummary(items: VocabSessionItem[]): SessionSummary {
  const done = items.filter((i) => i.status === 'done' || i.status === 'skipped');
  let worst: { word: string; wrongTimes: number } | null = null;
  for (const i of done) {
    if (i.wrongTimes > 0 && (!worst || i.wrongTimes > worst.wrongTimes)) {
      worst = { word: i.word, wrongTimes: i.wrongTimes };
    }
  }
  return {
    totalItems: items.length,
    doneItems: done.length,
    newCount: items.filter((i) => i.kind === 'new').length,
    reviewCount: items.filter((i) => i.kind === 'review').length,
    lookupCount: items.filter((i) => i.kind === 'lookup').length,
    totalWrong: done.reduce((sum, i) => sum + i.wrongTimes, 0),
    totalDurationMs: items.reduce((sum, i) => sum + (i.durationMs ?? 0), 0),
    worstWord: worst,
  };
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof VocabApiError) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}

export type TagCatalogStatus = 'idle' | 'loading' | 'ready' | 'error';

interface VocabState {
  today: VocabToday | null;
  settings: VocabSettings | null;
  stats: VocabStats | null;
  progress: VocabProgress | null;
  /** Danh mục thẻ kỳ thi/học thuật (GET /tags) — nguồn nhãn duy nhất cho chip thẻ. */
  tagCatalog: VocabTag[] | null;
  tagCatalogStatus: TagCatalogStatus;
  /** Khoá thẻ người học đã chọn làm nguồn phiên mới (không persist). */
  selectedTags: string[];
  session: VocabSessionInfo | null;
  items: VocabSessionItem[];
  /** Số lần gõ sai của stage hiện tại do client đếm (chỉ stage gõ dùng). */
  stageWrong: number;
  stageStartedAt: number | null;
  /** Mốc gõ XONG stage gõ hiện tại (ADVANCE-PAUSE): finishStage
   *  đóng băng mốc này để durationMs không tính thời gian dừng
   *  chờ nhịp chuyển bước; null = stage chưa gõ xong. */
  stageEndedAt: number | null;
  feedback: StageFeedback | null;
  submitting: boolean;
  loading: boolean;
  error: string | null;

  loadToday: () => Promise<void>;
  loadStats: () => Promise<void>;
  loadProgress: () => Promise<void>;
  loadTags: () => Promise<void>;
  toggleTag: (key: string) => void;
  loadSettings: () => Promise<void>;
  updateSettings: (patch: Partial<VocabSettings>) => Promise<boolean>;
  startSession: (sources?: SessionSources) => Promise<VocabSessionPayload | null>;
  resumeSession: (sessionId: string) => Promise<VocabSessionPayload | null>;
  applySessionPayload: (payload: VocabSessionPayload) => void;
  noteWrongKey: () => void;
  finishStage: () => void;
  submitStage: (opts?: { selfRating?: SelfRating | null }) => Promise<SubmitResultResponse | null>;
  complete: () => Promise<boolean>;
  abandon: () => Promise<boolean>;
  dismissFeedback: () => void;
  resetSession: () => void;
}

const initialSessionState = {
  session: null as VocabSessionInfo | null,
  items: [] as VocabSessionItem[],
  stageWrong: 0,
  stageStartedAt: null as number | null,
  stageEndedAt: null as number | null,
  feedback: null as StageFeedback | null,
  submitting: false,
  error: null as string | null,
};

export const useVocabStore = create<VocabState>((set, get) => ({
  today: null,
  settings: null,
  stats: null,
  progress: null,
  tagCatalog: null,
  tagCatalogStatus: 'idle',
  selectedTags: [],
  loading: false,
  ...initialSessionState,

  loadToday: async () => {
    try {
      const today = await apiGetToday();
      set({ today });
    } catch (err) {
      set({ error: errorMessage(err, 'Không tải được trạng thái hôm nay') });
    }
  },

  loadStats: async () => {
    try {
      const stats = await apiGetStats();
      set({ stats });
    } catch {
      // Thống kê là khối phụ — lỗi thì ẩn khối, không chặn trang.
      set({ stats: null });
    }
  },

  loadProgress: async () => {
    try {
      const progress = await apiGetProgress();
      set({ progress });
    } catch {
      // Bản đồ tiến độ là khối phụ — lỗi thì ẩn khối, không chặn trang.
      set({ progress: null });
    }
  },

  loadTags: async () => {
    const { tagCatalogStatus } = get();
    if (tagCatalogStatus === 'loading' || tagCatalogStatus === 'ready') return;
    set({ tagCatalogStatus: 'loading' });
    try {
      const res = await apiGetTags();
      const tags = Array.isArray(res?.tags) ? res.tags : [];
      set({ tagCatalog: tags, tagCatalogStatus: 'ready' });
    } catch {
      // Lớp thẻ là trục phụ — lỗi thì các bề mặt ẩn khối/chip thẻ,
      // không chặn luồng học chính (cùng tiền lệ loadStats/loadProgress).
      set({ tagCatalog: null, tagCatalogStatus: 'error' });
    }
  },

  toggleTag: (key) => {
    set((s) => ({
      selectedTags: s.selectedTags.includes(key)
        ? s.selectedTags.filter((k) => k !== key)
        : [...s.selectedTags, key],
    }));
  },

  loadSettings: async () => {
    try {
      const settings = await apiGetSettings();
      set({ settings });
    } catch (err) {
      set({ error: errorMessage(err, 'Không tải được cấu hình học') });
    }
  },

  updateSettings: async (patch) => {
    try {
      const settings = await apiUpdateSettings(patch);
      set({ settings });
      return true;
    } catch (err) {
      set({ error: errorMessage(err, 'Không lưu được cấu hình học') });
      return false;
    }
  },

  applySessionPayload: (payload) => {
    set({
      session: payload.session,
      items: payload.items,
      stageWrong: 0,
      stageStartedAt: Date.now(),
      stageEndedAt: null,
      feedback: null,
      error: null,
    });
  },

  startSession: async (sources) => {
    set({ loading: true, error: null });
    try {
      const payload = await apiCreateSession(sources);
      get().applySessionPayload(payload);
      return payload;
    } catch (err) {
      set({ error: errorMessage(err, 'Không tạo được phiên học') });
      return null;
    } finally {
      set({ loading: false });
    }
  },

  resumeSession: async (sessionId) => {
    set({ loading: true, error: null });
    try {
      const payload = await apiGetSession(sessionId);
      get().applySessionPayload(payload);
      return payload;
    } catch (err) {
      set({ error: errorMessage(err, 'Không tải được phiên học') });
      return null;
    } finally {
      set({ loading: false });
    }
  },

  noteWrongKey: () => {
    // Stage đã gõ xong (đang dừng chờ nhịp chuyển) thì phím gõ
    // thêm không còn là lỗi của stage nữa — bỏ qua, không đếm.
    if (get().stageEndedAt != null) return;
    set((s) => ({ stageWrong: s.stageWrong + 1 }));
  },

  // Đóng băng mốc gõ xong của stage gõ hiện tại (ADVANCE-PAUSE):
  // StudySession gọi thay cho submitStage ngay khi engine báo
  // hoàn thành, rồi mới nộp kết quả sau nhịp dừng đã cấu hình.
  // Chỉ tác dụng khi: có item hiện tại, stage KHÔNG phải
  // identify (vốn nộp ngay bằng nút tự đánh giá), stage chưa
  // từng đóng băng, và không đang nộp dở. Idempotent theo thiết kế.
  finishStage: () => {
    const { items, stageEndedAt, submitting } = get();
    if (stageEndedAt != null || submitting) return;
    const item = pickCurrentItem(items);
    if (!item || item.stage === 'identify') return;
    set({ stageEndedAt: Date.now() });
  },

  submitStage: async (opts) => {
    const { session, items, stageWrong, stageStartedAt, stageEndedAt, submitting } = get();
    if (!session || submitting) return null;
    const item = pickCurrentItem(items);
    if (!item) return null;

    const stage = item.stage;
    // Hợp đồng identify: không đếm phím — wrongTimes luôn 0.
    const wrongTimes = stage === 'identify' ? 0 : stageWrong;
    // Kẹp tại trần 30 phút của server: thời lượng đo bằng đồng hồ treo
    // (mốc kết thúc trừ mốc bắt đầu stage) gồm cả lúc người học treo
    // phiên; không kẹp thì lượt nộp bị server từ chối oan. Server cũng
    // kẹp lại ở đầu vào — đây là lớp bảo vệ tại nguồn để số liệu cục
    // bộ khớp với số liệu đã lưu.
    // ADVANCE-PAUSE: mốc kết thúc là stageEndedAt (đóng băng lúc gõ
    // xong) khi có — thời gian dừng chờ nhịp chuyển bước (kể cả chờ
    // bấm tay bao lâu) KHÔNG tính vào thời lượng stage; chưa đóng
    // băng (đường nộp ngay/identify) thì tính tới hiện tại như cũ.
    const durationMs = stageStartedAt
      ? Math.min(1800000, Math.max(0, (stageEndedAt ?? Date.now()) - stageStartedAt))
      : 0;

    set({ submitting: true, error: null });
    try {
      const res = await apiSubmitItemResult(session.id, item.id, {
        stage,
        wrongTimes,
        durationMs,
        selfRating: opts?.selfRating ?? null,
      });

      // Cập nhật item theo response: stage trong response là stage KẾ
      // TIẾP khi chưa xong, giữ nguyên khi item đã done.
      set((s) => ({
        items: s.items.map((i) =>
          i.id === res.item.id
            ? {
                ...i,
                status: res.item.status as VocabSessionItem['status'],
                stage: res.item.stage,
                wrongTimes: res.item.wrongTimes,
                grade: res.item.grade ?? i.grade,
                durationMs: i.durationMs + durationMs,
              }
            : i
        ),
        session: s.session
          ? { ...s.session, currentPosition: res.session.currentPosition }
          : s.session,
      }));

      if (res.item.status === 'done' || res.item.status === 'skipped') {
        set({
          feedback: {
            itemId: res.item.id,
            word: res.item.word,
            grade: res.item.grade ?? null,
            gradeLabel: res.item.gradeLabel ?? null,
            nextDueAt: res.item.nextDueAt ?? null,
            filteredWrong: res.item.wrongTimes,
            mastered: res.item.mastered === true,
          },
        });
      }

      // Vòng làm lại vừa mở: đồng bộ lại toàn bộ items từ server để
      // nhận đúng cờ isRetry/stage của các item được mở lại.
      if (res.retryItems && res.retryItems.length > 0) {
        const fresh = await apiGetSession(session.id);
        set({
          session: fresh.session,
          items: fresh.items,
        });
      } else if (res.nextItemId === null) {
        // Hết sạch item và không còn vòng làm lại → chốt phiên.
        await get().complete();
      }

      set({ stageWrong: 0, stageStartedAt: Date.now(), stageEndedAt: null });
      return res;
    } catch (err) {
      set({ error: errorMessage(err, 'Không nộp được kết quả') });
      return null;
    } finally {
      set({ submitting: false });
    }
  },

  complete: async () => {
    const { session } = get();
    if (!session) return false;
    try {
      const payload = await apiCompleteSession(session.id);
      set({ session: payload.session, items: payload.items });
      return true;
    } catch (err) {
      set({ error: errorMessage(err, 'Không chốt được phiên học') });
      return false;
    }
  },

  abandon: async () => {
    const { session } = get();
    if (!session) return false;
    try {
      const payload = await apiAbandonSession(session.id);
      set({ session: payload.session, items: payload.items });
      return true;
    } catch (err) {
      set({ error: errorMessage(err, 'Không bỏ được phiên học') });
      return false;
    }
  },

  dismissFeedback: () => set({ feedback: null }),

  resetSession: () => set({ ...initialSessionState }),
}));
