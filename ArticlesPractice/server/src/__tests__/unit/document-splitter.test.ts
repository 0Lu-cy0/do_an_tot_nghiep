import { describe, it, expect } from 'vitest';

import {
  EMOTION_TAGS,
  MAX_SENTENCE_CHARS,
  splitDocumentText,
  stripEmotionTags,
} from '../../pipeline/documentSplitter';

function textsOf(input: string): string[] {
  return splitDocumentText(input).map((s) => s.text);
}

// ─── Tách câu: viết tắt / thập phân / viết tắt một chữ ───────────────

describe('documentSplitter — bảo vệ viết tắt và số', () => {
  it('Dr. / Mr. / a.m. không bị tách nhầm giữa câu', () => {
    const out = textsOf('Dr. Smith met Mr. Jones at 9 a.m. sharp. They talked for an hour.');
    expect(out).toEqual(['Dr. Smith met Mr. Jones at 9 a.m. sharp.', 'They talked for an hour.']);
  });

  it('số thập phân 3.14 không phải ranh giới câu', () => {
    const out = textsOf('The value of pi is 3.14 in short form. It is used a lot.');
    expect(out).toEqual(['The value of pi is 3.14 in short form.', 'It is used a lot.']);
  });

  it('U.S.A. giữa câu không tách; e.g. và i.e. cũng không tách', () => {
    const out = textsOf(
      'The U.S.A. is a big country, e.g. Texas alone is huge. Many people live there, i.e. millions of them.',
    );
    expect(out).toEqual([
      'The U.S.A. is a big country, e.g. Texas alone is huge.',
      'Many people live there, i.e. millions of them.',
    ]);
  });

  it('tên viết tắt một chữ hoa (J. R. R. Tolkien) không tách', () => {
    const out = textsOf('J. R. R. Tolkien wrote many books. People still read them.');
    expect(out).toEqual(['J. R. R. Tolkien wrote many books.', 'People still read them.']);
  });

  it('câu hỏi và câu cảm thán tách đúng; giữ nguyên dấu câu cuối câu', () => {
    const out = textsOf('Are you ready? Yes, I am! Let us go now.');
    expect(out).toEqual(['Are you ready?', 'Yes, I am!', 'Let us go now.']);
  });

  it('dấu ba chấm là một kết thúc; theo sau chữ thường thì câu còn tiếp', () => {
    const out = textsOf('Wait... what happened here? Nobody knew the answer.');
    expect(out).toEqual(['Wait... what happened here?', 'Nobody knew the answer.']);
    const out2 = textsOf('He paused for a long moment... Then he walked away.');
    expect(out2).toEqual(['He paused for a long moment...', 'Then he walked away.']);
  });

  it('ngoặc kép đóng sau dấu kết thúc thuộc về câu trước', () => {
    const out = textsOf('She shouted "Stop right there!" The man froze at once.');
    expect(out).toEqual(['She shouted "Stop right there!"', 'The man froze at once.']);
  });
});

// ─── Đoạn văn / paragraphIndex ────────────────────────────────────────

describe('documentSplitter — đoạn văn', () => {
  it('nhiều đoạn → paragraphIndex tăng đúng, câu trong đoạn giữ chung chỉ số', () => {
    const input = [
      'First paragraph has one sentence.',
      '',
      'Second paragraph starts here. It has two sentences.',
      '',
      '',
      'Third paragraph closes the text.',
    ].join('\n');
    const out = splitDocumentText(input);
    expect(out.map((s) => s.text)).toEqual([
      'First paragraph has one sentence.',
      'Second paragraph starts here.',
      'It has two sentences.',
      'Third paragraph closes the text.',
    ]);
    expect(out.map((s) => s.paragraphIndex)).toEqual([0, 1, 1, 2]);
  });

  it('dòng đơn trong đoạn được gộp (ngắt dòng giữa câu không sinh câu cụt)', () => {
    const out = textsOf('This sentence is wrapped\nacross two lines in the file.\n\nNew paragraph here.');
    expect(out).toEqual([
      'This sentence is wrapped across two lines in the file.',
      'New paragraph here.',
    ]);
  });

  it('văn bản rỗng / toàn khoảng trắng → danh sách rỗng', () => {
    expect(splitDocumentText('')).toEqual([]);
    expect(splitDocumentText('  \n\n  \n')).toEqual([]);
  });
});

// ─── Tag cảm xúc ──────────────────────────────────────────────────────

describe('documentSplitter — tag cảm xúc', () => {
  it('lexicon chứa các tag cốt lõi của hợp đồng', () => {
    for (const tag of ['laughing', 'whispering', 'sighing', 'coughing', 'crying', 'shouting']) {
      expect(EMOTION_TAGS, tag).toContain(tag);
    }
  });

  it('[laughing] đầu câu: ẩn ở displayText, còn ở speechText và text', () => {
    const [s] = splitDocumentText('[laughing] That joke was really funny.');
    expect(s.text).toBe('[laughing] That joke was really funny.');
    expect(s.speechText).toBe('[laughing] That joke was really funny.');
    expect(s.displayText).toBe('That joke was really funny.');
  });

  it('tag giữa câu và tag viết hoa cũng bị ẩn ở displayText', () => {
    const [s] = splitDocumentText('He said [Whispering] the secret word [SIGHING] softly.');
    expect(s.displayText).toBe('He said the secret word softly.');
    expect(s.speechText).toBe('He said [Whispering] the secret word [SIGHING] softly.');
  });

  it('bracket ngoài lexicon ([1], [sic]) giữ nguyên ở cả hai bản', () => {
    const [s] = splitDocumentText('This result [1] was proven earlier [sic] by the team.');
    expect(s.displayText).toBe('This result [1] was proven earlier [sic] by the team.');
    expect(s.displayText).toContain('[1]');
  });

  it('câu chỉ gồm tag → displayText rơi về text gốc (không sinh câu trống)', () => {
    const [s] = splitDocumentText('[laughing]');
    expect(s.text).toBe('[laughing]');
    expect(s.displayText).toBe('[laughing]');
  });

  it('stripEmotionTags: bỏ mọi vị trí, gộp khoảng trắng, bracket lạ giữ nguyên', () => {
    expect(stripEmotionTags('[laughing] Hello [coughing] world [1] !')).toBe('Hello world [1]!');
    expect(stripEmotionTags('No tags at all.')).toBe('No tags at all.');
    expect(stripEmotionTags('[ Laughing ]  Double   spaces.')).toBe('Double spaces.');
  });
});

// ─── Cắt mềm câu quá dài ──────────────────────────────────────────────

describe('documentSplitter — cắt mềm câu quá dài', () => {
  it('câu > 500 ký tự không dấu kết thúc: cắt tại ranh giới dấu phẩy quanh 300, mọi mảnh ≤ trần', () => {
    const clause = 'alpha beta gamma delta epsilon zeta eta theta, ';
    const longSentence = clause.repeat(14) + 'omega.';
    expect(longSentence.length).toBeGreaterThan(MAX_SENTENCE_CHARS);
    const out = splitDocumentText(longSentence);
    expect(out.length).toBe(2);
    for (const s of out) {
      expect(s.text.length).toBeLessThanOrEqual(MAX_SENTENCE_CHARS);
      expect(s.paragraphIndex).toBe(0);
    }
    // Mảnh đầu kết thúc bằng dấu phẩy (điểm cắt mềm ưu tiên dấu phẩy).
    expect(out[0].text.endsWith(',')).toBe(true);
    // Không mất chữ ở hai đầu: mảnh cuối giữ phần kết câu.
    expect(out[1].text.endsWith('omega.')).toBe(true);
    expect(out[0].text.startsWith('alpha beta')).toBe(true);
  });

  it('câu ngắn hơn trần không bị cắt', () => {
    const out = textsOf('A short and sweet sentence.');
    expect(out).toEqual(['A short and sweet sentence.']);
  });
});
