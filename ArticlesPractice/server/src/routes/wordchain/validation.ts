/**
 * Validation utilities for Word Chain module
 * Rules from spec section 7.3 and 6.1
 */

// Allowed emoji whitelist (~20 face/animal emojis)
const EMOJI_WHITELIST = new Set([
  '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😊',
  '😎', '🤓', '🥳', '😇', '🤗', '🐱', '🐶', '🐻', '🦊', '🐼',
  '🐨', '🐯', '🦁', '🐸', '🐵', '🐲', '🦄', '🐧', '🐰', '🐹',
]);

// Room code generation charset (excludes 0/O, 1/I to avoid confusion)
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const VALID_MODES = new Set(['solo_rank', 'custom_room', 'vocab_practice']);

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validate display name: 2-20 chars after trim, not all whitespace
 */
export function validateDisplayName(name: unknown): ValidationResult {
  if (typeof name !== 'string') {
    return { valid: false, error: 'Tên hiển thị phải là chuỗi ký tự' };
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return { valid: false, error: 'Tên hiển thị không được để trống' };
  }
  if (trimmed.length < 2) {
    return { valid: false, error: 'Tên hiển thị phải có ít nhất 2 ký tự' };
  }
  if (trimmed.length > 20) {
    return { valid: false, error: 'Tên hiển thị tối đa 20 ký tự' };
  }
  return { valid: true };
}

/**
 * Validate avatar: must be in emoji whitelist, exactly 1 emoji
 */
export function validateAvatar(avatar: unknown): ValidationResult {
  if (typeof avatar !== 'string') {
    return { valid: false, error: 'Avatar phải là chuỗi ký tự' };
  }
  if (!EMOJI_WHITELIST.has(avatar)) {
    return { valid: false, error: 'Avatar không nằm trong danh sách cho phép' };
  }
  return { valid: true };
}

/**
 * Validate word for lookup: 1-64 chars, a-zA-Z only
 * Auto-lowercases but does NOT lemmatize
 */
export function validateWord(word: unknown): ValidationResult {
  if (typeof word !== 'string') {
    return { valid: false, error: 'Từ tra cứu phải là chuỗi ký tự' };
  }
  if (!/^[a-zA-Z]{1,64}$/.test(word)) {
    return { valid: false, error: 'Từ chỉ chứa chữ cái a-z, tối đa 64 ký tự' };
  }
  return { valid: true };
}

/**
 * Validate room code: exactly 6 chars, uppercase alphanumeric
 */
export function validateRoomCode(code: unknown): ValidationResult {
  if (typeof code !== 'string') {
    return { valid: false, error: 'Mã phòng phải là chuỗi ký tự' };
  }
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return { valid: false, error: 'Mã phòng phải gồm 6 ký tự chữ hoa và số' };
  }
  return { valid: true };
}

/**
 * Validate match mode
 */
export function validateMode(mode: unknown): ValidationResult {
  if (typeof mode !== 'string' || !VALID_MODES.has(mode)) {
    return { valid: false, error: 'Chế độ phải là solo_rank, custom_room hoặc vocab_practice' };
  }
  return { valid: true };
}

/**
 * Validate participants array for match save
 */
export function validateParticipants(participants: unknown): ValidationResult {
  if (!Array.isArray(participants)) {
    return { valid: false, error: 'participants phải là mảng' };
  }
  if (participants.length < 2 || participants.length > 5) {
    return { valid: false, error: 'participants phải có 2-5 phần tử' };
  }
  const placements = new Set<number>();
  for (const p of participants) {
    if (typeof p.placement !== 'number' || p.placement < 1 || p.placement > 5) {
      return { valid: false, error: 'placement phải là số từ 1 đến 5' };
    }
    if (placements.has(p.placement)) {
      return { valid: false, error: 'placement phải duy nhất trong cùng 1 ván' };
    }
    placements.add(p.placement);
  }
  return { valid: true };
}

/**
 * Sanitize word input: lowercase, trim, remove non-alpha chars
 */
export function sanitizeWord(word: string): string {
  return word.toLowerCase().trim().replace(/[^a-z]/g, '');
}

/**
 * Generate a random room code (6 chars, excluding ambiguous chars)
 */
export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_CHARS.charAt(Math.floor(Math.random() * ROOM_CODE_CHARS.length));
  }
  return code;
}

export { EMOJI_WHITELIST, VALID_MODES };
