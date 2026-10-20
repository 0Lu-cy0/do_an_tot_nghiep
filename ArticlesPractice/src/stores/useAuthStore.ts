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
      return { ok: false, error: data.error?.message || 'Đăng nhập thất bại' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối server' };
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
      return { ok: false, error: data.error?.message || 'Đăng ký thất bại' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối server' };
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
      return { ok: false, error: data.error?.message || 'Đổi mật khẩu thất bại' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối server' };
    }
  },

  forgotPassword: async (email) => {
    try {
      const res = await apiPost('/api/auth/forgot-password', { email });
      const data = await res.json();
      if (res.ok) {
        return { ok: true, message: data.message };
      }
      return { ok: false, error: data.error?.message || 'Yêu cầu thất bại' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối server' };
    }
  },

  resetPassword: async (token, newPassword) => {
    try {
      const res = await apiPost('/api/auth/reset-password', { token, newPassword });
      const data = await res.json();
      if (res.ok) {
        return { ok: true };
      }
      return { ok: false, error: data.error?.message || 'Đặt lại mật khẩu thất bại' };
    } catch {
      return { ok: false, error: 'Lỗi kết nối server' };
    }
  },
}));
