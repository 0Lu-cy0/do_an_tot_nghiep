// @vitest-environment jsdom
/**
 * Test đợt phím tắt tự sửa (trang luyện):
 *
 *  1. chordFromEvent — chuẩn hoá sự kiện thành tổ hợp: chỉ phím tên
 *     trơn và tổ hợp có Ctrl/Alt/Shift mới hợp lệ; ký tự trơn,
 *     Backspace/Enter trơn, Meta → null (ranh giới an toàn với
 *     engine gõ: ký tự = nội dung, engine tự bỏ qua combo/phím tên).
 *  2. normalizeShortcuts — dữ liệu lưu rác/thiếu → về mặc định từng
 *     hành động; null (chủ động bỏ gán) được giữ; trùng tổ hợp bị
 *     khử về null cho hành động đứng sau.
 *  3. findShortcutConflict — bắt trùng khi gán.
 *  4. Tầng settings: mặc định = bộ phím cũ (Tab/Esc, còn lại chưa
 *     gán); settings cũ (chưa có field shortcuts) nạp vẫn ra mặc
 *     định; đổi qua store → persist localStorage.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from 'react';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  chordFromEvent,
  findShortcutConflict,
  formatChord,
  isValidChord,
  normalizeShortcuts,
  type KeyEventLike,
} from '../../utils/shortcuts';
import { useSettingsStore, DEFAULT_SETTINGS } from '../../hooks/useSettings';
import type { ShortcutMap } from '../../types';

function ev(partial: Partial<KeyEventLike>): KeyEventLike {
  return {
    key: '',
    code: '',
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...partial,
  };
}

describe('chordFromEvent — phím tên trơn', () => {
  it('Tab và Escape là hai mặc định cũ', () => {
    expect(chordFromEvent(ev({ key: 'Tab', code: 'Tab' }))).toBe('Tab');
    expect(chordFromEvent(ev({ key: 'Escape', code: 'Escape' }))).toBe('Escape');
  });

  it('F-key và mũi tên trơn hợp lệ', () => {
    expect(chordFromEvent(ev({ key: 'F5', code: 'F5' }))).toBe('F5');
    expect(chordFromEvent(ev({ key: 'ArrowRight', code: 'ArrowRight' }))).toBe('ArrowRight');
  });

  it('ký tự trơn, Space trơn, Backspace/Enter trơn → null (nội dung gõ / vai trò cố định)', () => {
    expect(chordFromEvent(ev({ key: 'r', code: 'KeyR' }))).toBeNull();
    expect(chordFromEvent(ev({ key: ' ', code: 'Space' }))).toBeNull();
    expect(chordFromEvent(ev({ key: 'Backspace', code: 'Backspace' }))).toBeNull();
    expect(chordFromEvent(ev({ key: 'Enter', code: 'Enter' }))).toBeNull();
  });
});

describe('chordFromEvent — tổ hợp có modifier', () => {
  it('Ctrl + mũi tên, Ctrl + chữ (theo code, không lệ thuộc layout)', () => {
    expect(chordFromEvent(ev({ key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true }))).toBe('Ctrl+ArrowRight');
    expect(chordFromEvent(ev({ key: 'r', code: 'KeyR', ctrlKey: true }))).toBe('Ctrl+R');
  });

  it('thứ tự modifier chuẩn hoá Ctrl → Alt → Shift bất kể thứ tự bấm', () => {
    expect(
      chordFromEvent(ev({ key: 'F5', code: 'F5', shiftKey: true, ctrlKey: true }))
    ).toBe('Ctrl+Shift+F5');
  });

  it('Shift+Tab là tổ hợp riêng, khác Tab trơn', () => {
    expect(chordFromEvent(ev({ key: 'Tab', code: 'Tab', shiftKey: true }))).toBe('Shift+Tab');
  });

  it('Ctrl+Space và Ctrl+Enter hợp lệ trong tổ hợp', () => {
    expect(chordFromEvent(ev({ key: ' ', code: 'Space', ctrlKey: true }))).toBe('Ctrl+Space');
    expect(chordFromEvent(ev({ key: 'Enter', code: 'Enter', ctrlKey: true }))).toBe('Ctrl+Enter');
  });

  it('Ctrl+Backspace vẫn bị cấm', () => {
    expect(chordFromEvent(ev({ key: 'Backspace', code: 'Backspace', ctrlKey: true }))).toBeNull();
  });

  it('Meta hoặc mới bấm riêng modifier → null', () => {
    expect(chordFromEvent(ev({ key: 'r', code: 'KeyR', metaKey: true }))).toBeNull();
    expect(chordFromEvent(ev({ key: 'Control', code: 'ControlLeft', ctrlKey: true }))).toBeNull();
    expect(chordFromEvent(ev({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }))).toBeNull();
  });
});

describe('isValidChord / formatChord', () => {
  it('nhận đúng định dạng chuẩn, loại rác', () => {
    expect(isValidChord('Tab')).toBe(true);
    expect(isValidChord('Ctrl+ArrowRight')).toBe(true);
    expect(isValidChord('r')).toBe(false);
    expect(isValidChord('Shift+Ctrl+R')).toBe(false); // sai thứ tự chuẩn
    expect(isValidChord('Ctrl+Backspace')).toBe(false);
    expect(isValidChord('')).toBe(false);
    expect(isValidChord(42)).toBe(false);
  });

  it('format hiển thị thân thiện', () => {
    expect(formatChord('Ctrl+ArrowRight')).toBe('Ctrl + →');
    expect(formatChord('Escape')).toBe('Esc');
    expect(formatChord('Tab')).toBe('Tab');
  });
});

describe('normalizeShortcuts', () => {
  it('không có dữ liệu → mặc định nguyên vẹn', () => {
    expect(normalizeShortcuts(undefined)).toEqual(DEFAULT_SHORTCUTS);
    expect(normalizeShortcuts('rác')).toEqual(DEFAULT_SHORTCUTS);
  });

  it('giữ giá trị hợp lệ + null chủ động, trường rác → mặc định của hành động đó', () => {
    const out = normalizeShortcuts({
      replay: 'Ctrl+ArrowUp',
      hint: null,
      playPause: 'phím lạ không hợp lệ!!',
      nextSentence: 'F6',
    });
    expect(out.replay).toBe('Ctrl+ArrowUp');
    expect(out.hint).toBeNull();
    expect(out.playPause).toBe(DEFAULT_SHORTCUTS.playPause);
    expect(out.nextSentence).toBe('F6');
    expect(out.prevSentence).toBe(DEFAULT_SHORTCUTS.prevSentence);
  });

  it('trùng tổ hợp trong dữ liệu lưu → hành động đứng sau bị bỏ gán', () => {
    const out = normalizeShortcuts({ replay: 'F6', nextSentence: 'F6' });
    expect(out.replay).toBe('F6');
    expect(out.nextSentence).toBeNull();
  });
});

describe('findShortcutConflict', () => {
  const map: ShortcutMap = { ...DEFAULT_SHORTCUTS, playPause: 'Ctrl+P' };
  it('bắt trùng với hành động khác, bỏ qua chính hành động đó và null', () => {
    expect(findShortcutConflict(map, 'nextSentence', 'Ctrl+P')).toBe('playPause');
    expect(findShortcutConflict(map, 'playPause', 'Ctrl+P')).toBeNull();
    expect(findShortcutConflict(map, 'replay', null)).toBeNull();
    expect(findShortcutConflict(map, 'replay', 'F9')).toBeNull();
  });
});

describe('settings — phím tắt', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.getState().resetSettings();
    localStorage.clear();
  });

  it('mặc định trong DEFAULT_SETTINGS = bộ phím cũ', () => {
    expect(DEFAULT_SETTINGS.shortcuts).toEqual({
      replay: 'Tab',
      hint: 'Escape',
      playPause: null,
      prevSentence: null,
      nextSentence: null,
      // toggleChrome (2026-11-04) là hành động mới hoàn toàn nên
      // có mặc định ngay: F2.
      toggleChrome: 'F2',
      // toggleRail (2026-11-04, tách rail khỏi chrome): mặc định
      // chưa gán — rail có nút ẩn/hiện riêng trên chính rail.
      toggleRail: null,
    });
  });

  it('toggleRail: mặc định null, bản lưu cũ chưa có khoá → null, có trong SHORTCUT_ACTIONS', () => {
    expect(DEFAULT_SHORTCUTS.toggleRail).toBeNull();
    expect(normalizeShortcuts({ replay: 'Tab' }).toggleRail).toBeNull();
    expect(normalizeShortcuts({ toggleRail: 'F3' }).toggleRail).toBe('F3');
    const action = SHORTCUT_ACTIONS.find((a) => a.id === 'toggleRail');
    expect(action?.label).toBe('Ẩn/hiện thanh phiên bên phải');
  });

  it('toggleChrome: bản lưu cũ chưa có khoá → tự điền F2; F2 đã bị giữ thì về null', () => {
    expect(normalizeShortcuts({ replay: 'Tab' }).toggleChrome).toBe('F2');
    expect(DEFAULT_SHORTCUTS.toggleChrome).toBe('F2');
    const conflicted = normalizeShortcuts({ replay: 'F2' });
    expect(conflicted.replay).toBe('F2');
    expect(conflicted.toggleChrome).toBeNull();
  });

  it('settings cũ chưa có field shortcuts → nạp ra mặc định, giá trị cũ khác giữ nguyên', async () => {
    localStorage.setItem('app_settings', JSON.stringify({ defaultVolume: 55 }));
    vi.resetModules();
    const fresh = await import('../../hooks/useSettings');
    const s = fresh.useSettingsStore.getState().settings;
    expect(s.defaultVolume).toBe(55);
    expect(s.shortcuts).toEqual(DEFAULT_SHORTCUTS);
  });

  it('đổi gán qua store → persist xuống localStorage', () => {
    act(() => {
      useSettingsStore.getState().updateSettings({
        shortcuts: { ...DEFAULT_SHORTCUTS, playPause: 'Ctrl+Space' },
      });
    });
    const saved = JSON.parse(localStorage.getItem('app_settings') ?? '{}');
    expect(saved.shortcuts.playPause).toBe('Ctrl+Space');
    expect(saved.shortcuts.replay).toBe('Tab');
  });

  it('khôi phục mặc định toàn cục đưa cả phím tắt về mặc định', () => {
    act(() => {
      useSettingsStore.getState().updateSettings({
        shortcuts: { ...DEFAULT_SHORTCUTS, replay: 'F6' },
      });
      useSettingsStore.getState().resetSettings();
    });
    expect(useSettingsStore.getState().settings.shortcuts).toEqual(DEFAULT_SHORTCUTS);
  });
});
