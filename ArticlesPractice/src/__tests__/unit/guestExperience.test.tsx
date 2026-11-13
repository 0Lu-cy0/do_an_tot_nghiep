// @vitest-environment jsdom
/**
 * Test FE đợt TRẢI NGHIỆM KHÁCH (2026-10-26, checkpoint quyết định
 * 0 + 5). Khoá hành vi:
 *
 *  1. Khách render App: KHÔNG có sidebar (aside), CÓ GuestTopBar;
 *     tài khoản: sidebar như cũ, không có GuestTopBar.
 *  2. CTA ở GuestHomePage trỏ đúng: hero/dải cuối "Bắt đầu ngay" →
 *     /create; FeatureCard có cta → /articles, /dictionary,
 *     /word-chain; thân trang không còn nút Đăng nhập/Đăng ký.
 *  3. Cổng xem trước: khách ở /learn, /stats, /word-chain thấy bản
 *     xem trước dữ liệu mẫu (ghi rõ là mẫu), nút chính mở hộp thoại.
 *  4. GuestLibraryPage: hiện bài free từ API + thẻ "Bài mẫu" tĩnh;
 *     bấm thẻ mẫu mở hộp thoại 'library-sample'.
 *  5. CreatePage khách đã dùng bài free → trạng thái "Bạn đã dùng
 *     bài miễn phí" thay form; server trả 403
 *     GUEST_FREE_ARTICLE_LIMIT khi tạo tiếp → mở hộp thoại
 *     'free-article-limit' + thông điệp inline.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
  createMemoryRouter,
  useLocation,
} from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { appRoutes } from '../../App';
import GuestHomePage from '../../pages/GuestHomePage';
import GuestLibraryPage from '../../pages/GuestLibraryPage';
import CreatePage from '../../pages/CreatePage';
import LearnPreview from '../../pages/previews/LearnPreview';
import StatsPreview from '../../pages/previews/StatsPreview';
import WordChainPreview from '../../pages/previews/WordChainPreview';
import { AuthPromptProvider } from '../../components/authprompt/AuthPrompt';
import { useAuthStore, ACCOUNT_SESSION_HINT_KEY } from '../../stores/useAuthStore';

const ACCOUNT = { id: 'acc-1', email: 'demo@example.com', displayName: 'Demo', avatar: '👤' };

const FREE_ARTICLE = {
  id: 'art-free-1',
  title: 'Bài free của khách',
  createdAt: '2026-10-26T00:00:00.000Z',
  segmentCount: 12,
  durationSeconds: 95,
  difficulty: null,
  progress: null,
};

interface StubOptions {
  guestHasArticle?: boolean;
  guestArticleId?: string | null;
  uploadUrlStatus?: number;
}

let fetchCalls: { url: string; method: string }[] = [];

function stubFetch(opts: StubOptions = {}) {
  fetchCalls = [];
  const hasArticle = opts.guestHasArticle ?? false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown, init?: { method?: string }) => {
      const url = String(rawUrl);
      const method = init?.method ?? 'GET';
      fetchCalls.push({ url, method });
      const respond = (status: number, payload: unknown) => ({
        status,
        ok: status >= 200 && status < 300,
        json: async () => payload,
      });

      if (url === '/api/auth/me') return respond(200, ACCOUNT);
      if (url === '/api/guest/session') {
        return respond(200, {
          profileId: 'guest-profile-1',
          hasArticle,
          articleId: hasArticle ? (opts.guestArticleId ?? FREE_ARTICLE.id) : null,
        });
      }
      if (url === '/api/practice' || url.startsWith('/api/practice?')) {
        return respond(200, hasArticle ? [FREE_ARTICLE] : []);
      }
      if (url.includes('/api/practice/next-suggestion')) return respond(200, { suggestions: [] });
      if (url.startsWith('/api/practice/url-info')) {
        return respond(200, { title: 'Video mẫu từ URL', duration: 120, thumbnail: null });
      }
      if (url === '/api/practice/upload-url') {
        if ((opts.uploadUrlStatus ?? 202) === 403) {
          return respond(403, {
            error: { code: 'GUEST_FREE_ARTICLE_LIMIT', message: 'Khách chỉ được tạo 1 bài miễn phí.' },
          });
        }
        return respond(202, { jobId: 'job-1' });
      }
      return respond(404, {});
    }),
  );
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

function linkByText(text: string): HTMLAnchorElement | undefined {
  return Array.from(container.querySelectorAll('a')).find(
    (a) => a.textContent?.trim() === text,
  ) as HTMLAnchorElement | undefined;
}

function asGuest() {
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
}

function asAccount() {
  localStorage.setItem(ACCOUNT_SESSION_HINT_KEY, '1');
  useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: true });
}

function LocationProbe() {
  const location = useLocation();
  return createElement('div', { 'data-testid': 'location-probe' }, location.pathname);
}

function probePathname(): string {
  return container.querySelector('[data-testid="location-probe"]')?.textContent ?? '';
}

async function renderApp(initialPath: string) {
  // ĐỢT 2 — BIG UPDATE: App chuyển sang data router — test dựng
  // createMemoryRouter trên CÙNG bảng appRoutes thay cho
  // MemoryRouter bọc <App/> như trước.
  await act(async () => {
    root.render(
      createElement(RouterProvider, {
        router: createMemoryRouter(appRoutes, { initialEntries: [initialPath] }),
      }),
    );
  });
  await flush(8);
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  stubFetch();
  // ĐỢT 4 — BIG UPDATE: biểu đồ cột của StatsPreview dùng
  // ParentSize của visx (@visx/responsive) — nó `new
  // ResizeObserver(...)` trong effect mà jsdom không có
  // ResizeObserver. Mock tối thiểu: không bao giờ gọi callback
  // → ParentSize giữ kích thước 0, biểu đồ render khung trống
  // (các khẳng định của file này không chạm vào hình học biểu
  // đồ, chỉ kiểm chữ/nhãn + hộp thoại). Đặt trong beforeEach vì
  // afterEach gọi unstubAllGlobals.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

// ─── 1. Layout khách / tài khoản qua App ───

describe('GuestExperience — layout qua App', () => {
  it('khách: không có aside/sidebar, có GuestTopBar với các lối vào + Đăng nhập/Đăng ký', async () => {
    asGuest();
    await renderApp('/');

    expect(container.querySelector('aside')).toBeNull();
    const topbar = container.querySelector('[data-testid="guest-topbar"]');
    expect(topbar).not.toBeNull();
    const hrefs = Array.from(topbar!.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/articles');
    expect(hrefs).toContain('/dictionary');
    expect(hrefs).toContain('/learn');
    expect(hrefs).toContain('/stats');
    expect(hrefs).toContain('/word-chain');
    expect(hrefs).toContain('/login');
    expect(hrefs).toContain('/register');
  });

  it('tài khoản: sidebar như cũ, không có GuestTopBar', async () => {
    asAccount();
    await renderApp('/');

    expect(container.querySelector('aside')).not.toBeNull();
    expect(container.querySelector('[data-testid="guest-topbar"]')).toBeNull();
  });

  it('khách ở /articles thấy GuestLibraryPage (không bị đá về /login)', async () => {
    asGuest();
    stubFetch({ guestHasArticle: false });
    await renderApp('/articles');
    expect(container.textContent).toContain('Danh sách bài');
    expect(container.querySelector('[data-testid="guest-topbar"]')).not.toBeNull();
  });
});

// ─── 2. CTA GuestHomePage ───

describe('GuestExperience — CTA trang chủ khách', () => {
  async function renderHome() {
    asGuest();
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(GuestHomePage)));
    });
    await flush();
  }

  it('thân trang không còn nút Đăng ký/Đăng nhập; CTA chính trỏ /create', async () => {
    await renderHome();
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).not.toContain('/login');
    expect(hrefs).not.toContain('/register');
    expect(container.textContent).not.toContain('Đăng ký miễn phí');

    const startButtons = Array.from(container.querySelectorAll('a')).filter(
      (a) => a.textContent?.trim() === 'Bắt đầu ngay',
    );
    expect(startButtons.length).toBeGreaterThanOrEqual(2);
    for (const a of startButtons) expect(a.getAttribute('href')).toBe('/create');
    expect(linkByText('Tạo bài miễn phí của bạn')?.getAttribute('href')).toBe('/create');
  });

  it('FeatureCard có CTA riêng: /articles, /dictionary, /word-chain', async () => {
    await renderHome();
    // Nhãn CTA kèm mũi tên "→" ở cuối — khớp theo tiền tố nhãn.
    const ctaByLabel = (label: string) =>
      Array.from(container.querySelectorAll('a')).find((a) =>
        a.textContent?.trim().startsWith(label),
      );
    expect(ctaByLabel('Vào danh sách bài')?.getAttribute('href')).toBe('/articles');
    expect(ctaByLabel('Tra từ ngay')?.getAttribute('href')).toBe('/dictionary');
    expect(ctaByLabel('Xem trước sảnh Nối Từ')?.getAttribute('href')).toBe('/word-chain');
  });

  it('StepCard 01 không còn là "Tạo tài khoản"; ghi chú indigo cũ đã thay', async () => {
    await renderHome();
    expect(container.textContent).toContain('Tạo bài học đầu tiên');
    expect(container.textContent).not.toContain('Tiến độ khách trước đây chỉ lưu trên trình duyệt này');
    expect(container.textContent).toContain('bài miễn phí');
  });
});

// ─── 3. Previews ───

describe('GuestExperience — previews dữ liệu mẫu', () => {
  async function renderPreview(node: React.ReactNode) {
    asGuest();
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(AuthPromptProvider, null, node as React.ReactElement),
        ),
      );
    });
    await flush();
  }

  it('LearnPreview: nhãn dữ liệu mẫu, thẻ từ lật được, nút Bắt đầu học mở hộp thoại', async () => {
    await renderPreview(createElement(LearnPreview));
    expect(container.textContent).toContain('Dữ liệu mẫu');
    expect(container.textContent).toContain('Bản xem trước');

    const card = container.querySelector('[data-testid="learn-preview-flashcard"]');
    expect(card).not.toBeNull();
    const before = card!.textContent;
    await click(card!);
    expect(card!.textContent).not.toBe(before);

    await click(buttonByText('Bắt đầu học')!);
    // ĐỢT 3 — BIG UPDATE: AuthPrompt nay là Base UI Dialog —
    // render qua Portal ở cuối <body>, nên các truy vấn hộp
    // thoại trong file này đi qua document thay vì container.
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Học từ');
  });

  it('StatsPreview: số liệu mẫu có nhãn, vùng chính mở hộp thoại stats', async () => {
    await renderPreview(createElement(StatsPreview));
    expect(container.textContent).toContain('Dữ liệu mẫu');
    await click(buttonByText('Xem thống kê của bạn')!);
    const dlg = document.querySelector('[role="dialog"]');
    expect(dlg).not.toBeNull();
    expect(dlg!.textContent).toContain('Thống kê');
  });

  it('WordChainPreview: 3 thẻ chế độ tĩnh, nút chơi mở hộp thoại wordchain', async () => {
    await renderPreview(createElement(WordChainPreview));
    expect(container.textContent).toContain('Bản xem trước');
    expect(container.textContent).toContain('Đấu hạng');
    expect(container.textContent).toContain('Phòng riêng');
    expect(container.textContent).toContain('Luyện tập');
    await click(buttonByText('Chơi Nối Từ')!);
    const dlg = document.querySelector('[role="dialog"]');
    expect(dlg).not.toBeNull();
    expect(dlg!.textContent).toContain('Nối Từ');
  });

  it('App: khách vào /learn, /stats, /word-chain thấy preview thay vì bị chặn', async () => {
    asGuest();
    await renderApp('/learn');
    expect(container.textContent).toContain('Bản xem trước');
    expect(container.textContent).toContain('Dữ liệu mẫu');
  });
});

// ─── 4. GuestLibraryPage ───

describe('GuestExperience — GuestLibraryPage', () => {
  async function renderLibrary(opts: StubOptions) {
    asGuest();
    stubFetch(opts);
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ['/articles'] },
          createElement(
            AuthPromptProvider,
            null,
            createElement(
              Routes,
              null,
              createElement(Route, { path: '/articles', element: createElement(GuestLibraryPage) }),
              createElement(Route, { path: '/practice/:id', element: createElement('div', null, 'PRACTICE') }),
            ),
            createElement(LocationProbe),
          ),
        ),
      );
    });
    await flush(8);
  }

  it('hiện bài free + thẻ tạo bài + tối đa 3 thẻ bài mẫu; bấm mẫu mở hộp thoại', async () => {
    await renderLibrary({ guestHasArticle: true });
    expect(container.textContent).toContain(FREE_ARTICLE.title);
    expect(container.textContent).toContain('Tạo bài miễn phí');

    const sampleCards = Array.from(container.querySelectorAll('[data-testid="library-sample-card"]'));
    expect(sampleCards.length).toBeGreaterThanOrEqual(1);
    expect(sampleCards.length).toBeLessThanOrEqual(3);
    expect(container.textContent).toContain('Bài mẫu');

    await click(sampleCards[0] as HTMLElement);
    const dlg = document.querySelector('[role="dialog"]');
    expect(dlg).not.toBeNull();
  });

  it('bấm bài free → đi /practice/:id', async () => {
    await renderLibrary({ guestHasArticle: true });
    const card = Array.from(container.querySelectorAll('button, a')).find((el) =>
      el.textContent?.includes(FREE_ARTICLE.title),
    );
    expect(card).toBeTruthy();
    await click(card!);
    expect(probePathname()).toBe(`/practice/${FREE_ARTICLE.id}`);
  });

  it('chưa có bài → trạng thái trống thân thiện dẫn đi /create', async () => {
    await renderLibrary({ guestHasArticle: false });
    const createLinks = Array.from(container.querySelectorAll('a')).filter(
      (a) => a.getAttribute('href') === '/create',
    );
    expect(createLinks.length).toBeGreaterThanOrEqual(1);
  });
});

// ─── 5. CreatePage khách ───

describe('GuestExperience — CreatePage phía khách', () => {
  async function renderCreate(opts: StubOptions) {
    asGuest();
    stubFetch(opts);
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ['/create'] },
          createElement(AuthPromptProvider, null, createElement(CreatePage)),
        ),
      );
    });
    await flush(8);
  }

  it('đã có bài free → hiện trạng thái đã dùng bài free thay form, link tới bài', async () => {
    await renderCreate({ guestHasArticle: true });
    expect(container.textContent).toContain('Bạn đã dùng bài miễn phí');
    const practiceLink = Array.from(container.querySelectorAll('a')).find(
      (a) => a.getAttribute('href') === `/practice/${FREE_ARTICLE.id}`,
    );
    expect(practiceLink).toBeTruthy();
    // Form tạo bài không còn hiện.
    expect(buttonByText('Tạo bài luyện tập')).toBeUndefined();
  });

  it('ở trạng thái đã dùng, bấm tạo tiếp → mở hộp thoại free-article-limit', async () => {
    await renderCreate({ guestHasArticle: true });
    const btn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo thêm bài'),
    );
    expect(btn).toBeTruthy();
    await click(btn!);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('chưa có bài → form hiện bình thường', async () => {
    await renderCreate({ guestHasArticle: false });
    expect(container.textContent).not.toContain('Bạn đã dùng bài miễn phí');
    expect(container.querySelector('#title')).not.toBeNull();
  });

  it('server trả 403 GUEST_FREE_ARTICLE_LIMIT khi gửi URL → hộp thoại + thông điệp inline', async () => {
    await renderCreate({ guestHasArticle: false, uploadUrlStatus: 403 });

    // Chuyển tab URL
    await click(buttonByText('Từ URL')!);
    const urlInput = container.querySelector<HTMLInputElement>('input[type="url"]');
    expect(urlInput).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(urlInput, 'https://www.youtube.com/watch?v=abc123');
      urlInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(buttonByText('Lấy thông tin')!);
    await flush(6);
    expect(buttonByText('Tạo bài luyện tập')).toBeTruthy();

    await click(buttonByText('Tạo bài luyện tập')!);
    await flush(6);

    const dlg = document.querySelector('[role="dialog"]');
    expect(dlg).not.toBeNull();
    // Thông điệp inline vẫn còn trên trang (không phải màn hình lỗi chung).
    expect(container.textContent).toContain('bài miễn phí');
    expect(container.textContent).not.toContain('Đã xảy ra lỗi');
  });
});
