// @vitest-environment jsdom
/**
 * Test FE đợt TTS — mode "Từ văn bản" của CreatePage:
 *
 *  1. Tab thứ ba "Từ văn bản" hiện và chuyển được; dropzone văn bản
 *     có accept đúng .txt,.md,.docx,.pdf; mô tả trung thực về giọng
 *     đọc AI hiện dưới dropzone.
 *  2. Chọn tệp .exe phía client → báo lỗi định dạng, không nhận tệp.
 *  3. Submit văn bản → XHR POST tới /api/practice/upload-document
 *     (không phải endpoint media), sau đó trạng thái processing hiện
 *     hệ stage văn bản + văn giải thích TTS + "Đã đọc X/Y câu".
 *  4. Helper thuần: stageListForMode / stageListForTotal /
 *     weightedProgress / computePercent cho job văn bản (stageTotal=6
 *     của văn bản KHÔNG bị hiểu thành 6 stage media).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import CreatePage, {
  DOC_ACCEPTED_EXTENSIONS,
  DOC_MAX_FILE_SIZE,
  DOC_STAGE_LIST,
  stageListForMode,
  stageListForTotal,
  weightedProgress,
  computePercent,
} from '../../pages/CreatePage';
import { useAuthStore } from '../../stores/useAuthStore';

const ACCOUNT = { id: 'acc-1', email: 'demo@example.com', displayName: 'Demo', avatar: '👤' };

// ─── Mock XMLHttpRequest: ghi lại mọi lượt mở/gửi, trả 202 { jobId } ───
interface XhrRecord {
  method: string;
  url: string;
  body: unknown;
}

let xhrRecords: XhrRecord[] = [];

class MockXMLHttpRequest {
  static instances: MockXMLHttpRequest[] = [];
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  withCredentials = false;
  status = 0;
  responseText = '';
  private _method = '';
  private _url = '';

  constructor() {
    MockXMLHttpRequest.instances.push(this);
  }

  open(method: string, url: string) {
    this._method = method;
    this._url = url;
  }

  setRequestHeader() {}

  send(body: unknown) {
    xhrRecords.push({ method: this._method, url: this._url, body });
    this.status = 202;
    this.responseText = JSON.stringify({ jobId: 'job-doc-1' });
    // onload được gán trước send() trong uploadFileWithProgress.
    this.onload?.();
  }

  abort() {
    this.onabort?.();
  }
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

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function selectDocFile(file: File) {
  const input = container.querySelector<HTMLInputElement>('[data-testid="document-file-input"]');
  expect(input).not.toBeNull();
  Object.defineProperty(input!, 'files', { value: [file], configurable: true });
  await act(async () => {
    input!.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush(2);
}

async function renderCreate() {
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(CreatePage)));
  });
  await flush(6);
}

async function switchToDocument() {
  const tab = buttonByText('Từ văn bản');
  expect(tab).toBeTruthy();
  await click(tab!);
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  xhrRecords = [];
  MockXMLHttpRequest.instances = [];
  // Tài khoản đăng nhập: bỏ qua danh tính khách, form hiện thẳng.
  useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
  vi.stubGlobal('XMLHttpRequest', MockXMLHttpRequest);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown) => {
      const url = String(rawUrl);
      const respond = (status: number, payload: unknown) => ({
        status,
        ok: status >= 200 && status < 300,
        json: async () => payload,
      });
      // Poll job văn bản: đang ở bước tổng hợp giọng, đã đọc 3/10 câu.
      if (url.includes('/api/practice/job/')) {
        return respond(200, {
          status: 'processing',
          stage: 'synthesizing',
          stageIndex: 4,
          stageTotal: 6,
          subDone: 3,
          subTotal: 10,
        });
      }
      return respond(404, {});
    }),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
});

describe('CreatePage — mode Từ văn bản', () => {
  it('tab "Từ văn bản" hiện, chuyển được; dropzone có accept đúng + mô tả giọng AI', async () => {
    await renderCreate();
    await switchToDocument();

    const input = container.querySelector<HTMLInputElement>('[data-testid="document-file-input"]');
    expect(input).not.toBeNull();
    expect(input!.getAttribute('accept')).toBe('.txt,.md,.docx,.pdf');
    expect(container.querySelector('#document-title')).not.toBeNull();
    expect(container.textContent).toContain(
      'Bài sẽ được đọc bằng giọng đọc AI (text-to-speech)',
    );
    expect(container.textContent).toContain('Dung lượng tối đa: 10 MB');
    // Cột phụ "Các bước xử lý" theo hệ stage văn bản.
    expect(container.textContent).toContain('Đọc văn bản');
    expect(container.textContent).toContain('Tổng hợp giọng đọc');
  });

  it('chọn tệp .exe → báo lỗi định dạng phía client, không hiện thẻ tệp', async () => {
    await renderCreate();
    await switchToDocument();

    await selectDocFile(new File(['MZ'], 'virus.exe', { type: 'application/octet-stream' }));

    expect(container.textContent).toContain('Định dạng tệp không được hỗ trợ');
    expect(container.textContent).toContain('txt, md, docx, pdf');
    expect(container.textContent).not.toContain('virus.exe');
  });

  it('chọn tệp .txt hợp lệ → hiện thẻ tệp kèm dung lượng', async () => {
    await renderCreate();
    await switchToDocument();

    await selectDocFile(new File(['Hello world. This is a story.'], 'story.txt', { type: 'text/plain' }));

    expect(container.textContent).toContain('story.txt');
    expect(container.textContent).not.toContain('Định dạng tệp không được hỗ trợ');
  });

  it('submit văn bản → XHR tới /api/practice/upload-document + processing theo stage văn bản', async () => {
    await renderCreate();
    await switchToDocument();

    const titleInput = container.querySelector<HTMLInputElement>('#document-title');
    expect(titleInput).not.toBeNull();
    await act(async () => {
      setInputValue(titleInput!, 'Truyện ngắn mẫu');
    });
    await selectDocFile(new File(['Hello world. This is a story.'], 'story.txt', { type: 'text/plain' }));

    const submit = buttonByText('Tạo bài luyện tập');
    expect(submit).toBeTruthy();
    await click(submit!);
    await flush(6);

    expect(xhrRecords.length).toBe(1);
    expect(xhrRecords[0].method).toBe('POST');
    expect(xhrRecords[0].url).toBe('/api/practice/upload-document');

    // Trạng thái processing của job văn bản: văn giải thích TTS,
    // stepper hệ văn bản và tiến độ con của synthesizing.
    expect(container.textContent).toContain('đang được tạo giọng đọc bằng AI');
    expect(container.textContent).toContain('Đọc văn bản');
    expect(container.textContent).toContain('Tổng hợp giọng đọc');
    expect(container.textContent).toContain('Đã đọc 3/10 câu');
    expect(container.textContent).not.toContain('Tải video về');
  });
});

describe('CreatePage — helper stage/trọng số cho văn bản', () => {
  it('hằng số văn bản khớp hợp đồng: đuôi txt/md/docx/pdf, trần 10 MB', () => {
    expect(DOC_ACCEPTED_EXTENSIONS).toEqual(['txt', 'md', 'docx', 'pdf']);
    expect(DOC_MAX_FILE_SIZE).toBe(10 * 1024 * 1024);
  });

  it('stageListForMode: document → DOC_STAGE_LIST; url/file giữ hệ media cũ', () => {
    expect(stageListForMode('document')).toEqual([
      'reading',
      'splitting',
      'translating',
      'synthesizing',
      'uploading',
      'saving',
    ]);
    expect(DOC_STAGE_LIST).toEqual(stageListForMode('document'));
    expect(stageListForMode('url')).toHaveLength(7);
    expect(stageListForMode('url')).toContain('downloading');
    expect(stageListForMode('file')).toHaveLength(6);
    expect(stageListForMode('file')).not.toContain('downloading');
  });

  it('stageListForTotal giữ nguyên cho media: 7 → 7 stage, 6 → 6 stage media (không lẫn stage văn bản)', () => {
    expect(stageListForTotal(7)).toHaveLength(7);
    const six = stageListForTotal(6);
    expect(six).toHaveLength(6);
    expect(six).not.toContain('downloading');
    expect(six).not.toContain('reading');
    expect(six).not.toContain('synthesizing');
  });

  it('weightedProgress/computePercent nội suy synthesizing theo subDone/subTotal', () => {
    const progress = {
      stage: 'synthesizing' as const,
      stageIndex: 4,
      stageTotal: 6,
      subDone: 5,
      subTotal: 10,
    };
    // Trọng số văn bản: reading 3 + splitting 15 + translating 27
    // đã qua = 45; synthesizing 55 × 5/10 = 27,5 → 72,5 / tổng 106.
    expect(weightedProgress(progress, 'document')).toEqual({
      elapsedWeight: 72.5,
      totalWeight: 106,
    });
    expect(computePercent(progress, 'document')).toBe(68);
    // Không truyền mode: vẫn tính theo hệ media cũ (không vỡ hai mode cũ).
    expect(weightedProgress(progress)).not.toBeNull();
  });
});
