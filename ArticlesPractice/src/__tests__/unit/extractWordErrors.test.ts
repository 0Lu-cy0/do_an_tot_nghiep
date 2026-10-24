/**
 * TT-02 đợt 1 — extractWordErrors (hàm thuần trích chi tiết lỗi
 * theo từ từ trạng thái chốt của engine gõ):
 *  1. Chỉ token word + status 'wrong' mới thành lỗi — symbol/
 *     number/skipped/correct/pending không bao giờ lọt (dấu câu
 *     bị auto-skip không thể thành lỗi).
 *  2. errorPositions đếm đúng vị trí ký tự lệch của input chốt
 *     (mở rộng wordHadError thành đếm).
 *  3. Từ lặp trong bài gom đúng occurrences/errorPositions;
 *     typedSample là input của lần lệch nhiều nhất.
 *  4. Chế độ dấu câu BẬT: bóc dấu câu gộp ở cuối từ khi làm khoá
 *     ("morning," → "morning") — cùng khoá với chế độ TẮT.
 *  5. Dữ kiện kiểu resume (input = từ đích, status 'correct')
 *     không sinh lỗi và không crash.
 */
import { describe, it, expect } from 'vitest';
import type { Segment, Word } from '../../types';
import { extractWordErrors } from '../../utils/extractWordErrors';

function tok(partial: Partial<Word>): Word {
  return {
    id: 'w-x',
    raw: '',
    word: '',
    type: 'word',
    input: '',
    status: 'pending',
    nextSpace: true,
    ...partial,
  };
}

function seg(words: Word[]): Segment {
  return { id: 's-1', startTime: 0, endTime: 1, text: '', translation: '', words };
}

describe('extractWordErrors — lọc token', () => {
  it('chỉ lấy token word chốt sai; symbol/number/skipped/correct/pending bị loại', () => {
    const segments = [
      seg([
        tok({ word: 'cat', input: 'cut', status: 'wrong' }),
        tok({ word: ',', raw: ',', type: 'symbol', input: ',', status: 'wrong' }),
        tok({ word: '100', raw: '100', type: 'number', input: '100', status: 'wrong' }),
        tok({ word: 'dog', input: 'dog', status: 'skipped' }),
        tok({ word: 'bird', input: 'bird', status: 'correct' }),
        tok({ word: 'fish', input: 'fis', status: 'pending' }),
      ]),
    ];

    expect(extractWordErrors(segments, false)).toEqual([
      { word: 'cat', typedSample: 'cut', errorPositions: 1, occurrences: 1 },
    ]);
  });

  it('không có từ sai → mảng rỗng; segments rỗng → mảng rỗng', () => {
    expect(extractWordErrors([], false)).toEqual([]);
    expect(extractWordErrors([seg([tok({ word: 'ok', input: 'ok', status: 'correct' })])], true)).toEqual([]);
  });
});

describe('extractWordErrors — đếm vị trí lệch + gom theo từ', () => {
  it('đếm đúng số vị trí ký tự lệch trong input chốt', () => {
    const segments = [
      seg([
        // decided → decidde: lệch ở vị trí 5, 6
        tok({ word: 'decided', input: 'decidde', status: 'wrong' }),
        // walked → walkd: lệch ở vị trí 4 (thiếu e làm lệch vị trí chốt)
        tok({ word: 'walked', input: 'walkd', status: 'wrong' }),
      ]),
    ];

    expect(extractWordErrors(segments, false)).toEqual([
      { word: 'decided', typedSample: 'decidde', errorPositions: 2, occurrences: 1 },
      { word: 'walked', typedSample: 'walkd', errorPositions: 1, occurrences: 1 },
    ]);
  });

  it('từ lặp nhiều lần trong bài: cộng dồn occurrences/errorPositions, khoá thường hoá, sample là lần lệch nhất', () => {
    const segments = [
      seg([tok({ word: 'Walked', input: 'Walkd', status: 'wrong' })]),
      seg([
        tok({ word: 'walked', input: 'walkde', status: 'wrong' }),
        tok({ word: 'walked', input: 'walkd', status: 'wrong' }),
      ]),
    ];

    // Walkd: 1 vị trí lệch · walkde: 2 · walkd: 1 → tổng 4, 3 lần, sample 'walkde'
    expect(extractWordErrors(segments, false)).toEqual([
      { word: 'walked', typedSample: 'walkde', errorPositions: 4, occurrences: 3 },
    ]);
  });

  it('lần lệch nhất đến trước: sample giữ nguyên của lần đầu, không bị lần lệch ít hơn ghi đè', () => {
    const segments = [
      seg([
        tok({ word: 'watched', input: 'wotchde', status: 'wrong' }),
        tok({ word: 'watched', input: 'watchd', status: 'wrong' }),
      ]),
    ];

    const result = extractWordErrors(segments, false);
    expect(result).toHaveLength(1);
    expect(result[0].typedSample).toBe('wotchde');
    expect(result[0].occurrences).toBe(2);
  });
});

describe('extractWordErrors — chế độ "Gõ cả dấu câu"', () => {
  it('BẬT: bóc dấu câu gộp ở cuối từ khi làm khoá — "morning," thành khoá "morning"', () => {
    const segments = [
      seg([
        tok({ word: 'morning,', raw: 'morning,', input: 'mornin,', status: 'wrong' }),
        tok({ word: 'end."', raw: 'end."', input: 'emd."', status: 'wrong' }),
      ]),
    ];

    const result = extractWordErrors(segments, true);
    expect(result.map((e) => e.word)).toEqual(['morning', 'end']);
    expect(result[0].typedSample).toBe('mornin,');
  });

  it('BẬT và TẮT cho cùng một từ → cùng một khoá (không tách hai khoá giữa hai chế độ)', () => {
    const onMode = extractWordErrors(
      [seg([tok({ word: 'morning,', raw: 'morning,', input: 'mornin,', status: 'wrong' })])],
      true,
    );
    const offMode = extractWordErrors(
      [seg([tok({ word: 'morning', input: 'mornign', status: 'wrong' })])],
      false,
    );

    expect(onMode[0].word).toBe('morning');
    expect(offMode[0].word).toBe('morning');
  });

  it('TẮT: không bóc gì khỏi từ đích (việc chuẩn hoá khoá thuộc về server)', () => {
    const segments = [seg([tok({ word: 'U.S.', input: 'U.X.', status: 'wrong' })])];
    expect(extractWordErrors(segments, false)).toEqual([
      { word: 'u.s.', typedSample: 'U.X.', errorPositions: 1, occurrences: 1 },
    ]);
  });
});

describe('extractWordErrors — buổi khôi phục dở (resume)', () => {
  it('phần dựng lại khi resume (input = từ đích, status correct) không sinh lỗi, phần gõ mới vẫn trích được', () => {
    const segments = [
      seg([
        // Từ trước điểm khôi phục: engine dựng input = word, status 'correct'
        tok({ word: 'walked', input: 'walked', status: 'correct' }),
        tok({ word: 'decided', input: 'decided', status: 'correct' }),
        // Phần gõ trong lần chạy hiện tại
        tok({ word: 'wanted', input: 'wantted', status: 'wrong' }),
      ]),
    ];

    expect(() => extractWordErrors(segments, false)).not.toThrow();
    // wantted (7 ký tự) so wanted (6): lệch ở vị trí 4, 5 và ký tự thừa cuối → 3
    expect(extractWordErrors(segments, false)).toEqual([
      { word: 'wanted', typedSample: 'wantted', errorPositions: 3, occurrences: 1 },
    ]);
  });
});
