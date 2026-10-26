// @vitest-environment jsdom
/**
 * GĐ6 (sửa 2) — trang login hiện banner giải thích khi bị redirect
 * từ một route cần đăng nhập (RequireAuth/Sidebar truyền
 * location.state.from), và KHÔNG hiện banner khi vào thẳng /login.
 *
 * Banner nằm ngay trên form (dưới tiêu đề AuthLayout, trên khối
 * lỗi), không đổi logic điều hướng hay việc forward state sang
 * /forgot-password và /register.
 *
 * Lưu ý setup: useAuthStore khởi tạo isLoading = true nên AuthLayout
 * sẽ hiện màn hình chờ phiên thay vì form; test phải đặt store về
 * trạng thái khách đã kiểm tra xong (account null, isLoading false)
 * rồi trả lại trạng thái ban đầu sau mỗi test.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import LoginPage from '../../pages/auth/LoginPage';
import { useAuthStore } from '../../stores/useAuthStore';

const BANNER_TEXT =
  'Bạn cần đăng nhập để tiếp tục — đăng nhập xong bạn sẽ quay lại trang vừa mở.';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: true });
});

async function renderLogin(state: unknown) {
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [{ pathname: '/login', state }] },
        createElement(LoginPage)
      )
    );
  });
}

describe('LoginPage GĐ6 — banner khi bị redirect từ route cần đăng nhập', () => {
  it('hiện banner khi location.state.from là chuỗi đường dẫn (dạng Sidebar gửi)', async () => {
    await renderLogin({ from: '/practice/abc' });
    expect(container.textContent).toContain(BANNER_TEXT);
    // Banner nằm trên khối lỗi/form: form vẫn render đủ ô đăng nhập.
    expect(container.querySelector('#login-email')).not.toBeNull();
    expect(container.querySelector('#login-password')).not.toBeNull();
  });

  it('hiện banner khi location.state.from là object location (dạng RequireAuth gửi)', async () => {
    await renderLogin({ from: { pathname: '/library', search: '', hash: '' } });
    expect(container.textContent).toContain(BANNER_TEXT);
  });

  it('KHÔNG hiện banner khi vào thẳng /login không có state', async () => {
    await renderLogin(null);
    expect(container.textContent).not.toContain(BANNER_TEXT);
    expect(container.querySelector('#login-email')).not.toBeNull();
  });

  it('KHÔNG hiện banner khi state có nhưng không có from', async () => {
    await renderLogin({});
    expect(container.textContent).not.toContain(BANNER_TEXT);
  });
});
