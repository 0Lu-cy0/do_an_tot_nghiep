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
 *  - B2 (2026-10-27): tiến trình là HAI BẢN SONG SONG theo chế
 *    độ dấu câu — mọi đọc/hoà giải đều theo đúng mode đang mở;
 *    bản local của mode kia không bị gieo cũng không bị mất
 *    (đẩy về server dưới mode của chính nó).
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
 * Đọc tiến trình từ server — B2 (2026-10-27): hỏi ĐÚNG dòng của
 * mode đang mở (hai tiến trình song song theo chế độ dấu câu,
 * server keyed theo (profile, article, punctuation_mode)). Vắng
 * tham số phía server hiểu là false; phía client luôn gắn query
 * tường minh cho khớp hợp đồng. Trả null khi server khẳng định
 * chưa có tiến trình của mode đó (200 progress: null). NÉM lỗi
 * khi không hỏi được server (mạng/5xx/404 bài) — nơi gọi phải
 * phân biệt "chưa có" với "không biết" để không gieo/đẩy mù.
 */
export async function fetchServerProgress(
  articleId: string,
  punctuationMode: boolean = false
): Promise<ServerProgress | null> {
  const res = await fetch(
    `/api/practice/${encodeURIComponent(articleId)}/progress?punctuationMode=${punctuationMode ? 'true' : 'false'}`,
    {
      credentials: 'include',
    }
  );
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

/**
 * Xoá tiến trình phía server — nuốt lỗi. Có mode → chỉ xoá dòng
 * của mode đó; KHÔNG truyền mode → xoá CẢ HAI mode (ngữ nghĩa
 * "Học lại từ đầu" toàn bài, giữ cho các nơi gọi hiện tại).
 */
export async function deleteServerProgress(
  articleId: string,
  punctuationMode?: boolean
): Promise<void> {
  try {
    const query =
      punctuationMode === undefined
        ? ''
        : `?punctuationMode=${punctuationMode ? 'true' : 'false'}`;
    await fetch(`/api/practice/${encodeURIComponent(articleId)}/progress${query}`, {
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

/**
 * B10 (2026-10-27): "frontier đã gõ thật" — vị trí gõ đã vượt
 * khỏi điểm mở bài (0,0). Đây là định nghĩa DÙNG CHUNG cho cả ba
 * bề mặt phải khớp nhau: modal Học tiếp (PracticePage), nhãn thẻ
 * thư viện (ListPage/GuestLibraryPage) và tiến trình khôi phục.
 * Thời gian đã học (timeSpent) KHÔNG nằm trong định nghĩa này:
 * một buổi nghe-thuần 126 giây chưa gõ chữ nào vẫn là frontier
 * (0,0) — không sinh modal, không hiện "Đang học".
 */
export function hasTypedFrontier(p: {
  segmentIndex: number;
  wordIndex?: number | null;
}): boolean {
  return p.segmentIndex >= 1 || (p.wordIndex ?? 0) >= 1;
}

/**
 * Hoà giải theo mode (B2, 2026-10-27) — `server` LÀ dòng của
 * `currentMode` (nơi gọi đã fetch đúng mode), `local` là bản
 * localStorage duy nhất của thiết bị, có thể thuộc mode kia:
 *  - Bản local KHÁC mode: không bao giờ được gieo cho buổi này
 *    (engine sẽ vứt nó vì khác mode → vòng lặp cũ). Nó được trả
 *    về qua pushToServer để nơi gọi đẩy lên server DƯỚI MODE
 *    CỦA CHÍNH NÓ (localProgressToServer lấy punctuationMode
 *    từ bản ghi) — dữ liệu mode kia không mất khi localStorage
 *    bị gieo đè/xoá theo kết quả hoà giải của mode đang mở.
 *  - Bản local CÙNG mode: giữ nguyên toàn bộ luật cũ (so vị trí
 *    + thời gian với bản server của mode đang mở).
 *  - completed / pendingReset / pushCompletedOnly CHỈ xét trên
 *    dòng server của mode đang mở và bản local cùng mode; bản
 *    đẩy completed-only (khi pushCompletedOnly = true) mang
 *    punctuationMode = currentMode — nơi gọi đóng dấu đó khi
 *    dựng body PUT.
 */
export function reconcileProgress(
  local: Progress | null,
  localCompleted: boolean,
  server: ServerProgress | null,
  currentMode: boolean = false
): ReconcileResult {
  const base: ReconcileResult = {
    effective: null,
    pushToServer: null,
    pushReset: false,
    completed: false,
    pendingReset: false,
    pushCompletedOnly: false,
  };

  const localMode = local ? (local.punctuationMode ?? false) : null;
  const sameModeLocal = local && localMode === currentMode ? local : null;
  const foreignLocal = local && localMode !== currentMode ? local : null;
  // Kênh bảo toàn bản mode kia: mọi kết quả dưới đây, hễ chưa có
  // lượt đẩy nào khác chiếm pushToServer, đều kèm bản foreign để
  // nơi gọi đẩy nó về đúng nhà (mode của chính nó) trên server.
  const preserveForeign: Pick<ReconcileResult, 'pushToServer'> = {
    pushToServer: foreignLocal,
  };

  // Nhánh server (của mode đang mở) đã hoàn thành: mốc completed
  // là sự thật mạnh nhất — trừ khi có bằng chứng phiên học lại
  // MỚI hơn đang dở CỦA CÙNG MODE. Bản mode kia mới hơn mốc này
  // không nói lên điều gì về mode đang mở.
  if (server?.completedAt) {
    const completedAtMs = Date.parse(server.completedAt);
    const localIsNewerRestudy =
      !!sameModeLocal &&
      !localCompleted &&
      Date.parse(sameModeLocal.savedAt) > completedAtMs;
    if (localIsNewerRestudy && sameModeLocal) {
      return {
        ...base,
        effective: sameModeLocal,
        pushToServer: sameModeLocal,
        pushReset: true,
      };
    }
    return { ...base, ...preserveForeign, completed: true, pendingReset: true };
  }

  // Server chưa hoàn thành (hoặc không có bản ghi server của
  // mode đang mở).
  if (server && sameModeLocal) {
    const posCmp = comparePosition(sameModeLocal, server);
    const localWins =
      posCmp > 0 ||
      (posCmp === 0 && Date.parse(sameModeLocal.savedAt) > Date.parse(server.updatedAt));
    if (localWins) {
      return { ...base, effective: sameModeLocal, pushToServer: sameModeLocal };
    }
    return { ...base, effective: serverProgressToLocal(server) };
  }

  if (server) {
    // Chỉ có server của mode đang mở (+ có thể bản local mode
    // kia cần bảo toàn): gieo từ server, đẩy bảo toàn nếu có.
    return { ...base, ...preserveForeign, effective: serverProgressToLocal(server) };
  }

  if (sameModeLocal) {
    return { ...base, effective: sameModeLocal, pushToServer: sameModeLocal };
  }

  if (foreignLocal) {
    // Chỉ có bản của mode kia: buổi này bắt đầu sạch (không
    // gieo), bản kia được đẩy về server dưới mode của nó.
    return { ...base, pushToServer: foreignLocal };
  }

  if (localCompleted) {
    // Bài học xong trên thiết bị này trước khi tiến trình lên
    // server tồn tại — báo completed và nhờ nơi gọi đẩy một bản
    // ghi completed lên để thiết bị khác cũng thấy "Đã xong".
    // Bản completed-only đó mang punctuationMode = currentMode
    // (nơi gọi đóng dấu khi dựng body).
    return { ...base, completed: true, pushCompletedOnly: true };
  }

  return base;
}
