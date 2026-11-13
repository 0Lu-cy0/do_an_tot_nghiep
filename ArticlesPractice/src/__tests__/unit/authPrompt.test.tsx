// @vitest-environment jsdom
/**
 * Test hộp thoại mời đăng nhập dùng chung (đợt TRẢI NGHIỆM KHÁCH,
 * 2026-10-26). Khoá hành vi theo checkpoint quyết định 5:
 *
 *  1. openAuthPrompt(feature) mở dialog role="dialog" aria-modal,
 *     tiêu đề theo mẫu giọng "Thấy hứng thú với {tên} rồi đúng
 *     không?" + thân "Đăng nhập hoặc đăng ký để trải nghiệm đầy đủ
 *     nhé."
 *  2. Đóng được bằng cả 3 cách: nút × (aria-label "Đóng"), bấm nền
 *     mờ, phím Escape — và focus trả về phần tử đã mở hộp thoại.
 *  3. Nút Đăng nhập → /login, Đăng ký → /register, đều kèm
 *     state.from = location hiện tại (tiền lệ quay lại sau auth).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  AuthPromptProvider,
  useAuthPrompt,
  type AuthPromptFeature,
} from '../../components/authprompt/AuthPrompt';

let container: HTMLDivElement;
let root: Root;

function LocationProbe() {
  const location = useLocation();
  return createElement(
    'div',
    { 'data-testid': 'location-probe' },
    `${location.pathname}|${JSON.stringify(location.state ?? null)}`,
  );
}

function currentLocation(): { pathname: string; state: any } {
  const probe = container.querySelector('[data-testid="location-probe"]');
  const [pathname, stateJson] = (probe?.textContent ?? '').split('|');
  return { pathname, state: stateJson ? JSON.parse(stateJson) : null };
}

function Opener({ feature }: { feature: AuthPromptFeature }) {
  const { openAuthPrompt } = useAuthPrompt();
  return createElement(
    'button',
    { type: 'button', onClick: () => openAuthPrompt(feature) },
    'Mở hộp thoại',
  );
}

async function flush(times = 4) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function renderHarness(initialPath = '/learn') {
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [initialPath] },
        createElement(
          AuthPromptProvider,
          null,
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: '/learn',
              element: createElement(Opener, { feature: 'learn' as AuthPromptFeature }),
            }),
            createElement(Route, {
              path: '/dictionary',
              element: createElement(Opener, {
                feature: 'dictionary-save' as AuthPromptFeature,
              }),
            }),
            createElement(Route, { path: '/login', element: createElement('div', null, 'LOGIN') }),
            createElement(Route, {
              path: '/register',
              element: createElement('div', null, 'REGISTER'),
            }),
          ),
          createElement(LocationProbe),
        ),
      ),
    );
  });
  await flush();
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush(2);
}

function buttonByText(text: string): HTMLButtonElement {
  // ĐỢT 3 — BIG UPDATE: hộp thoại dùng Base UI Dialog (Portal bắt
  // buộc) — nút trong hộp thoại render ở cuối <body>, nên quét cả
  // document thay vì chỉ container của test như trước.
  const btn = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  expect(btn, `không thấy nút "${text}"`).toBeTruthy();
  return btn as HTMLButtonElement;
}

function dialog(): HTMLElement | null {
  return document.querySelector('[role="dialog"]');
}

// ĐỢT 2 — BIG UPDATE: đóng hộp thoại nay có thoát cảnh Motion
// 120ms (AnimatePresence giữ DOM cho tới khi thoát xong) — chờ hộp
// thoại rời DOM thật thay vì khẳng định biến mất tức thì như trước.
async function expectDialogGone() {
  await vi.waitFor(() => expect(dialog()).toBeNull(), { timeout: 3000, interval: 50 });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('AuthPrompt — mở + nội dung', () => {
  it('mở dialog aria-modal với tiêu đề/thân theo mẫu giọng cho feature learn', async () => {
    await renderHarness('/learn');
    expect(dialog()).toBeNull();

    await click(buttonByText('Mở hộp thoại'));

    const dlg = dialog();
    expect(dlg).not.toBeNull();
    expect(dlg!.getAttribute('aria-modal')).toBe('true');
    expect(dlg!.textContent).toContain('Thấy hứng thú với Học từ rồi đúng không?');
    expect(dlg!.textContent).toContain('Đăng nhập hoặc đăng ký để trải nghiệm đầy đủ nhé.');
  });

  it('feature dictionary-save hiện đúng tên chức năng trong tiêu đề', async () => {
    await renderHarness('/dictionary');
    await click(buttonByText('Mở hộp thoại'));
    expect(dialog()!.textContent).toContain('Thấy hứng thú với');
    expect(dialog()!.textContent).toContain('rồi đúng không?');
  });
});

describe('AuthPrompt — đóng đủ 3 cách + trả focus', () => {
  it('đóng bằng nút × và focus trả về nút đã mở', async () => {
    await renderHarness('/learn');
    const opener = buttonByText('Mở hộp thoại');
    opener.focus();
    await click(opener);
    expect(dialog()).not.toBeNull();

    const closeBtn = document.querySelector('button[aria-label="Đóng"]');
    expect(closeBtn).not.toBeNull();
    await click(closeBtn!);
    await expectDialogGone();
    expect(document.activeElement).toBe(opener);
  });

  it('đóng bằng bấm nền mờ', async () => {
    await renderHarness('/learn');
    await click(buttonByText('Mở hộp thoại'));
    expect(dialog()).not.toBeNull();
    // ĐỢT 3: nền mờ nay là phần tử Backdrop riêng của Base UI
    // Dialog (data-testid trên Backdrop) — cơ chế dismiss của
    // Base UI chốt ở pointerup ngoài popup, nên mô phỏng đủ bộ
    // pointerdown → pointerup → click như cú bấm thật.
    const backdrop = document.querySelector('[data-testid="auth-prompt-backdrop"]')!;
    expect(backdrop).not.toBeNull();
    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush(2);
    await expectDialogGone();
  });

  it('đóng bằng phím Escape', async () => {
    await renderHarness('/learn');
    await click(buttonByText('Mở hộp thoại'));
    expect(dialog()).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush(2);
    await expectDialogGone();
  });
});

describe('AuthPrompt — điều hướng kèm state.from', () => {
  it('Đăng nhập → /login kèm state.from là location hiện tại', async () => {
    await renderHarness('/learn');
    await click(buttonByText('Mở hộp thoại'));
    await click(buttonByText('Đăng nhập'));

    const loc = currentLocation();
    expect(loc.pathname).toBe('/login');
    expect(loc.state?.from?.pathname).toBe('/learn');
  });

  it('Đăng ký → /register kèm state.from là location hiện tại', async () => {
    await renderHarness('/dictionary');
    await click(buttonByText('Mở hộp thoại'));
    await click(buttonByText('Đăng ký'));

    const loc = currentLocation();
    expect(loc.pathname).toBe('/register');
    expect(loc.state?.from?.pathname).toBe('/dictionary');
  });
});
