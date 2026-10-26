// @vitest-environment jsdom
/**
 * Test FE đợt TTS — ArticleExportButtons:
 *
 *  1. Bấm "Xuất PDF" → fetch đúng URL export?format=pdf kèm
 *     credentials, tải blob xuống với tên từ Content-Disposition.
 *  2. Không có Content-Disposition → tên tệp tự sinh slug từ tiêu đề.
 *  3. Server trả lỗi JSON → hiện message lỗi nhỏ dưới nút (role=alert),
 *     không tạo tải xuống.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import ArticleExportButtons from '../../components/ArticleExportButtons';

let container: HTMLDivElement;
let root: Root;
let fetchCalls: { url: string; init?: unknown }[] = [];
let downloadedNames: string[] = [];
let createObjectURLCalls: number;

const originalAnchorClick = HTMLAnchorElement.prototype.click;

function stubFetchOk(disposition: string | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown, init?: unknown) => {
      fetchCalls.push({ url: String(rawUrl), init });
      return {
        ok: true,
        status: 200,
        headers: {
          get: (name: string) =>
            name.toLowerCase() === 'content-disposition' ? disposition : null,
        },
        blob: async () => new Blob(['%PDF-fake'], { type: 'application/pdf' }),
        json: async () => ({}),
      };
    }),
  );
}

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
  await flush(3);
}

function buttonByLabel(label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (b) => b.getAttribute('aria-label') === label,
  ) as HTMLButtonElement | undefined;
}

async function renderButtons(props: { articleId: string; title?: string; size?: 'md' | 'sm' }) {
  await act(async () => {
    root.render(createElement(ArticleExportButtons, props));
  });
  await flush(2);
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  fetchCalls = [];
  downloadedNames = [];
  createObjectURLCalls = 0;
  // jsdom không có createObjectURL/revokeObjectURL — gắn bản ghi nhận.
  (URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => {
    createObjectURLCalls += 1;
    return 'blob:mock-export';
  });
  (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn(() => {});
  // Chặn điều hướng thật của thẻ <a download>: chỉ ghi lại tên tệp.
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    downloadedNames.push(this.download);
  };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  HTMLAnchorElement.prototype.click = originalAnchorClick;
});

describe('ArticleExportButtons', () => {
  it('bấm Xuất PDF → fetch đúng URL + credentials, tải xuống với tên từ Content-Disposition', async () => {
    stubFetchOk('attachment; filename="bai-mau-dep.pdf"');
    await renderButtons({ articleId: 'art-1', title: 'Bài mẫu' });

    const pdfBtn = buttonByLabel('Xuất PDF');
    expect(pdfBtn).toBeTruthy();
    expect(buttonByLabel('Xuất Word')).toBeTruthy();
    await click(pdfBtn!);

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe('/api/practice/art-1/export?format=pdf');
    expect(fetchCalls[0].init).toMatchObject({ credentials: 'include' });
    expect(createObjectURLCalls).toBe(1);
    expect(downloadedNames).toEqual(['bai-mau-dep.pdf']);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('bấm Xuất Word không có Content-Disposition → tên tệp slug từ tiêu đề + .docx', async () => {
    stubFetchOk(null);
    await renderButtons({ articleId: 'art-2', title: 'Bài Học Tiếng Anh!' });

    await click(buttonByLabel('Xuất Word')!);

    expect(fetchCalls[0].url).toBe('/api/practice/art-2/export?format=docx');
    expect(downloadedNames).toEqual(['bai-hoc-tieng-anh.docx']);
  });

  it('server trả lỗi JSON → hiện message dưới nút, không tải xuống', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (rawUrl: unknown, init?: unknown) => {
        fetchCalls.push({ url: String(rawUrl), init });
        return {
          ok: false,
          status: 404,
          headers: { get: () => null },
          blob: async () => new Blob([]),
          json: async () => ({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài để xuất' } }),
        };
      }),
    );
    await renderButtons({ articleId: 'art-missing', title: 'Bài không có' });

    await click(buttonByLabel('Xuất PDF')!);

    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain('Không tìm thấy bài để xuất');
    expect(downloadedNames).toEqual([]);
    expect(createObjectURLCalls).toBe(0);
  });
});
