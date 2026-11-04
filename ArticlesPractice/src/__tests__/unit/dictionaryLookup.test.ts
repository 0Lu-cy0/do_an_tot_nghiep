import { describe, it, expect } from 'vitest';
import {
  abbreviatePos,
  buildGlossSummary,
  CEFR_BADGE_CLASSES,
  cefrBadgeAriaLabel,
  cefrBadgeTooltip,
  familyView,
  formTagLabelVi,
  hasVisibleFamily,
  normalizeLookupResponse,
  normalizeLookupToken,
  POS_ABBREVIATIONS,
} from '../../utils/dictionaryLookup';
import type { WordFamilyInfo } from '../../types';

const baseDefinitions = [
  { pos: 'verb', meaning_en: 'to make a choice', meaning_vi: 'quyết định', example: null },
];

describe('normalizeLookupResponse — hợp đồng tối thiểu', () => {
  it('chuẩn hoá shape tối thiểu: audio_url, family dạng mảng, form_of', () => {
    const result = normalizeLookupResponse(
      {
        word: 'decide',
        phonetic: '/dɪˈsaɪd/',
        audio_url: 'https://example.org/decide.mp3',
        definitions: baseDefinitions,
        source: 'kaikki+fvdp',
        cefr_level: 'A2',
        family_root: null,
        family: [
          { word: 'decide', cefr_level: 'A2' },
          { word: 'decision', cefr_level: 'B1' },
          { word: 'decisive', cefr_level: 'B2' },
        ],
        form_of: null,
      },
      'decide',
    );

    expect(result).not.toBeNull();
    expect(result!.word).toBe('decide');
    expect(result!.audio_url).toBe('https://example.org/decide.mp3');
    expect(result!.cefr_level).toBe('A2');
    expect(result!.level_inherited).toBe(false);
    expect(result!.family).not.toBeNull();
    // Gốc được tách khỏi danh sách thành viên; thành viên giữ thứ tự server.
    expect(result!.family!.root).toBe('decide');
    expect(result!.family!.root_cefr_level).toBe('A2');
    expect(result!.family!.members.map((m) => m.word)).toEqual(['decision', 'decisive']);
    expect(result!.family!.total).toBe(2);
    expect(result!.form_of).toBeNull();
  });

  it('P1-16: gloss của thành viên họ + forms string[] đi qua nguyên vẹn (shape BE thật)', () => {
    const result = normalizeLookupResponse(
      {
        word: 'decide',
        phonetic: '/dɪˈsaɪd/',
        audioUrl: 'https://example.org/decide.mp3',
        definitions: baseDefinitions,
        cefr_level: 'A2',
        family_root: null,
        family: [
          { word: 'decide', cefr_level: 'A2', gloss_vi: 'quyết định', gloss_en: 'To make a choice.' },
          { word: 'decision', cefr_level: 'B1', gloss_vi: 'sự quyết định', gloss_en: 'The act of deciding.' },
          { word: 'decisive', cefr_level: 'B2', gloss_vi: null, gloss_en: 'Having the power to determine an outcome.' },
        ],
        form_of: null,
        forms: ['decides', 'decided', 'deciding'],
      },
      'decide',
    );

    expect(result).not.toBeNull();
    // Gloss của từ gốc lấy từ chính hàng thành viên là gốc.
    expect(result!.family!.root_gloss_vi).toBe('quyết định');
    expect(result!.family!.root_gloss_en).toBe('To make a choice.');
    const byWord = new Map(result!.family!.members.map((m) => [m.word, m]));
    expect(byWord.get('decision')!.gloss_vi).toBe('sự quyết định');
    // gloss_vi null vẫn giữ gloss_en để UI fallback nghĩa Anh.
    expect(byWord.get('decisive')!.gloss_vi).toBeNull();
    expect(byWord.get('decisive')!.gloss_en).toBe('Having the power to determine an outcome.');
    expect(result!.forms).toEqual(['decides', 'decided', 'deciding']);
  });

  it('form_of {lemma, form_class} → banner biến hình, input_form là từ đã tra', () => {
    const result = normalizeLookupResponse(
      {
        word: 'decide',
        phonetic: null,
        audio_url: null,
        definitions: baseDefinitions,
        form_of: { lemma: 'decide', form_class: 'past' },
      },
      'decided',
    );

    expect(result!.form_of).toEqual({
      input_form: 'decided',
      lemma: 'decide',
      form_tag: 'past',
    });
  });
});

describe('normalizeLookupResponse — shape thiết kế (POPUP-FAMILY-DESIGN 3.2)', () => {
  it('chuẩn hoá audioUrl, family dạng đối tượng, form_info', () => {
    const result = normalizeLookupResponse(
      {
        word: 'decision',
        phonetic: '/dɪˈsɪʒn̩/',
        audioUrl: 'https://example.org/decision.mp3',
        definitions: [
          { pos: 'noun', meaning_en: 'The act of deciding', meaning_vi: 'sự quyết định', example: null },
        ],
        cefr_level: 'B1',
        family_root: 'decide',
        level_inherited: false,
        family: {
          root: 'decide',
          root_cefr_level: 'A2',
          members: [
            { word: 'decision', pos: 'noun', gloss_vi: 'sự quyết định', gloss_en: null, cefr_level: 'B1', level_inherited: false },
            { word: 'decisive', pos: 'adjective', gloss_vi: 'dứt khoát', gloss_en: null, cefr_level: 'B2', level_inherited: false },
          ],
          total: 2,
        },
        form_info: null,
        forms: ['decisions'],
      },
      'decision',
    );

    expect(result!.audio_url).toBe('https://example.org/decision.mp3');
    expect(result!.family_root).toBe('decide');
    expect(result!.family!.root).toBe('decide');
    expect(result!.family!.root_cefr_level).toBe('A2');
    expect(result!.family!.members).toHaveLength(2);
    expect(result!.forms).toEqual(['decisions']);
  });
});

describe('normalizeLookupResponse — tương thích ngược', () => {
  it('response kiểu cũ (không trường mới) → mọi trường mới về null/false/rỗng', () => {
    const result = normalizeLookupResponse(
      {
        word: 'book',
        phonetic: '/bʊk/',
        audioUrl: 'https://example.org/book.mp3',
        definitions: [
          { pos: 'noun', meaning_en: 'a set of pages', meaning_vi: 'sách', example: null },
        ],
        cached: true,
      },
      'book',
    );

    expect(result).not.toBeNull();
    expect(result!.cefr_level).toBeNull();
    expect(result!.level_inherited).toBe(false);
    expect(result!.family_root).toBeNull();
    expect(result!.family).toBeNull();
    expect(result!.form_of).toBeNull();
    expect(result!.forms).toEqual([]);
    expect(result!.cached).toBe(true);
  });

  it('cefr_level không hợp lệ → null (không hiển thị badge sai)', () => {
    const result = normalizeLookupResponse(
      { word: 'x', definitions: baseDefinitions, cefr_level: 'X9' },
      'x',
    );
    expect(result!.cefr_level).toBeNull();
  });

  it('không có definitions hợp lệ → null (popup xử lý như notfound)', () => {
    expect(normalizeLookupResponse({ word: 'x', definitions: [] }, 'x')).toBeNull();
    expect(normalizeLookupResponse({ word: 'x' }, 'x')).toBeNull();
    expect(normalizeLookupResponse(null, 'x')).toBeNull();
    expect(normalizeLookupResponse('không phải object', 'x')).toBeNull();
  });
});

describe('hasVisibleFamily + familyView', () => {
  const makeFamily = (memberCount: number, total = memberCount): WordFamilyInfo => ({
    root: 'decide',
    root_cefr_level: 'A2',
    root_pos: 'verb',
    root_gloss_vi: 'quyết định',
    root_gloss_en: null,
    members: Array.from({ length: memberCount }, (_, i) => ({
      word: `member${i}`,
      pos: 'noun',
      gloss_vi: null,
      gloss_en: null,
      cefr_level: null,
      level_inherited: false,
    })),
    total,
  });

  it('ẩn khối khi family null hoặc không có thành viên', () => {
    expect(hasVisibleFamily(null)).toBe(false);
    expect(hasVisibleFamily(makeFamily(0))).toBe(false);
    expect(hasVisibleFamily(makeFamily(1))).toBe(true);
  });

  it('mặc định hiển thị 8, "Xem thêm" báo đúng số còn lại', () => {
    const view = familyView(makeFamily(12), false);
    expect(view.shown).toHaveLength(8);
    expect(view.remaining).toBe(4);
    expect(view.canExpand).toBe(true);
    expect(view.canCollapse).toBe(false);
  });

  it('mở rộng hiển thị hết và có thể thu gọn', () => {
    const view = familyView(makeFamily(12), true);
    expect(view.shown).toHaveLength(12);
    expect(view.remaining).toBe(0);
    expect(view.canExpand).toBe(false);
    expect(view.canCollapse).toBe(true);
  });

  it('trần cứng 24 hàng khi mở rộng dù dữ liệu lớn hơn', () => {
    const view = familyView(makeFamily(40), true);
    expect(view.shown).toHaveLength(24);
    expect(view.remaining).toBe(16);
  });
});

describe('huy hiệu CEFR', () => {
  it('mỗi mốc có lớp màu hue riêng theo bảng thiết kế', () => {
    expect(CEFR_BADGE_CLASSES.A1).toContain('text-green-400');
    expect(CEFR_BADGE_CLASSES.A2).toContain('text-lime-400');
    expect(CEFR_BADGE_CLASSES.B1).toContain('text-amber-400');
    expect(CEFR_BADGE_CLASSES.B2).toContain('text-orange-400');
    expect(CEFR_BADGE_CLASSES.C1).toContain('text-rose-400');
  });

  it('aria-label ghi mốc + tên mức tiếng Việt', () => {
    expect(cefrBadgeAriaLabel('A1', false)).toBe('Trình độ CEFR: A1, Sơ cấp');
    expect(cefrBadgeAriaLabel('C1', false)).toBe('Trình độ CEFR: C1, Cao cấp');
  });

  it('mốc kế thừa: aria-label và tooltip nói rõ kế thừa từ từ gốc', () => {
    expect(cefrBadgeAriaLabel('B1', true, 'decide')).toContain('khoảng B1');
    expect(cefrBadgeAriaLabel('B1', true, 'decide')).toContain('kế thừa từ gốc decide');
    expect(cefrBadgeTooltip('B1', true, 'decide')).toBe(
      'Khoảng trình độ B1 — kế thừa từ từ gốc "decide"',
    );
    expect(cefrBadgeTooltip('B1', false)).toBe('Trình độ B1 — trung cấp (theo CEFR-J)');
    // CEFR GĐ1: cấp ước lượng phải nói rõ chưa đối chiếu danh sách chuẩn.
    expect(cefrBadgeTooltip('C1', false, null, true)).toBe(
      'Cấp ước lượng C1 — chưa đối chiếu danh sách chuẩn',
    );
    expect(cefrBadgeTooltip('C1', true, 'subscribe', true)).toBe(
      'Cấp ước lượng C1 — chưa đối chiếu danh sách chuẩn, kế thừa từ từ gốc "subscribe"',
    );
  });

  it('normalize: cefr_suggested/cefr_basis đi qua nguyên vẹn; thiếu thì false/null', () => {
    const est = normalizeLookupResponse(
      {
        word: 'subscribe',
        definitions: baseDefinitions,
        cefr_level: 'C1',
        cefr_suggested: true,
        cefr_basis: 'llm_suggested',
      },
      'subscribe',
    );
    expect(est!.cefr_suggested).toBe(true);
    expect(est!.cefr_basis).toBe('llm_suggested');

    const std = normalizeLookupResponse(
      { word: 'decide', definitions: baseDefinitions, cefr_level: 'A2' },
      'decide',
    );
    expect(std!.cefr_suggested).toBe(false);
    expect(std!.cefr_basis).toBeNull();
  });
});

describe('formTagLabelVi', () => {
  it('ánh xạ các dạng chính sang tiếng Việt', () => {
    expect(formTagLabelVi('past')).toBe('quá khứ');
    expect(formTagLabelVi('past_participle')).toBe('phân từ quá khứ');
    expect(formTagLabelVi('present_participle')).toBe('dạng -ing');
    expect(formTagLabelVi('third_person')).toBe('ngôi thứ ba số ít');
    expect(formTagLabelVi('plural')).toBe('số nhiều');
    expect(formTagLabelVi('comparative')).toBe('so sánh hơn');
    expect(formTagLabelVi('superlative')).toBe('so sánh nhất');
  });

  it('dạng lạ/rỗng → nhãn trung tính, không vỡ', () => {
    expect(formTagLabelVi('unknown_tag')).toBe('biến hình');
    expect(formTagLabelVi('')).toBe('biến hình');
    expect(formTagLabelVi(null)).toBe('biến hình');
  });
});

describe('normalizeLookupToken — chuẩn hoá token bấm-từ-bài (Đội 7)', () => {
  it('cắt dấu câu bao quanh hai đầu, hạ chữ thường', () => {
    expect(normalizeLookupToken('friends.')).toBe('friends');
    expect(normalizeLookupToken('lunch,')).toBe('lunch');
    expect(normalizeLookupToken('(Hello)')).toBe('hello');
    expect(normalizeLookupToken('  "word"! ')).toBe('word');
  });

  it('giữ nguyên phần lõi: dấu nháy trong từ và khoảng trắng giữa cụm', () => {
    expect(normalizeLookupToken("What's")).toBe("what's");
    expect(normalizeLookupToken("don't,")).toBe("don't");
    expect(normalizeLookupToken('give up')).toBe('give up');
  });

  it('không còn ký tự chữ nào → null (service sẽ không gọi API)', () => {
    expect(normalizeLookupToken('...')).toBeNull();
    expect(normalizeLookupToken('123')).toBeNull();
    expect(normalizeLookupToken('')).toBeNull();
    expect(normalizeLookupToken('   ')).toBeNull();
  });
});

describe('buildGlossSummary — nghĩa tóm tắt 1 dòng cạnh phiên âm (2026-11-04)', () => {
  it('mỗi loại từ lấy cụm nghĩa đầu của định nghĩa đầu tiên, nối bằng ", "', () => {
    expect(
      buildGlossSummary([
        { pos: 'verb', meaning_vi: 'chạy; điều hành' },
        { pos: 'noun', meaning_vi: 'cuộc chạy bộ; lượt chạy' },
        // Định nghĩa thứ hai cùng loại từ không chen vào.
        { pos: 'verb', meaning_vi: 'vận hành' },
      ]),
    ).toBe('v. chạy, n. cuộc chạy bộ');
  });

  it('loại từ không có nghĩa tiếng Việt bị bỏ qua; tối đa 3 nhóm', () => {
    expect(
      buildGlossSummary([
        { pos: 'adjective', meaning_vi: null },
        { pos: 'noun', meaning_vi: 'cái bàn' },
        { pos: 'verb', meaning_vi: 'đặt' },
        { pos: 'adverb', meaning_vi: 'nhanh' },
        { pos: 'pronoun', meaning_vi: 'nó' },
      ]),
    ).toBe('n. cái bàn, v. đặt, adv. nhanh');
  });

  it('không nhóm nào có nghĩa tiếng Việt → null; pos rỗng bị bỏ qua', () => {
    expect(
      buildGlossSummary([
        { pos: 'noun', meaning_vi: null },
        { pos: '', meaning_vi: 'lạ' },
      ]),
    ).toBeNull();
    expect(buildGlossSummary([])).toBeNull();
  });

  it('viết tắt: bảng chuẩn + loại lạ rút gọn từ đầu tiên (tối đa 4 ký tự)', () => {
    expect(POS_ABBREVIATIONS.noun).toBe('n.');
    expect(abbreviatePos('Adjective')).toBe('adj.');
    expect(abbreviatePos('modal verb')).toBe('aux.');
    expect(abbreviatePos('numeral')).toBe('nume.');
    expect(abbreviatePos('prefix')).toBe('pref.');
  });
});
