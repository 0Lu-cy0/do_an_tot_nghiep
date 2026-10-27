/**
 * googleIdentity — Nạp lười Google Identity Services (GIS) cho nút
 * "Tiếp tục với Google" (đợt GOOGLE-AUTH 2026-10-27, GOOGLE-AUTH-DESIGN mục 2).
 *
 * - Client ID đọc từ import.meta.env.VITE_GOOGLE_CLIENT_ID (build-time).
 *   Chưa cấu hình → getGoogleClientId() trả undefined và UI ẩn nút hoàn
 *   toàn (fail-soft: không hiện gì, không lỗi).
 * - Script https://accounts.google.com/gsi/client chỉ được nạp ĐÚNG MỘT
 *   LẦN (singleton promise); lỗi nạp/timeout → null, không throw, để
 *   trang auth vẫn dùng được bằng email/mật khẩu.
 * - Kiểu cho window.google.accounts.id được khai tối thiểu tại đây —
 *   không cài thêm @types/google.accounts.
 */

export interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
  clientId?: string;
}

export interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
}

export interface GoogleButtonConfiguration {
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  logo_alignment?: 'left' | 'center';
  locale?: string;
  width?: number;
  [key: string]: unknown;
}

export interface GoogleAccountsId {
  initialize: (config: GoogleIdConfiguration) => void;
  renderButton: (parent: HTMLElement, options: GoogleButtonConfiguration) => void;
  cancel?: () => void;
  prompt?: (momentListener?: unknown) => void;
  disableAutoSelect?: () => void;
  revoke?: (hint: string, done?: () => void) => void;
}

interface GoogleNamespace {
  accounts: {
    id: GoogleAccountsId;
  };
}

declare global {
  interface Window {
    google?: GoogleNamespace;
  }
}

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GIS_LOAD_TIMEOUT_MS = 10_000;

export function getGoogleClientId(): string | undefined {
  const raw = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed ? trimmed : undefined;
}

function existingAccountsId(): GoogleAccountsId | null {
  if (typeof window === 'undefined') return null;
  return window.google?.accounts?.id ?? null;
}

let loadPromise: Promise<GoogleAccountsId | null> | null = null;

/**
 * Nạp GIS và trả về window.google.accounts.id; null khi nạp lỗi/timeout
 * hoặc môi trường không có document (fail-soft, không bao giờ throw).
 */
export function loadGoogleIdentity(): Promise<GoogleAccountsId | null> {
  const existing = existingAccountsId();
  if (existing) return Promise.resolve(existing);
  if (loadPromise) return loadPromise;

  loadPromise = new Promise<GoogleAccountsId | null>((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }

    let settled = false;
    const finish = (value: GoogleAccountsId | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      // Cho phép thử lại ở lần gọi sau nếu lần này thất bại.
      if (!value) loadPromise = null;
      resolve(value);
    };

    const timer = window.setTimeout(() => finish(null), GIS_LOAD_TIMEOUT_MS);

    // Script đã có sẵn trong trang (ví dụ do lần render trước chèn) thì
    // dùng lại thay vì chèn trùng.
    const prior = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`,
    );
    if (prior) {
      prior.addEventListener('load', () => finish(existingAccountsId()));
      prior.addEventListener('error', () => finish(null));
      // Nếu script đã tải xong từ trước, sự kiện load sẽ không bắn lại.
      if (existingAccountsId()) finish(existingAccountsId());
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => finish(existingAccountsId());
    script.onerror = () => finish(null);
    document.head.appendChild(script);
  });

  return loadPromise;
}

/** Chỉ dùng cho test: xoá singleton để mỗi test nạp lại từ đầu. */
export function __resetGoogleIdentityForTest(): void {
  loadPromise = null;
}
