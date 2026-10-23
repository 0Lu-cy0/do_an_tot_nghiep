// @vitest-environment jsdom
/**
 * Test khoá nháy màn hình cổng "Nối Từ cần có tài khoản" khi vào
 * /word-chain (Đội 9).
 *
 * Gốc lỗi: WordChainPage render thẳng theo `screen` của wordChainStore
 * — screen khởi tạo là 'login' và chỉ đổi sang 'lobby' khi loadUser
 * fetch xong — nên người ĐÃ đăng nhập vẫn thoáng thấy cổng kèm nút
 * Đăng nhập/Đăng ký trong lúc hồ sơ game đang tải lần đầu.
 *
 * Hành vi khoá ở đây (render thật WordChainPage trong jsdom, fetch bị
 * stub, store điều khiển trực tiếp):
 *  1. Có tài khoản + hồ sơ đang tải (fetch treo) → hiện trạng thái
 *     đang tải trung tính, KHÔNG thấy cổng.
 *  2. Có tài khoản + nạp hồ sơ kết thúc bằng lỗi → cổng hiện (kèm nút
 *     "Thử tải lại hồ sơ" như hành vi cũ cho ca áp dụng thật).
 *  3. Khách (không tài khoản) → cổng hiện ngay, không qua màn hình tải.
 * Kèm test đơn vị cho predicate isWordChainGateLoading.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import WordChainPage, { isWordChainGateLoading } from '../../pages/WordChainPage';
import { useWordChainStore } from '../../stores/wordChainStore';
import { useAuthStore } from '../../stores/useAuthStore';

// React 18 yêu cầu cờ này để act() hoạt động ngoài react-dom/test-utils.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GATE_TITLE = 'Nối Từ cần có tài khoản';
const RETRY_LABEL = 'Thử tải lại hồ sơ';
const LOADING_TEXT = 'Đang tải hồ sơ Nối Từ';

const ACCOUNT = {
  id: 'acc-gate-1',
  email: 'gate@example.com',
  displayName: 'Gate Check',
  avatar: '👤',
};

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      createElement(MemoryRouter, null, createElement(WordChainPage)),
    );
  });
}

async function flushAsync() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function signIn() {
  useAuthStore.setState({
    account: ACCOUNT,
    isAuthenticated: true,
    isLoading: false,
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  useWordChainStore.setState({ screen: 'login', user: null, socket: null });
  useAuthStore.setState({
    account: null,
    isAuthenticated: false,
    isLoading: false,
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe('WordChainPage — cổng vào game trong lúc nạp hồ sơ', () => {
  it('đang tải hồ sơ lần đầu: hiện đang tải, KHÔNG hiện cổng', () => {
    signIn();
    // Fetch treo vô hạn: lần nạp đầu chưa có kết cục.
    fetchMock.mockImplementation(() => new Promise(() => {}));
    mount();
    expect(container.textContent).not.toContain(GATE_TITLE);
    expect(container.textContent).toContain(LOADING_TEXT);
  });

  it('nạp hồ sơ kết thúc bằng lỗi: hiện cổng kèm nút thử tải lại', async () => {
    signIn();
    fetchMock.mockRejectedValue(new Error('network down'));
    mount();
    await flushAsync();
    await flushAsync();
    expect(container.textContent).toContain(GATE_TITLE);
    expect(container.textContent).toContain(RETRY_LABEL);
    expect(container.textContent).not.toContain(LOADING_TEXT);
  });

  it('khách (không tài khoản): cổng hiện ngay, không qua màn hình tải', async () => {
    fetchMock.mockRejectedValue(new Error('unused'));
    mount();
    expect(container.textContent).toContain(GATE_TITLE);
    expect(container.textContent).not.toContain(LOADING_TEXT);
    // Cho promise của loadUser (trả false ngay với khách) settle trong
    // act để không rò cập nhật state ra ngoài test.
    await flushAsync();
    expect(container.textContent).toContain(GATE_TITLE);
  });
});

describe('isWordChainGateLoading', () => {
  it('chỉ áp cho màn login', () => {
    expect(
      isWordChainGateLoading({
        screen: 'lobby',
        authLoading: true,
        hasAccount: true,
        profileSettled: false,
      }),
    ).toBe(false);
  });

  it('phiên đang xác thực → đang tải', () => {
    expect(
      isWordChainGateLoading({
        screen: 'login',
        authLoading: true,
        hasAccount: false,
        profileSettled: true,
      }),
    ).toBe(true);
  });

  it('có tài khoản + chưa settle → đang tải; đã settle → cổng', () => {
    expect(
      isWordChainGateLoading({
        screen: 'login',
        authLoading: false,
        hasAccount: true,
        profileSettled: false,
      }),
    ).toBe(true);
    expect(
      isWordChainGateLoading({
        screen: 'login',
        authLoading: false,
        hasAccount: true,
        profileSettled: true,
      }),
    ).toBe(false);
  });

  it('không tài khoản → không phải đang tải (cổng hiện ngay)', () => {
    expect(
      isWordChainGateLoading({
        screen: 'login',
        authLoading: false,
        hasAccount: false,
        profileSettled: false,
      }),
    ).toBe(false);
  });
});
