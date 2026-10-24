/**
 * TT-02 đợt 2 — hồ sơ lỗi thuần luật (typingErrorProfile.ts):
 *
 *  1. Đặc trưng hình thái/CEFR tính trước cho từng từ sai: -ed +
 *     quá khứ quy tắc/bất quy tắc qua word_forms, chữ đôi, chữ
 *     câm, ie/ei, đuôi phức tạp, viết tắt, cặp dễ nhầm, vùng lỗi
 *     từ mẫu gõ sai — mỗi đặc trưng có ca dương + ca âm.
 *  2. Cổng tối thiểu (≥3 attempt + ≥30 lượt + ≥10 từ phân biệt):
 *     đạt đúng ngưỡng; thiếu từng thành phần một → không đạt.
 *  3. Nhóm ứng viên: điều kiện tín hiệu (≥3 từ + ≥5 lượt); hàng
 *     rào ABOVE_LEVEL — từ cấp GỢI Ý bị loại khỏi bằng chứng và
 *     được đếm vào aboveLevelSuggestedExcluded; MIXED_OTHER hứng
 *     phần còn lại.
 *  4. buildErrorProfile: cửa sổ 7 ngày đạt → dùng 7; chưa đạt →
 *     tự nới 28 ngày; cả hai chưa đạt → hồ sơ rút gọn theo 28.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

import {
  buildErrorProfile,
  buildCandidateGroups,
  estimateSyllables,
  evaluateGate,
  errorZoneFor,
  extractWordFeatures,
  pastKindFor,
  windowCutoffIso,
  type WordDatasetInfo,
  type WordErrorEntry,
} from '../../services/typingErrorProfile';

const NO_INFO: WordDatasetInfo = {
  cefrLevel: null,
  cefrSuggested: false,
  inDataset: false,
  pastLemmas: [],
};

function info(partial: Partial<WordDatasetInfo>): WordDatasetInfo {
  return { ...NO_INFO, ...partial };
}

function makeEntry(
  word: string,
  totalOccurrences: number,
  dataset: Partial<WordDatasetInfo> = {},
): WordErrorEntry {
  const ds = info(dataset);
  return {
    word,
    headword: null,
    typedSamples: [],
    totalErrorPositions: totalOccurrences,
    totalOccurrences,
    attemptCount: 1,
    lastArticleTitle: null,
    features: extractWordFeatures(word, null, ds),
  };
}

// ════════════════════════════════════════════════════════════
// 1. Đặc trưng thuần luật
// ════════════════════════════════════════════════════════════

describe('typingErrorProfile — đặc trưng theo từ', () => {
  it('ước lượng âm tiết: đếm nhóm nguyên âm, trừ e câm cuối', () => {
    expect(estimateSyllables('walked')).toBe(2);
    expect(estimateSyllables('beautiful')).toBe(3);
    expect(estimateSyllables('decided')).toBe(3);
    expect(estimateSyllables('queue')).toBe(1);
    expect(estimateSyllables('the')).toBe(1);
  });

  it('walked: endsEd + quá khứ QUY TẮC qua word_forms (lemma walk)', () => {
    const f = extractWordFeatures('walked', 'walkd', info({ cefrLevel: 'A2', inDataset: true, pastLemmas: ['walk'] }));
    expect(f.endsEd).toBe(true);
    expect(f.isPastForm).toBe(true);
    expect(f.pastKind).toBe('regular');
    expect(f.cefrLevel).toBe('A2');
    expect(f.inDataset).toBe(true);
    expect(f.isMultisyllable).toBe(false);
  });

  it('went: quá khứ BẤT QUY TẮC (lemma go), không endsEd', () => {
    const f = extractWordFeatures('went', 'wnt', info({ pastLemmas: ['go'] }));
    expect(f.isPastForm).toBe(true);
    expect(f.pastKind).toBe('irregular');
    expect(f.endsEd).toBe(false);
  });

  it('pastKindFor: nhân đôi phụ âm / y→ied / +d sau e đều là quy tắc', () => {
    expect(pastKindFor('stopped', 'stop')).toBe('regular');
    expect(pastKindFor('cried', 'cry')).toBe('regular');
    expect(pastKindFor('decided', 'decide')).toBe('regular');
    expect(pastKindFor('played', 'play')).toBe('regular');
    expect(pastKindFor('went', 'go')).toBe('irregular');
    expect(pastKindFor('thought', 'think')).toBe('irregular');
  });

  it('knight: chữ câm (^kn + ght); mẫu night → lệch ở đầu từ, thiếu ký tự', () => {
    const f = extractWordFeatures('knight', 'night', NO_INFO);
    expect(f.silentLetterPattern).toBe(true);
    expect(f.errorZone.firstDeviation).toBe('start');
    expect(f.errorZone.missingChars).toBe(true);
    expect(f.errorZone.extraChars).toBe(false);
  });

  it('letter: chữ đôi (tt); receive: ie/ei; station: đuôi -tion; don\'t: nháy', () => {
    expect(extractWordFeatures('letter', 'leter', NO_INFO).hasDoubleLetter).toBe(true);
    expect(extractWordFeatures('walked', null, NO_INFO).hasDoubleLetter).toBe(false);
    expect(extractWordFeatures('receive', 'recieve', NO_INFO).ieEiPattern).toBe(true);
    expect(extractWordFeatures('walked', null, NO_INFO).ieEiPattern).toBe(false);
    expect(extractWordFeatures('station', 'staton', NO_INFO).suffixPattern).toBe(true);
    expect(extractWordFeatures('walked', null, NO_INFO).suffixPattern).toBe(false);
    expect(extractWordFeatures("don't", 'dont', NO_INFO).hasApostrophe).toBe(true);
  });

  it('their: thuộc cặp dễ nhầm; từ thường không thuộc cặp nào', () => {
    expect(extractWordFeatures('their', 'thier', NO_INFO).confusablePair).toBe(true);
    expect(extractWordFeatures('walked', null, NO_INFO).confusablePair).toBe(false);
  });

  it('vùng lỗi: walked/walkd lệch ở cuối từ; không mẫu → null', () => {
    const zone = errorZoneFor('walked', 'walkd');
    expect(zone.firstDeviation).toBe('end');
    expect(zone.missingChars).toBe(true);
    expect(errorZoneFor('walked', null)).toEqual({
      firstDeviation: null,
      missingChars: false,
      extraChars: false,
    });
  });

  it('từ dài/đa âm tiết: beautiful là multisyllable; cat thì không', () => {
    expect(extractWordFeatures('beautiful', null, NO_INFO).isMultisyllable).toBe(true);
    expect(extractWordFeatures('cat', null, NO_INFO).isMultisyllable).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════
// 2. Cổng tối thiểu — từng cạnh
// ════════════════════════════════════════════════════════════

describe('typingErrorProfile — cổng dữ liệu tối thiểu', () => {
  it('đúng ngưỡng 3/30/10 → đạt', () => {
    expect(evaluateGate({ attempts: 3, wrongOccurrences: 30, distinctWrongWords: 10 }).passed).toBe(true);
  });
  it('thiếu attempt (2) → không đạt dù hai số kia thừa', () => {
    expect(evaluateGate({ attempts: 2, wrongOccurrences: 90, distinctWrongWords: 40 }).passed).toBe(false);
  });
  it('thiếu lượt sai (29) → không đạt', () => {
    expect(evaluateGate({ attempts: 5, wrongOccurrences: 29, distinctWrongWords: 12 }).passed).toBe(false);
  });
  it('thiếu từ phân biệt (9) → không đạt', () => {
    expect(evaluateGate({ attempts: 5, wrongOccurrences: 60, distinctWrongWords: 9 }).passed).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════
// 3. Nhóm ứng viên + hàng rào ABOVE_LEVEL
// ════════════════════════════════════════════════════════════

describe('typingErrorProfile — nhóm ứng viên theo taxonomy', () => {
  it('PAST_ED có tín hiệu khi ≥3 từ và ≥5 lượt; 2 từ thì không', () => {
    const three = buildCandidateGroups(
      [makeEntry('walked', 5), makeEntry('decided', 4), makeEntry('watched', 3)],
      ['A1', 'A2', 'B1', 'B2', 'C1'],
    );
    const past = three.groups.find((g) => g.code === 'PAST_ED');
    expect(past?.signal).toBe(true);
    expect(past?.occurrences).toBe(12);

    const two = buildCandidateGroups([makeEntry('walked', 9), makeEntry('decided', 8)], ['A2']);
    expect(two.groups.find((g) => g.code === 'PAST_ED')?.signal).toBe(false);
  });

  it('3 từ nhưng chỉ 4 lượt → chưa có tín hiệu', () => {
    const { groups } = buildCandidateGroups(
      [makeEntry('letter', 2), makeEntry('happen', 1), makeEntry('butter', 1)],
      ['A2'],
    );
    expect(groups.find((g) => g.code === 'DOUBLE_LETTER')?.signal).toBe(false);
  });

  it('ABOVE_LEVEL: chỉ bằng chứng cấp CHUẨN; từ cấp gợi ý bị loại + bị đếm', () => {
    const entries = [
      makeEntry('sophisticated', 6, { cefrLevel: 'B2', cefrSuggested: false }),
      makeEntry('enormous', 5, { cefrLevel: 'B2', cefrSuggested: false }),
      makeEntry('brilliant', 4, { cefrLevel: 'C1', cefrSuggested: false }),
      makeEntry('obscure', 9, { cefrLevel: 'C1', cefrSuggested: true }),
    ];
    const { groups, aboveLevelSuggestedExcluded } = buildCandidateGroups(entries, ['A1', 'A2']);
    const above = groups.find((g) => g.code === 'ABOVE_LEVEL');
    expect(above?.words).toEqual(expect.arrayContaining(['sophisticated', 'enormous', 'brilliant']));
    expect(above?.words).not.toContain('obscure');
    expect(aboveLevelSuggestedExcluded).toBe(1);
  });

  it('từ không thuộc nhóm nào rơi vào MIXED_OTHER', () => {
    const { groups } = buildCandidateGroups([makeEntry('blip', 7)], ['A2']);
    expect(groups).toHaveLength(1);
    expect(groups[0].code).toBe('MIXED_OTHER');
    expect(groups[0].words).toEqual(['blip']);
  });
});

// ════════════════════════════════════════════════════════════
// 4. buildErrorProfile — chọn cửa sổ + nới 7 → 28 ngày
// ════════════════════════════════════════════════════════════

const PROFILE_ID = 'profile-tt02-2';
const NOW = new Date('2026-10-24T05:00:00Z'); // 12:00 giờ Saigon cùng ngày
const CUTOFF_7 = windowCutoffIso(7, NOW);
const CUTOFF_28 = windowCutoffIso(28, NOW);

interface FakeProfileDb {
  counts: Map<string, { attempts: number; wrongOccurrences: number; distinctWrongWords: number }>;
  aggregated: any[];
  defs: Map<string, { cefr_level: string | null; cefr_suggested: boolean }>;
  forms: Array<{ form: string; lemma: string }>;
  titles: Map<string, string>;
  enabledLevels: string[];
  gateQueries: string[];
}

function installFakeProfileDb(fake: FakeProfileDb): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    if (/COUNT\(DISTINCT attempt_id\)::int AS attempts/i.test(sql)) {
      fake.gateQueries.push(params[1]);
      const c = fake.counts.get(params[1]) ?? { attempts: 0, wrongOccurrences: 0, distinctWrongWords: 0 };
      return {
        rows: [{ attempts: c.attempts, wrong_occurrences: c.wrongOccurrences, distinct_words: c.distinctWrongWords }],
      };
    }
    if (/GROUP BY e\.word/i.test(sql)) return { rows: fake.aggregated };
    if (/SELECT id, title FROM practice_articles/i.test(sql)) {
      return { rows: (params[0] as string[]).filter((id) => fake.titles.has(id)).map((id) => ({ id, title: fake.titles.get(id) })) };
    }
    if (/SELECT word, cefr_level, cefr_suggested FROM word_definitions/i.test(sql)) {
      return {
        rows: (params[0] as string[])
          .filter((w) => fake.defs.has(w))
          .map((w) => ({ word: w, cefr_level: fake.defs.get(w)!.cefr_level, cefr_suggested: fake.defs.get(w)!.cefr_suggested })),
      };
    }
    if (/SELECT form, lemma FROM word_forms/i.test(sql)) {
      const forms = params[0] as string[];
      return { rows: fake.forms.filter((r) => forms.includes(r.form)) };
    }
    if (/SELECT cefr_levels FROM vocab_study_settings/i.test(sql)) {
      return { rows: [{ cefr_levels: fake.enabledLevels }] };
    }
    return { rows: [] };
  }) as any);
}

function freshFakeProfileDb(): FakeProfileDb {
  return {
    counts: new Map(),
    aggregated: [],
    defs: new Map(),
    forms: [],
    titles: new Map(),
    enabledLevels: ['A1', 'A2', 'B1', 'B2', 'C1'],
    gateQueries: [],
  };
}

function walkedAggregated() {
  return [
    {
      word: 'walked', headword: 'walk', total_error_positions: 20, total_occurrences: 12,
      attempt_count: 3, typed_samples: ['walkd', 'walkde'], last_article_id: 'art-1',
    },
    {
      word: 'decided', headword: 'decide', total_error_positions: 15, total_occurrences: 10,
      attempt_count: 2, typed_samples: ['decidde'], last_article_id: 'art-1',
    },
    {
      word: 'watched', headword: 'watch', total_error_positions: 11, total_occurrences: 9,
      attempt_count: 2, typed_samples: ['watchd'], last_article_id: null,
    },
  ];
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('typingErrorProfile — buildErrorProfile và cửa sổ', () => {
  it('7 ngày đạt cổng → dùng cửa sổ 7, không hỏi 28; từ có đủ đặc trưng từ dataset', async () => {
    const fake = freshFakeProfileDb();
    fake.counts.set(CUTOFF_7, { attempts: 4, wrongOccurrences: 47, distinctWrongWords: 16 });
    fake.aggregated = walkedAggregated();
    fake.titles.set('art-1', 'Podcast: Daily English');
    fake.defs.set('walk', { cefr_level: 'A2', cefr_suggested: false });
    fake.defs.set('decide', { cefr_level: 'A2', cefr_suggested: false });
    fake.defs.set('watch', { cefr_level: 'A1', cefr_suggested: false });
    fake.forms = [
      { form: 'walked', lemma: 'walk' },
      { form: 'decided', lemma: 'decide' },
      { form: 'watched', lemma: 'watch' },
    ];
    installFakeProfileDb(fake);

    const profile = await buildErrorProfile(PROFILE_ID, NOW);

    expect(profile.windowDays).toBe(7);
    expect(profile.gate.passed).toBe(true);
    expect(fake.gateQueries).toEqual([CUTOFF_7]);
    expect(profile.words).toHaveLength(3);
    const walked = profile.words.find((w) => w.word === 'walked')!;
    expect(walked.features.isPastForm).toBe(true);
    expect(walked.features.pastKind).toBe('regular');
    expect(walked.features.cefrLevel).toBe('A2');
    expect(walked.typedSamples).toEqual(['walkd', 'walkde']);
    expect(walked.lastArticleTitle).toBe('Podcast: Daily English');
    const past = profile.candidateGroups.find((g) => g.code === 'PAST_ED');
    expect(past?.signal).toBe(true);
    expect(past?.words).toEqual(['walked', 'decided', 'watched']);
  });

  it('7 ngày thiếu attempt → tự nới 28 ngày và đạt ở 28', async () => {
    const fake = freshFakeProfileDb();
    fake.counts.set(CUTOFF_7, { attempts: 2, wrongOccurrences: 47, distinctWrongWords: 16 });
    fake.counts.set(CUTOFF_28, { attempts: 4, wrongOccurrences: 47, distinctWrongWords: 16 });
    fake.aggregated = walkedAggregated();
    installFakeProfileDb(fake);

    const profile = await buildErrorProfile(PROFILE_ID, NOW);

    expect(profile.windowDays).toBe(28);
    expect(profile.gate.passed).toBe(true);
    expect(profile.gate.attempts).toBe(4);
    expect(fake.gateQueries).toEqual([CUTOFF_7, CUTOFF_28]);
  });

  it('cả hai cửa sổ đều thiếu → hồ sơ rút gọn, gate báo theo 28 ngày, không từ nào', async () => {
    const fake = freshFakeProfileDb();
    fake.counts.set(CUTOFF_7, { attempts: 1, wrongOccurrences: 8, distinctWrongWords: 5 });
    fake.counts.set(CUTOFF_28, { attempts: 2, wrongOccurrences: 20, distinctWrongWords: 8 });
    installFakeProfileDb(fake);

    const profile = await buildErrorProfile(PROFILE_ID, NOW);

    expect(profile.windowDays).toBe(28);
    expect(profile.gate.passed).toBe(false);
    expect(profile.gate).toMatchObject({ attempts: 2, wrongOccurrences: 20, distinctWrongWords: 8 });
    expect(profile.words).toEqual([]);
    expect(profile.candidateGroups).toEqual([]);
  });
});
