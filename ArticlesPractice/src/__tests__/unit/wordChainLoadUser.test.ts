// @vitest-environment jsdom
/**
 * ProfileScreen nạp lại hồ sơ khi mount (điểm yếu hiển thị từ điều
 * tra Đội 17: RP trên màn hồ sơ có thể là số cũ của phiên). Nó gọi
 * loadUser({ goToLobby: false }) — khoá ở đây là ngữ nghĩa của cờ:
 * _applyProfile mặc định chốt screen='lobby' sau khi nạp, nên nếu
 * KHÔNG tắt cờ, người dùng vừa mở màn hồ sơ sẽ bị kéo về lobby ngay
 * khi fetch xong. Mặc định (không truyền opts) phải giữ nguyên hành
 * vi cũ cho các caller khác (cổng vào trang, returnToLobby).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useWordChainStore } from '../../stores/wordChainStore';
import { useAuthStore } from '../../stores/useAuthStore';

const PROFILE = {
  id: 'u1',
  displayName: 'Người Chơi',
  avatar: '😀',
  rp: 777,
  tier: 'Vàng',
  level: 4,
  rankName: 'Vàng IV',
  progress: 0.7,
  wins: 3,
  bestStreak: 2,
  totalWords: 50,
  matchHistory: [],
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/users/me')) {
      return { status: 200, ok: true, json: async () => PROFILE };
    }
    throw new Error(`unexpected fetch: ${url}`);
  }));
  useAuthStore.setState({
    account: { id: 'acc-1', email: 'a@example.com', displayName: 'Người Chơi', avatar: '😀' },
    isAuthenticated: true,
  });
  useWordChainStore.setState({ screen: 'profile', user: null });
});

afterEach(() => {
  useWordChainStore.getState().disconnectSocket();
  useWordChainStore.setState({ screen: 'login', user: null });
  useAuthStore.setState({ account: null, isAuthenticated: false });
  vi.unstubAllGlobals();
});

describe('loadUser — cờ goToLobby', () => {
  it('goToLobby=false: nạp lại được hồ sơ mới nhưng GIỮ NGUYÊN màn hình hiện tại', async () => {
    const ok = await useWordChainStore.getState().loadUser({ goToLobby: false });
    expect(ok).toBe(true);
    expect(useWordChainStore.getState().user?.rp).toBe(777);
    expect(useWordChainStore.getState().screen).toBe('profile');
  });

  it('mặc định (không opts): vẫn chốt về lobby như hành vi cũ', async () => {
    const ok = await useWordChainStore.getState().loadUser();
    expect(ok).toBe(true);
    expect(useWordChainStore.getState().user?.rp).toBe(777);
    expect(useWordChainStore.getState().screen).toBe('lobby');
  });
});
