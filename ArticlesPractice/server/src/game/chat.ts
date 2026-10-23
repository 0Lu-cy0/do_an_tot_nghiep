/**
 * Chat handler for Word Chain game-server
 * Manages global and room chat channels
 * Spec: FR-12, SR-03
 */

// Banned keywords (same as backend, duplicated for game-server isolation)
const BANNED_KEYWORDS = [
  'đụ', 'địt', 'lồn', 'buồi', 'cặc', 'đéo', 'đm', 'vcl', 'vl', 'clm',
  'dmm', 'cc', 'dkm', 'dcm', 'wtf', 'stfu', 'damn',
  'fuck', 'shit', 'bitch', 'asshole', 'dick', 'cunt', 'nigger', 'faggot',
  'http://', 'https://', 'www.',
];

/**
 * Filter a chat message
 */
export function filterChatMessage(message: string): string | null {
  if (typeof message !== 'string') return null;

  let filtered = message.trim();
  if (filtered.length === 0) return null;
  if (filtered.length > 200) filtered = filtered.substring(0, 200);

  const lower = filtered.toLowerCase();
  for (const keyword of BANNED_KEYWORDS) {
    if (lower.includes(keyword)) {
      const regex = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      filtered = filtered.replace(regex, '*'.repeat(keyword.length));
    }
  }

  return filtered.trim() || null;
}

/**
 * Validate display name for chat
 */
export function validateChatName(name: string): boolean {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 20) return false;

  const lower = trimmed.toLowerCase();
  for (const keyword of BANNED_KEYWORDS) {
    if (lower.includes(keyword)) return false;
  }

  // Block impersonation
  if (/admin|mod(erator)?|staff|system|bot$/i.test(trimmed)) return false;

  return true;
}

// ─── T-4: Giới hạn tần suất gửi chat theo user ──────────────
// Trước đây handler 'chat:send' không có bộ đếm nào: một client có thể
// gửi liên tục, cuốn trôi khung chat chung (FE chỉ giữ 100 tin gần
// nhất) và ngập chat trong trận. Giới hạn trượt (sliding window):
// tối đa CHAT_RATE_MAX tin trong CHAT_RATE_WINDOW_MS cho mỗi userId —
// đủ rộng cho trò chuyện thường (gõ tay không chạm được ngưỡng này),
// nhưng chặn đứng flood/script.
//
// checkChatRateLimit trả về một trong ba kết cục:
// - 'ok': được gửi, đã ghi nhận mốc thời gian này.
// - 'limited-notify': bị chặn VÀ nên báo lỗi nhẹ cho người gửi — chỉ
//   trả kết cục này tối đa 1 lần mỗi cửa sổ cho mỗi user, để một
//   client đang flood không bị (và không gây) bão sự kiện lỗi ngược.
// - 'limited-silent': bị chặn, bỏ qua lặng.

export const CHAT_RATE_MAX = 5;
export const CHAT_RATE_WINDOW_MS = 5_000;

export type ChatRateResult = 'ok' | 'limited-notify' | 'limited-silent';

interface ChatRateState {
  stamps: number[];
  lastNotifyAt: number;
}

const chatRateByUser = new Map<string, ChatRateState>();

export function checkChatRateLimit(userId: string, now: number = Date.now()): ChatRateResult {
  let state = chatRateByUser.get(userId);
  if (!state) {
    state = { stamps: [], lastNotifyAt: 0 };
    chatRateByUser.set(userId, state);
  }

  const cutoff = now - CHAT_RATE_WINDOW_MS;
  state.stamps = state.stamps.filter(t => t > cutoff);

  if (state.stamps.length >= CHAT_RATE_MAX) {
    if (now - state.lastNotifyAt >= CHAT_RATE_WINDOW_MS) {
      state.lastNotifyAt = now;
      return 'limited-notify';
    }
    return 'limited-silent';
  }

  state.stamps.push(now);
  return 'ok';
}

/** Xoá trạng thái giới hạn (phục vụ test; runtime không cần gọi). */
export function resetChatRateLimit(userId?: string): void {
  if (userId) chatRateByUser.delete(userId);
  else chatRateByUser.clear();
}
