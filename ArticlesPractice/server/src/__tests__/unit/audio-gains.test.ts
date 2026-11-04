/**
 * Hệ số cân bằng âm lượng phát âm từ (đợt cân bằng loudness 2026-11-04):
 *
 * 1. Module nạp data/audioGains — singleton lười đọc audio-gains.json
 *    qua đường dẫn ghi đè (file tạm): có file thì tra đúng gain, thiếu
 *    file -> 1 (hành vi cũ), giá trị bẩn trong file bị bỏ qua như
 *    không có, log đúng MỘT dòng "[audio-gains] loaded N entries".
 * 2. Tầng dịch vụ: browseDictionaryWords và fetchWordCards (thẻ Học
 *    từ) gắn `audioGain` đúng vào payload — URL có trong map thì theo
 *    hệ số đã đo, URL lạ/không có audio thì 1.
 *
 * Harness browse noi theo dictionary-browse.test.ts: pool bị mock,
 * định tuyến truy vấn giả theo nội dung SQL.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  parseAudioGains,
  loadAudioGainsFile,
  audioGainFor,
  setAudioGainsPathForTests,
} from '../../data/audioGains';
import { browseDictionaryWords, resetDictionaryCaches } from '../../routes/wordchain/dictionary';
import { fetchWordCards } from '../../services/vocabSessions';
import { pool } from '../../db';

vi.mock('../../db', () => {
  return {
    pool: {
      query: vi.fn(),
    },
  };
});

const LOUD_URL = 'https://upload.wikimedia.org/loud.ogg';
const QUIET_URL = 'https://upload.wikimedia.org/quiet.ogg';

let tmpDir: string;

function writeGainsFile(entries: Record<string, unknown>): string {
  const filePath = join(tmpDir, 'audio-gains.json');
  writeFileSync(filePath, JSON.stringify(entries), 'utf8');
  return filePath;
}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'audio-gains-'));
  (pool.query as any).mockReset();
  resetDictionaryCaches();
});

afterEach(() => {
  setAudioGainsPathForTests(null);
  rmSync(tmpDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

// ─── 1. Module nạp ───────────────────────────────────────────

describe('audioGains — parse + nạp file', () => {
  it('giữ các giá trị hợp lệ thuộc (0, 1], bỏ qua mọi giá trị bẩn', () => {
    const map = parseAudioGains(
      JSON.stringify({
        [LOUD_URL]: 0.42,
        'https://x/full.ogg': 1,
        'https://x/zero.ogg': 0,
        'https://x/negative.ogg': -0.2,
        'https://x/over.ogg': 1.5,
        'https://x/string.ogg': '0.5',
        'https://x/null.ogg': null,
        'https://x/bool.ogg': true,
      })
    );
    expect(map.get(LOUD_URL)).toBe(0.42);
    expect(map.get('https://x/full.ogg')).toBe(1);
    expect(map.size).toBe(2);
  });

  it('JSON hỏng hoặc không phải object -> map rỗng', () => {
    expect(parseAudioGains('{không phải json').size).toBe(0);
    expect(parseAudioGains('[1,2,3]').size).toBe(0);
    expect(parseAudioGains('"chuỗi"').size).toBe(0);
    expect(loadAudioGainsFile(join(tmpDir, 'khong-ton-tai.json')).size).toBe(0);
  });

  it('audioGainFor: URL có trong map -> gain đã đo; URL lạ/rỗng -> 1', () => {
    setAudioGainsPathForTests(writeGainsFile({ [LOUD_URL]: 0.42 }));
    expect(audioGainFor(LOUD_URL)).toBe(0.42);
    expect(audioGainFor(QUIET_URL)).toBe(1);
    expect(audioGainFor(null)).toBe(1);
    expect(audioGainFor(undefined)).toBe(1);
    expect(audioGainFor('')).toBe(1);
  });

  it('thiếu file gains -> mọi URL đều 1 (hành vi như trước đợt này)', () => {
    setAudioGainsPathForTests(join(tmpDir, 'chua-co.json'));
    expect(audioGainFor(LOUD_URL)).toBe(1);
    expect(audioGainFor(QUIET_URL)).toBe(1);
  });

  it('nạp đúng MỘT lần và log đúng một dòng "[audio-gains] loaded N entries"', () => {
    setAudioGainsPathForTests(writeGainsFile({ [LOUD_URL]: 0.42, [QUIET_URL]: 0.8 }));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    audioGainFor(LOUD_URL);
    audioGainFor(QUIET_URL);
    audioGainFor('https://x/la.ogg');
    const gainLines = logSpy.mock.calls
      .map((c) => String(c[0]))
      .filter((line) => line.startsWith('[audio-gains]'));
    expect(gainLines).toEqual(['[audio-gains] loaded 2 entries']);
  });

  it('thiếu file vẫn log một dòng với N = 0', () => {
    setAudioGainsPathForTests(join(tmpDir, 'chua-co.json'));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(audioGainFor(LOUD_URL)).toBe(1);
    const gainLines = logSpy.mock.calls
      .map((c) => String(c[0]))
      .filter((line) => line.startsWith('[audio-gains]'));
    expect(gainLines).toEqual(['[audio-gains] loaded 0 entries']);
  });
});

// ─── 2. Tầng dịch vụ: browse + thẻ Học từ ────────────────────

const browseRows = [
  {
    word: 'loud',
    phonetic: '/laʊd/',
    audio_url: LOUD_URL,
    meaning_vi: 'to',
    cefr_level: 'A1',
    cefr_suggested: false,
    level_inherited: false,
  },
  {
    word: 'quiet',
    phonetic: '/ˈkwaɪ.ət/',
    audio_url: QUIET_URL,
    meaning_vi: 'yên tĩnh',
    cefr_level: 'A2',
    cefr_suggested: false,
    level_inherited: false,
  },
  {
    word: 'mute',
    phonetic: null,
    audio_url: null,
    meaning_vi: 'câm',
    cefr_level: 'B1',
    cefr_suggested: false,
    level_inherited: false,
  },
];

function fakeBrowseQuery(sqlRaw: string): Promise<{ rows: any[] }> {
  const sql = String(sqlRaw);
  if (sql.includes('FROM word_tags') && sql.includes('GROUP BY tag')) {
    return Promise.resolve({ rows: [] });
  }
  if (sql.includes('GROUP BY wd.cefr_level')) {
    return Promise.resolve({ rows: [] });
  }
  if (sql.includes('jsonb_array_elements')) {
    return Promise.resolve({ rows: browseRows });
  }
  if (sql.includes('SELECT COUNT(*)') && sql.includes('FROM word_definitions')) {
    return Promise.resolve({ rows: [{ n: browseRows.length }] });
  }
  throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
}

describe('audioGain trong payload dịch vụ', () => {
  it('browseDictionaryWords gắn audioGain theo map đo (URL lạ/không audio -> 1)', async () => {
    setAudioGainsPathForTests(writeGainsFile({ [LOUD_URL]: 0.42 }));
    (pool.query as any).mockImplementation(fakeBrowseQuery);

    const result = await browseDictionaryWords({});
    const byWord = new Map(result.items.map((i) => [i.word, i]));
    expect(byWord.get('loud')?.audioGain).toBe(0.42);
    expect(byWord.get('quiet')?.audioGain).toBe(1);
    expect(byWord.get('mute')?.audioGain).toBe(1);
  });

  it('fetchWordCards (thẻ Học từ) gắn audioGain theo map đo', async () => {
    setAudioGainsPathForTests(writeGainsFile({ [LOUD_URL]: 0.42 }));
    const fakeQ = {
      query: vi.fn(async () => ({
        rows: [
          {
            word: 'loud',
            phonetic: '/laʊd/',
            audio_url: LOUD_URL,
            definitions: [],
            cefr_level: 'A1',
            cefr_suggested: false,
            family_root: null,
            forms_list: [],
            tags_list: [],
          },
          {
            word: 'quiet',
            phonetic: null,
            audio_url: QUIET_URL,
            definitions: [],
            cefr_level: null,
            cefr_suggested: false,
            family_root: null,
            forms_list: [],
            tags_list: [],
          },
        ],
      })),
    };

    const cards = await fetchWordCards(fakeQ as any, ['loud', 'quiet']);
    expect(cards.get('loud')?.audioGain).toBe(0.42);
    expect(cards.get('quiet')?.audioGain).toBe(1);
  });
});
