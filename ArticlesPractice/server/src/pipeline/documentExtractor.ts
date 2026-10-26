// ─── Trích chữ từ tệp văn bản (đợt tích hợp TTS, 2026-10-27) ─────────
//
// Cặp với documentGate: gate quyết LOẠI + các trần, module này làm
// việc trích thật theo loại. Mọi lỗi đều được bọc thành
// DocumentExtractError kèm `code` khớp mã lỗi API của cổng (422) —
// message thư viện thô (jszip/pdf.js) KHÔNG được lộ ra route/người
// dùng. Hai cái bẫy đã kiểm chứng thực tế khi viết module này:
//   1. pdf-parse phải import từ 'pdf-parse/lib/pdf-parse.js' (xem ghi
//      chú ở import) nếu không test runner chết ngay khi nạp module.
//   2. pdf.js bên dưới pdf-parse đọc HỎNG Buffer của Node có
//      byteOffset ≠ 0 (Buffer pool dùng chung) → phải đưa bản sao
//      Uint8Array sạch (xem extractPdfText).

import JSZip from 'jszip';
// @ts-ignore — pdf-parse chỉ khai báo type cho entry 'pdf-parse', không
// cho đường lib này. Bắt buộc đi đường lib vì index.js của pdf-parse
// 1.1.1 chứa khối debug chạy khi `module.parent` rỗng: dưới vitest nó
// đọc './test/data/05-versions-space.pdf' theo CWD và NÉM ENOENT ngay
// lúc import, làm mọi test chạm tới module này chết trước khi chạy.
import pdfParseImport from 'pdf-parse/lib/pdf-parse.js';
import {
  DOCX_MAX_ENTRIES,
  DOCX_MAX_UNCOMPRESSED_BYTES,
  DOC_MAX_PDF_PAGES,
  type DocumentKind,
} from './documentGate';

/** Kết quả trích: chữ thô (đã dọn ký tự điều khiển) + số trang (chỉ PDF có, loại khác null). */
export interface DocumentExtractResult {
  text: string;
  pageCount: number | null;
}

/**
 * Lỗi trích có mã — route/pipeline bắt lỗi này để trả 422 (ở route)
 * hoặc failed job (trong pipeline) với đúng `code` của hợp đồng API.
 */
export class DocumentExtractError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DocumentExtractError';
    this.code = code;
  }
}

function invalidDocument(message: string): DocumentExtractError {
  return new DocumentExtractError('INVALID_DOCUMENT_FILE', message);
}

type PdfParseFn = (data: Uint8Array) => Promise<{ text: string; numpages: number }>;
const pdfParse = pdfParseImport as unknown as PdfParseFn;

// ─── Dọn chữ chung ────────────────────────────────────────────────────

/**
 * Dọn chữ sau trích: chuẩn hoá ngắt dòng về \n và bỏ ký tự điều khiển
 * (giữ \n và \t — \t có nghĩa trong docx, \n là ranh giới đoạn). Áp cho
 * MỌI loại file để các bước sau (tách câu, cổng ngôn ngữ) không dính
 * ký tự vô hình từ PDF/Word.
 */
function cleanExtractedText(text: string): string {
  return (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

// ─── txt / md ─────────────────────────────────────────────────────────

/**
 * Giải mã buffer văn bản thuần, BOM-aware:
 *   - FF FE → UTF-16LE, FE FF → UTF-16BE (TextDecoder tự gỡ BOM);
 *   - EF BB BF → UTF-8 (tự gỡ BOM);
 *   - không BOM nhưng có mẫu NUL lệch phía (ký tự ASCII trong UTF-16
 *     luôn có một nửa byte bằng 0) → đoán UTF-16LE/BE;
 *   - còn lại UTF-8 với fatal — giải mã hỏng thì coi như file không
 *     hợp lệ thay vì nuốt ký tự rác vào bài học.
 */
function decodePlainTextBuffer(buffer: Buffer): string {
  const hasUtf16LeBom = buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe;
  const hasUtf16BeBom = buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff;
  try {
    if (hasUtf16LeBom) return new TextDecoder('utf-16le', { fatal: true }).decode(buffer);
    if (hasUtf16BeBom) return new TextDecoder('utf-16be', { fatal: true }).decode(buffer);
    if (!hasUtf16LeBom && !hasUtf16BeBom && buffer.includes(0)) {
      // Đoán UTF-16 không BOM từ mẫu 256 byte đầu: đếm byte 0 ở vị trí
      // lẻ (LE: byte cao ở sau) so với vị trí chẵn (BE: byte cao ở trước).
      const sample = buffer.subarray(0, Math.min(buffer.length, 256));
      let zeroAtOdd = 0;
      let zeroAtEven = 0;
      let pairs = 0;
      for (let i = 0; i + 1 < sample.length; i += 2) {
        pairs++;
        if (sample[i] === 0) zeroAtEven++;
        if (sample[i + 1] === 0) zeroAtOdd++;
      }
      if (pairs > 0 && zeroAtOdd / pairs > 0.3 && zeroAtEven === 0) {
        return new TextDecoder('utf-16le', { fatal: true }).decode(buffer);
      }
      if (pairs > 0 && zeroAtEven / pairs > 0.3 && zeroAtOdd === 0) {
        return new TextDecoder('utf-16be', { fatal: true }).decode(buffer);
      }
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw invalidDocument(
      'Tệp văn bản không đọc được (mã hoá ký tự không hợp lệ) — vui lòng lưu lại tệp dưới dạng UTF-8 rồi thử lại.',
    );
  }
}

/**
 * Dọn markdown NHẸ cho file .md — mục tiêu là chữ để HỌC GÕ + TTS ĐỌC,
 * không phải render: bỏ khối code rào ```/~~~ (cả khối chưa đóng chạy
 * tới cuối tệp), bỏ ảnh, link giữ lại chữ hiển thị, bỏ marker heading
 * #, bỏ backtick của inline code và cặp emphasis ** __ * _. Chỉ dọn
 * cú pháp chắc chắn là markup; không đụng nội dung chữ.
 */
function cleanMarkdown(text: string): string {
  let out = text;
  out = out.replace(/```[\s\S]*?(?:```|$)/g, '');
  out = out.replace(/~~~[\s\S]*?(?:~~~|$)/g, '');
  // Ảnh TRƯỚC link: cú pháp ảnh là "!"+link, dọn link trước sẽ để sót "!".
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  out = out.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  out = out.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  out = out.replace(/`([^`]*)`/g, '$1');
  out = out.replace(/\*\*([^*]+)\*\*/g, '$1');
  out = out.replace(/__([^_]+)__/g, '$1');
  out = out.replace(/\*([^*]+)\*/g, '$1');
  // Underscore chỉ là emphasis khi không dính chữ hai phía (tránh phá snake_case).
  out = out.replace(/(?<![\p{L}\p{N}])_([^_]+)_(?![\p{L}\p{N}])/gu, '$1');
  return out;
}

// ─── docx (OOXML = zip) ───────────────────────────────────────────────

/** Giải mã XML entity trong một lượt quét (numeric + 5 entity chuẩn) — quét một lượt nên "&amp;lt;" ra "&lt;" đúng bản chất file. */
function decodeXmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (whole, body: string) => {
      if (body.startsWith('#')) {
        const isHex = body[1] === 'x' || body[1] === 'X';
        const codePoint = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
        if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            return whole;
          }
        }
        return whole;
      }
      switch (body) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        default: return whole;
      }
    },
  );
}

/**
 * Trích chữ từ document.xml: nội dung các <w:t> theo đúng thứ tự tài
 * liệu là chữ thật của Word; </w:p> = hết một đoạn → chèn \n; <w:tab/>
 * → \t và <w:br/> → \n cho khớp nhịp đoạn văn.
 */
function extractTextFromDocumentXml(xml: string): string {
  const tokenPattern =
    /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<\/w:p\s*>|<w:tab(?:\s[^>]*)?\/>|<w:br(?:\s[^>]*)?\/>/g;
  let out = '';
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(xml)) !== null) {
    const token = match[0];
    if (token.startsWith('</w:p')) out += '\n';
    else if (token.startsWith('<w:tab')) out += '\t';
    else if (token.startsWith('<w:br')) out += '\n';
    else out += decodeXmlEntities(match[1] ?? '');
  }
  return out;
}

/**
 * Đọc docx bằng jszip với lưới chống ZIP-BOMB hai tầng:
 *   - số entry > DOCX_MAX_ENTRIES → INVALID_DOCUMENT_FILE;
 *   - entry nào KHAI dung lượng bung riêng đã vượt trần → chặn trước
 *     khi bung; đồng thời cộng dồn dung lượng bung THẬT đo được sau
 *     mỗi entry, vượt DOCX_MAX_UNCOMPRESSED_BYTES → chặn ngay.
 * (Một entry đơn bung nổ vẫn phải qua bộ nhớ một lần khi jszip giải
 * nén — trần 20MB + việc kiểm tra sau từng entry giữ rủi ro ở mức của
 * một file văn bản lớn, không phải mức zip-bomb cổ điển.)
 * Thiếu word/document.xml → không phải file Word hợp lệ.
 */
async function extractDocxText(buffer: Buffer): Promise<string> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw invalidDocument('Tệp DOCX không mở được hoặc đã hỏng — vui lòng chọn tệp khác.');
  }
  const entries = Object.values(zip.files);
  if (entries.length > DOCX_MAX_ENTRIES) {
    throw invalidDocument(
      `Tệp DOCX chứa quá nhiều mục bên trong (${entries.length} mục, giới hạn ${DOCX_MAX_ENTRIES}) — tệp có thể đã hỏng, vui lòng lưu lại bằng Word rồi thử lại.`,
    );
  }
  const documentEntry = zip.files['word/document.xml'];
  if (!documentEntry || documentEntry.dir) {
    throw invalidDocument(
      'Tệp không phải file Word hợp lệ (thiếu phần nội dung chính word/document.xml) — vui lòng chọn tệp DOCX đúng định dạng.',
    );
  }

  let totalUncompressed = 0;
  let documentXmlBytes: Uint8Array | null = null;
  for (const entry of entries) {
    if (entry.dir) continue;
    // Dung lượng khai trong thư mục trung tâm của zip (metadata nội bộ
    // của jszip) — chỉ dùng làm lưới chặn sớm, không tin tuyệt đối.
    const declared = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
      ?.uncompressedSize;
    if (typeof declared === 'number' && Number.isFinite(declared) && declared > DOCX_MAX_UNCOMPRESSED_BYTES) {
      throw invalidDocument(
        'Tệp DOCX có dung lượng sau giải nén vượt quá giới hạn cho phép — vui lòng rút gọn tệp rồi thử lại.',
      );
    }
    let bytes: Uint8Array;
    try {
      bytes = await entry.async('uint8array');
    } catch {
      throw invalidDocument('Tệp DOCX không đọc được hoặc đã hỏng — vui lòng chọn tệp khác.');
    }
    totalUncompressed += bytes.byteLength;
    if (totalUncompressed > DOCX_MAX_UNCOMPRESSED_BYTES) {
      throw invalidDocument(
        'Tệp DOCX có dung lượng sau giải nén vượt quá giới hạn cho phép — vui lòng rút gọn tệp rồi thử lại.',
      );
    }
    if (entry.name === 'word/document.xml') documentXmlBytes = bytes;
  }
  if (!documentXmlBytes) {
    // Đã kiểm documentEntry ở trên nên nhánh này gần như không tới;
    // giữ để bảo vệ khi jszip đổi cách lập chỉ mục entry.
    throw invalidDocument(
      'Tệp không phải file Word hợp lệ (thiếu phần nội dung chính word/document.xml) — vui lòng chọn tệp DOCX đúng định dạng.',
    );
  }
  const xml = new TextDecoder('utf-8').decode(documentXmlBytes);
  return extractTextFromDocumentXml(xml);
}

// ─── pdf ──────────────────────────────────────────────────────────────

/**
 * Trích chữ PDF bằng pdf-parse (pdf.js). LƯU Ý bắt buộc: phải đưa
 * pdf-parse một Uint8Array BẢN SAO (new Uint8Array(buffer)) chứ không
 * đưa thẳng Buffer — pdf.js 1.10 đọc dữ liệu từ đầu ArrayBuffer nền
 * của Buffer mà bỏ qua byteOffset, nên Buffer lấy từ pool dùng chung
 * của Node (multer/fs cấp phát nhỏ đều có byteOffset ≠ 0) sẽ bị đọc
 * lệch và ném "bad XRef entry" dù PDF hoàn toàn hợp lệ. Đã kiểm chứng
 * thực tế 2026-10-27: cùng một PDF tối thiểu, đưa Buffer → lỗi, đưa
 * bản sao Uint8Array → trích đúng chữ.
 * PDF scan (toàn ảnh) cho text rỗng — KHÔNG phải lỗi ở đây; cổng lớp 3
 * (evaluateExtractedText) sẽ chặn bằng NO_TEXT_EXTRACTED.
 */
async function extractPdfText(buffer: Buffer): Promise<DocumentExtractResult> {
  let parsed: { text: string; numpages: number };
  try {
    parsed = await pdfParse(new Uint8Array(buffer));
  } catch {
    throw invalidDocument('Tệp PDF không đọc được hoặc đã hỏng — vui lòng chọn tệp khác.');
  }
  if (parsed.numpages > DOC_MAX_PDF_PAGES) {
    throw new DocumentExtractError(
      'DOCUMENT_TOO_LONG',
      `Tệp PDF có ${parsed.numpages} trang, vượt quá giới hạn ${DOC_MAX_PDF_PAGES} trang cho mỗi bài. Vui lòng tách nhỏ tệp trước khi tải lên.`,
    );
  }
  return { text: cleanExtractedText(parsed.text ?? ''), pageCount: parsed.numpages };
}

// ─── Hàm chính ────────────────────────────────────────────────────────

/**
 * Trích chữ từ buffer theo loại đã được documentGate.detectDocumentKind
 * xác nhận. Mọi lỗi (kể cả lỗi lạ của thư viện) đều ra dưới dạng
 * DocumentExtractError — lỗi không phải DocumentExtractError bị bọc
 * thành INVALID_DOCUMENT_FILE để không lộ chi tiết thư viện ra ngoài.
 */
export async function extractDocumentText(
  buffer: Buffer,
  kind: DocumentKind,
): Promise<DocumentExtractResult> {
  try {
    switch (kind) {
      case 'txt':
        return { text: cleanExtractedText(decodePlainTextBuffer(buffer)), pageCount: null };
      case 'md':
        return {
          text: cleanExtractedText(cleanMarkdown(decodePlainTextBuffer(buffer))),
          pageCount: null,
        };
      case 'docx':
        return { text: cleanExtractedText(await extractDocxText(buffer)), pageCount: null };
      case 'pdf':
        return await extractPdfText(buffer);
      default:
        throw invalidDocument('Định dạng tệp không được hỗ trợ.');
    }
  } catch (err) {
    if (err instanceof DocumentExtractError) throw err;
    throw invalidDocument('Tệp không đọc được hoặc đã hỏng — vui lòng chọn tệp khác.');
  }
}
