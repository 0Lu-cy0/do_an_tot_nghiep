/**
 * Test đơn vị cho bộ vô hiệu hoá bộ gõ tiếng Việt (IME-01) —
 * src/utils/vietnameseIme.ts. Thuần hàm, không cần DOM.
 *
 * Trọng tâm: (1) bảng ánh xạ đầy đủ và đúng ký tự gốc — kiểm chứng chéo
 * bằng chính phép phân rã Unicode (NFD) thay vì tin vào bảng tự khai;
 * (2) matcher chọn dãy khớp DÀI NHẤT theo văn bản đích, phân biệt được
 * Telex/VNI bằng ngữ cảnh đích, và lùi về ký tự gốc khi không dãy nào
 * khớp hơn.
 */
import { describe, it, expect } from 'vitest';
import {
  IME_EXPANSIONS,
  isVietnameseComposedChar,
  getImeBase,
  matchImeSequence,
  isCombiningMark,
} from '../../utils/vietnameseIme';

describe('vietnameseIme — bảng ánh xạ', () => {
  it('bao phủ đủ 6 họ nguyên âm × (gốc + biến đổi) × 5 thanh + đ, cả hoa lẫn thường', () => {
    // a: 5 + (1+5)ă + (1+5)â = 17; e: 5 + 6ê = 11; i: 5; o: 5 + 6ô + 6ơ = 17;
    // u: 5 + 6ư = 11; y: 5; đ: 1 → 67 thường + 67 hoa = 134.
    expect(IME_EXPANSIONS.size).toBe(134);
    for (const ch of ['à', 'á', 'ả', 'ã', 'ạ', 'ă', 'ắ', 'â', 'ấ', 'è', 'é', 'ê', 'ế', 'ì', 'í', 'ò', 'ó', 'ô', 'ố', 'ơ', 'ớ', 'ù', 'ú', 'ư', 'ứ', 'ỳ', 'ý', 'đ']) {
      expect(isVietnameseComposedChar(ch), `thiếu ${ch}`).toBe(true);
      expect(isVietnameseComposedChar(ch.toUpperCase()), `thiếu ${ch.toUpperCase()}`).toBe(true);
    }
    // Ký tự tiếng Anh thuần và ký tự ngoài bảng không được coi là tổ hợp.
    for (const ch of ['a', 'e', 's', '1', ' ', "'", 'ü', 'ñ']) {
      expect(isVietnameseComposedChar(ch), `${ch} không thuộc bảng`).toBe(false);
    }
  });

  it('ký tự gốc của mọi mục khớp ký tự đầu sau khi phân rã NFD (trừ đ vốn không phân rã)', () => {
    for (const [ch, exp] of IME_EXPANSIONS) {
      if (ch === 'đ' || ch === 'Đ') {
        expect(exp.base.toLowerCase()).toBe('d');
        continue;
      }
      const decomposed = ch.normalize('NFD');
      expect(decomposed[0].toLowerCase(), `${ch} → base ${exp.base}`).toBe(exp.base.toLowerCase());
      // Mọi mục đều là ký tự đã tổ hợp thật (phân rã ra > 1 code unit).
      expect(decomposed.length).toBeGreaterThan(1);
    }
  });

  it('getImeBase trả đúng gốc và null ngoài bảng', () => {
    expect(getImeBase('ấ')).toBe('a');
    expect(getImeBase('Ợ')).toBe('O');
    expect(getImeBase('đ')).toBe('d');
    expect(getImeBase('x')).toBeNull();
  });
});

describe('vietnameseIme — matchImeSequence', () => {
  it('Telex: dãy thanh khớp với đích thì tiêu thụ cả dãy', () => {
    expect(matchImeSequence('á', 'as')).toBe(2); // từ "as"
    expect(matchImeSequence('á', 'ask')).toBe(2); // "ask" — khớp tiền tố "as"
    expect(matchImeSequence('ả', 'are')).toBe(2); // "are" — 'r' là phím hỏi Telex
    expect(matchImeSequence('ỏ', 'or lunch')).toBe(2); // "for" tại vị trí 'o'
  });

  it('VNI được chọn khi ngữ cảnh đích là dãy VNI', () => {
    // "a1" không phải Telex — matcher phải lùi sang ứng viên VNI.
    expect(matchImeSequence('á', 'a1')).toBe(2);
    expect(matchImeSequence('ộ', 'o65')).toBe(3); // ô + nặng: "o65"
    expect(matchImeSequence('ộ', 'o56')).toBe(3); // thứ tự số đảo nhau vẫn khớp
  });

  it('phím nhân đôi/biến đổi: ee/oo/aw/ow/uw/dd', () => {
    expect(matchImeSequence('ê', 'eek')).toBe(2); // "week" tại 'e' đầu
    expect(matchImeSequence('ô', 'ood')).toBe(2); // "good" tại 'o' đầu
    expect(matchImeSequence('ơ', 'ow')).toBe(2); // "now" tại 'o'
    expect(matchImeSequence('đ', 'ddress')).toBe(2); // "address" tại 'd' đầu
    expect(matchImeSequence('ư', 'uw')).toBe(2);
    expect(matchImeSequence('ă', 'aw')).toBe(2);
  });

  it('dãy dài nhất thắng: ký tự biến đổi + thanh cần 3 phím', () => {
    expect(matchImeSequence('ấ', 'aas')).toBe(3); // â + sắc, Telex "aas"
    expect(matchImeSequence('ắ', 'aws')).toBe(3); // ă + sắc, Telex "aws"
    expect(matchImeSequence('ắ', 'asw')).toBe(3); // thanh gõ trước phím biến đổi
    expect(matchImeSequence('ế', 'ees')).toBe(3); // ê + sắc
    // Đích không đủ dài cho dãy 3 thì không được "ăn gian" sang dãy khác bản chất:
    // 'ấ' trước đích "as…" — "aas" không khớp, "a61"/"a16" không khớp, còn lại gốc 'a'.
    expect(matchImeSequence('ấ', 'as')).toBe(1);
  });

  it('chỉ ký tự gốc khớp thì tiêu thụ đúng 1 (ký tự tổ hợp bị dịch về gốc)', () => {
    expect(matchImeSequence('á', 'and')).toBe(1); // "and": sau 'a' là 'n', không dãy nào khớp
    expect(matchImeSequence('ố', 'ous')).toBe(1); // "delicious" tại 'o': "oos" không khớp "ous"
    expect(matchImeSequence('ề', 'ef')).toBe(1); // "beef" tại 'e' thứ hai: "eef" cần 3 ký tự
    expect(matchImeSequence('é', 'ends')).toBe(1); // "friends" tại 'e': "es" không khớp "en"
  });

  it('không khớp gì cả thì trả 0', () => {
    expect(matchImeSequence('á', 'sun')).toBe(0);
    expect(matchImeSequence('á', '')).toBe(0);
    expect(matchImeSequence('x', 'xyz')).toBe(0); // không phải ký tự tổ hợp
  });

  it('không phân biệt hoa/thường khi đối chiếu đích', () => {
    expect(matchImeSequence('á', 'Ask')).toBe(2);
    expect(matchImeSequence('Á', 'ask')).toBe(2);
    expect(matchImeSequence('Ê', 'EEK')).toBe(2);
  });

  it('isCombiningMark nhận diện dấu phân rã đứng một mình', () => {
    expect(isCombiningMark('\u0301')).toBe(true); // U+0301 sắc
    expect(isCombiningMark('\u0302')).toBe(true); // U+0302 mũ
    expect(isCombiningMark('a')).toBe(false);
    expect(isCombiningMark('á')).toBe(false); // đã tổ hợp sẵn — không phải mảnh vỡ
    expect(isCombiningMark('ab')).toBe(false);
  });
});
