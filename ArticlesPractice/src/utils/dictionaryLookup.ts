/**
 * Hàm thuần cho luồng tra từ V2 (backend /api/wordchain/words/lookup?word=):
 * chuẩn hoá response (chịu được cả hợp đồng tối thiểu lẫn shape thiết kế),
 * ánh xạ mốc CEFR → nhãn/màu huy hiệu, nhãn dạng biến hình tiếng Việt,
 * và logic cắt danh sách gia đình từ. Không phụ thuộc React/DOM — test thuần.
 *
 * Đặc tả: dictionary-data/design/POPUP-FAMILY-DESIGN.md (mục 1.3, 1.6, 2, 3.2).
 */

import type {
  CefrLevel,
  FamilyMember,
  WordDefinition,
  WordFamilyInfo,
  WordFormInfo,
  WordLookupResult,
} from '../types';

export const CEFR_LEVELS: readonly CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

export function isCefrLevel(value: unknown): value is CefrLevel {
  return typeof value === 'string' && (CEFR_LEVELS as readonly string[]).includes(value);
}

/** Tên mức tiếng Việt theo thang giải thích của thiết kế (mục 2.3). */
export const CEFR_LEVEL_LABEL_VI: Record<CefrLevel, string> = {
  A1: 'Sơ cấp',
  A2: 'Cơ bản',
  B1: 'Trung cấp',
  B2: 'Trung cao',
  C1: 'Cao cấp',
};

/**
 * Lớp Tailwind cho huy hiệu CEFR — thang xanh lá → vàng → cam → hồng.
 * Số liệu tương phản đã tính trên nền popup #1a1a2e (thiết kế mục 2.2):
 * mọi mốc đạt ≥ 4.96:1 với biến thể nền nhuộm trong suốt + chữ cùng hue.
 * KHÔNG dùng biến thể nền đặc + chữ trắng (chỉ đạt 1.51–2.69:1).
 */
export const CEFR_BADGE_CLASSES: Record<CefrLevel, string> = {
  A1: 'bg-green-400/15 text-green-400 border-green-400/30',
  A2: 'bg-lime-400/15 text-lime-400 border-lime-400/30',
  B1: 'bg-amber-400/15 text-amber-400 border-amber-400/30',
  B2: 'bg-orange-400/15 text-orange-400 border-orange-400/30',
  C1: 'bg-rose-400/15 text-rose-400 border-rose-400/30',
};

export function cefrBadgeAriaLabel(
  level: CefrLevel,
  inherited: boolean,
  rootWord?: string | null,
  suggested?: boolean,
): string {
  if (suggested) {
    const inh = inherited
      ? `, kế thừa${rootWord ? ` từ gốc ${rootWord}` : ''}`
      : '';
    return `Trình độ CEFR: khoảng ${level}, ${CEFR_LEVEL_LABEL_VI[level]}, cấp ước lượng — chưa đối chiếu danh sách chuẩn${inh}`;
  }
  if (inherited) {
    const root = rootWord ? ` từ gốc ${rootWord}` : '';
    return `Trình độ CEFR: khoảng ${level}, ${CEFR_LEVEL_LABEL_VI[level]}, kế thừa${root}`;
  }
  return `Trình độ CEFR: ${level}, ${CEFR_LEVEL_LABEL_VI[level]}`;
}

export function cefrBadgeTooltip(
  level: CefrLevel,
  inherited: boolean,
  rootWord?: string | null,
  suggested?: boolean,
): string {
  if (suggested) {
    const inh = inherited
      ? `, kế thừa từ từ gốc${rootWord ? ` "${rootWord}"` : ''}`
      : '';
    return `Cấp ước lượng ${level} — chưa đối chiếu danh sách chuẩn${inh}`;
  }
  if (inherited) {
    return rootWord
      ? `Khoảng trình độ ${level} — kế thừa từ từ gốc "${rootWord}"`
      : `Khoảng trình độ ${level} — kế thừa từ từ gốc`;
  }
  return `Trình độ ${level} — ${CEFR_LEVEL_LABEL_VI[level].toLowerCase()} (theo CEFR-J)`;
}

/** Nhãn dạng biến hình tiếng Việt (thiết kế mục 1.6). */
export const FORM_TAG_LABEL_VI: Record<string, string> = {
  past: 'quá khứ',
  past_participle: 'phân từ quá khứ',
  present_participle: 'dạng -ing',
  gerund: 'dạng -ing',
  third_person: 'ngôi thứ ba số ít',
  third_person_singular: 'ngôi thứ ba số ít',
  third_person_singular_present: 'ngôi thứ ba số ít',
  plural: 'số nhiều',
  comparative: 'so sánh hơn',
  superlative: 'so sánh nhất',
};

export function formTagLabelVi(tag: string | null | undefined): string {
  if (!tag) return 'biến hình';
  return FORM_TAG_LABEL_VI[tag] ?? 'biến hình';
}

// ========================
// Chuẩn hoá response backend
// ========================

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord | null {
  return typeof value === 'object' && value !== null ? (value as RawRecord) : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function asBool(value: unknown): boolean {
  return value === true;
}

/**
 * Hệ số cân bằng âm lượng từ payload: chỉ nhận số hữu hạn thuộc
 * (0, 1] — ngoài miền đó (thiếu trường ở payload cũ, giá trị bẩn)
 * đều hạ về 1 = phát nguyên mức, không bao giờ tắt/khuếch đại tiếng.
 */
function asGain(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1
    ? value
    : 1;
}

function normalizeDefinition(raw: unknown): WordDefinition | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const meaningEn = asString(rec.meaning_en);
  const meaningVi = asString(rec.meaning_vi);
  // Hợp đồng API mục 5: 39 bản ghi FVDP-only (vd april, minutiae) có
  // meaning_en = null nhưng có meaning_vi — không được loại các định
  // nghĩa này, nếu không cả từ bị báo "không tìm thấy" oan.
  if (!meaningEn && !meaningVi) return null;
  return {
    pos: asString(rec.pos) ?? '',
    meaning_en: meaningEn ?? '',
    meaning_vi: meaningVi,
    example: asString(rec.example),
  };
}

function normalizeMember(raw: unknown): FamilyMember | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const word = asString(rec.word);
  if (!word) return null;
  return {
    word,
    pos: asString(rec.pos),
    gloss_vi: asString(rec.gloss_vi),
    gloss_en: asString(rec.gloss_en) ?? asString(rec.meaning_en),
    cefr_level: isCefrLevel(rec.cefr_level) ? rec.cefr_level : null,
    level_inherited: asBool(rec.level_inherited),
  };
}

function normalizeFamily(
  rawFamily: unknown,
  familyRoot: string | null,
  selfWord: string,
): WordFamilyInfo | null {
  if (rawFamily == null) return null;

  // Dạng đối tượng (đặc tả thiết kế 3.2): { root, root_cefr_level, members, total }
  const rec = asRecord(rawFamily);
  if (rec && !Array.isArray(rawFamily)) {
    const root = asString(rec.root) ?? familyRoot ?? selfWord;
    const members = Array.isArray(rec.members)
      ? rec.members
          .map(normalizeMember)
          .filter((m): m is FamilyMember => m !== null)
          .filter((m) => m.word.toLowerCase() !== root.toLowerCase())
      : [];
    const totalRaw = rec.total;
    const total =
      typeof totalRaw === 'number' && Number.isFinite(totalRaw) && totalRaw >= members.length
        ? totalRaw
        : members.length;
    // Dữ liệu gốc (pos/gloss) nếu server lồng kèm trong object.
    const rootMember = asRecord(rec.root_member) ?? asRecord(rec.rootMember);
    return {
      root,
      root_cefr_level: isCefrLevel(rec.root_cefr_level) ? rec.root_cefr_level : null,
      root_pos: asString(rec.root_pos) ?? (rootMember ? asString(rootMember.pos) : null),
      root_gloss_vi:
        asString(rec.root_gloss_vi) ?? (rootMember ? asString(rootMember.gloss_vi) : null),
      root_gloss_en:
        asString(rec.root_gloss_en) ?? (rootMember ? asString(rootMember.gloss_en) : null),
      members,
      total,
    };
  }

  // Dạng mảng (hợp đồng tối thiểu): [{word, cefr_level, ...}] gồm gốc + thành viên,
  // đã sắp mốc tăng dần phía server. Từ gốc = phần tử khớp family_root
  // (hoặc chính từ đang tra khi family_root null).
  if (Array.isArray(rawFamily)) {
    const items = rawFamily
      .map(normalizeMember)
      .filter((m): m is FamilyMember => m !== null);
    if (items.length === 0) return null;
    const rootWord = familyRoot ?? selfWord;
    const rootItem =
      items.find((m) => m.word.toLowerCase() === rootWord.toLowerCase()) ?? null;
    const members = items.filter(
      (m) => m.word.toLowerCase() !== rootWord.toLowerCase(),
    );
    return {
      root: rootWord,
      root_cefr_level: rootItem?.cefr_level ?? null,
      root_pos: rootItem?.pos ?? null,
      root_gloss_vi: rootItem?.gloss_vi ?? null,
      root_gloss_en: rootItem?.gloss_en ?? null,
      members,
      total: members.length,
    };
  }

  return null;
}

function normalizeFormOf(rec: RawRecord, requestedWord: string): WordFormInfo | null {
  // Hợp đồng tối thiểu: form_of { lemma, form_class }
  // Đặc tả thiết kế: form_info { input_form, lemma, form_tag }
  const raw = asRecord(rec.form_of) ?? asRecord(rec.form_info);
  if (!raw) return null;
  const lemma = asString(raw.lemma);
  if (!lemma) return null;
  return {
    input_form: asString(raw.input_form) ?? requestedWord,
    lemma,
    form_tag: asString(raw.form_class) ?? asString(raw.form_tag) ?? '',
  };
}

/**
 * Chuẩn hoá một response thô của GET /api/wordchain/words/lookup thành
 * WordLookupResult. Trả null khi response không có word/definitions hợp lệ.
 * Chịu được cả hai tên trường audio (audio_url / audioUrl) và cả hai
 * shape của family/form — xem ghi chú đối chiếu trong báo cáo đợt.
 */
export function normalizeLookupResponse(
  raw: unknown,
  requestedWord: string,
): WordLookupResult | null {
  const rec = asRecord(raw);
  if (!rec) return null;

  const word = asString(rec.word) ?? requestedWord;
  const definitions = Array.isArray(rec.definitions)
    ? rec.definitions
        .map(normalizeDefinition)
        .filter((d): d is WordDefinition => d !== null)
    : [];
  if (definitions.length === 0) return null;

  const familyRoot = asString(rec.family_root);
  const forms = Array.isArray(rec.forms)
    ? rec.forms.filter((f): f is string => typeof f === 'string' && f.trim() !== '')
    : [];

  return {
    word,
    phonetic: asString(rec.phonetic),
    audio_url: asString(rec.audio_url) ?? asString(rec.audioUrl),
    audio_gain: asGain(rec.audioGain ?? rec.audio_gain),
    cefr_level: isCefrLevel(rec.cefr_level) ? rec.cefr_level : null,
    cefr_suggested: asBool(rec.cefr_suggested),
    cefr_basis: asString(rec.cefr_basis),
    level_inherited: asBool(rec.level_inherited),
    family_root: familyRoot,
    definitions,
    family: normalizeFamily(rec.family, familyRoot, word),
    form_of: normalizeFormOf(rec, requestedWord),
    forms,
    source: asString(rec.source),
    cached: asBool(rec.cached),
  };
}

// ========================
// Chuẩn hoá token trước khi tra
// ========================

/**
 * Chuẩn hoá token người dùng bấm vào trong bài trước khi gọi API tra
 * từ: cắt dấu câu bao quanh hai đầu ("friends." → "friends",
 * "(lunch)," → "lunch"), hạ chữ thường, giữ nguyên phần lõi (dấu
 * nháy trong "what's" giữ lại — phía server tự nới viết tắt).
 * Trả null khi sau chuẩn hoá không còn ký tự chữ cái nào (vd bấm vào
 * dấu câu) — service khi đó báo "chưa có nghĩa" mà KHÔNG gọi API.
 */
export function normalizeLookupToken(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  // Lớp ký tự là chữ Unicode (\p{L}/\p{M}) — KHÔNG dùng [a-z]:
  // "café" có "é" ở cuối, lọc theo ASCII sẽ cắt thành "caf" và tra
  // sai từ (vá 2026-11-16, cùng đợt gập dấu phụ). Chỉ dấu câu/số ở
  // hai đầu mới bị cắt; phần lõi giữ nguyên dạng gốc.
  const core = raw
    .trim()
    .toLowerCase()
    .replace(/^[^\p{L}\p{M}]+/u, '')
    .replace(/[^\p{L}\p{M}]+$/u, '');
  return /\p{L}/u.test(core) ? core : null;
}

// ========================
// Logic hiển thị khối gia đình từ
// ========================

export const FAMILY_INITIAL_COUNT = 8;
export const FAMILY_MAX_RENDER = 24;

/** Khối gia đình chỉ hiển thị khi có ít nhất 1 thành viên ngoài từ gốc (thiết kế 1.5). */
export function hasVisibleFamily(family: WordFamilyInfo | null): family is WordFamilyInfo {
  return family !== null && family.members.length > 0;
}

export interface FamilyView {
  shown: FamilyMember[];
  /** Số từ còn ẩn sau nút "Xem thêm" (theo total phía server). */
  remaining: number;
  canExpand: boolean;
  canCollapse: boolean;
}

// ========================
// Nghĩa tóm tắt 1 dòng cạnh phiên âm
// ========================

/**
 * Bảng viết tắt loại từ cho dòng NGHĨA TÓM TẮT cạnh phiên âm
 * (user chốt 2026-11-04): người dùng nắm nghĩa thông dụng ngay ở
 * dòng phiên âm mà không phải cuộn xuống từng mục định nghĩa.
 * Dùng chung cho cả hai thẻ tra từ (WordPopup + WordLookup).
 */
export const POS_ABBREVIATIONS: Record<string, string> = {
  noun: 'n.',
  verb: 'v.',
  adjective: 'adj.',
  adverb: 'adv.',
  pronoun: 'pron.',
  preposition: 'prep.',
  conjunction: 'conj.',
  interjection: 'interj.',
  determiner: 'det.',
  article: 'art.',
  modal: 'aux.',
  auxiliary: 'aux.',
  'modal verb': 'aux.',
  'auxiliary verb': 'aux.',
};

export function abbreviatePos(pos: string): string {
  const key = pos.trim().toLowerCase();
  const known = POS_ABBREVIATIONS[key];
  if (known) return known;
  // Loại lạ ngoài bảng: rút gọn từ đầu tiên (tối đa 4 ký tự) + dấu chấm.
  const firstWord = key.split(/\s+/)[0] ?? key;
  return firstWord.length > 4 ? `${firstWord.slice(0, 4)}.` : `${firstWord}.`;
}

/**
 * Nghĩa tóm tắt 1 dòng: với mỗi loại từ (theo thứ tự xuất hiện), lấy
 * nghĩa tiếng Việt của ĐỊNH NGHĨA ĐẦU TIÊN của loại đó, tách theo ';'
 * lấy cụm đầu. Loại từ không có nghĩa tiếng Việt → bỏ qua. Tối đa 3
 * nhóm, nối bằng ", ". Không nhóm nào có nghĩa → null (không hiện).
 * Ví dụ: "v. chạy, n. cuộc chạy bộ".
 */
export function buildGlossSummary(
  definitions: Array<{ pos: string; meaning_vi: string | null }>,
): string | null {
  const seenPos = new Set<string>();
  const parts: string[] = [];
  for (const def of definitions) {
    const posKey = (def.pos ?? '').trim().toLowerCase();
    if (!posKey || seenPos.has(posKey)) continue;
    seenPos.add(posKey);
    const firstGloss = def.meaning_vi?.split(';')[0]?.trim();
    if (!firstGloss) continue;
    parts.push(`${abbreviatePos(def.pos)} ${firstGloss}`);
    if (parts.length >= 3) break;
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

export function familyView(family: WordFamilyInfo, expanded: boolean): FamilyView {
  const cap = expanded ? FAMILY_MAX_RENDER : FAMILY_INITIAL_COUNT;
  const shown = family.members.slice(0, cap);
  const totalCount = Math.max(family.total, family.members.length);
  return {
    shown,
    remaining: Math.max(0, totalCount - shown.length),
    canExpand: !expanded && totalCount > shown.length,
    canCollapse: expanded && family.members.length > FAMILY_INITIAL_COUNT,
  };
}
