// @vitest-environment jsdom
/**
 * Test khoá bất thường (a) — kiểm thử live 2026-10-24, ván Học từ
 * mới: ngay khi vào ván, hai lần đọc liên tiếp không nhất quán —
 * dữ liệu trang nói đồng hồ "15s" + "Lượt của bạn!", ảnh chụp cùng
 * thời điểm lại hiện "0s" ĐỎ và ô nhập "Chờ lượt của bạn...".
 *
 * Gốc hiển thị: giữa 'match:start' và 'turn:start' đầu tiên, store
 * giữ turnDeadline = 0 (đợt sửa trước reset để không rò deadline
 * của trận cũ). GameTimer cũ suy ra remaining = 0 → "0s" và tô đỏ
 * nhấp nháy như SẮP HẾT GIỜ, dù chưa có lượt nào bắt đầu. Nay:
 * deadline chưa đặt → trạng thái trung tính (hiện thời lượng lượt,
 * màu xám, không pulse); deadline thật sắp hết vẫn cảnh báo đỏ như
 * cũ. Ba ca render dưới đây khoá đúng ranh giới đó.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import GameTimer from '../../components/wordchain/GameTimer';

// React 18 yêu cầu cờ này để act() hoạt động ngoài react-dom/test-utils.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function renderTimer(props: { deadline: number; isMyTurn: boolean; totalMs: number; pausedRemainingMs?: number | null }) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(GameTimer, { ...props, clockOffsetMs: 0 }));
  });
  return container;
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
});

describe('GameTimer — trạng thái chưa có deadline (bất thường (a))', () => {
  it('deadline = 0 (khoảng trống match:start → turn:start): hiện thời lượng lượt trung tính, KHÔNG đỏ/pulse', () => {
    const el = renderTimer({ deadline: 0, isMyTurn: false, totalMs: 15_000 });
    expect(el.textContent).toContain('15s');
    expect(el.querySelector('.text-red-400')).toBeNull();
    expect(el.querySelector('.animate-pulse')).toBeNull();
  });

  it('deadline thật còn nhiều: hiện số giây thật, không đỏ', () => {
    const el = renderTimer({ deadline: Date.now() + 15_000, isMyTurn: true, totalMs: 15_000 });
    expect(el.textContent).toContain('15s');
    expect(el.querySelector('.text-red-400')).toBeNull();
  });

  it('deadline thật sắp hết (≤3s): vẫn cảnh báo đỏ như cũ', () => {
    const el = renderTimer({ deadline: Date.now() + 2_000, isMyTurn: true, totalMs: 15_000 });
    expect(el.textContent).toContain('2s');
    expect(el.querySelector('.text-red-400')).not.toBeNull();
  });

  it('Đợt A paused: hiện remainingMs của server đứng yên (kể cả khi deadline đã qua), không đỏ/pulse', () => {
    const el = renderTimer({ deadline: Date.now() - 5_000, isMyTurn: true, totalMs: 15_000, pausedRemainingMs: 2_000 });
    expect(el.textContent).toContain('2s');
    expect(el.querySelector('.animate-pulse')).toBeNull();
  });
});
