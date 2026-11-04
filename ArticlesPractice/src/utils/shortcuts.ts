import type { ShortcutActionId, ShortcutMap } from '../types';

/**
 * Phím tắt tự sửa của trang luyện (2026-10-26, học từ TypeWords).
 *
 * Ranh giới an toàn với engine gõ (useTypingEngine) — lý do bộ phím
 * hợp lệ bị bó hẹp như dưới đây:
 *  - Engine coi ký tự đơn (chữ/số/dấu cách) là NỘI DUNG GÕ, Backspace
 *    là xoá ký tự, Enter là no-op dành cho nút/modal → các phím này
 *    TUYỆT ĐỐI không làm phím tắt trơn được.
 *  - Engine tự bỏ qua mọi tổ hợp có Ctrl/Meta/Alt và mọi phím tên dài
 *    hơn 1 ký tự ngoài Backspace/Tab/Enter/Escape → phím tên trơn và
 *    tổ hợp có modifier là hai vùng an toàn duy nhất.
 *  - Meta (Cmd/Windows) không hỗ trợ: tổ hợp hệ điều hành/trình duyệt
 *    chiếm gần hết, gán vào cũng không kích hoạt tin cậy được.
 *
 * Chuỗi tổ hợp chuẩn hoá: các modifier theo thứ tự Ctrl, Alt, Shift,
 * nối bằng '+', cuối là phím gốc — vd 'Tab', 'Escape', 'Ctrl+R',
 * 'Ctrl+ArrowRight', 'Shift+F5', 'Ctrl+Space'.
 */

export const SHORTCUT_ACTIONS: ReadonlyArray<{
  id: ShortcutActionId;
  label: string;
  description: string;
}> = [
  { id: 'replay', label: 'Nghe lại câu hiện tại', description: 'Phát lại audio của câu đang luyện.' },
  { id: 'hint', label: 'Hiện gợi ý', description: 'Hiện đáp án trong chốc lát ở chế độ Nghe chép.' },
  { id: 'playPause', label: 'Phát / dừng audio', description: 'Bật hoặc tạm dừng audio của bài luyện.' },
  { id: 'prevSentence', label: 'Câu trước', description: 'Nhảy về câu trước trong bài.' },
  { id: 'nextSentence', label: 'Câu sau', description: 'Nhảy tới câu tiếp theo trong bài.' },
  {
    id: 'toggleChrome',
    label: 'Ẩn/hiện thanh trang luyện',
    description: 'Thu gọn thanh công cụ phía trên để tập trung gõ; bấm lại để mở lại. Rail phiên có công tắc riêng (hành động kế tiếp).',
  },
  {
    id: 'toggleRail',
    label: 'Ẩn/hiện thanh phiên bên phải',
    description: 'Thu gọn rail thông tin phiên ở mép phải (chỉ hiện khi màn hình đủ rộng); bấm lại để mở lại. Mặc định chưa gán — rail có sẵn nút ẩn/hiện riêng trên chính rail.',
  },
];

export const SHORTCUT_ACTION_IDS = SHORTCUT_ACTIONS.map((a) => a.id) as ShortcutActionId[];

/**
 * Mặc định = ĐÚNG bộ phím cố định cũ của trang luyện (Tab nghe lại,
 * Esc gợi ý); ba hành động có nút bấm thật còn lại để chưa gán —
 * người dùng hiện hữu không thay đổi hành vi một chút nào.
 * 'toggleChrome' (2026-11-04) có mặc định F2 ngay từ đầu: hành động
 * mới hoàn toàn nên không đụng hành vi cũ; bản lưu cũ chưa có khoá
 * này được normalizeShortcuts tự điền F2 (trừ khi F2 đã bị hành
 * động khác giữ — khi đó nó về null theo luật khử trùng).
 * 'toggleRail' (2026-11-04, tách rail khỏi chrome) mặc định null:
 * rail đã có nút ẩn/hiện riêng ngay trên rail, phím tắt là tuỳ
 * chọn thêm cho ai muốn gán; bản lưu cũ thiếu khoá được điền null.
 */
export const DEFAULT_SHORTCUTS: ShortcutMap = {
  replay: 'Tab',
  hint: 'Escape',
  playPause: null,
  prevSentence: null,
  nextSentence: null,
  toggleChrome: 'F2',
  toggleRail: null,
};

const MODIFIERS = ['Ctrl', 'Alt', 'Shift'] as const;

/** Phím tên được phép dùng TRƠN (không modifier). */
const BARE_NAMED_KEYS = new Set<string>([
  'Tab',
  'Escape',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete',
]);

/** Trong tổ hợp có modifier, nới thêm Space và Enter. Backspace vẫn
 *  bị cấm kể cả có modifier (Ctrl+Backspace là "xoá từ" của ô nhập). */
const COMBO_NAMED_KEYS = new Set<string>([...BARE_NAMED_KEYS, 'Space', 'Enter']);

const NAMED_EVENT_KEYS = new Set<string>([...COMBO_NAMED_KEYS, 'Backspace']);

export interface KeyEventLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** Phím gốc của một sự kiện, đã gộp các biến thể (Space, chữ qua code). */
function baseKeyFromEvent(e: KeyEventLike): string | null {
  if (NAMED_EVENT_KEYS.has(e.key)) return e.key;
  if (e.key === ' ' || e.code === 'Space') return 'Space';
  // Chữ/số lấy theo e.code (vị trí vật lý) để tổ hợp không lệ thuộc
  // layout/IME đang bật (gõ tiếng Việt Telex làm e.key thành ký tự
  // đã tổ hợp, không còn là chữ gốc).
  const letter = /^Key([A-Z])$/.exec(e.code);
  if (letter) return letter[1];
  const digit = /^Digit([0-9])$/.exec(e.code);
  if (digit) return digit[1];
  if (e.key.length === 1) return e.key;
  return null;
}

/**
 * Chuẩn hoá một sự kiện keydown thành chuỗi tổ hợp; null khi sự kiện
 * không tạo thành phím tắt hợp lệ (mới bấm riêng modifier, phím Meta,
 * ký tự trơn, Backspace/Enter trơn…). Dùng cho cả hai nơi: ô bắt phím
 * trong Cài đặt và dispatcher ở trang luyện — một nguồn sự thật duy
 * nhất cho "phím này có phải phím tắt X không".
 */
export function chordFromEvent(e: KeyEventLike): string | null {
  if (e.metaKey) return null;
  if (e.key === 'Control' || e.key === 'Alt' || e.key === 'Shift' || e.key === 'Meta') {
    return null;
  }
  const base = baseKeyFromEvent(e);
  if (!base) return null;
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (mods.length === 0) {
    return BARE_NAMED_KEYS.has(base) ? base : null;
  }
  if (COMBO_NAMED_KEYS.has(base) || base.length === 1) {
    return [...mods, base].join('+');
  }
  return null;
}

/** Kiểm tra một chuỗi tổ hợp (đã lưu) có đúng định dạng + hợp lệ không. */
export function isValidChord(chord: unknown): chord is string {
  if (typeof chord !== 'string' || chord.length === 0) return false;
  const parts = chord.split('+');
  const base = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (!base) return false;
  const seen = new Set<string>();
  for (const m of mods) {
    if (!(MODIFIERS as readonly string[]).includes(m) || seen.has(m)) return false;
    seen.add(m);
  }
  // Thứ tự modifier phải đúng thứ tự chuẩn Ctrl → Alt → Shift.
  const ordered = MODIFIERS.filter((m) => seen.has(m));
  if (mods.join('+') !== ordered.join('+')) return false;
  if (mods.length === 0) return BARE_NAMED_KEYS.has(base);
  return COMBO_NAMED_KEYS.has(base) || base.length === 1;
}

/**
 * Làm sạch bảng phím tắt đọc từ storage: bắt đầu từ mặc định, chỉ
 * nhận giá trị hợp lệ của các hành động đã biết; trường thiếu/không
 * hợp lệ quay về mặc định của hành động đó, null giữ nguyên null
 * (người dùng chủ động bỏ gán). Hai hành động trùng tổ hợp trong dữ
 * liệu lưu (không thể xảy ra qua UI) → hành động đứng sau trong thứ
 * tự SHORTCUT_ACTIONS bị trả về mặc định/null để bảng luôn nhất quán.
 */
export function normalizeShortcuts(raw: unknown): ShortcutMap {
  const out: ShortcutMap = { ...DEFAULT_SHORTCUTS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const input = raw as Record<string, unknown>;
  for (const id of SHORTCUT_ACTION_IDS) {
    if (!(id in input)) continue;
    const value = input[id];
    if (value === null) {
      out[id] = null;
    } else if (isValidChord(value)) {
      out[id] = value;
    }
  }
  const used = new Map<string, ShortcutActionId>();
  for (const id of SHORTCUT_ACTION_IDS) {
    const chord = out[id];
    if (!chord) continue;
    if (used.has(chord)) {
      out[id] = null;
    } else {
      used.set(chord, id);
    }
  }
  return out;
}

/** Hành động khác đang giữ tổ hợp này (để báo trùng khi gán). */
export function findShortcutConflict(
  map: ShortcutMap,
  actionId: ShortcutActionId,
  chord: string | null
): ShortcutActionId | null {
  if (!chord) return null;
  for (const id of SHORTCUT_ACTION_IDS) {
    if (id !== actionId && map[id] === chord) return id;
  }
  return null;
}

const BASE_DISPLAY: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Space: 'Space',
};

/** Chuỗi hiển thị thân thiện cho một tổ hợp: 'Ctrl + →', 'Tab', 'Esc'. */
export function formatChord(chord: string): string {
  return chord
    .split('+')
    .map((part) => BASE_DISPLAY[part] ?? part)
    .join(' + ');
}
