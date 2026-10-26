import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';

import {
  DocumentExtractError,
  extractDocumentText,
} from '../../pipeline/documentExtractor';

// ─── Fixture helpers ──────────────────────────────────────────────────

const DOCUMENT_XML_HEAD =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>';
const DOCUMENT_XML_TAIL = '</w:body></w:document>';

function paragraphXml(text: string): string {
  return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

async function buildDocx(documentXmlInner: string, extraFiles: Record<string, string> = {}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types/>');
  zip.file('word/document.xml', DOCUMENT_XML_HEAD + documentXmlInner + DOCUMENT_XML_TAIL);
  for (const [name, content] of Object.entries(extraFiles)) {
    zip.file(name, content);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

/**
 * Dựng PDF tối thiểu HỢP LỆ bằng tay (chuỗi PDF thuần, font Helvetica
 * chuẩn, bảng xref tính offset thật) — một trang cho mỗi chuỗi trong
 * pageTexts, text vẽ bằng BT/ET + toán tử Tj. Không dùng thư viện sinh
 * PDF để fixture chứng minh đúng khả năng đọc file lạ của bộ trích.
 */
function buildPdf(pageTexts: string[]): Buffer {
  const bodies: string[] = [];
  const pageNums: number[] = [];
  const contentNums: number[] = [];
  let next = 3;
  for (let i = 0; i < pageTexts.length; i++) {
    pageNums.push(next++);
    contentNums.push(next++);
  }
  const fontNum = next;
  bodies[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  bodies[1] =
    `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageTexts.length} >>`;
  pageTexts.forEach((text, i) => {
    bodies[pageNums[i] - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNums[i]} 0 R ` +
      `/Resources << /Font << /F1 ${fontNum} 0 R >> >> >>`;
    const stream = `BT /F1 24 Tf 100 700 Td (${text}) Tj ET`;
    bodies[contentNums[i] - 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  bodies[fontNum - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  bodies.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= bodies.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

// ─── txt / md ─────────────────────────────────────────────────────────

describe('documentExtractor — txt/md', () => {
  it('txt UTF-16LE có BOM → giải mã đúng, pageCount null', async () => {
    const buf = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('Hello world. This is a test.', 'utf16le'),
    ]);
    const r = await extractDocumentText(buf, 'txt');
    expect(r.text).toBe('Hello world. This is a test.');
    expect(r.pageCount).toBeNull();
  });

  it('txt UTF-8: bỏ ký tự điều khiển (giữ \\n \\t), chuẩn hoá \\r\\n → \\n', async () => {
    const buf = Buffer.from('Hello\u0007 world.\r\nSecond\tline here.', 'utf8');
    const r = await extractDocumentText(buf, 'txt');
    expect(r.text).toBe('Hello world.\nSecond\tline here.');
  });

  it('md: dọn markdown nhẹ — heading/emphasis/link giữ chữ, ảnh + code fence bị bỏ', async () => {
    const md = [
      '# Big Title',
      '',
      'This is **bold** and _calm_ text with [a link](https://example.com) inside.',
      '',
      '![alt text](image.png)',
      '',
      '```',
      'const secret = "code should vanish";',
      '```',
      '',
      'Normal *text* stays here.',
    ].join('\n');
    const r = await extractDocumentText(Buffer.from(md, 'utf8'), 'md');
    expect(r.text).toContain('Big Title');
    expect(r.text).toContain('This is bold and calm text with a link inside.');
    expect(r.text).toContain('Normal text stays here.');
    expect(r.text).not.toContain('code should vanish');
    expect(r.text).not.toContain('example.com');
    expect(r.text).not.toContain('![');
    expect(r.text).not.toContain('**');
    expect(r.text).not.toContain('# Big');
  });
});

// ─── docx ─────────────────────────────────────────────────────────────

describe('documentExtractor — docx', () => {
  it('docx hợp lệ: trích đúng chữ của 2 đoạn, đoạn cách nhau bằng \\n, entity được giải mã', async () => {
    const buf = await buildDocx(
      paragraphXml('Hello world.') +
        paragraphXml('Fish &amp; chips &lt;tasty&gt; &#8212; great.'),
    );
    const r = await extractDocumentText(buf, 'docx');
    const lines = r.text.split('\n').filter((l) => l.length > 0);
    expect(lines).toEqual(['Hello world.', 'Fish & chips <tasty> — great.']);
    expect(r.pageCount).toBeNull();
  });

  it('docx thiếu word/document.xml → INVALID_DOCUMENT_FILE "không phải file Word hợp lệ"', async () => {
    const zip = new JSZip();
    zip.file('readme.txt', 'just a zip, not a word file');
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    const err = await extractDocumentText(buf, 'docx').catch((e) => e);
    expect(err).toBeInstanceOf(DocumentExtractError);
    expect(err.code).toBe('INVALID_DOCUMENT_FILE');
    expect(err.message).toContain('không phải file Word hợp lệ');
  });

  it('docx zip-bomb: entry nén tốt nhưng bung > 20MB → INVALID_DOCUMENT_FILE', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      DOCUMENT_XML_HEAD + paragraphXml('Small text.') + DOCUMENT_XML_TAIL,
    );
    // 21MB ký tự 'A' nén DEFLATE xuống còn vài chục KB nhưng bung ra vượt trần.
    zip.file('word/big-blob.bin', 'A'.repeat(21 * 1024 * 1024));
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    expect(buf.length).toBeLessThan(1024 * 1024); // fixture đúng chất bomb: file nhỏ, bung lớn
    const err = await extractDocumentText(buf, 'docx').catch((e) => e);
    expect(err).toBeInstanceOf(DocumentExtractError);
    expect(err.code).toBe('INVALID_DOCUMENT_FILE');
  });

  it('docx có quá nhiều entry (> 200) → INVALID_DOCUMENT_FILE', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', DOCUMENT_XML_HEAD + paragraphXml('Hi.') + DOCUMENT_XML_TAIL);
    for (let i = 0; i < 205; i++) zip.file(`word/extra-${i}.xml`, '<x/>');
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    const err = await extractDocumentText(buf, 'docx').catch((e) => e);
    expect(err).toBeInstanceOf(DocumentExtractError);
    expect(err.code).toBe('INVALID_DOCUMENT_FILE');
  });

  it('buffer mang magic zip nhưng không phải zip thật → INVALID_DOCUMENT_FILE, không lộ lỗi thư viện', async () => {
    const buf = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from('this is not a real zip archive at all', 'latin1'),
    ]);
    const err = await extractDocumentText(buf, 'docx').catch((e) => e);
    expect(err).toBeInstanceOf(DocumentExtractError);
    expect(err.code).toBe('INVALID_DOCUMENT_FILE');
  });
});

// ─── pdf ──────────────────────────────────────────────────────────────

describe('documentExtractor — pdf', () => {
  it('PDF viết tay hợp lệ → trích được chữ + pageCount = 1', async () => {
    // Buffer.from chuỗi nhỏ luôn nằm trong pool của Node (byteOffset ≠ 0)
    // — ca này đồng thời là regression cho lỗi pdf.js đọc lệch byteOffset
    // mà extractor đã né bằng bản sao Uint8Array.
    const buf = buildPdf(['Hello world']);
    const r = await extractDocumentText(buf, 'pdf');
    expect(r.text).toContain('Hello world');
    expect(r.pageCount).toBe(1);
  });

  it('PDF hợp lệ nhưng không có text (trang trắng) → text rỗng, không lỗi', async () => {
    const buf = buildPdf(['']);
    const r = await extractDocumentText(buf, 'pdf');
    expect(r.text.trim()).toBe('');
    expect(r.pageCount).toBe(1);
  });

  it('PDF nhiều trang dưới trần → pageCount đúng', async () => {
    const buf = buildPdf(['Page one text', 'Page two text', 'Page three text']);
    const r = await extractDocumentText(buf, 'pdf');
    expect(r.pageCount).toBe(3);
    expect(r.text).toContain('Page one text');
    expect(r.text).toContain('Page three text');
  });

  it('PDF vượt trần 100 trang → DOCUMENT_TOO_LONG', async () => {
    const buf = buildPdf(Array.from({ length: 101 }, () => 'x'));
    const err = await extractDocumentText(buf, 'pdf').catch((e) => e);
    expect(err).toBeInstanceOf(DocumentExtractError);
    expect(err.code).toBe('DOCUMENT_TOO_LONG');
    expect(err.message).toContain('101');
    expect(err.message).toContain('100');
  });

  it('buffer rác mang đầu %PDF- nhưng hỏng cấu trúc → INVALID_DOCUMENT_FILE', async () => {
    const buf = Buffer.from('%PDF-1.4\nthis is not a real pdf body at all', 'latin1');
    const err = await extractDocumentText(buf, 'pdf').catch((e) => e);
    expect(err).toBeInstanceOf(DocumentExtractError);
    expect(err.code).toBe('INVALID_DOCUMENT_FILE');
  });
});
