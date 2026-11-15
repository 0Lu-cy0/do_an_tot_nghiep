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
  /**
   * XÁC THỰC EMAIL + AUTH-01 (15/11): trạng thái xác thực email do
   * server báo qua /me và các response đăng nhập/đăng ký
   * (emailVerified suy từ accounts.email_verified_at, migration
   * 049). false = chưa xác thực → banner nhắc hiện + cổng liên kết
   * Google chặn; undefined ở các object tài khoản do test/mock dựng
   * tay được hiểu là "không rõ" và banner KHÔNG hiện (chỉ hiện khi
   * === false tường minh).
   */
  emailVerified?: boolean;
}

interface AuthState {
  account: Account | null;
  isAuthenticated: boolean;
  isLoading: boolean;

  checkSession: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  register: (email: string, password: string) => Promise<{ ok: boolean; error?: string; emailVerificationRequired?: boolean }>;
  verifyEmail: (code: string) => Promise<{ ok: boolean; error?: string }>;
  resendVerification: () => Promise<{ ok: boolean; error?: string; retryAfterSeconds?: number }>;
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
  // XÁC THỰC EMAIL + AUTH-01 (15/11): các mã của luồng mã 6 số —
  // câu chữ khớp hướng dẫn phía server (auth.route.ts) để hai phía
  // không lệch nhau khi một phía đổi trước.
  CODE_INVALID: 'Mã xác thực không đúng. Vui lòng kiểm tra lại và nhập lại.',
  CODE_EXPIRED: 'Mã xác thực đã hết hạn (mã chỉ có hiệu lực 10 phút). Vui lòng yêu cầu mã mới.',
  CODE_TOO_MANY_ATTEMPTS: 'Mã xác thực đã bị vô hiệu do nhập sai quá 5 lần. Vui lòng yêu cầu mã mới.',
  CODE_NOT_FOUND: 'Chưa có mã xác thực đang hiệu lực. Vui lòng yêu cầu gửi mã.',
  ALREADY_VERIFIED: 'Email này đã được xác thực rồi.',
  RESEND_COOLDOWN: 'Bạn vừa yêu cầu mã cách đây chưa lâu. Vui lòng đợi một chút rồi gửi lại.',
  RESEND_DAILY_LIMIT: 'Bạn đã yêu cầu gửi mã quá 5 lần trong hôm nay. Vui lòng thử lại vào ngày mai.',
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
  // XÁC THỰC EMAIL + AUTH-01 (15/11): mã GOOGLE_LINK_REQUIRES_PASSWORD
  // mang thông điệp hướng dẫn RIÊNG theo tình huống (đăng nhập bằng
  // mật khẩu / xác thực trong Cài đặt / Quên mật khẩu) do server soạn
  // — hiện NGUYÊN VĂN thông điệp server, không thay bằng câu cố định
  // và không nuốt thành lỗi Google chung chung.
  if (code === 'GOOGLE_LINK_REQUIRES_PASSWORD' && typeof message === 'string' && message) {
    return message;
  }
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
            // Chỉ false khi server nói rõ false — response thiếu
            // trường (server cũ trong khoảnh khắc lệch phiên bản)
            // không được làm banner nhắc bật oan cho mọi người.
            emailVerified: data.emailVerified !== false,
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
          account: {
            id: data.id,
            email: data.email,
            displayName: data.displayName,
            avatar: data.avatar,
            emailVerified: data.emailVerified !== false,
          },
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
          account: {
            id: data.id,
            email: data.email,
            displayName: data.displayName,
            avatar: data.avatar,
            emailVerified: data.emailVerified !== false,
          },
          isAuthenticated: true,
        });
        // XÁC THỰC EMAIL + AUTH-01 (15/11): cờ emailVerificationRequired
        // chỉ xuất hiện trong kết quả khi server yêu cầu — RegisterPage
        // dựa vào đây để chuyển sang bước nhập mã thay vì vào thẳng app.
        // (Giữ kết quả đúng { ok: true } khi không cần xác thực — hợp
        // đồng cũ của action này.)
        return data.emailVerificationRequired === true
          ? { ok: true, emailVerificationRequired: true }
          : { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Đăng ký thất bại') };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  // XÁC THỰC EMAIL + AUTH-01 (15/11): nộp mã 6 số của tài khoản đang
  // đăng nhập. Thành công → cập nhật NGAY account.emailVerified để
  // banner nhắc tắt và khối Cài đặt đổi trạng thái không cần tải lại.
  verifyEmail: async (code) => {
    try {
      const res = await apiPost('/api/auth/verify-email', { code });
      const data = await res.json();
      if (res.ok) {
        set((state) => ({
          account: state.account ? { ...state.account, emailVerified: true } : state.account,
        }));
        return { ok: true };
      }
      return { ok: false, error: authErrorMessage(data, 'Xác thực email thất bại') };
    } catch {
      return { ok: false, error: CONNECTION_ERROR };
    }
  },

  // XÁC THỰC EMAIL + AUTH-01 (15/11): yêu cầu cấp + gửi mã mới.
  // 429 RESEND_COOLDOWN mang retryAfterSeconds — trả nguyên lên để
  // form đồng bộ đồng hồ đếm ngược theo server thay vì đoán 60 giây.
  resendVerification: async () => {
    try {
      const res = await apiPost('/api/auth/resend-verification');
      const data = await res.json().catch(() => null);
      if (res.ok) {
        return { ok: true };
      }
      const error = (data as { error?: { code?: unknown; retryAfterSeconds?: unknown } } | null)?.error;
      if (error?.code === 'RESEND_COOLDOWN' && typeof error.retryAfterSeconds === 'number') {
        return {
          ok: false,
          error: authErrorMessage(data, 'Gửi lại mã thất bại'),
          retryAfterSeconds: error.retryAfterSeconds,
        };
      }
      return { ok: false, error: authErrorMessage(data, 'Gửi lại mã thất bại') };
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
          account: {
            id: data.id,
            email: data.email,
            displayName: data.displayName,
            avatar: data.avatar,
            emailVerified: data.emailVerified !== false,
          },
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
            emailVerified: data.emailVerified !== false,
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
