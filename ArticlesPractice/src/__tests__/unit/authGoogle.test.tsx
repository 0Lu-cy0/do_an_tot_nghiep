// @vitest-environment jsdom
/**
 * Đợt GOOGLE-AUTH + TÊN NGẪU NHIÊN 2026-10-27 (GOOGLE-AUTH-DESIGN):
 *
 *  1. RegisterPage KHÔNG còn ô "Tên hiển thị" — LÝ DO: tên hiển thị nay
 *     do server tự cấp ngẫu nhiên cho mọi tài khoản mới (thiết kế mục 1),
 *     client không gửi tên nữa; submit hợp lệ phải gọi register ĐÚNG
 *     (email, password) — 2 tham số, không kèm tên.
 *  2. loginWithGoogle trong store: 200 → set account + ok:true;
 *     401 INVALID_GOOGLE_TOKEN → ok:false + thông điệp override tiếng
 *     Việt (không lộ message thô của server).
 *  3. register trong store: body gửi đi CHỈ gồm { email, password }.
 *  4. GoogleSignInButton: chưa có VITE_GOOGLE_CLIENT_ID → render null;
 *     có client id + GIS nạp được → initialize(client_id đúng) +
 *     renderButton được gọi; callback credential → loginWithGoogle của
 *     store được gọi và onSuccess chạy.
 *
 * Mẫu render bám loginPageBannerGd6.test.tsx: React DOM thuần + act,
 * store thật (mock từng action qua setState), KHÔNG dùng testing-library.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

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
import GoogleSignInButton from '../../components/auth/GoogleSignInButton';
import { useAuthStore, ACCOUNT_SESSION_HINT_KEY } from '../../stores/useAuthStore';

// Action gốc của store — các test trang/component thay action qua
// setState nên phải khôi phục ở beforeEach, nếu không mock rò sang
// test store (đã gặp: register mock của test RegisterPage lấn test body).
const originalActions = {
  register: useAuthStore.getState().register,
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

beforeEach(() => {
  localStorage.clear();
  gisMocks.getGoogleClientId.mockReset();
  gisMocks.getGoogleClientId.mockReturnValue(undefined);
  gisMocks.loadGoogleIdentity.mockReset();
  useAuthStore.setState({
    account: null,
    isAuthenticated: false,
    isLoading: false,
    register: originalActions.register,
    loginWithGoogle: originalActions.loginWithGoogle,
  });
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
});

async function renderRegister() {
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [{ pathname: '/register' }] },
        createElement(RegisterPage),
      ),
    );
  });
}

// ─── 1. RegisterPage: bỏ ô tên + register(email, password) ───

describe('RegisterPage — đợt tên ngẫu nhiên 2026-10-27', () => {
  it('KHÔNG còn ô "Tên hiển thị" (theo label, id và placeholder)', async () => {
    await renderRegister();
    expect(container.querySelector('#register-name')).toBeNull();
    expect(container.querySelector('label[for="register-name"]')).toBeNull();
    expect(container.textContent).not.toContain('Tên hiển thị');
    const placeholders = Array.from(container.querySelectorAll('input')).map((i) =>
      i.getAttribute('placeholder'),
    );
    expect(placeholders).not.toContain('Tên bạn muốn hiển thị');
    // Các ô còn lại vẫn đủ: email + mật khẩu + nhập lại mật khẩu.
    expect(container.querySelector('#register-email')).not.toBeNull();
    expect(container.querySelector('#register-password')).not.toBeNull();
    expect(container.querySelector('#register-confirm-password')).not.toBeNull();
  });

  it('submit hợp lệ gọi register với đúng (email, password) — không kèm tên', async () => {
    const registerMock = vi.fn(async () => ({ ok: true }));
    useAuthStore.setState({ register: registerMock as never });
    await renderRegister();

    setInputValue(container.querySelector('#register-email')!, 'moi@vidu.com');
    setInputValue(container.querySelector('#register-password')!, 'matkhau123');
    setInputValue(container.querySelector('#register-confirm-password')!, 'matkhau123');

    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(registerMock).toHaveBeenCalledWith('moi@vidu.com', 'matkhau123');
    // Chốt cứng số tham số: không có tham số tên thứ ba.
    expect(registerMock.mock.calls[0]).toHaveLength(2);
  });
});

// ─── 2+3. Store: loginWithGoogle + register body ───

describe('useAuthStore — loginWithGoogle / register (đợt GOOGLE-AUTH 2026-10-27)', () => {
  function stubFetch(status: number, payload: unknown) {
    const fetchMock = vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
    }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('loginWithGoogle 200 → account được set, isAuthenticated, ok:true, có session hint', async () => {
    const fetchMock = stubFetch(200, {
      id: 'acc-1',
      email: 'g@vidu.com',
      displayName: 'Sunny4821',
      avatar: '👤',
    });
    const result = await useAuthStore.getState().loginWithGoogle('id-token-abc');
    expect(result).toEqual({ ok: true });
    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.account?.email).toBe('g@vidu.com');
    expect(state.account?.displayName).toBe('Sunny4821');
    expect(localStorage.getItem(ACCOUNT_SESSION_HINT_KEY)).toBe('1');
    // Đúng endpoint + body { idToken }.
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/auth/google');
    expect(JSON.parse(String(init.body))).toEqual({ idToken: 'id-token-abc' });
  });

  it('loginWithGoogle 401 INVALID_GOOGLE_TOKEN → ok:false + đúng thông điệp override', async () => {
    stubFetch(401, {
      error: { code: 'INVALID_GOOGLE_TOKEN', message: 'raw server message' },
    });
    const result = await useAuthStore.getState().loginWithGoogle('bad-token');
    expect(result.ok).toBe(false);
    expect(result.error).toBe(
      'Phiên đăng nhập Google không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.',
    );
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('loginWithGoogle GOOGLE_AUTH_NOT_CONFIGURED → đúng thông điệp override', async () => {
    stubFetch(503, {
      error: { code: 'GOOGLE_AUTH_NOT_CONFIGURED', message: 'raw' },
    });
    const result = await useAuthStore.getState().loginWithGoogle('some-token');
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Đăng nhập bằng Google chưa được bật trên hệ thống này.');
  });

  it('register gửi body CHỈ gồm { email, password } (không còn displayName)', async () => {
    const fetchMock = stubFetch(201, {
      id: 'acc-2',
      email: 'moi@vidu.com',
      displayName: 'Happy1234',
      avatar: '👤',
    });
    const result = await useAuthStore.getState().register('moi@vidu.com', 'matkhau123');
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/auth/register');
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'moi@vidu.com',
      password: 'matkhau123',
    });
  });
});

// ─── 4. GoogleSignInButton ───

describe('GoogleSignInButton — đợt GOOGLE-AUTH 2026-10-27', () => {
  async function renderButton(props: { onSuccess: () => void; onError: (m: string) => void }) {
    await act(async () => {
      root.render(createElement(GoogleSignInButton, props));
    });
    await flush();
  }

  it('chưa có client id → không render gì, không gọi loadGoogleIdentity', async () => {
    gisMocks.getGoogleClientId.mockReturnValue(undefined);
    const onError = vi.fn();
    await renderButton({ onSuccess: vi.fn(), onError });
    expect(container.innerHTML).toBe('');
    expect(gisMocks.loadGoogleIdentity).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('có client id → initialize với client_id đúng + renderButton được gọi; callback credential → loginWithGoogle + onSuccess', async () => {
    gisMocks.getGoogleClientId.mockReturnValue('test-client-id.apps.googleusercontent.com');
    let capturedConfig: { client_id: string; callback: (r: { credential?: string }) => void } | null =
      null;
    const fakeId = {
      initialize: vi.fn((cfg: never) => {
        capturedConfig = cfg;
      }),
      renderButton: vi.fn(),
      cancel: vi.fn(),
    };
    gisMocks.loadGoogleIdentity.mockResolvedValue(fakeId);

    const loginWithGoogleMock = vi.fn(async () => ({ ok: true }));
    useAuthStore.setState({ loginWithGoogle: loginWithGoogleMock as never });

    const onSuccess = vi.fn();
    const onError = vi.fn();
    await renderButton({ onSuccess, onError });

    expect(fakeId.initialize).toHaveBeenCalledTimes(1);
    expect(capturedConfig).not.toBeNull();
    expect(capturedConfig!.client_id).toBe('test-client-id.apps.googleusercontent.com');
    expect(typeof capturedConfig!.callback).toBe('function');
    expect(fakeId.renderButton).toHaveBeenCalledTimes(1);
    const renderOptions = fakeId.renderButton.mock.calls[0][1] as Record<string, unknown>;
    expect(renderOptions.text).toBe('continue_with');
    expect(renderOptions.locale).toBe('vi');

    // Mô phỏng GIS trả credential về callback.
    await act(async () => {
      capturedConfig!.callback({ credential: 'google-id-token' });
    });
    await flush();
    expect(loginWithGoogleMock).toHaveBeenCalledTimes(1);
    expect(loginWithGoogleMock).toHaveBeenCalledWith('google-id-token');
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('không tải được GIS (loadGoogleIdentity → null) → onError với thông điệp tải lỗi', async () => {
    gisMocks.getGoogleClientId.mockReturnValue('test-client-id');
    gisMocks.loadGoogleIdentity.mockResolvedValue(null);
    const onError = vi.fn();
    await renderButton({ onSuccess: vi.fn(), onError });
    expect(onError).toHaveBeenCalledWith(
      'Không tải được dịch vụ đăng nhập Google. Vui lòng thử lại.',
    );
  });
});
