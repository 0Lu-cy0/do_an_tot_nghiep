/**
 * Auth Store — Zustand store for authentication state
 * Spec: P20, FR-03
 *
 * Manages: account info, isAuthenticated flag, session check on mount
 * Guest mode: if /me returns 401, user is in Guest mode (no error shown)
 *
 * Session hint: login/register success writes a localStorage hint so
 * checkSession only probes GET /api/auth/me when an account session is
 * plausible. Pure guests skip the probe entirely (no stray 401 in the
 * console); a stale hint is removed when /me rejects it.
 */

import { create } from 'zustand';

/** localStorage key marking "this browser likely holds an account session". */
export const ACCOUNT_SESSION_HINT_KEY = 'app:accountSessionHint';

function hasSessionHint(): boolean {
  try {
    return localStorage.getItem(ACCOUNT_SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function setSessionHint(): void {
  try {
    localStorage.setItem(ACCOUNT_SESSION_HINT_KEY, '1');
  } catch {
    // Storage unavailable (private mode, quota) — the probe just stays off
    // until the next successful login/register on a writable storage.
  }
}

function clearSessionHint(): void {
  try {
    localStorage.removeItem(ACCOUNT_SESSION_HINT_KEY);
  } catch {
    // Nothing to clean up if storage is unavailable.
  }
}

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
  register: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  loginWithGoogle: (idToken: string) => Promise<{ ok: boolean; error?: string }>;
  updateProfile: (patch: { displayName?: string; avatar?: string }) => Promise<{ ok: boolean; error?: string }>;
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

async function apiPatch(path: string, body?: Record<string, unknown>): Promise<Response> {
  return fetch(path, {
    method: 'PATCH',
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
    // No session hint → this browser has no plausible account session:
    // skip the /me probe entirely so guests don't get a stray 401 in the
    // console. Trade-off: users logged in before the hint existed have no
    // hint and must log in once more to recreate it.
    if (!hasSessionHint()) {
      set({ account: null, isAuthenticated: false, isLoading: false });
      return;
    }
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
        // 401 = session is gone — drop the stale hint so later loads take
        // the silent guest path again (AC-04: guest mode is not an error).
        clearSessionHint();
        set({ account: null, isAuthenticated: false, isLoading: false });
      }
    } catch {
      // Network failure says nothing about the session — keep the hint so
      // the next load retries the probe.
      set({ account: null, isAuthenticated: false, isLoading: false });
    }
  },

  login: async (email, password) => {
    try {
      const res = await apiPost('/api/auth/login', { email, password });
      const data = await res.json();
      if (res.ok) {
        setSessionHint();
        set({
          account: { id: data.id, email: data.email, displayName: data.displayName, avatar: data.avatar },
          isAuthenticated: true,
        });
        return { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Đăng nhập thất bại', { INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng. Vui lòng kiểm tra lại.' }) };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  // Đợt GOOGLE-AUTH / tên ngẫu nhiên 2026-10-27 (GOOGLE-AUTH-DESIGN mục 1):
  // client KHÔNG gửi tên nữa — server tự cấp tên hiển thị ngẫu nhiên cho
  // mọi tài khoản mới; đổi tên vẫn ở trang Cài đặt.
  register: async (email, password) => {
    try {
      const res = await apiPost('/api/auth/register', { email, password });
      const data = await res.json();
      if (res.ok) {
        setSessionHint();
        set({
          account: { id: data.id, email: data.email, displayName: data.displayName, avatar: data.avatar },
          isAuthenticated: true,
        });
        return { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Đăng ký thất bại') };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  // Đợt GOOGLE-AUTH 2026-10-27 (GOOGLE-AUTH-DESIGN mục 2): đăng nhập bằng
  // Google Identity Services — FE chỉ gửi idToken, server xác thực và cấp
  // phiên như /login (kèm gộp dữ liệu khách phía server). Xử lý thành
  // công GIỐNG HỆT login: setSessionHint + set account + isAuthenticated.
  loginWithGoogle: async (idToken) => {
    try {
      const res = await apiPost('/api/auth/google', { idToken });
      const data = await res.json();
      if (res.ok) {
        setSessionHint();
        set({
          account: { id: data.id, email: data.email, displayName: data.displayName, avatar: data.avatar },
          isAuthenticated: true,
        });
        return { ok: true };
      }
      return {
        ok: false,
        error: authErrorMessage(data, 'Đăng nhập bằng Google thất bại', {
          INVALID_GOOGLE_TOKEN: 'Phiên đăng nhập Google không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.',
          GOOGLE_AUTH_NOT_CONFIGURED: 'Đăng nhập bằng Google chưa được bật trên hệ thống này.',
        }),
      };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  updateProfile: async (patch) => {
    try {
      const res = await apiPatch('/api/auth/me', patch);
      const data = await res.json();
      if (res.ok) {
        set({
          account: {
            id: data.id,
            email: data.email,
            displayName: data.displayName,
            avatar: data.avatar,
          },
          isAuthenticated: true,
        });
        return { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Cập nhật thông tin thất bại') };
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
    clearSessionHint();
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
