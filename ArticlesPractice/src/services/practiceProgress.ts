/**
 * Tiến trình học theo tài khoản (migration 032, đợt 2026-10-26).
 *
 * Nguồn sự thật cho tiến trình là SERVER (bảng article_progress,
 * keyed theo tài khoản) — localStorage chỉ còn là bộ đệm làm việc
 * của engine trên từng thiết bị. Module này giữ:
 *  - Các lời gọi API đọc/ghi/xoá tiến trình (nuốt lỗi mạng: đồng
 *    bộ tiến trình KHÔNG bao giờ được làm hỏng buổi học).
 *  - Hàm hoà giải reconcileProgress: khi mở bài, quyết định bản
 *    server hay bản local là "sự thật hiệu lực" để gieo vào
 *    localStorage cho engine khôi phục, và có cần đẩy bản local
 *    lên server (di trú một lần) hay không.
 */
import type { Progress } from '../types';

/** Hình dạng tiến trình phía server (khớp services/articleProgress.ts). */
export interface ServerProgress {
  segmentIndex: number;
  wordIndex: number;
  punctuationMode: boolean;
  correct: number;
  wrong: number;
  wrongWords: string[];
  timeSpentSeconds: number;
  completedAt: string | null;
  updatedAt: string;
}

export interface ServerProgressBody {
  segmentIndex: number;
  wordIndex: number;
  punctuationMode: boolean;
  correct: number;
  wrong: number;
  wrongWords: string[];
  timeSpentSeconds: number;
  completed?: boolean;
  reset?: boolean;
}

export function serverProgressToLocal(sp: ServerProgress): Progress {
  return {
    segmentIndex: sp.segmentIndex,
    wordIndex: sp.wordIndex,
    charIndex: 0,
    punctuationMode: sp.punctuationMode,
    stats: {
      correct: sp.correct,
      wrong: sp.wrong,
      wrongWordsSet: [...sp.wrongWords],
    },
    timeSpent: sp.timeSpentSeconds,
    savedAt: sp.updatedAt,
  };
}

export function localProgressToServer(
  p: Progress,
  opts?: { completed?: boolean; reset?: boolean }
): ServerProgressBody {
  return {
    segmentIndex: p.segmentIndex,
    wordIndex: p.wordIndex,
    punctuationMode: p.punctuationMode ?? false,
    correct: p.stats?.correct ?? 0,
    wrong: p.stats?.wrong ?? 0,
    wrongWords: [...(p.stats?.wrongWordsSet ?? [])],
    timeSpentSeconds: p.timeSpent ?? 0,
    ...(opts?.completed ? { completed: true } : {}),
    ...(opts?.reset ? { reset: true } : {}),
  };
}

/**
 * Đọc tiến trình từ server. Trả null khi server khẳng định chưa
 * có tiến trình (200 progress: null). NÉM lỗi khi không hỏi được
 * server (mạng/5xx/404 bài) — nơi gọi phải phân biệt "chưa có"
 * với "không biết" để không gieo/đẩy mù.
 */
export async function fetchServerProgress(articleId: string): Promise<ServerProgress | null> {
  const res = await fetch(`/api/practice/${encodeURIComponent(articleId)}/progress`, {
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error(`Không đọc được tiến trình từ máy chủ (${res.status})`);
  }
  const data = (await res.json()) as { progress: ServerProgress | null };
  return data.progress ?? null;
}

/** Ghi tiến trình lên server — fire-and-forget, nuốt mọi lỗi. */
export async function putServerProgress(
  articleId: string,
  body: ServerProgressBody,
  opts?: { keepalive?: boolean }
): Promise<void> {
  try {
    await fetch(`/api/practice/${encodeURIComponent(articleId)}/progress`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...(opts?.keepalive ? { keepalive: true } : {}),
    });
  } catch {
    // Đồng bộ tiến trình là phụ trợ — mất một lượt không được
    // ảnh hưởng buổi học; lượt lưu sau sẽ bắt kịp.
  }
}

/** Xoá tiến trình phía server (Học lại từ đầu) — nuốt lỗi. */
export async function deleteServerProgress(articleId: string): Promise<void> {
  try {
    await fetch(`/api/practice/${encodeURIComponent(articleId)}/progress`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Xem putServerProgress.
  }
}

// ─── Hoà giải server ↔ local ───────────────────────────────────

export interface ReconcileResult {
  /** Tiến trình hiệu lực để gieo vào localStorage (null = không có tiến trình dở). */
  effective: Progress | null;
  /** Bản local cần đẩy lên server để server bắt kịp (di trú/bản thắng là local). */
  pushToServer: Progress | null;
  /** Lượt đẩy đi kèm phải mang reset:true (gỡ completed phía server). */
  pushReset: boolean;
  /** Bài được coi là đã hoàn thành (theo server hoặc dấu local). */
  completed: boolean;
  /**
   * Server đang giữ completed nhưng phiên này sẽ học lại từ đầu:
   * lượt lưu ĐẦU TIÊN của phiên phải kèm reset:true để gỡ
   * completed phía server (nếu không, quy tắc đơn điệu sẽ nuốt
   * mất tiến trình phiên mới).
   */
  pendingReset: boolean;
  /** Chỉ có dấu completed local, server chưa biết → cần đẩy một bản ghi completed lên server. */
  pushCompletedOnly: boolean;
}

function comparePosition(
  a: { segmentIndex: number; wordIndex: number },
  b: { segmentIndex: number; wordIndex: number }
): number {
  if (a.segmentIndex !== b.segmentIndex) return a.segmentIndex - b.segmentIndex;
  return a.wordIndex - b.wordIndex;
}

export function reconcileProgress(
  local: Progress | null,
  localCompleted: boolean,
  server: ServerProgress | null
): ReconcileResult {
  const base: ReconcileResult = {
    effective: null,
    pushToServer: null,
    pushReset: false,
    completed: false,
    pendingReset: false,
    pushCompletedOnly: false,
  };

  // Nhánh server đã hoàn thành: mốc completed là sự thật mạnh
  // nhất — trừ khi có bằng chứng phiên học lại MỚI hơn đang dở.
  if (server?.completedAt) {
    const completedAtMs = Date.parse(server.completedAt);
    const localIsNewerRestudy =
      !!local && !localCompleted && Date.parse(local.savedAt) > completedAtMs;
    if (localIsNewerRestudy && local) {
      return {
        ...base,
        effective: local,
        pushToServer: local,
        pushReset: true,
      };
    }
    return { ...base, completed: true, pendingReset: true };
  }

  // Server chưa hoàn thành (hoặc không có bản ghi server).
  if (server && local) {
    const posCmp = comparePosition(local, server);
    const localWins =
      posCmp > 0 ||
      (posCmp === 0 && Date.parse(local.savedAt) > Date.parse(server.updatedAt));
    if (localWins) {
      return { ...base, effective: local, pushToServer: local };
    }
    return { ...base, effective: serverProgressToLocal(server) };
  }

  if (server) {
    return { ...base, effective: serverProgressToLocal(server) };
  }

  if (local) {
    return { ...base, effective: local, pushToServer: local };
  }

  if (localCompleted) {
    // Bài học xong trên thiết bị này trước khi tiến trình lên
    // server tồn tại — báo completed và nhờ nơi gọi đẩy một bản
    // ghi completed lên để thiết bị khác cũng thấy "Đã xong".
    return { ...base, completed: true, pushCompletedOnly: true };
  }

  return base;
}
