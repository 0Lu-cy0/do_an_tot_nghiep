// @vitest-environment jsdom
/**
 * Test FE kênh GÓP Ý (mục 3.6 — chương trình "Sửa cả cụm trước
 * 7/11"):
 *
 *  1. Khách chưa đăng nhập: KHÔNG có nút "Góp ý" (mô hình đã chốt
 *     — chỉ tài khoản mới gửi được).
 *  2. Đã đăng nhập: bấm nút mở hộp thoại; gửi kèm nội dung +
 *     email liên hệ tuỳ chọn + pathname trang đang mở; thành công
 *     → thông báo đã gửi, bấm Đóng thì hộp thoại đóng.
 *  3. Không điền email → payload không có contactEmail.
 *  4. Gửi thất bại → báo lỗi trung thực từ server, hộp thoại VẪN
 *     mở để thử lại (không giả vờ đã gửi).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/feedback', () => ({
  submitFeedback: vi.fn(),
  FeedbackApiError: class FeedbackApiError extends Error {
    status = 500;
    code = 'INTERNAL_ERROR';
  },
}));

import FeedbackButton from '../../components/FeedbackDialog';
import { submitFeedback } from '../../services/feedback';
import { useAuthStore } from '../../stores/useAuthStore';

const ACCOUNT = { id: 'acc-1', email: 'demo@example.com', displayName: 'Demo User', avatar: '😀' };

let container: HTMLDivElement;
let root: Root;

async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

// ĐỢT 2 — BIG UPDATE: đóng hộp thoại nay có thoát cảnh Motion
// 120ms (AnimatePresence giữ DOM cho tới khi thoát xong) — chờ
// dialog rời DOM thật thay vì khẳng định biến mất tức thì.
// ĐỢT 3 — BIG UPDATE: hộp thoại dùng Base UI Dialog có Portal
// bắt buộc — nội dung render ở cuối <body>, nên các truy vấn hộp
// thoại đi qua document thay vì container của test.
async function expectDialogGone() {
  await vi.waitFor(
    () => expect(document.querySelector('[role="dialog"]')).toBeNull(),
    { timeout: 3000, interval: 50 },
  );
}

function setFieldValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function buttonByText(text: string): HTMLButtonElement {
  // ĐỢT 3: nút trong hộp thoại nằm ở portal (cuối body) — quét cả
  // document (container của test cũng nằm trong body).
  const btn = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!btn) throw new Error(`Không thấy nút "${text}"`);
  return btn as HTMLButtonElement;
}

beforeEach(() => {
  vi.mocked(submitFeedback).mockReset();
  vi.mocked(submitFeedback).mockResolvedValue({ id: 'fb-1', createdAt: '2026-10-27T07:00:00.000Z' });
  useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
  // Trang đang mở tại thời điểm gửi — payload phải kèm đúng path này.
  window.history.pushState({}, '', '/stats');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  window.history.pushState({}, '', '/');
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: true });
});

async function openDialog() {
  await act(async () => {
    root.render(createElement(FeedbackButton));
  });
  await flush();
  await act(async () => {
    buttonByText('Góp ý').click();
  });
  await flush();
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  return dialog as HTMLElement;
}

describe('FeedbackButton + FeedbackDialog', () => {
  it('khách chưa đăng nhập không thấy nút Góp ý', async () => {
    useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
    await act(async () => {
      root.render(createElement(FeedbackButton));
    });
    await flush();
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).not.toContain('Góp ý');
  });

  it('gửi được: payload kèm message + email + pathname; báo đã gửi; Đóng thì hộp thoại đóng', async () => {
    const dialog = await openDialog();

    const textarea = dialog.querySelector('#feedback-message') as HTMLTextAreaElement;
    const emailInput = dialog.querySelector('#feedback-contact-email') as HTMLInputElement;
    expect(textarea).not.toBeNull();
    expect(emailInput).not.toBeNull();
    await act(async () => {
      setFieldValue(textarea, 'Trang Thống kê tải chậm');
      setFieldValue(emailInput, 'ban@example.com');
    });
    await flush();

    await act(async () => {
      buttonByText('Gửi góp ý').click();
    });
    await flush();

    expect(vi.mocked(submitFeedback)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(submitFeedback).mock.calls[0][0]).toEqual({
      message: 'Trang Thống kê tải chậm',
      contactEmail: 'ban@example.com',
      page: '/stats',
    });
    expect(document.body.textContent).toContain('Đã gửi góp ý');

    await act(async () => {
      buttonByText('Đóng').click();
    });
    await flush();
    await expectDialogGone();
  });

  it('không điền email → payload không có contactEmail', async () => {
    const dialog = await openDialog();
    const textarea = dialog.querySelector('#feedback-message') as HTMLTextAreaElement;
    await act(async () => {
      setFieldValue(textarea, 'Mọi thứ ổn');
    });
    await flush();
    await act(async () => {
      buttonByText('Gửi góp ý').click();
    });
    await flush();
    expect(vi.mocked(submitFeedback).mock.calls[0][0]).toEqual({
      message: 'Mọi thứ ổn',
      contactEmail: undefined,
      page: '/stats',
    });
  });

  it('gửi thất bại → hiện lỗi từ server và hộp thoại vẫn mở', async () => {
    vi.mocked(submitFeedback).mockRejectedValue(new Error('Quá nhiều yêu cầu, vui lòng thử lại sau'));
    const dialog = await openDialog();
    const textarea = dialog.querySelector('#feedback-message') as HTMLTextAreaElement;
    await act(async () => {
      setFieldValue(textarea, 'Thử lại sau nhé');
    });
    await flush();
    await act(async () => {
      buttonByText('Gửi góp ý').click();
    });
    await flush();
    const alert = document.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Quá nhiều yêu cầu');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Đã gửi góp ý');
  });
});
