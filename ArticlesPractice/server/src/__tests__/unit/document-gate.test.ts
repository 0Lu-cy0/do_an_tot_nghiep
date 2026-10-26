import { describe, it, expect, afterEach } from 'vitest';

import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  ALLOWED_DOCUMENT_MIME_TYPES,
  DOCX_MAX_ENTRIES,
  DOCX_MAX_UNCOMPRESSED_BYTES,
  DOC_MAX_PDF_PAGES,
  normalizeDocumentMime,
  documentExtensionOf,
  isAllowedDocumentFile,
  detectDocumentKind,
  documentMaxFileBytes,
  documentMaxChars,
  documentMaxSentences,
  isPrimarilyEnglish,
  evaluateExtractedText,
} from '../../pipeline/documentGate';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// ─── normalizeDocumentMime / documentExtensionOf ──────────────────────

describe('documentGate — chuẩn hoá MIME + đuôi file', () => {
  it('normalize: bỏ tham số charset, trim, lowercase', () => {
    expect(normalizeDocumentMime('text/plain; charset=utf-8')).toBe('text/plain');
    expect(normalizeDocumentMime('  Application/PDF ')).toBe('application/pdf');
    expect(normalizeDocumentMime('')).toBe('');
  });

  it('đuôi: viết thường, không dấu chấm; tên không đuôi → rỗng', () => {
    expect(documentExtensionOf('Bai Hoc.PDF')).toBe('pdf');
    expect(documentExtensionOf('lesson.docx')).toBe('docx');
    expect(documentExtensionOf('no-extension')).toBe('');
    expect(documentExtensionOf('trailing-dot.')).toBe('');
  });

  it('allowlist công khai khớp hợp đồng (txt/md/docx/pdf)', () => {
    expect(ALLOWED_DOCUMENT_EXTENSIONS).toEqual(['txt', 'md', 'docx', 'pdf']);
    expect(ALLOWED_DOCUMENT_MIME_TYPES).toContain('text/plain');
    expect(ALLOWED_DOCUMENT_MIME_TYPES).toContain(DOCX_MIME);
    expect(ALLOWED_DOCUMENT_MIME_TYPES).toContain('application/pdf');
  });

  it('hằng số trần cứng khớp hợp đồng', () => {
    expect(DOCX_MAX_UNCOMPRESSED_BYTES).toBe(20 * 1024 * 1024);
    expect(DOCX_MAX_ENTRIES).toBe(200);
    expect(DOC_MAX_PDF_PAGES).toBe(100);
  });
});

// ─── isAllowedDocumentFile (lớp 1: đuôi + MIME theo cặp) ─────────────

describe('documentGate — isAllowedDocumentFile', () => {
  it('chấp nhận các cặp đuôi ↔ MIME đúng', () => {
    expect(isAllowedDocumentFile('a.txt', 'text/plain')).toBe(true);
    expect(isAllowedDocumentFile('a.md', 'text/markdown')).toBe(true);
    expect(isAllowedDocumentFile('a.md', 'text/plain')).toBe(true);
    expect(isAllowedDocumentFile('a.docx', DOCX_MIME)).toBe(true);
    expect(isAllowedDocumentFile('a.pdf', 'application/pdf')).toBe(true);
    expect(isAllowedDocumentFile('a.pdf', 'application/x-pdf')).toBe(true);
  });

  it('chấp nhận MIME kèm tham số + viết hoa (sau chuẩn hoá)', () => {
    expect(isAllowedDocumentFile('a.pdf', 'Application/PDF; charset=binary')).toBe(true);
    expect(isAllowedDocumentFile('A.TXT', 'TEXT/PLAIN')).toBe(true);
  });

  it('thả qua MIME không mang thông tin (rỗng / octet-stream) cho đuôi hợp lệ', () => {
    expect(isAllowedDocumentFile('a.md', '')).toBe(true);
    expect(isAllowedDocumentFile('a.docx', 'application/octet-stream')).toBe(true);
  });

  it('từ chối đuôi ngoài allowlist dù MIME đúng', () => {
    expect(isAllowedDocumentFile('a.exe', 'text/plain')).toBe(false);
    expect(isAllowedDocumentFile('a.doc', DOCX_MIME)).toBe(false);
    expect(isAllowedDocumentFile('a.png', 'application/pdf')).toBe(false);
    expect(isAllowedDocumentFile('noext', 'text/plain')).toBe(false);
  });

  it('từ chối MIME không khớp cặp của đuôi (file .txt khai MIME pdf và ngược lại)', () => {
    expect(isAllowedDocumentFile('a.txt', 'application/pdf')).toBe(false);
    expect(isAllowedDocumentFile('a.pdf', 'text/plain')).toBe(false);
    expect(isAllowedDocumentFile('a.docx', 'text/plain')).toBe(false);
    expect(isAllowedDocumentFile('a.txt', 'image/png')).toBe(false);
  });
});

// ─── detectDocumentKind (lớp 2: magic bytes) ──────────────────────────

describe('documentGate — detectDocumentKind', () => {
  it('đầu %PDF- → pdf, bất kể đuôi khai gì', () => {
    const buf = Buffer.from('%PDF-1.7\n%binary-stuff', 'latin1');
    expect(detectDocumentKind(buf, 'lesson.txt')).toBe('pdf');
    expect(detectDocumentKind(buf, 'lesson.pdf')).toBe('pdf');
  });

  it('đầu PK\\x03\\x04 → docx', () => {
    const buf = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('zip-data')]);
    expect(detectDocumentKind(buf, 'lesson.docx')).toBe('docx');
  });

  it('chữ thuần → txt, riêng đuôi .md → md', () => {
    const buf = Buffer.from('Hello world. This is plain English text.', 'utf8');
    expect(detectDocumentKind(buf, 'lesson.txt')).toBe('txt');
    expect(detectDocumentKind(buf, 'notes.md')).toBe('md');
    expect(detectDocumentKind(buf, 'NOTES.MD')).toBe('md');
  });

  it('chữ UTF-16LE có BOM → vẫn nhận là văn bản', () => {
    const buf = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('Hello world. This is a test.', 'utf16le'),
    ]);
    expect(detectDocumentKind(buf, 'lesson.txt')).toBe('txt');
  });

  it('file exe (MZ + byte NUL) đổi tên thành .pdf → null (lớp magic chặn, không tin đuôi)', () => {
    const exe = Buffer.concat([
      Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]),
      Buffer.from('This program cannot be run in DOS mode.', 'latin1'),
      Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x00]),
    ]);
    expect(detectDocumentKind(exe, 'lesson.pdf')).toBeNull();
  });

  it('nhị phân rác (UTF-8 hỏng + NUL) → null; buffer rỗng → null', () => {
    const junk = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xd8, 0x80, 0x81, 0x00]);
    expect(detectDocumentKind(junk, 'a.txt')).toBeNull();
    expect(detectDocumentKind(Buffer.alloc(0), 'a.txt')).toBeNull();
  });
});

// ─── Các trần env (đọc + kẹp) ─────────────────────────────────────────

describe('documentGate — trần env', () => {
  const NAMES = ['DOC_MAX_FILE_MB', 'DOC_MAX_CHARS', 'DOC_MAX_SENTENCES'] as const;
  const ORIGINALS = NAMES.map((n) => process.env[n]);

  afterEach(() => {
    NAMES.forEach((n, i) => {
      if (ORIGINALS[i] === undefined) delete process.env[n];
      else process.env[n] = ORIGINALS[i];
    });
  });

  it('mặc định: 10MB / 50000 ký tự / 200 câu khi không đặt env', () => {
    for (const n of NAMES) delete process.env[n];
    expect(documentMaxFileBytes()).toBe(10 * 1024 * 1024);
    expect(documentMaxChars()).toBe(50000);
    expect(documentMaxSentences()).toBe(200);
  });

  it('đọc giá trị hợp lệ từ env', () => {
    process.env.DOC_MAX_FILE_MB = '20';
    process.env.DOC_MAX_CHARS = '1234';
    process.env.DOC_MAX_SENTENCES = '7';
    expect(documentMaxFileBytes()).toBe(20 * 1024 * 1024);
    expect(documentMaxChars()).toBe(1234);
    expect(documentMaxSentences()).toBe(7);
  });

  it('env không phải số / < 1 → rơi về mặc định', () => {
    process.env.DOC_MAX_FILE_MB = 'abc';
    process.env.DOC_MAX_CHARS = '0';
    process.env.DOC_MAX_SENTENCES = '-3';
    expect(documentMaxFileBytes()).toBe(10 * 1024 * 1024);
    expect(documentMaxChars()).toBe(50000);
    expect(documentMaxSentences()).toBe(200);
  });

  it('kẹp trần trên của DOC_MAX_FILE_MB ở 50MB', () => {
    process.env.DOC_MAX_FILE_MB = '9999';
    expect(documentMaxFileBytes()).toBe(50 * 1024 * 1024);
  });
});

// ─── isPrimarilyEnglish (fail-open, chỉ chặn khi bằng chứng mạnh) ────

describe('documentGate — isPrimarilyEnglish', () => {
  it('đoạn tiếng Anh thuần → true', () => {
    const text =
      'Learning English takes time and steady practice. Every day, she reads a short story, ' +
      'listens to a podcast, and writes a few sentences before breakfast.';
    expect(isPrimarilyEnglish(text)).toBe(true);
  });

  it('đoạn tiếng Anh xen vài từ lạ/có dấu (café, résumé) → vẫn true', () => {
    const text =
      'We met at a café near the office and talked about his résumé. The naïve plan still ' +
      'worked, and the whole team went home happy before the rain started.';
    expect(isPrimarilyEnglish(text)).toBe(true);
  });

  it('đoạn tiếng Việt dài → false', () => {
    const text =
      'Việc học tiếng Anh mỗi ngày giúp người Việt giao tiếp tự tin hơn với bạn bè quốc tế. ' +
      'Khi chăm chỉ luyện nghe và nói, bạn sẽ tiến bộ rõ rệt sau vài tháng. ' +
      'Đừng ngại mắc lỗi, vì mỗi lỗi sai đều là một bài học quý giá.';
    expect(isPrimarilyEnglish(text)).toBe(false);
  });

  it('văn bản chữ Hán là chính (script phi Latin) → false', () => {
    const text = '学习英语需要时间和耐心。每天练习听说读写，你的水平会慢慢提高，这是很自然的过程。';
    expect(isPrimarilyEnglish(text)).toBe(false);
  });

  it('văn bản chữ Cyrillic là chính → false', () => {
    const text = 'Изучение английского языка требует времени и терпения каждый день для студента.';
    expect(isPrimarilyEnglish(text)).toBe(false);
  });

  it('không có chữ cái nào → true (fail-open; ca rỗng do cổng khác chặn)', () => {
    expect(isPrimarilyEnglish('123 456 ... !!!')).toBe(true);
    expect(isPrimarilyEnglish('')).toBe(true);
  });
});

// ─── evaluateExtractedText (lớp 3 — đủ 4 ca chặn + 1 ca qua) ─────────

describe('documentGate — evaluateExtractedText', () => {
  const NAMES = ['DOC_MAX_CHARS', 'DOC_MAX_SENTENCES'] as const;
  const ORIGINALS = NAMES.map((n) => process.env[n]);

  afterEach(() => {
    NAMES.forEach((n, i) => {
      if (ORIGINALS[i] === undefined) delete process.env[n];
      else process.env[n] = ORIGINALS[i];
    });
  });

  it('rỗng / toàn khoảng trắng → NO_TEXT_EXTRACTED, thông điệp nhắc PDF scan + OCR', () => {
    for (const text of ['', '   \n\t  ']) {
      const d = evaluateExtractedText(text, 0);
      expect(d.accepted).toBe(false);
      if (!d.accepted) {
        expect(d.code).toBe('NO_TEXT_EXTRACTED');
        expect(d.message).toContain('Không trích xuất được chữ nào');
        expect(d.message).toContain('OCR');
      }
    }
  });

  it('quá trần ký tự → DOCUMENT_TOO_LONG, thông điệp nêu số ký tự + trần', () => {
    delete process.env.DOC_MAX_CHARS;
    const d = evaluateExtractedText('a'.repeat(50001), 1);
    expect(d.accepted).toBe(false);
    if (!d.accepted) {
      expect(d.code).toBe('DOCUMENT_TOO_LONG');
      expect(d.message).toContain('50001');
      expect(d.message).toContain('50000');
    }
  });

  it('quá trần câu → DOCUMENT_TOO_LONG, thông điệp nêu số câu + trần', () => {
    delete process.env.DOC_MAX_SENTENCES;
    const d = evaluateExtractedText('One short sentence.', 201);
    expect(d.accepted).toBe(false);
    if (!d.accepted) {
      expect(d.code).toBe('DOCUMENT_TOO_LONG');
      expect(d.message).toContain('201');
      expect(d.message).toContain('200');
    }
  });

  it('không phải tiếng Anh là chính → DOCUMENT_NOT_ENGLISH', () => {
    const text =
      'Việc học tiếng Anh mỗi ngày giúp người Việt giao tiếp tự tin hơn với bạn bè quốc tế. ' +
      'Khi chăm chỉ luyện nghe và nói, bạn sẽ tiến bộ rõ rệt sau vài tháng.';
    const d = evaluateExtractedText(text, 2);
    expect(d.accepted).toBe(false);
    if (!d.accepted) expect(d.code).toBe('DOCUMENT_NOT_ENGLISH');
  });

  it('đúng bằng trần vẫn cho qua; văn bản tiếng Anh hợp lệ → accepted', () => {
    delete process.env.DOC_MAX_CHARS;
    delete process.env.DOC_MAX_SENTENCES;
    const exact = evaluateExtractedText('word '.repeat(10000).trim(), 200);
    expect(exact.accepted).toBe(true);
    const ok = evaluateExtractedText('Hello world. This is a fine day.', 2);
    expect(ok).toEqual({ accepted: true });
  });
});
