// @vitest-environment jsdom
/**
 * Test B8 (Đợt 3 chương trình 7/11) — cụm nửa vời quanh thẻ từ và
 * tra từ. Khoá hành vi:
 *
 *  1. Popup bài luyện (WordLookup, đúng đường PracticePage có ngữ
 *     cảnh): tra THÀNH CÔNG → ghi lịch sử qua POST
 *     /api/dictionary/history ĐÚNG 1 lần với {word, cefr, gloss}
 *     (cùng cơ chế/hợp đồng với trang Từ điển); đường ghi vết ôn
 *     cũ (POST /api/vocab/lookups) vẫn chạy nguyên.
 *  2. WordLookup KHÔNG ngữ cảnh (đường Thống kê/Sổ từ): vẫn ghi
 *     lịch sử — lịch sử không phụ thuộc ngữ cảnh bài.
 *  3. WordLookup của KHÁCH: ghi localStorage (luật khách hiện
 *     hành), KHÔNG gọi API lịch sử.
 *  4. Tra KHÔNG thấy → không ghi lịch sử ở cả hai popup.
 *  5. Popup trong game (WordPopup): hiện nút sao Lưu ở dòng tiêu đề
 *     (aria-label "Lưu từ này"; trước đây là nút chữ cuối thẻ, user
 *     chốt 2026-11-04 chuyển lên tiêu đề); bấm → POST favorite cùng
 *     đường API như popup bài luyện → sao thành "Đã lưu — bấm để bỏ
 *     lưu"; đồng thời ghi lịch sử server 1 lần.
 *  6. WordPopup mở từ đã lưu (GET favorite trả saved=true) → sao
 *     hiện "Đã lưu" ngay, không cần bấm trước.
 *  7. Trạng thái audio TRUNG THỰC ở cả hai popup: từ không có
 *     audio_url → hiện "Chưa có audio"; từ có audio → KHÔNG hiện
 *     dòng đó và có nút phát âm.
 *  8. WordPopup (user chốt 2026-11-04): dòng phiên âm ở tiêu đề kèm
 *     NGHĨA TÓM TẮT — nghĩa tiếng Việt đầu tiên của định nghĩa đầu
 *     tiên mỗi loại từ (tách ';' lấy cụm đầu) kèm viết tắt loại từ,
 *     các nhóm nối bằng ", ", tối đa 3 nhóm; loại từ không có nghĩa
 *     tiếng Việt bị bỏ qua.
 *  9. WordPopup KHÔNG còn hiện ví dụ (chỉ trang Từ điển chi tiết
 *     mới có — DictionaryPage render bằng code riêng, không đổi).
 * 10. WordLookup (thẻ tra từ trang luyện — component KHÁC WordPopup)
 *     áp ĐÚNG 4 thay đổi 2026-11-04 như WordPopup: nghĩa tóm tắt
 *     cùng dòng phiên âm (helper dùng chung buildGlossSummary),
 *     bỏ ví dụ, sao Lưu lên dòng tiêu đề (cùng cơ chế favorite),
 *     thanh trượt âm lượng phát âm từ cạnh nút Phát âm (chung
 *     setting wordVolume, chỉ hiện khi có audio_url).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { MemoryRouter, Route, Routes } from 'react-router-dom';
import WordLookup from '../../components/WordLookup';
import WordPopup from '../../components/dictionary/WordPopup';
import DictionaryPage from '../../pages/DictionaryPage';
import { AuthPromptProvider } from '../../components/authprompt/AuthPrompt';
import { useAuthStore } from '../../stores/useAuthStore';
import { DEFAULT_SETTINGS, useSettingsStore } from '../../hooks/useSettings';
import { clearSessionWordCache } from '../../hooks/useWordNavigation';
import { DICTIONARY_HISTORY_STORAGE_KEY } from '../../services/dictionaryHistory';

const SERENE_BODY = {
  word: 'serene',
  phonetic: '/sɪˈriːn/',
  audio_url: null,
  definitions: [
    {
      pos: 'adjective',
      meaning_en: 'calm and peaceful',
      meaning_vi: 'yên bình',
      example: null,
    },
  ],
  cefr_level: 'B1',
  source: 'kaikki+fvdp',
};

const RUN_BODY = {
  word: 'run',
  phonetic: '/rʌn/',
  audio_url: null,
  definitions: [
    {
      pos: 'verb',
      meaning_en: 'to move swiftly on foot',
      meaning_vi: 'chạy; điều hành',
      example: 'I run every morning.',
    },
    {
      pos: 'noun',
      meaning_en: 'an act of running',
      meaning_vi: 'cuộc chạy bộ; lượt chạy',
      example: null,
    },
    {
      // Không có nghĩa tiếng Việt → bị bỏ qua ở dòng tóm tắt.
      pos: 'adjective',
      meaning_en: 'done while running',
      meaning_vi: null,
      example: null,
    },
    {
      // Định nghĩa verb thứ hai: KHÔNG được chen vào dòng tóm tắt
      // (chỉ lấy định nghĩa đầu tiên của mỗi loại từ).
      pos: 'verb',
      meaning_en: 'to operate or function',
      meaning_vi: 'vận hành',
      example: null,
    },
  ],
  cefr_level: 'A1',
  source: 'kaikki+fvdp',
};

const VIVID_BODY = {
  word: 'vivid',
  phonetic: '/ˈvɪvɪd/',
  audio_url: 'https://example.org/vivid.mp3',
  definitions: [
    {
      pos: 'adjective',
      meaning_en: 'producing powerful feelings or strong, clear images in the mind',
      meaning_vi: 'sống động',
      example: null,
    },
  ],
  cefr_level: 'B2',
  source: 'kaikki+fvdp',
};

class FakeAudio {
  static instances: FakeAudio[] = [];
  src: string;
  preload = '';
  currentTime = 0;
  volume = 1;
  playbackRate = 1;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn(() => {});

  constructor(src?: string) {
    this.src = src ?? '';
    FakeAudio.instances.push(this);
  }
}

interface FetchCall {
  url: string;
  method: string;
  body: any;
}

let fetchCalls: FetchCall[] = [];
let favoriteSaved = false;

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown, opts?: { method?: string; body?: string }) => {
      const url = String(rawUrl);
      const method = opts?.method ?? 'GET';
      const body = opts?.body ? JSON.parse(opts.body) : undefined;
      fetchCalls.push({ url, method, body });

      const respond = (status: number, payload: unknown) => ({
        status,
        ok: status >= 200 && status < 300,
        json: async () => payload,
      });

      if (url.startsWith('/api/wordchain/words/lookup')) {
        if (url.includes('word=serene')) return respond(200, SERENE_BODY);
        if (url.includes('word=vivid')) return respond(200, VIVID_BODY);
        if (url.includes('word=run')) return respond(200, RUN_BODY);
        return respond(404, {});
      }
      if (url.startsWith('/api/wordchain/words/search')) {
        return respond(200, { suggestions: [] });
      }
      if (url === '/api/vocab/lookups' && method === 'POST') {
        return respond(200, { queued: true, word: body?.word, saved: false });
      }
      if (url.includes('/favorite')) {
        if (method === 'GET') return respond(200, { saved: favoriteSaved });
        favoriteSaved = body?.saved === true;
        return respond(200, { saved: favoriteSaved });
      }
      if (url === '/api/dictionary/history' && method === 'POST') {
        return respond(201, { item: null });
      }
      if (url.startsWith('/api/dictionary/history') && method === 'GET') {
        return respond(200, { items: [] });
      }
      return respond(404, {});
    }),
  );
}

let container: HTMLDivElement;
let root: Root;

async function flush(times = 4) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function renderWordLookup(props: Record<string, unknown>) {
  await act(async () => {
    root.render(
      createElement(WordLookup, {
        position: { x: 10, y: 10 },
        onClose: () => {},
        ...props,
      } as any),
    );
  });
  await flush();
}

async function renderWordPopup(word: string) {
  await act(async () => {
    root.render(
      createElement(WordPopup, {
        word,
        position: { x: 10, y: 10 },
        onClose: () => {},
      } as any),
    );
  });
  await flush();
}

function asGuest() {
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
}

function asLoggedIn() {
  useAuthStore.setState({
    account: { id: 'acc-b8-test', email: 'b8@example.com', displayName: 'B8' },
    isAuthenticated: true,
    isLoading: false,
  });
}

function historyPosts(): FetchCall[] {
  return fetchCalls.filter((c) => c.url === '/api/dictionary/history' && c.method === 'POST');
}

/** Nút sao Lưu của WordPopup: nhận diện bằng aria-label (chữ trạng
 *  thái sống ở aria-label/title; mặt nút là icon sao — ĐỢT 1 BIG
 *  UPDATE: Lucide Star thay glyph ★/☆, trạng thái đã lưu thể hiện
 *  bằng fill của svg: 'currentColor' khi đã lưu, 'none' khi chưa). */
function findSaveStar(): HTMLButtonElement | null {
  return container.querySelector(
    'button[aria-label="Lưu từ này"], button[aria-label="Đã lưu — bấm để bỏ lưu"], button[aria-label="Đang lưu…"]',
  );
}

function starFill(btn: HTMLButtonElement): string | null {
  return btn.querySelector('svg')?.getAttribute('fill') ?? null;
}

beforeEach(() => {
  FakeAudio.instances = [];
  vi.stubGlobal('Audio', FakeAudio);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  clearSessionWordCache();
  favoriteSaved = false;
  stubFetch();
  // Store settings là state module dùng chung: reset về mặc định để
  // các test âm lượng không rò rỉ sang nhau.
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('B8 — WordLookup (popup bài luyện) ghi lịch sử tra từ', () => {
  it('có ngữ cảnh bài: POST lịch sử đúng 1 lần {word, cefr, gloss}; đường ghi vết ôn cũ vẫn chạy', async () => {
    asLoggedIn();
    await renderWordLookup({
      word: 'serene',
      context: { articleId: 'article-1', segmentIndex: 2, sentence: 'A serene lake.' },
    });
    expect(container.textContent).toContain('yên bình');

    const posts = historyPosts();
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ word: 'serene', cefr: 'B1', gloss: 'yên bình' });

    const lookups = fetchCalls.filter(
      (c) => c.url === '/api/vocab/lookups' && c.method === 'POST',
    );
    expect(lookups).toHaveLength(1);
    expect(localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY)).toBeNull();
  });

  it('không ngữ cảnh (Thống kê/Sổ từ): vẫn ghi lịch sử server đúng 1 lần', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'serene' });
    expect(container.textContent).toContain('yên bình');
    expect(historyPosts()).toHaveLength(1);
    expect(historyPosts()[0].body).toEqual({ word: 'serene', cefr: 'B1', gloss: 'yên bình' });
  });

  it('khách: ghi localStorage đúng 1 mục, KHÔNG gọi API lịch sử', async () => {
    asGuest();
    await renderWordLookup({
      word: 'serene',
      context: { articleId: 'article-1', segmentIndex: 0, sentence: 'A serene lake.' },
    });
    expect(container.textContent).toContain('yên bình');

    const raw = localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY);
    const local = raw ? JSON.parse(raw) : [];
    expect(local).toHaveLength(1);
    expect(local[0].word).toBe('serene');
    expect(local[0].count).toBe(1);
    expect(local[0].cefr).toBe('B1');
    expect(local[0].gloss).toBe('yên bình');
    expect(historyPosts()).toHaveLength(0);
  });

  it('tra không thấy → không ghi lịch sử (server lẫn local)', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'zzzqx' });
    expect(container.textContent).toContain('Chưa có nghĩa của từ này');
    expect(historyPosts()).toHaveLength(0);
    expect(localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY)).toBeNull();
  });
});

describe('B8 — WordPopup (popup trong game): Lưu + lịch sử + audio', () => {
  it('sao Lưu ở dòng tiêu đề; bấm → POST favorite {saved:true} → sao thành Đã lưu; ghi lịch sử 1 lần', async () => {
    asLoggedIn();
    await renderWordPopup('serene');
    expect(container.textContent).toContain('yên bình');

    const saveStar = findSaveStar();
    expect(saveStar).toBeTruthy();
    expect(saveStar!.getAttribute('aria-label')).toBe('Lưu từ này');
    expect(starFill(saveStar!)).toBe('none');
    // Sao nằm ở vùng TIÊU ĐỀ: không thuộc vùng nội dung cuộn được,
    // và đứng TRƯỚC nút đóng × trong thứ tự DOM.
    const scrollArea = container.querySelector('.overflow-y-auto');
    expect(scrollArea?.contains(saveStar!)).toBe(false);
    const closeButton = container.querySelector('button[aria-label="Đóng tra từ"]');
    expect(closeButton).toBeTruthy();
    expect(
      saveStar!.compareDocumentPosition(closeButton!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await act(async () => {
      saveStar!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush(2);

    const favPosts = fetchCalls.filter(
      (c) => c.url.includes('/favorite') && c.method === 'POST',
    );
    expect(favPosts).toHaveLength(1);
    expect(favPosts[0].url).toContain('/api/vocab/words/serene/favorite');
    expect(favPosts[0].body).toEqual({ saved: true });
    const savedStar = findSaveStar();
    expect(savedStar).toBeTruthy();
    expect(savedStar!.getAttribute('aria-label')).toBe('Đã lưu — bấm để bỏ lưu');
    expect(starFill(savedStar!)).toBe('currentColor');

    const posts = historyPosts();
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ word: 'serene', cefr: 'B1', gloss: 'yên bình' });
  });

  it('từ đã lưu từ trước (GET favorite = true) → mở popup sao đã hiện Đã lưu', async () => {
    favoriteSaved = true;
    asLoggedIn();
    await renderWordPopup('serene');
    expect(container.textContent).toContain('yên bình');
    const saveStar = findSaveStar();
    expect(saveStar).toBeTruthy();
    expect(saveStar!.getAttribute('aria-label')).toBe('Đã lưu — bấm để bỏ lưu');
    expect(starFill(saveStar!)).toBe('currentColor');
  });

  it('tra không thấy trong game → không ghi lịch sử, không hiện sao Lưu', async () => {
    asLoggedIn();
    await renderWordPopup('zzzqx');
    expect(container.textContent).toContain('Chưa có nghĩa của từ');
    expect(historyPosts()).toHaveLength(0);
    expect(findSaveStar()).toBeNull();
  });
});

describe('WordPopup — dòng nghĩa tóm tắt cạnh phiên âm + bỏ ví dụ (2026-11-04)', () => {
  it('dòng phiên âm kèm tóm tắt: viết tắt loại từ + cụm nghĩa đầu, nối bằng ", "; loại không có nghĩa VI bị bỏ qua', async () => {
    asLoggedIn();
    await renderWordPopup('run');

    const titleLine = container.querySelector('[aria-live="polite"]');
    expect(titleLine).toBeTruthy();
    expect(titleLine!.textContent).toContain('/rʌn/');
    // verb lấy cụm đầu 'chạy' (không phải 'điều hành'), noun lấy
    // 'cuộc chạy bộ'; định nghĩa verb thứ hai ('vận hành') không chen vào.
    expect(titleLine!.textContent).toContain('· v. chạy, n. cuộc chạy bộ');
    expect(titleLine!.textContent).not.toContain('vận hành');
    expect(titleLine!.textContent).not.toContain('adj.');

    // Phần định nghĩa chi tiết bên dưới vẫn nguyên (nghĩa đầy đủ).
    expect(container.textContent).toContain('to move swiftly on foot');
    expect(container.textContent).toContain('chạy; điều hành');
  });

  it('một loại từ duy nhất: tóm tắt vẫn hiện cạnh phiên âm (adj. yên bình)', async () => {
    asLoggedIn();
    await renderWordPopup('serene');
    const titleLine = container.querySelector('[aria-live="polite"]');
    expect(titleLine!.textContent).toContain('/sɪˈriːn/');
    expect(titleLine!.textContent).toContain('· adj. yên bình');
  });

  it('KHÔNG còn ví dụ trong thẻ nhanh', async () => {
    asLoggedIn();
    await renderWordPopup('run');
    expect(container.textContent).toContain('cuộc chạy bộ');
    expect(container.textContent).not.toContain('I run every morning.');
  });
});

describe('WordPopup — thanh trượt âm lượng phát âm từ tại điểm dùng (2026-11-04)', () => {
  it('từ có audio: slider hiện đúng wordVolume của store; trượt → store cập nhật + nhãn % đổi theo', async () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, wordVolume: 70 } });
    asLoggedIn();
    await renderWordPopup('vivid');

    const slider = container.querySelector(
      'input[aria-label="Âm lượng phát âm từ"]',
    ) as HTMLInputElement | null;
    expect(slider).toBeTruthy();
    expect(slider!.value).toBe('70');
    expect(container.textContent).toContain('70%');

    // Kéo slider: phải qua native setter để React nhận biết thay đổi.
    const setNativeValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setNativeValue.call(slider!, '40');
      slider!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush(2);

    expect(useSettingsStore.getState().settings.wordVolume).toBe(40);
    expect(container.textContent).toContain('40%');
  });

  it('từ không có audio → không hiện thanh trượt âm lượng', async () => {
    asLoggedIn();
    await renderWordPopup('serene');
    expect(container.textContent).toContain('Chưa có audio cho từ này');
    expect(container.querySelector('input[aria-label="Âm lượng phát âm từ"]')).toBeNull();
  });
});

describe('WordLookup — 4 thay đổi thẻ nhanh như WordPopup (2026-11-04)', () => {
  /** Dòng phiên âm của WordLookup: div font-mono chứa chuỗi IPA. */
  function findPhoneticLine(ipa: string): Element | undefined {
    return Array.from(container.querySelectorAll('.font-mono')).find((el) =>
      el.textContent?.includes(ipa),
    );
  }

  it('dòng phiên âm kèm tóm tắt nghĩa: viết tắt loại từ + cụm đầu, nối ", "; loại không có nghĩa VI bị bỏ qua', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'run' });

    const phoneticLine = findPhoneticLine('/rʌn/');
    expect(phoneticLine).toBeTruthy();
    expect(phoneticLine!.textContent).toContain('· v. chạy, n. cuộc chạy bộ');
    // Định nghĩa verb thứ hai ('vận hành') không chen vào dòng tóm tắt.
    expect(phoneticLine!.textContent).not.toContain('vận hành');
    expect(phoneticLine!.textContent).not.toContain('adj.');
    // Định nghĩa chi tiết bên dưới vẫn nguyên nghĩa đầy đủ.
    expect(container.textContent).toContain('chạy; điều hành');
  });

  it('KHÔNG còn ví dụ trong thẻ trang luyện', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'run' });
    expect(container.textContent).toContain('cuộc chạy bộ');
    expect(container.textContent).not.toContain('I run every morning.');
  });

  it('sao Lưu ở dòng tiêu đề (không còn nút chữ cuối thẻ); bấm → POST favorite → sao thành Đã lưu', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'serene' });
    expect(container.textContent).toContain('yên bình');

    const saveStar = findSaveStar();
    expect(saveStar).toBeTruthy();
    expect(saveStar!.getAttribute('aria-label')).toBe('Lưu từ này');
    expect(starFill(saveStar!)).toBe('none');
    // Sao ở vùng TIÊU ĐỀ: ngoài vùng nội dung cuộn, trước nút đóng.
    const scrollArea = container.querySelector('.overflow-y-auto');
    expect(scrollArea?.contains(saveStar!)).toBe(false);
    const closeButton = container.querySelector('button[aria-label="Đóng tra từ"]');
    expect(closeButton).toBeTruthy();
    expect(
      saveStar!.compareDocumentPosition(closeButton!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Khối nút chữ cuối thẻ đã biến mất hẳn.
    expect(container.textContent).not.toContain('Lưu từ này');

    await act(async () => {
      saveStar!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush(2);

    const favPosts = fetchCalls.filter(
      (c) => c.url.includes('/favorite') && c.method === 'POST',
    );
    expect(favPosts).toHaveLength(1);
    expect(favPosts[0].url).toContain('/api/vocab/words/serene/favorite');
    expect(favPosts[0].body).toEqual({ saved: true });
    const savedStar = findSaveStar();
    expect(savedStar).toBeTruthy();
    expect(savedStar!.getAttribute('aria-label')).toBe('Đã lưu — bấm để bỏ lưu');
    expect(starFill(savedStar!)).toBe('currentColor');
  });

  it('tra không thấy → không hiện sao Lưu', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'zzzqx' });
    expect(container.textContent).toContain('Chưa có nghĩa của từ này');
    expect(findSaveStar()).toBeNull();
  });

  it('từ có audio: slider âm lượng hiện cạnh nút Phát âm đúng wordVolume của store; trượt → store cập nhật', async () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, wordVolume: 70 } });
    asLoggedIn();
    await renderWordLookup({ word: 'vivid' });

    const slider = container.querySelector(
      'input[aria-label="Âm lượng phát âm từ"]',
    ) as HTMLInputElement | null;
    expect(slider).toBeTruthy();
    expect(slider!.value).toBe('70');
    expect(container.textContent).toContain('70%');

    const setNativeValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setNativeValue.call(slider!, '40');
      slider!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush(2);

    expect(useSettingsStore.getState().settings.wordVolume).toBe(40);
    expect(container.textContent).toContain('40%');
  });

  it('từ không có audio → không hiện thanh trượt âm lượng', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'serene' });
    expect(container.textContent).toContain('Chưa có audio cho từ này');
    expect(container.querySelector('input[aria-label="Âm lượng phát âm từ"]')).toBeNull();
  });
});

describe('B8 — trạng thái audio trung thực ở các popup', () => {
  it('WordLookup: từ không audio → hiện "Chưa có audio"; từ có audio → không hiện, có nút phát âm', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'serene' });
    expect(container.textContent).toContain('Chưa có audio cho từ này');
    expect(container.querySelector('button[aria-label="Phát âm: Phát âm"]')).toBeNull();

    clearSessionWordCache();
    await renderWordLookup({ word: 'vivid' });
    expect(container.textContent).toContain('sống động');
    expect(container.textContent).not.toContain('Chưa có audio');
    expect(container.querySelector('button[aria-label="Phát âm: Phát âm"]')).not.toBeNull();
  });

  it('DictionaryPage: từ không audio (audio_url=null) → hiện "Chưa có audio" thay cho nút nghe', async () => {
    asLoggedIn();
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ['/dictionary?word=serene'] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: '/dictionary',
              element: createElement(AuthPromptProvider, null, createElement(DictionaryPage)),
            }),
          ),
        ),
      );
    });
    await flush();
    expect(container.textContent).toContain('yên bình');
    expect(container.textContent).toContain('Chưa có audio cho từ này');
    expect(container.querySelector('button[aria-label="Phát âm: Phát âm"]')).toBeNull();
  });

  it('WordPopup: từ không audio → hiện "Chưa có audio"; từ có audio → không hiện, có nút phát âm', async () => {
    asLoggedIn();
    await renderWordPopup('serene');
    expect(container.textContent).toContain('Chưa có audio cho từ này');
    expect(container.querySelector('button[aria-label="Phát âm"]')).toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    clearSessionWordCache();
    await renderWordPopup('vivid');
    expect(container.textContent).toContain('sống động');
    expect(container.textContent).not.toContain('Chưa có audio');
    expect(container.querySelector('button[aria-label="Phát âm"]')).not.toBeNull();
  });
});
