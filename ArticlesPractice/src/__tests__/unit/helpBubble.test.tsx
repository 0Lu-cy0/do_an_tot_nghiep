// @vitest-environment jsdom
/**
 * Test FE bong bóng trợ giúp GĐ0 (HELP-BUBBLE-DESIGN mục 2, 3, 6):
 *
 *  1. resolveHelpContext: khớp đúng tiền tố cho từng ngữ cảnh,
 *     '/' chỉ khớp trang chủ, route lạ rơi về mặc định '*'.
 *  2. filterHelpArticles: lọc theo tiêu đề/keywords/nội dung, có
 *     dấu và không dấu đều khớp; không kết quả → danh sách rỗng.
 *     Bài Luật Nối Từ mang đủ luật hiện hành (NOT_LEMMA, pool,
 *     RP, timeout chuyển lượt, phòng tự huỷ).
 *  3. HelpBubble hiển thị: ẩn hẳn ở /practice/*; ở /word-chain ẩn
 *     khi screen thuộc ván đang chạy (queue/game/custom-lobby),
 *     hiện ở sảnh; ở route khác thì screen của game không ảnh
 *     hưởng. Mở panel bằng click (mặc định mục Gợi ý theo route),
 *     đóng bằng Esc và bằng bấm ra ngoài.
 *  4. Mục Góp ý render form dùng chung cho cả khách chưa đăng
 *     nhập và gửi được qua submitFeedback.
 *  5. Mục Hướng dẫn: tìm kiếm lọc tức thì, mở bài ngay trong
 *     panel, quay lại danh sách; không kết quả → gợi ý chuyển
 *     sang mục Góp ý.
 *  6. Mục Tra từ nhanh: gợi ý theo tiền tố, bấm kết quả mở
 *     WordPopup neo theo rect của phần tử được bấm; đóng popup
 *     không đóng panel.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/dictionary', () => ({
  searchWordSuggestions: vi.fn(async () => []),
  lookupWord: vi.fn(async () => ({ status: 'notfound' as const })),
}));

vi.mock('../../services/feedback', () => ({
  submitFeedback: vi.fn(async () => ({ id: 'fb-1', createdAt: '2026-10-28T00:00:00.000Z' })),
  FeedbackApiError: class FeedbackApiError extends Error {
    status = 500;
    code = 'INTERNAL_ERROR';
  },
}));

vi.mock('../../services/vocab', () => ({
  getWordSaved: vi.fn(async () => null),
  setWordSaved: vi.fn(async () => null),
}));

vi.mock('../../services/dictionaryHistory', () => ({
  recordDictionaryLookup: vi.fn(),
  glossFromDefinitions: vi.fn(() => null),
}));

import HelpBubble, { isWordChainInGameScreen, WORDCHAIN_IN_GAME_SCREENS } from '../../components/help/HelpBubble';
import { HELP_CONTEXT, resolveHelpContext } from '../../components/help/helpContext';
import { HELP_ARTICLES, filterHelpArticles } from '../../components/help/helpArticles';
import { searchWordSuggestions, lookupWord } from '../../services/dictionary';
import { submitFeedback } from '../../services/feedback';
import { useWordChainStore, type Screen } from '../../stores/wordChainStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { clearSessionWordCache } from '../../hooks/useWordNavigation';

let container: HTMLDivElement;
let root: Root;

async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function sleepReal(ms: number) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
  await flush(3);
}

function setFieldValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function buttonByText(text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!btn) throw new Error(`Không thấy nút "${text}"`);
  return btn as HTMLButtonElement;
}

/** Nút mà nhãn chính là `text` nhưng kèm phụ tố thị giác (mũi tên
 *  → ở bài hướng dẫn, huy hiệu CEFR ở gợi ý tra từ) — textContent
 *  vì thế dài hơn nhãn, phải tìm theo "chứa". */
function buttonContaining(text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  );
  if (!btn) throw new Error(`Không thấy nút chứa "${text}"`);
  return btn as HTMLButtonElement;
}

function tabByText(text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('[role="tab"]')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!btn) throw new Error(`Không thấy tab "${text}"`);
  return btn as HTMLButtonElement;
}

async function renderAt(path: string, screen: Screen = 'lobby') {
  act(() => {
    useWordChainStore.setState({ screen });
  });
  await act(async () => {
    root.render(
      createElement(MemoryRouter, { initialEntries: [path] }, createElement(HelpBubble)),
    );
  });
  await flush();
}

function launcher(): HTMLElement | null {
  return container.querySelector('[data-testid="help-launcher"]');
}

function panel(): HTMLElement | null {
  return container.querySelector('[data-testid="help-panel"]');
}

async function openPanel() {
  const btn = launcher();
  expect(btn).not.toBeNull();
  await act(async () => {
    btn!.click();
  });
  await flush();
  expect(panel()).not.toBeNull();
}

beforeEach(() => {
  vi.mocked(searchWordSuggestions).mockReset();
  vi.mocked(searchWordSuggestions).mockResolvedValue([]);
  vi.mocked(lookupWord).mockReset();
  vi.mocked(lookupWord).mockResolvedValue({ status: 'notfound' });
  vi.mocked(submitFeedback).mockReset();
  vi.mocked(submitFeedback).mockResolvedValue({ id: 'fb-1', createdAt: '2026-10-28T00:00:00.000Z' });
  clearSessionWordCache();
  // Mặc định: khách chưa đăng nhập.
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
  useWordChainStore.setState({ screen: 'lobby' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  useWordChainStore.setState({ screen: 'login' });
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: true });
});

// ─── 1. resolveHelpContext ───────────────────────────────────

describe('resolveHelpContext', () => {
  it('khớp đúng tiền tố cho từng ngữ cảnh', () => {
    expect(resolveHelpContext('/practice/art-1').match).toBe('/practice/');
    expect(resolveHelpContext('/practice').match).toBe('/practice/');
    expect(resolveHelpContext('/word-chain').match).toBe('/word-chain');
    expect(resolveHelpContext('/learn').match).toBe('/learn');
    expect(resolveHelpContext('/learn/session/sess-1').match).toBe('/learn');
    expect(resolveHelpContext('/learn/words').match).toBe('/learn');
    expect(resolveHelpContext('/dictionary').match).toBe('/dictionary');
    expect(resolveHelpContext('/dictionary/extra').match).toBe('/dictionary');
    expect(resolveHelpContext('/create').match).toBe('/create');
    expect(resolveHelpContext('/stats').match).toBe('/stats');
    expect(resolveHelpContext('/').match).toBe('/');
  });

  it('route lạ rơi về mặc định *, không khớp nhầm tiền tố', () => {
    expect(resolveHelpContext('/settings').match).toBe('*');
    expect(resolveHelpContext('/articles').match).toBe('*');
    expect(resolveHelpContext('/route-khong-ton-tai').match).toBe('*');
    expect(resolveHelpContext('/learnxyz').match).toBe('*');
  });

  it('mọi ngữ cảnh có 2–4 gợi ý ngắn và có đúng 8 mục config', () => {
    expect(HELP_CONTEXT).toHaveLength(8);
    expect(HELP_CONTEXT[HELP_CONTEXT.length - 1].match).toBe('*');
    for (const entry of HELP_CONTEXT) {
      expect(entry.tips.length).toBeGreaterThanOrEqual(2);
      expect(entry.tips.length).toBeLessThanOrEqual(4);
      expect(entry.heading.length).toBeGreaterThan(0);
    }
  });
});

// ─── 2. filterHelpArticles ───────────────────────────────────

describe('filterHelpArticles + HELP_ARTICLES', () => {
  it('có đúng 7 bài với id phân biệt', () => {
    expect(HELP_ARTICLES).toHaveLength(7);
    expect(new Set(HELP_ARTICLES.map((a) => a.id)).size).toBe(7);
    for (const article of HELP_ARTICLES) {
      expect(article.body.length).toBeGreaterThanOrEqual(2);
      expect(article.keywords.length).toBeGreaterThan(0);
    }
  });

  it('lọc theo từ khoá có dấu, không dấu và theo nội dung', () => {
    expect(filterHelpArticles('nối từ').map((a) => a.id)).toContain('luat-choi-noi-tu');
    expect(filterHelpArticles('noi tu').map((a) => a.id)).toContain('luat-choi-noi-tu');
    expect(filterHelpArticles('NOT_LEMMA').map((a) => a.id)).toContain('luat-choi-noi-tu');
    expect(filterHelpArticles('dấu câu').map((a) => a.id)).toContain('luyen-go-hieu-qua');
    expect(filterHelpArticles('FSRS').map((a) => a.id)).toContain('hoc-tu-vong-on');
    expect(filterHelpArticles('CEFR').map((a) => a.id)).toContain('tu-dien-va-cefr');
  });

  it('ô trống trả toàn bộ; từ khoá lạ trả rỗng', () => {
    expect(filterHelpArticles('')).toHaveLength(7);
    expect(filterHelpArticles('   ')).toHaveLength(7);
    expect(filterHelpArticles('xyz-khong-bai-nao-khop-987')).toEqual([]);
  });

  it('bài Luật Nối Từ khớp luật hiện hành trong code', () => {
    const article = HELP_ARTICLES.find((a) => a.id === 'luat-choi-noi-tu')!;
    const text = article.body.join(' ');
    // Chỉ dạng gốc + cơ chế chặn theo lượt ở ván có cấp.
    expect(text).toContain('NOT_LEMMA');
    expect(text).toContain('OUT_OF_LEVEL');
    expect(text).toContain('NOT_IN_SYSTEM');
    expect(text).toContain('lần bị chặn thứ tư');
    // Timeout: mất mạng + chuyển lượt (luật chốt 2026-10-28).
    expect(text).toContain('chuyển lượt ngay');
    // Pool luỹ tiến kèm số từ.
    expect(text).toContain('3.729');
    expect(text).toContain('7.509');
    expect(text).toContain('13.654');
    expect(text).toContain('20.171');
    expect(text).toContain('22.330');
    // RP + thưởng chữ hiếm + sàn 0.
    expect(text).toContain('+30');
    expect(text).toContain('+2 RP');
    expect(text).toContain('không bao giờ xuống dưới 0');
    // Phòng tự huỷ khi không còn người thật.
    expect(text).toContain('tự huỷ khi không còn người thật');
  });
});

// ─── 3. Hiển thị / ẩn của HelpBubble ─────────────────────────

describe('HelpBubble — quy tắc ẩn/hiện', () => {
  it('danh sách screen trong ván gồm queue, game, custom-lobby', () => {
    expect(WORDCHAIN_IN_GAME_SCREENS).toEqual(['queue', 'game', 'custom-lobby']);
    expect(isWordChainInGameScreen('game')).toBe(true);
    expect(isWordChainInGameScreen('lobby')).toBe(false);
    expect(isWordChainInGameScreen(null)).toBe(false);
  });

  it('ẩn hẳn ở /practice/*', async () => {
    await renderAt('/practice/art-1');
    expect(launcher()).toBeNull();
    expect(panel()).toBeNull();
  });

  it('ở /word-chain: ẩn khi screen thuộc ván đang chạy', async () => {
    for (const screen of ['queue', 'game', 'custom-lobby'] as Screen[]) {
      await renderAt('/word-chain', screen);
      expect(launcher(), `screen=${screen}`).toBeNull();
    }
  });

  it('ở /word-chain: hiện ở sảnh và các screen ngoài ván', async () => {
    for (const screen of ['lobby', 'profile', 'custom-room', 'results', 'login'] as Screen[]) {
      await renderAt('/word-chain', screen);
      expect(launcher(), `screen=${screen}`).not.toBeNull();
    }
  });

  it('hiện ở từ điển/học từ dù store game đang ở screen trong ván', async () => {
    await renderAt('/dictionary', 'game');
    expect(launcher()).not.toBeNull();
    await renderAt('/learn', 'game');
    expect(launcher()).not.toBeNull();
  });

  it('mở panel bằng click: mặc định mục Gợi ý theo route hiện tại', async () => {
    await renderAt('/dictionary');
    await openPanel();
    expect(container.textContent).toContain('Mẹo tra từ điển');
    expect(tabByText('Gợi ý').getAttribute('aria-selected')).toBe('true');
  });

  it('đóng panel bằng Esc, launcher vẫn còn và nhận lại focus', async () => {
    await renderAt('/');
    await openPanel();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();
    expect(panel()).toBeNull();
    expect(launcher()).not.toBeNull();
    expect(document.activeElement).toBe(launcher());
  });

  it('đóng panel khi bấm ra ngoài', async () => {
    await renderAt('/');
    await openPanel();
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await flush();
    expect(panel()).toBeNull();
    expect(launcher()).not.toBeNull();
  });
});

// ─── 4–6. Các mục trong panel ────────────────────────────────

describe('HelpBubble — các mục trong panel', () => {
  it('mục Góp ý render form khi chưa đăng nhập và gửi được', async () => {
    await renderAt('/stats');
    await openPanel();
    await act(async () => {
      tabByText('Góp ý').click();
    });
    await flush();

    const textarea = container.querySelector('#help-feedback-message') as HTMLTextAreaElement;
    const emailInput = container.querySelector('#help-feedback-contact-email') as HTMLInputElement;
    expect(textarea).not.toBeNull();
    expect(emailInput).not.toBeNull();
    // Dòng kỳ vọng trung thực dưới form.
    expect(container.textContent).toContain('một người vận hành');
    expect(container.textContent).toContain('trong ít ngày');

    await act(async () => {
      setFieldValue(textarea, 'Trang Thống kê tải chậm khi mở buổi sáng');
    });
    await flush();
    await act(async () => {
      buttonByText('Gửi góp ý').click();
    });
    await flush();
    expect(vi.mocked(submitFeedback)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(submitFeedback).mock.calls[0][0].message).toBe(
      'Trang Thống kê tải chậm khi mở buổi sáng',
    );
    expect(container.textContent).toContain('Đã gửi góp ý');
    // Panel vẫn mở sau khi gửi (chỉ form đổi trạng thái).
    expect(panel()).not.toBeNull();
  });

  it('mục Hướng dẫn: lọc tức thì, mở bài trong panel, quay lại danh sách', async () => {
    await renderAt('/');
    await openPanel();
    await act(async () => {
      tabByText('Hướng dẫn').click();
    });
    await flush();
    expect(container.textContent).toContain('Luật chơi Nối Từ');
    expect(container.textContent).toContain('Cách luyện gõ hiệu quả');

    const search = container.querySelector('#help-article-search') as HTMLInputElement;
    await act(async () => {
      setFieldValue(search, 'noi tu');
    });
    await flush();
    expect(container.textContent).toContain('Luật chơi Nối Từ');
    expect(container.textContent).not.toContain('Cách luyện gõ hiệu quả');

    await act(async () => {
      buttonContaining('Luật chơi Nối Từ').click();
    });
    await flush();
    expect(container.textContent).toContain('NOT_LEMMA');
    expect(container.textContent).toContain('22.330');

    await act(async () => {
      buttonByText('← Tất cả hướng dẫn').click();
    });
    await flush();
    expect(container.textContent).toContain('Luật chơi Nối Từ');
  });

  it('mục Hướng dẫn: không kết quả → gợi ý chuyển sang mục Góp ý và chuyển được', async () => {
    await renderAt('/');
    await openPanel();
    await act(async () => {
      tabByText('Hướng dẫn').click();
    });
    await flush();
    const search = container.querySelector('#help-article-search') as HTMLInputElement;
    await act(async () => {
      setFieldValue(search, 'xyz-khong-bai-nao-khop-987');
    });
    await flush();
    expect(container.textContent).toContain('Không tìm thấy bài hướng dẫn nào');
    await act(async () => {
      buttonByText('Chuyển sang mục Góp ý →').click();
    });
    await flush();
    expect(tabByText('Góp ý').getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('#help-feedback-message')).not.toBeNull();
  });

  it('mục Tra từ nhanh: gợi ý theo tiền tố, bấm kết quả mở WordPopup, đóng popup không đóng panel', async () => {
    vi.mocked(searchWordSuggestions).mockResolvedValue([
      { word: 'resilient', cefr_level: 'B2' },
    ]);
    vi.mocked(lookupWord).mockResolvedValue({
      status: 'success',
      result: {
        word: 'resilient',
        phonetic: '/rɪˈzɪliənt/',
        audio_url: null,
        audio_gain: 1,
        cefr_level: 'B2',
        cefr_suggested: false,
        cefr_basis: null,
        level_inherited: false,
        family_root: null,
        definitions: [
          { pos: 'adjective', meaning_en: 'able to recover quickly', meaning_vi: 'kiên cường', example: null },
        ],
        family: null,
        form_of: null,
        forms: [],
        source: 'test',
        cached: false,
      },
    });

    await renderAt('/dictionary');
    await openPanel();
    await act(async () => {
      tabByText('Tra từ nhanh').click();
    });
    await flush();

    const input = container.querySelector('#help-lookup-input') as HTMLInputElement;
    await act(async () => {
      setFieldValue(input, 'res');
    });
    // Debounce 250ms của mục Tra từ nhanh.
    await sleepReal(400);
    const suggestion = buttonContaining('resilient');
    expect(suggestion).toBeTruthy();

    // Neo theo rect: jsdom trả rect 0 — gắn rect giả để khẳng định
    // toạ độ truyền vào WordPopup xuất phát từ phần tử được bấm.
    (suggestion as HTMLElement).getBoundingClientRect = () =>
      ({ left: 120, bottom: 300, top: 256, right: 260, width: 140, height: 44, x: 120, y: 256, toJSON: () => ({}) }) as DOMRect;
    await act(async () => {
      suggestion.click();
    });
    await flush();

    const popupEl = document.body.querySelector('[data-word-popup="resilient"]') as HTMLElement;
    expect(popupEl).not.toBeNull();
    // Popup mở ngay dưới điểm neo (WordPopup cộng 24px vào y=bottom).
    expect(popupEl.style.left).toBe('120px');
    expect(popupEl.style.top).toBe('324px');
    expect(container.textContent).toContain('kiên cường');
    // Panel vẫn mở khi popup mở.
    expect(panel()).not.toBeNull();

    // Đóng popup bằng nút × của popup: panel không đóng theo.
    const closeBtn = popupEl.querySelector('button[aria-label="Đóng tra từ"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });
    await flush();
    expect(document.body.querySelector('[data-word-popup="resilient"]')).toBeNull();
    expect(panel()).not.toBeNull();
  });

  it('mục Tra từ nhanh: không có gợi ý → thông báo nhẹ, không lỗi thô', async () => {
    vi.mocked(searchWordSuggestions).mockResolvedValue([]);
    await renderAt('/dictionary');
    await openPanel();
    await act(async () => {
      tabByText('Tra từ nhanh').click();
    });
    await flush();
    const input = container.querySelector('#help-lookup-input') as HTMLInputElement;
    await act(async () => {
      setFieldValue(input, 'zzz');
    });
    await sleepReal(400);
    expect(container.textContent).toContain('Chưa có gợi ý nào cho');
    expect(container.textContent).not.toContain('TypeError');
  });
});
