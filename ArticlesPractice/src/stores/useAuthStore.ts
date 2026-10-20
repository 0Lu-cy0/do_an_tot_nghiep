/**
 * Auth Store — Zustand store for authentication state
 * Spec: P20, FR-03
 *
 * Manages: account info, isAuthenticated flag, session check on mount
 * Guest mode: if /me returns 401, user is in Guest mode (no error shown)
 */

import { create } from 'zustand';

export interface Account {
  id: string;
  email: string;
  displayName: string;
  avatar?: string;
}

interface AuthState {
  account: Account | null;
  isAuthenticated: boolean;
  isLoading: boolean;

  checkSession: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  register: (email: string, password: string, displayName: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  forgotPassword: (email: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  resetPassword: (token: string, newPassword: string) => Promise<{ ok: boolean; error?: string }>;
}

/**
 * Ánh xạ mã lỗi của server (server/src/routes/auth.route.ts) sang thông điệp
 * tiếng Việt hiển thị cho người dùng, thay vì hiển thị message thô.
 * - Các mã có thông điệp cố định: dùng bản map dưới đây.
 * - VALIDATION_ERROR / WEAK_PASSWORD: message của server là chi tiết kiểm tra
 *   đầu vào đã được Việt hoá ở server/src/auth/validators.ts (ví dụ phân biệt
 *   "Email không đúng định dạng" với "Mật khẩu phải có ít nhất 8 ký tự"),
 *   nên giữ lại để không mất thông tin; chỉ thay từ "Token" nếu còn sót.
 * - error dạng chuỗi (endpoint khác) hoặc mã lạ: dùng câu dự phòng tiếng Việt.
 */
const AUTH_ERROR_MESSAGES: Record<string, string> = {
  EMAIL_ALREADY_EXISTS: 'Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng email khác.',
  INVALID_OR_EXPIRED_TOKEN: 'Mã đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới.',
  RATE_LIMITED: 'Bạn đã thử quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.',
  INTERNAL_ERROR: 'Đã xảy ra lỗi ở máy chủ. Vui lòng thử lại sau.',
  UNAUTHENTICATED: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
};

const CONNECTION_ERROR = 'Lỗi kết nối máy chủ. Vui lòng thử lại.';

function authErrorMessage(
  data: unknown,
  fallback: string,
  overrides?: Record<string, string>,
): string {
  const error = (data as { error?: unknown } | null)?.error;
  if (!error || typeof error !== 'object') return fallback;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code !== 'string') return fallback;
  if (overrides?.[code]) return overrides[code];
  if (code === 'VALIDATION_ERROR' || code === 'WEAK_PASSWORD') {
    return typeof message === 'string' && message
      ? message.replace(/Token/g, 'Mã đặt lại mật khẩu')
      : fallback;
  }
  return AUTH_ERROR_MESSAGES[code] || fallback;
}

async function apiPost(path: string, body?: Record<string, unknown>): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: body ? JSON.stringify(body) : undefined,
  });
}

export const useAuthStore = create<AuthState>((set) => ({
  account: null,
  isAuthenticated: false,
  isLoading: true,

  checkSession: async () => {
    set({ isLoading: true });
    try {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        set({
          account: {
            id: data.id,
            email: data.email,
            displayName: data.displayName,
            avatar: data.avatar,
          },
          isAuthenticated: true,
          isLoading: false,
        });
      } else {
        // 401 = Guest mode — this is normal, not an error (AC-04)
        set({ account: null, isAuthenticated: false, isLoading: false });
      }
    } catch {
      set({ account: null, isAuthenticated: false, isLoading: false });
    }
  },

  login: async (email, password) => {
    try {
      const res = await apiPost('/api/auth/login', { email, password });
      const data = await res.json();
      if (res.ok) {
        set({
          account: { id: data.id, email: data.email, displayName: data.displayName },
          isAuthenticated: true,
        });
        return { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Đăng nhập thất bại', { INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng. Vui lòng kiểm tra lại.' }) };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  register: async (email, password, displayName) => {
    try {
      const res = await apiPost('/api/auth/register', { email, password, displayName });
      const data = await res.json();
      if (res.ok) {
        set({
          account: { id: data.id, email: data.email, displayName: data.displayName },
          isAuthenticated: true,
        });
        return { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Đăng ký thất bại') };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  logout: async () => {
    try {
      await apiPost('/api/auth/logout');
    } catch {
      // Clear state regardless
    }
    set({ account: null, isAuthenticated: false });
  },

  changePassword: async (currentPassword, newPassword) => {
    try {
      const res = await apiPost('/api/auth/change-password', { currentPassword, newPassword });
      const data = await res.json();
      if (res.ok) {
        return { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Đổi mật khẩu thất bại', { INVALID_CREDENTIALS: 'Mật khẩu hiện tại không đúng.' }) };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  forgotPassword: async (email) => {
    try {
      const res = await apiPost('/api/auth/forgot-password', { email });
      const data = await res.json();
      if (res.ok) {
        return { ok: true, message: data.message };
      }
      return { ok: false, error: authErrorMessage(data, 'Yêu cầu thất bại') };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  resetPassword: async (token, newPassword) => {
    try {
      const res = await apiPost('/api/auth/reset-password', { token, newPassword });
      const data = await res.json();
      if (res.ok) {
        return { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Đặt lại mật khẩu thất bại') };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },
}));
