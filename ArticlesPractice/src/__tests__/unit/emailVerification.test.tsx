// @vitest-environment jsdom
/**
 * XÁC THỰC EMAIL + AUTH-01 (15/11/2026):
 *
 *  1. RegisterPage HAI BƯỚC: register trả emailVerificationRequired
 *     → hiện bước nhập mã (đúng email đích); nhập sai → hiện lỗi
 *     của server; nhập đúng → điều hướng như luồng cũ. Nút "Để
 *     sau" → vào app ngay mà KHÔNG gọi verifyEmail (chủ đích của
 *     Mô hình A).
 *  2. EmailVerificationBanner: chỉ hiện khi account.emailVerified
 *     === false; "Xác thực ngay" mở SettingsModal đúng tab Tài
 *     khoản; nút tắt ẩn banner trong phiên (sessionStorage).
 *  3. EmailVerificationSection (Cài đặt → Tài khoản): đã xác thực
 *     → dòng trạng thái; chưa xác thực → nút Gửi mã, gửi xong hiện
 *     form nhập mã; server báo cooldown cũng mở form.
 *  4. Store: loginWithGoogle gặp GOOGLE_LINK_REQUIRES_PASSWORD →
 *     trả NGUYÊN VĂN thông điệp server (không nuốt thành lỗi
 *     chung); verifyEmail thành công → account.emailVerified =
 *     true; register có cờ → kết quả mang emailVerificationRequired.
 *
 * Mẫu render bám authGoogle.test.tsx: React DOM thuần + act, store
 * thật (mock từng action qua setState), KHÔNG dùng testing-library.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Mock service GIS TRƯỚC khi import component/trang dùng nó.
const gisMocks = vi.hoisted(() => ({
  getGoogleClientId: vi.fn<() => string | undefined>(() => undefined),
  loadGoogleIdentity: vi.fn(),
}));
vi.mock('../../services/googleIdentity', () => ({
  getGoogleClientId: gisMocks.getGoogleClientId,
  loadGoogleIdentity: gisMocks.loadGoogleIdentity,
}));

import RegisterPage from '../../pages/auth/RegisterPage';
import EmailVerificationBanner from '../../components/EmailVerificationBanner';
import EmailVerificationSection from '../../components/EmailVerificationSection';
import { useAuthStore, ACCOUNT_SESSION_HINT_KEY } from '../../stores/useAuthStore';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';

const originalActions = {
  register: useAuthStore.getState().register,
  verifyEmail: useAuthStore.getState().verifyEmail,
  resendVerification: useAuthStore.getState().resendVerification,
  loginWithGoogle: useAuthStore.getState().loginWithGoogle,
};

let container: HTMLDivElement;
let root: Root;

async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submitForm(form: HTMLFormElement) {
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await flush();
}

function findButtonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    (b.textContent || '').includes(text),
  ) as HTMLButtonElement | undefined;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  gisMocks.getGoogleClientId.mockReset();
  gisMocks.getGoogleClientId.mockReturnValue(undefined);
  gisMocks.loadGoogleIdentity.mockReset();
  useAuthStore.setState({
    account: null,
    isAuthenticated: false,
    isLoading: false,
    register: originalActions.register,
    verifyEmail: originalActions.verifyEmail,
    resendVerification: originalActions.resendVerification,
    loginWithGoogle: originalActions.loginWithGoogle,
  });
  useSettingsModalStore.setState({ open: false, tab: 'account' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: true });
  useSettingsModalStore.setState({ open: false, tab: 'account' });
});

async function renderRegisterWithRoutes() {
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [{ pathname: '/register' }] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/register', element: createElement(RegisterPage) }),
          createElement(Route, {
            path: '/',
            element: createElement('div', null, 'TRANG-DICH-SAU-DANG-KY'),
          }),
        ),
      ),
    );
  });
  await flush();
}

async function fillRegisterForm() {
  setInputValue(container.querySelector('#register-email')!, 'moi@vidu.com');
  setInputValue(container.querySelector('#register-password')!, 'matkhau123');
  setInputValue(container.querySelector('#register-confirm-password')!, 'matkhau123');
  await submitForm(container.querySelector('form')!);
}

// ─── 1. RegisterPage hai bước ───

describe('RegisterPage — bước xác thực email (XÁC THỰC EMAIL + AUTH-01)', () => {
  it('register yêu cầu xác thực → hiện bước nhập mã với đúng email đích; sai mã hiện lỗi; đúng mã điều hướng vào app', async () => {
    const registerMock = vi.fn(async () => ({ ok: true, emailVerificationRequired: true }));
    const verifyEmailMock = vi.fn(async (code: string) =>
      code === '123456'
        ? { ok: true }
        : { ok: false, error: 'Mã xác thực không đúng. Vui lòng kiểm tra lại và nhập lại.' },
    );
    useAuthStore.setState({
      register: registerMock as never,
      verifyEmail: verifyEmailMock as never,
      resendVerification: vi.fn(async () => ({ ok: true })) as never,
    });
    await renderRegisterWithRoutes();
    await fillRegisterForm();

    // Đang ở bước 2: có ô nhập mã + nhắc đúng email vừa đăng ký
    const codeInput = container.querySelector('input[inputmode="numeric"]') as HTMLInputElement;
    expect(codeInput).not.toBeNull();
    expect(container.textContent).toContain('moi@vidu.com');
    expect(container.textContent).toContain('mã xác thực 6 số');

    // Nhập sai → lỗi của server hiện trong form, chưa điều hướng
    setInputValue(codeInput, '000000');
    await submitForm(codeInput.closest('form')!);
    expect(verifyEmailMock).toHaveBeenCalledWith('000000');
    expect(container.textContent).toContain('Mã xác thực không đúng');
    expect(container.textContent).not.toContain('TRANG-DICH-SAU-DANG-KY');

    // Nhập đúng → điều hướng như luồng đăng ký cũ
    setInputValue(codeInput, '123456');
    await submitForm(codeInput.closest('form')!);
    expect(verifyEmailMock).toHaveBeenCalledWith('123456');
    expect(container.textContent).toContain('TRANG-DICH-SAU-DANG-KY');
  });

  it('nút "Để sau" ở bước 2 → vào app ngay, KHÔNG gọi verifyEmail (Mô hình A)', async () => {
    const verifyEmailMock = vi.fn(async () => ({ ok: true }));
    useAuthStore.setState({
      register: vi.fn(async () => ({ ok: true, emailVerificationRequired: true })) as never,
      verifyEmail: verifyEmailMock as never,
      resendVerification: vi.fn(async () => ({ ok: true })) as never,
    });
    await renderRegisterWithRoutes();
    await fillRegisterForm();

    const laterButton = findButtonByText('Để sau');
    expect(laterButton).toBeDefined();
    await click(laterButton!);

    expect(verifyEmailMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('TRANG-DICH-SAU-DANG-KY');
  });
});

// ─── 2. Banner nhắc xác thực ───

describe('EmailVerificationBanner (XÁC THỰC EMAIL + AUTH-01)', () => {
  async function renderBanner() {
    await act(async () => {
      root.render(createElement(EmailVerificationBanner));
    });
    await flush();
  }

  function setAccount(emailVerified?: boolean) {
    useAuthStore.setState({
      account: {
        id: 'acc-banner',
        email: 'chua-xac-thuc@vidu.com',
        displayName: 'Banner4821',
        avatar: '👤',
        emailVerified,
      },
      isAuthenticated: true,
      isLoading: false,
    });
  }

  it('emailVerified === false → banner hiện kèm email; "Xác thực ngay" mở SettingsModal tab Tài khoản', async () => {
    setAccount(false);
    await renderBanner();

    const banner = container.querySelector('[data-testid="email-verification-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain('chua-xac-thuc@vidu.com');

    await click(findButtonByText('Xác thực ngay')!);
    expect(useSettingsModalStore.getState().open).toBe(true);
    expect(useSettingsModalStore.getState().tab).toBe('account');
  });

  it('nút tắt → banner ẩn và sessionStorage ghi cờ tắt trong phiên', async () => {
    setAccount(false);
    await renderBanner();

    const dismiss = container.querySelector(
      'button[aria-label="Tắt nhắc xác thực trong phiên này"]',
    ) as HTMLButtonElement;
    expect(dismiss).not.toBeNull();
    await click(dismiss);

    expect(container.querySelector('[data-testid="email-verification-banner"]')).toBeNull();
    expect(sessionStorage.getItem('app:emailVerificationBannerDismissed')).toBe('1');
  });

  it('emailVerified === true → không render gì', async () => {
    setAccount(true);
    await renderBanner();
    expect(container.innerHTML).toBe('');
  });

  it('chưa đăng nhập (account null) → không render gì', async () => {
    useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
    await renderBanner();
    expect(container.innerHTML).toBe('');
  });
});

// ─── 3. Khối xác thực trong Cài đặt ───

describe('EmailVerificationSection — Cài đặt → Tài khoản (XÁC THỰC EMAIL + AUTH-01)', () => {
  async function renderSection() {
    await act(async () => {
      root.render(createElement(EmailVerificationSection));
    });
    await flush();
  }

  it('đã xác thực → dòng trạng thái "Email đã xác thực", không có nút gửi mã', async () => {
    useAuthStore.setState({
      account: {
        id: 'acc-set',
        email: 'da-xac-thuc@vidu.com',
        displayName: 'Set4821',
        avatar: '👤',
        emailVerified: true,
      },
      isAuthenticated: true,
      isLoading: false,
    });
    await renderSection();

    expect(container.textContent).toContain('Email đã xác thực');
    expect(findButtonByText('Gửi mã xác thực')).toBeUndefined();
  });

  it('chưa xác thực → nút Gửi mã; gửi xong hiện form nhập mã và nộp mã qua verifyEmail', async () => {
    const resendMock = vi.fn(async () => ({ ok: true }));
    const verifyMock = vi.fn(async () => ({ ok: true }));
    useAuthStore.setState({
      account: {
        id: 'acc-set',
        email: 'chua@vidu.com',
        displayName: 'Set4821',
        avatar: '👤',
        emailVerified: false,
      },
      isAuthenticated: true,
      isLoading: false,
      resendVerification: resendMock as never,
      verifyEmail: verifyMock as never,
    });
    await renderSection();

    await click(findButtonByText('Gửi mã xác thực')!);
    expect(resendMock).toHaveBeenCalledTimes(1);

    const codeInput = container.querySelector('input[inputmode="numeric"]') as HTMLInputElement;
    expect(codeInput).not.toBeNull();
    setInputValue(codeInput, '246810');
    await submitForm(codeInput.closest('form')!);
    expect(verifyMock).toHaveBeenCalledWith('246810');
  });

  it('server báo còn cooldown khi bấm Gửi mã → vẫn mở form nhập mã (mã trước còn hiệu lực)', async () => {
    useAuthStore.setState({
      account: {
        id: 'acc-set',
        email: 'chua@vidu.com',
        displayName: 'Set4821',
        avatar: '👤',
        emailVerified: false,
      },
      isAuthenticated: true,
      isLoading: false,
      resendVerification: vi.fn(async () => ({
        ok: false,
        error: 'Bạn vừa yêu cầu mã cách đây chưa lâu.',
        retryAfterSeconds: 42,
      })) as never,
      verifyEmail: vi.fn(async () => ({ ok: true })) as never,
    });
    await renderSection();

    await click(findButtonByText('Gửi mã xác thực')!);
    expect(container.querySelector('input[inputmode="numeric"]')).not.toBeNull();
  });
});

// ─── 4. Store ───

describe('useAuthStore — xác thực email + GOOGLE_LINK_REQUIRES_PASSWORD', () => {
  function stubFetch(status: number, payload: unknown) {
    const fetchMock = vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
    }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('loginWithGoogle 403 GOOGLE_LINK_REQUIRES_PASSWORD → error là NGUYÊN VĂN thông điệp server', async () => {
    const serverMessage =
      'Email này đã được đăng ký bằng mật khẩu nhưng chưa xác thực email, nên chưa thể đăng nhập bằng Google. Hãy đăng nhập bằng mật khẩu rồi xác thực email trong Cài đặt.';
    stubFetch(403, { error: { code: 'GOOGLE_LINK_REQUIRES_PASSWORD', message: serverMessage } });

    const result = await useAuthStore.getState().loginWithGoogle('id-token-abc');

    expect(result.ok).toBe(false);
    expect(result.error).toBe(serverMessage);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('verifyEmail 200 → account.emailVerified thành true', async () => {
    useAuthStore.setState({
      account: {
        id: 'acc-store',
        email: 'store@vidu.com',
        displayName: 'Store4821',
        avatar: '👤',
        emailVerified: false,
      },
      isAuthenticated: true,
      isLoading: false,
    });
    const fetchMock = stubFetch(200, { emailVerified: true });

    const result = await useAuthStore.getState().verifyEmail('123456');

    expect(result).toEqual({ ok: true });
    expect(useAuthStore.getState().account?.emailVerified).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/auth/verify-email');
    expect(JSON.parse(String(init.body))).toEqual({ code: '123456' });
  });

  it('register có emailVerificationRequired → kết quả mang cờ + account.emailVerified = false', async () => {
    stubFetch(201, {
      id: 'acc-reg',
      email: 'moi@vidu.com',
      displayName: 'Happy1234',
      avatar: '👤',
      emailVerified: false,
      emailVerificationRequired: true,
    });

    const result = await useAuthStore.getState().register('moi@vidu.com', 'matkhau123');

    expect(result).toEqual({ ok: true, emailVerificationRequired: true });
    expect(useAuthStore.getState().account?.emailVerified).toBe(false);
    expect(localStorage.getItem(ACCOUNT_SESSION_HINT_KEY)).toBe('1');
  });
});
