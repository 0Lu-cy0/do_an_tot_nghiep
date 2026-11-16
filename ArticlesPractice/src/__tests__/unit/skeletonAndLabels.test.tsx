// @vitest-environment jsdom
/**
 * Test đợt dọn nhỏ P10 + P13 (rà soát UI/UX 2026-11-15):
 *
 * P10 — Skeleton dùng chung (src/components/ui/Skeleton.tsx):
 *  1. Nguyên tử mang đúng class token dùng chung (skeleton-shimmer
 *     + bg-white/10 — tự dịch theo theme qua luật ghi đè của
 *     index.css) và aria-hidden; hình học do className của nơi
 *     dùng quyết định.
 *  2. Các khung ghép sẵn (thẻ bài thư viện, thẻ bài khách, dòng
 *     sổ từ, ô thẻ sổ học từ) dựng toàn bằng nguyên tử — không
 *     còn animate-pulse tự rải bên trong khung chờ.
 *
 * P13 — nhãn form:
 *  3. CreatePage: ba nhãn "Tệp nguồn" / "URL" / "Tệp văn bản"
 *     liên kết tường minh (label[for] → input#id đúng loại).
 *  4. Cài đặt học từ: 4 ô số cấu hình có label[for] tường minh
 *     (trước đây chỉ liên kết ngầm qua <label> bọc ngoài); trạng
 *     thái đang tải của thẻ hiện Skeleton dùng chung.
 *  5. ChatPanel: ô nhập không có nhãn nhìn thấy mang aria-label
 *     tiếng Việt đúng nghĩa.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/vocab', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/vocab')>();
  return {
    ...actual,
    getVocabSettings: vi.fn(),
    updateVocabSettings: vi.fn(),
  };
});

import Skeleton, {
  SkeletonText,
  SkeletonCircle,
  ArticleCardSkeleton,
  GuestArticleCardSkeleton,
  WordRowSkeleton,
  BookCardSkeleton,
} from '../../components/ui/Skeleton';
import { VocabSettingsSection } from '../../components/SettingsSections';
import ChatPanel from '../../components/wordchain/ChatPanel';
import CreatePage from '../../pages/CreatePage';
import { useAuthStore } from '../../stores/useAuthStore';
import { getVocabSettings, DEFAULT_VOCAB_SETTINGS } from '../../services/vocab';

const ACCOUNT = { id: 'acc-1', email: 'demo@example.com', displayName: 'Demo', avatar: '👤' };

class MockXMLHttpRequest {
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  withCredentials = false;
  status = 0;
  responseText = '';
  open() {}
  setRequestHeader() {}
  send() {}
  abort() {}
}

let container: HTMLDivElement;
let root: Root;

async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function render(node: ReactNode) {
  await act(async () => {
    root.render(node as never);
  });
  await flush(4);
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush(2);
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  ) as HTMLButtonElement | undefined;
}

/** Kiểm hợp đồng liên kết nhãn tường minh: có <label for=id> chứa
 * đúng chữ nhãn, và control mang id đó tồn tại với đúng thẻ/loại. */
function expectLinkedLabel(id: string, labelText: string, tag: string, type?: string) {
  const label = container.querySelector(`label[for="${id}"]`);
  expect(label, `label[for="${id}"]`).not.toBeNull();
  expect(label!.textContent).toContain(labelText);
  const control = container.querySelector(`#${id}`);
  expect(control, `#${id}`).not.toBeNull();
  expect(control!.tagName).toBe(tag);
  if (type) expect((control as HTMLInputElement).type).toBe(type);
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
});

describe('P10 — Skeleton dùng chung', () => {
  it('nguyên tử mang class token dùng chung + aria-hidden, hình học theo className', async () => {
    await render(createElement(Skeleton, { className: 'h-4 w-24' }));
    const el = container.firstElementChild as HTMLElement;
    expect(el.classList.contains('skeleton-shimmer')).toBe(true);
    expect(el.classList.contains('bg-white/10')).toBe(true);
    expect(el.classList.contains('h-4')).toBe(true);
    expect(el.classList.contains('w-24')).toBe(true);
    expect(el.getAttribute('aria-hidden')).toBe('true');
  });

  it('SkeletonText: dòng cuối ngắn hơn khi có nhiều dòng', async () => {
    await render(createElement(SkeletonText, { lines: 3 }));
    const lines = container.querySelectorAll('.skeleton-shimmer');
    expect(lines.length).toBe(3);
    expect(lines[0].classList.contains('w-full')).toBe(true);
    expect(lines[2].classList.contains('w-2/3')).toBe(true);
  });

  it('SkeletonCircle tròn, cỡ do className của nơi dùng quyết định', async () => {
    await render(createElement(SkeletonCircle, { className: 'h-10 w-10' }));
    const el = container.firstElementChild as HTMLElement;
    expect(el.classList.contains('rounded-full')).toBe(true);
    expect(el.classList.contains('skeleton-shimmer')).toBe(true);
    expect(el.classList.contains('h-10')).toBe(true);
    expect(el.classList.contains('w-10')).toBe(true);
  });

  it('các khung ghép sẵn dựng toàn bằng nguyên tử, không animate-pulse', async () => {
    await render(
      createElement(
        'div',
        null,
        createElement(ArticleCardSkeleton),
        createElement(GuestArticleCardSkeleton),
        createElement(WordRowSkeleton),
        createElement(BookCardSkeleton),
      ),
    );
    // Mỗi khung ghép có nhiều khối nguyên tử mang token dùng chung.
    expect(container.querySelectorAll('.skeleton-shimmer').length).toBeGreaterThanOrEqual(20);
    // Khung chờ không còn dùng animate-pulse tự rải.
    expect(container.querySelectorAll('.animate-pulse').length).toBe(0);
    // Ô thẻ sổ giữ đúng chiều cao ô thật 86px để không nhảy bố cục.
    const book = Array.from(container.querySelectorAll('div')).find((d) =>
      d.className.includes('h-[86px]'),
    );
    expect(book).toBeTruthy();
  });
});

describe('P13 — nhãn form CreatePage', () => {
  beforeEach(() => {
    useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
    vi.stubGlobal('XMLHttpRequest', MockXMLHttpRequest);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) })),
    );
  });

  it('chế độ tệp: nhãn "Tệp nguồn" liên kết tới ô chọn tệp', async () => {
    await render(createElement(MemoryRouter, null, createElement(CreatePage)));
    expectLinkedLabel('create-file-input', 'Tệp nguồn', 'INPUT', 'file');
  });

  it('chế độ URL: nhãn "URL" liên kết tới ô nhập liên kết', async () => {
    await render(createElement(MemoryRouter, null, createElement(CreatePage)));
    const tab = buttonByText('Từ URL');
    expect(tab).toBeTruthy();
    await click(tab!);
    expectLinkedLabel('create-url-input', 'URL', 'INPUT', 'url');
  });

  it('chế độ văn bản: nhãn "Tệp văn bản" liên kết tới ô chọn tệp văn bản', async () => {
    await render(createElement(MemoryRouter, null, createElement(CreatePage)));
    const tab = buttonByText('Từ văn bản');
    expect(tab).toBeTruthy();
    await click(tab!);
    expectLinkedLabel('create-document-input', 'Tệp văn bản', 'INPUT', 'file');
  });
});

describe('P13 — nhãn form Cài đặt học từ + skeleton của thẻ', () => {
  it('đang tải cấu hình: hiện Skeleton dùng chung trong vùng aria-busy', async () => {
    vi.mocked(getVocabSettings).mockReturnValue(new Promise(() => {}));
    await render(createElement(VocabSettingsSection));
    const busy = container.querySelector('[aria-busy="true"]');
    expect(busy).not.toBeNull();
    expect(busy!.querySelectorAll('.skeleton-shimmer').length).toBe(2);
    expect(busy!.querySelectorAll('.animate-pulse').length).toBe(0);
  });

  it('4 ô số cấu hình có label[for] tường minh trỏ đúng ô nhập', async () => {
    vi.mocked(getVocabSettings).mockResolvedValue({ ...DEFAULT_VOCAB_SETTINGS });
    await render(createElement(VocabSettingsSection));
    await flush(6);
    expectLinkedLabel('vocab-new-per-day', 'Liều từ mới mỗi ngày', 'INPUT', 'number');
    expectLinkedLabel('vocab-easy-max-wrong', 'Ngưỡng sai — Dễ', 'INPUT', 'number');
    expectLinkedLabel('vocab-good-max-wrong', 'Ngưỡng sai — Tốt', 'INPUT', 'number');
    expectLinkedLabel('vocab-hard-max-wrong', 'Ngưỡng sai — Khó', 'INPUT', 'number');
  });
});

describe('P13 — aria-label cho ô không có nhãn nhìn thấy', () => {
  it('ô nhập chat mang aria-label tiếng Việt', async () => {
    await render(createElement(ChatPanel, { channel: 'global' }));
    const input = container.querySelector('input[aria-label="Nhập tin nhắn trò chuyện"]');
    expect(input).not.toBeNull();
    expect((input as HTMLInputElement).placeholder).toBe('Nhập tin nhắn...');
  });
});
