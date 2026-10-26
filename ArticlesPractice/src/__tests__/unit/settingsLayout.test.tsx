// @vitest-environment jsdom
/**
 * Test bố cục Cài đặt sau đợt sắp xếp lại 2026-10-26 (SETTINGS-LAYOUT):
 *
 *  1. Thứ tự section THỐNG NHẤT ở cả panel và trang: Luyện tập →
 *     Âm thanh → Phím tắt; "Hiển thị" không còn là section riêng
 *     (chỉ còn nhãn phụ trong thẻ Luyện tập) nhưng điều khiển
 *     "Cỡ chữ văn bản" vẫn còn và vẫn gọi onUpdate đúng khóa.
 *  2. Hộp giải thích "Gõ cả dấu câu": mặc định chỉ hiện tóm tắt —
 *     toàn văn 3 đoạn nằm trong "Tìm hiểu thêm" thu/mở.
 *  3. Variant 'page': hai chồng cột độc lập; nội dung phụ
 *     (rightColumnExtra — Học từ vựng) nằm cùng cột với Âm thanh.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import SettingsSections from '../../components/SettingsSections';
import { DEFAULT_SETTINGS } from '../../hooks/useSettings';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(node: React.ReactNode) {
  act(() => {
    root.render(createElement(() => node));
  });
}

function sectionTitles(): string[] {
  return Array.from(container.querySelectorAll('section > h3')).map((h) => h.textContent ?? '');
}

function findButton(text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!btn) throw new Error(`Không thấy nút "${text}"`);
  return btn as HTMLButtonElement;
}

describe('SettingsSections — bố cục sau sắp xếp lại', () => {
  it('panel: thứ tự Luyện tập → Âm thanh → Phím tắt, không còn section Hiển thị riêng', () => {
    render(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate: vi.fn() }));
    expect(sectionTitles()).toEqual(['Chế độ luyện tập', 'Âm thanh', 'Phím tắt']);
    // Nhãn phụ "Hiển thị" vẫn còn trong thẻ Luyện tập để tìm theo thói quen cũ.
    const subLabels = Array.from(container.querySelectorAll('h4')).map((h) => h.textContent);
    expect(subLabels).toContain('Hiển thị');
    // Điều khiển cỡ chữ vẫn còn nguyên.
    expect(container.textContent).toContain('Cỡ chữ văn bản');
  });

  it('cỡ chữ vẫn cập nhật đúng khóa fontSize', () => {
    const onUpdate = vi.fn();
    render(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate }));
    act(() => {
      findButton('Lớn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onUpdate).toHaveBeenCalledWith({ fontSize: 'lg' });
  });

  it('hộp dấu câu: mặc định thu gọn, bấm "Tìm hiểu thêm" mới hiện toàn văn', () => {
    render(createElement(SettingsSections, { settings: DEFAULT_SETTINGS, onUpdate: vi.fn() }));
    // Tóm tắt luôn hiện; chi tiết riêng của đoạn 2 (chỉ có trong toàn văn) thì chưa.
    expect(container.textContent).toContain('điểm chỉ tính phần chữ');
    expect(container.textContent).not.toContain('dấu ngoặc kép đóng');
    const toggle = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tìm hiểu thêm'),
    );
    if (!toggle) throw new Error('Không thấy nút "Tìm hiểu thêm"');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('dấu ngoặc kép đóng');
    expect(container.textContent).toContain('Số và ký hiệu như $, %');
  });

  it('page: hai chồng cột độc lập — trái Luyện tập + Phím tắt, phải Âm thanh + nội dung phụ', () => {
    render(
      createElement(SettingsSections, {
        settings: DEFAULT_SETTINGS,
        onUpdate: vi.fn(),
        variant: 'page',
        rightColumnExtra: createElement('div', null, 'EXTRA-MARKER'),
      }),
    );
    const grid = container.firstElementChild;
    if (!grid) throw new Error('Không thấy lưới trang Cài đặt');
    const stacks = Array.from(grid.children);
    expect(stacks).toHaveLength(2);
    expect(stacks[0].textContent).toContain('Chế độ luyện tập');
    expect(stacks[0].textContent).toContain('Phím tắt');
    expect(stacks[1].textContent).toContain('Âm thanh');
    expect(stacks[1].textContent).toContain('EXTRA-MARKER');
    expect(sectionTitles()).toEqual(
      expect.arrayContaining(['Chế độ luyện tập', 'Âm thanh', 'Phím tắt']),
    );
  });
});
