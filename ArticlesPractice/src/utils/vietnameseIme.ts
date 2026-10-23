/**
 * IME-01: vô hiệu hoá bộ gõ tiếng Việt NGAY TẠI ĐIỂM NHẬN PHÍM của trang
 * luyện gõ. Trang web không can thiệp được bộ gõ ở tầng hệ điều hành
 * (Unikey/EVKey/bộ gõ tích hợp) — không trang web nào làm được. Thay vào
 * đó, module này giúp engine "dịch ngược" mọi ký tự Latin tiếng Việt đã
 * tổ hợp thành dãy phím tiếng Anh gốc, dùng chính văn bản đích làm căn
 * cứ: người dùng cứ để Unikey bật mà kết quả trong bài vẫn là tiếng Anh
 * thuần, không phải chuyển bộ gõ qua lại.
 *
 * Cách Unikey/EVKey hiện ra ở sự kiện keydown (bơm phím bằng SendInput,
 * KHÔNG qua phiên composition nên `isComposing` luôn false):
 *   gõ "as" → keydown 'a', keydown 'Backspace' (xoá ký tự thô vừa hiện),
 *             keydown 'á' (ký tự đã tổ hợp, phím 's' bị "ăn" làm thanh).
 * Engine xử lý Backspace như thường (vị trí gõ lùi đúng về đầu vùng tổ
 * hợp), rồi ký tự tổ hợp tới cửa ngõ này: đối chiếu các dãy phím ứng
 * viên của nó với các ký tự đích SẮP TỚI tại vị trí gõ và tiêu thụ dãy
 * khớp dài nhất — các vị trí đích đó được cho qua pipeline gõ thường
 * bằng đúng ký tự đích nên tính là đã gõ đúng như gõ sạch.
 *
 * File này thuần dữ liệu + hàm thuần để test đơn vị độc lập với engine.
 */

export interface ImeExpansion {
  /** Ký tự gốc không dấu, giữ nguyên hoa/thường của ký tự vào (vd 'A' cho 'Ắ'). */
  base: string;
  /**
   * Các dãy phím thô ứng viên sinh ra ký tự này (Telex liệt kê trước,
   * VNI sau), chữ thường. Matcher tự ưu tiên dãy dài nhất; khi độ dài
   * bằng nhau, thứ tự liệt kê quyết định (Telex thắng VNI).
   */
  sequences: string[];
}

// Thanh điệu theo thứ tự của chuỗi `toned` trong đặc tả bên dưới:
// [sắc, huyền, hỏi, ngã, nặng].
const TONES = [
  { telex: 's', vni: '1' },
  { telex: 'f', vni: '2' },
  { telex: 'r', vni: '3' },
  { telex: 'x', vni: '4' },
  { telex: 'j', vni: '5' },
] as const;

interface ModifiedVowelSpec {
  /** Ký tự nguyên âm đã biến đổi, chưa thanh (ă, â, ê, ô, ơ, ư). */
  plain: string;
  /** 5 ký tự theo thứ tự [sắc, huyền, hỏi, ngã, nặng]. */
  toned: string;
  /** Phím nhân đôi/phím phụ kiểu Telex ('w' cho ă/ơ/ư, 'a' cho â, 'e' cho ê, 'o' cho ô). */
  telexMod: string;
  /** Số biến đổi kiểu VNI (8=ă, 6=â/ê/ô, 7=ơ/ư). */
  vniMod: string;
}

interface VowelSpec {
  base: string;
  /** 5 ký tự nguyên âm gốc mang thanh, thứ tự [sắc, huyền, hỏi, ngã, nặng]. */
  toned: string;
  modified?: ModifiedVowelSpec[];
}

const VOWEL_SPECS: VowelSpec[] = [
  {
    base: 'a',
    toned: 'áàảãạ',
    modified: [
      { plain: 'ă', toned: 'ắằẳẵặ', telexMod: 'w', vniMod: '8' },
      { plain: 'â', toned: 'ấầẩẫậ', telexMod: 'a', vniMod: '6' },
    ],
  },
  {
    base: 'e',
    toned: 'éèẻẽẹ',
    modified: [{ plain: 'ê', toned: 'ếềểễệ', telexMod: 'e', vniMod: '6' }],
  },
  { base: 'i', toned: 'íìỉĩị' },
  {
    base: 'o',
    toned: 'óòỏõọ',
    modified: [
      { plain: 'ô', toned: 'ốồổỗộ', telexMod: 'o', vniMod: '6' },
      { plain: 'ơ', toned: 'ớờởỡợ', telexMod: 'w', vniMod: '7' },
    ],
  },
  {
    base: 'u',
    toned: 'úùủũụ',
    modified: [{ plain: 'ư', toned: 'ứừửữự', telexMod: 'w', vniMod: '7' }],
  },
  { base: 'y', toned: 'ýỳỷỹỵ' },
];

function buildExpansions(): Map<string, ImeExpansion> {
  const map = new Map<string, ImeExpansion>();

  const register = (ch: string, base: string, sequences: string[]) => {
    map.set(ch, { base, sequences });
    const upper = ch.toUpperCase();
    if (upper !== ch) {
      // Dạng hoa dùng chung dãy ứng viên chữ thường: matcher so khớp
      // không phân biệt hoa/thường và engine cho ký tự ĐÍCH qua pipeline
      // nên hoa/thường của dãy thô không bao giờ lộ ra ngoài.
      map.set(upper, { base: base.toUpperCase(), sequences });
    }
  };

  for (const spec of VOWEL_SPECS) {
    const b = spec.base;
    // Nguyên âm gốc mang thanh: á = "as" (Telex) / "a1" (VNI)…
    TONES.forEach((tone, i) => {
      register(spec.toned[i], b, [`${b}${tone.telex}`, `${b}${tone.vni}`]);
    });
    for (const mod of spec.modified ?? []) {
      // Nguyên âm biến đổi chưa thanh: ă = "aw" / "a8", â = "aa" / "a6"…
      register(mod.plain, b, [`${b}${mod.telexMod}`, `${b}${mod.vniMod}`]);
      // Nguyên âm biến đổi mang thanh: phím biến đổi và phím thanh gõ
      // thứ tự nào cũng được ở cả Telex ("aws"/"asw") lẫn VNI
      // ("a81"/"a18") — liệt kê cả hai, matcher chọn theo văn bản đích.
      TONES.forEach((tone, i) => {
        register(mod.toned[i], b, [
          `${b}${mod.telexMod}${tone.telex}`,
          `${b}${tone.telex}${mod.telexMod}`,
          `${b}${mod.vniMod}${tone.vni}`,
          `${b}${tone.vni}${mod.vniMod}`,
        ]);
      });
    }
  }

  // đ = "dd" (Telex) / "d9" (VNI).
  register('đ', 'd', ['dd', 'd9']);

  return map;
}

export const IME_EXPANSIONS: ReadonlyMap<string, ImeExpansion> = buildExpansions();

/** Ký tự này có phải ký tự Latin tiếng Việt đã tổ hợp (precomposed) không. */
export function isVietnameseComposedChar(ch: string): boolean {
  return ch.length === 1 && IME_EXPANSIONS.has(ch);
}

/** Ký tự gốc không dấu của một ký tự đã tổ hợp, hoặc null nếu không phải. */
export function getImeBase(ch: string): string | null {
  return IME_EXPANSIONS.get(ch)?.base ?? null;
}

/**
 * Đối chiếu ký tự đã tổ hợp với các ký tự đích sắp tới (`upcoming` = phần
 * còn lại của từ đích tính từ vị trí gõ hiện tại) và trả về SỐ ký tự đích
 * cần tiêu thụ:
 * - Dãy ứng viên khớp dài nhất thắng (so khớp không phân biệt hoa/thường).
 * - Không dãy nào khớp thì lùi về chính ký tự gốc (1 ký tự) nếu khớp.
 * - Ký tự gốc cũng không khớp → 0 (ký tự tổ hợp không thuộc vị trí này;
 *   engine cho ký tự gốc qua pipeline thường như một phím gõ sai/thừa
 *   thông thường).
 */
export function matchImeSequence(composedChar: string, upcoming: string): number {
  const exp = IME_EXPANSIONS.get(composedChar);
  if (!exp || upcoming.length === 0) return 0;
  const up = upcoming.toLowerCase();
  // Sort ổn định (stable): dãy dài hơn lên trước, cùng độ dài giữ thứ tự
  // liệt kê — Telex đứng trước VNI trong mọi danh sách ứng viên.
  const candidates = [...exp.sequences].sort((x, y) => y.length - x.length);
  for (const seq of candidates) {
    if (seq.length <= up.length && up.startsWith(seq)) {
      return seq.length;
    }
  }
  return up.startsWith(exp.base.toLowerCase()) ? 1 : 0;
}

/**
 * Dấu tổ hợp đứng một mình (U+0300–U+036F) — mảnh vỡ của luồng IME khi ký
 * tự được nhả ở dạng phân rã (decomposed) thay vì tổ hợp sẵn. Nó không
 * bao giờ là một phím gõ có nghĩa trong bài tiếng Anh nên engine nuốt
 * luôn thay vì ghi thành ký tự sai.
 */
export function isCombiningMark(ch: string): boolean {
  if (ch.length !== 1) return false;
  const cp = ch.codePointAt(0) ?? 0;
  return cp >= 0x0300 && cp <= 0x036f;
}
