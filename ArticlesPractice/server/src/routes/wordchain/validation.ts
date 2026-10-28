/**
 * Validation utilities for Word Chain module
 * Rules from spec section 7.3 and 6.1
 */

// Allowed emoji whitelist (face/animal emojis + '👤').
// '👤' is the system-wide DEFAULT avatar: the frontend's automatic guest
// registration (App.tsx) and the account-profile creation in
// routes/auth.route.ts both use it — it must stay whitelisted, otherwise
// every first-time guest registration fails validation with 422 and all
// authenticated API calls cascade into 401.
const EMOJI_WHITELIST = new Set([
  '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😊',
  '😎', '🤓', '🥳', '😇', '🤗', '🐱', '🐶', '🐻', '🦊', '🐼',
  '🐨', '🐯', '🦁', '🐸', '🐵', '🐲', '🦄', '🐧', '🐰', '🐹',
  '👤',
]);

// Room code generation charset (excludes 0/O, 1/I to avoid confusion)
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const VALID_MODES = new Set(['solo_rank', 'custom_room', 'vocab_practice', 'daily_chain']);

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
  // WC-21: cấm ký tự HTML/ký tự điều khiển trong tên hiển thị (chống stored XSS
  // khi client khác render tên bằng HTML thô)
  if (/[<>&"'\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, error: 'Tên hiển thị chứa ký tự không được phép' };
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
    return { valid: false, error: 'Chế độ phải là solo_rank, custom_room, vocab_practice hoặc daily_chain' };
  }
  return { valid: true };
}

/**
 * Validate participants array for match save
 * WC-18: siết chặt — placement phải là SỐ NGUYÊN 1..số người (NaN/1.5 bị loại),
 * userId không trùng (chống cộng RP 2 lần), wordsCount/streak là số nguyên
 * trong giới hạn hợp lệ, isBot phải là boolean nếu được gửi.
 */
export function validateParticipants(participants: unknown): ValidationResult {
  if (!Array.isArray(participants)) {
    return { valid: false, error: 'participants phải là mảng' };
  }
  if (participants.length < 2 || participants.length > 5) {
    return { valid: false, error: 'participants phải có 2-5 phần tử' };
  }
  const placements = new Set<number>();
  const seenUserIds = new Set<string>();
  for (const p of participants) {
    if (!p || typeof p !== 'object') {
      return { valid: false, error: 'participants chứa phần tử không hợp lệ' };
    }
    if (!Number.isInteger(p.placement) || p.placement < 1 || p.placement > participants.length) {
      return { valid: false, error: 'placement phải là số nguyên từ 1 đến số người chơi' };
    }
    if (placements.has(p.placement)) {
      return { valid: false, error: 'placement phải duy nhất trong cùng 1 ván' };
    }
    placements.add(p.placement);

    if (p.isBot !== undefined && typeof p.isBot !== 'boolean') {
      return { valid: false, error: 'isBot phải là boolean' };
    }
    if (!p.isBot) {
      if (typeof p.userId !== 'string' || p.userId.length === 0) {
        return { valid: false, error: 'userId của người chơi thật phải là chuỗi khác rỗng' };
      }
      if (seenUserIds.has(p.userId)) {
        return { valid: false, error: 'userId bị trùng trong cùng 1 ván' };
      }
      seenUserIds.add(p.userId);
    }

    const wordsCount = p.wordsCount ?? 0;
    if (!Number.isInteger(wordsCount) || wordsCount < 0 || wordsCount > 500) {
      return { valid: false, error: 'wordsCount phải là số nguyên từ 0 đến 500' };
    }
    const streak = p.streak ?? 0;
    if (!Number.isInteger(streak) || streak < 0 || streak > wordsCount) {
      return { valid: false, error: 'streak phải là số nguyên từ 0 đến wordsCount' };
    }
    // Pha 3: số lần tự nối chữ hiếm của người này (đầu vào RP thưởng
    // ranked) — tuỳ chọn như isBot, thiếu thì tính 0; có thì phải là
    // số nguyên trong giới hạn của một ván (không vượt số từ đã nối).
    const rareConnections = p.rareConnections ?? 0;
    if (!Number.isInteger(rareConnections) || rareConnections < 0 || rareConnections > wordsCount) {
      return { valid: false, error: 'rareConnections phải là số nguyên từ 0 đến wordsCount' };
    }
  }
  return { valid: true };
}

/**
 * Sanitize word input: lowercase, trim, remove non-alpha chars
 */
export function sanitizeWord(word: string): string {
  return word.toLowerCase().trim().replace(/[^a-z]/g, '');
}

// ─── Chuẩn hoá token RIÊNG cho endpoint tra từ (GET /words/lookup) ────
// validateWord ở trên giữ NGUYÊN luật chặt a-z cho các endpoint kiểm-tra
// -từ khác. Riêng tra từ nhận token lấy thẳng từ văn bản người dùng bấm
// vào nên phải chịu được: dấu câu dính ("friends.", "lunch,"), viết tắt
// có dấu nháy ("what's", "don't"). Các token đó KHÔNG còn bị 422 mà
// được nới thành danh sách ỨNG VIÊN tra lần lượt (đúng → rút gọn →
// đoạn chữ cái đầu) cho tới khi trúng một mục từ điển.
//
// 422 chỉ còn cho: không phải chuỗi, rỗng, quá 64 ký tự, hoặc không
// chứa bất kỳ ký tự chữ cái nào sau khi cắt dấu câu bao quanh.

// Viết tắt bất quy tắc: cắt "n't" không ra gốc đúng.
const LOOKUP_SPECIAL_CONTRACTIONS: Record<string, string> = {
  "won't": 'will',
  "can't": 'can',
  "shan't": 'shall',
};

export type LookupTokenNormalization =
  | { ok: true; candidates: string[] }
  | { ok: false; error: string };

const LOOKUP_PURE_WORD = /^[a-z]+$/;
const LOOKUP_FULL_CONTRACTION = /^[a-z]+(?:'[a-z]+)*$/;

export function normalizeLookupToken(raw: unknown): LookupTokenNormalization {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Từ tra cứu phải là chuỗi ký tự' };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Từ tra cứu không được để trống' };
  }
  if (trimmed.length > 64) {
    return { ok: false, error: 'Từ tra cứu tối đa 64 ký tự' };
  }

  // Dấu nháy cong (bộ gõ/máy đánh chữ) → nháy thẳng để bảng rút gọn khớp.
  const lowered = trimmed.toLowerCase().replace(/[‘’ʼ]/g, "'");
  // Cắt dấu câu BAO QUANH hai đầu; dấu nháy nằm trong lõi (what's) giữ lại.
  const core = lowered.replace(/^[^a-z']+/, '').replace(/[^a-z']+$/, '');
  if (!/[a-z]/.test(core)) {
    return { ok: false, error: 'Từ tra cứu không chứa ký tự chữ cái' };
  }

  const candidates: string[] = [];
  const push = (c: string | null | undefined) => {
    if (c && !candidates.includes(c)) candidates.push(c);
  };

  if (LOOKUP_PURE_WORD.test(core)) {
    push(core);
  } else {
    // 1) Dạng đầy đủ có dấu nháy (don't, what's, o'clock...) — từ điển
    //    ngoài có các mục này nên tra trước khi rút gọn.
    if (LOOKUP_FULL_CONTRACTION.test(core)) push(core);
    // 2) Bảng rút gọn viết tắt thông dụng.
    if (core.includes("'")) {
      const special = LOOKUP_SPECIAL_CONTRACTIONS[core];
      if (special) {
        push(special);
      } else if (core.endsWith("n't")) {
        push(core.slice(0, -3)); // don't→do, isn't→is, couldn't→could
      } else {
        // 's / 're / 've / 'll / 'd / 'm → phần trước dấu nháy
        push(core.split("'")[0]); // what's→what, it's→it, we're→we
      }
    }
    // 3) Đoạn chữ cái đầu tiên — đường lui cuối (hello-world → hello).
    push(core.split(/[^a-z]+/).filter(Boolean)[0]);
  }

  const valid = candidates.filter(
    (c) => c.length >= 1 && c.length <= 64 && (LOOKUP_PURE_WORD.test(c) || LOOKUP_FULL_CONTRACTION.test(c)),
  );
  if (valid.length === 0) {
    return { ok: false, error: 'Từ tra cứu không chứa ký tự chữ cái' };
  }
  return { ok: true, candidates: valid };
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
