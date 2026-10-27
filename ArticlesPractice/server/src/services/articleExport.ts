/**
 * Xuất bài luyện ra tệp PDF / DOCX (đợt TTS Integration, 2026-10-27 —
 * hợp đồng TTS-INTEGRATION-CHECKPOINT mục 1–2).
 *
 * Nội dung hai định dạng khớp nhau: tiêu đề bài + dòng meta
 * "ArticlesPractice — <số> câu" + từng câu theo thứ tự: câu tiếng Anh
 * (đậm) và bản dịch tiếng Việt (thường, màu xám #595959) ngay dưới.
 *
 * DOCX: dựng OOXML THUẦN bằng jszip (không thêm thư viện docx) —
 * cấu trúc tối thiểu đúng chuẩn để Word/LibreOffice mở được:
 * [Content_Types].xml, _rels/.rels, word/document.xml,
 * word/_rels/document.xml.rels, word/styles.xml (style Heading1).
 *
 * PDF: pdfkit + font TTF hỗ trợ tiếng Việt. Font được DÒ theo danh
 * sách ứng viên (env EXPORT_PDF_FONT_PATH trước, rồi DejaVu/Noto/
 * Liberation trên hệ thống; Dockerfile cài fonts-dejavu-core cho
 * image production). TUYỆT ĐỐI không rơi về font mặc định của
 * pdfkit (Helvetica — không có tiếng Việt, chữ sẽ vỡ): không tìm
 * thấy font nào thì ném ExportError EXPORT_FONT_UNAVAILABLE để
 * route trả lỗi rõ ràng thay vì một tệp PDF sai nội dung.
 */
import fs from 'fs';
import JSZip from 'jszip';
import PDFDocument from 'pdfkit';
import type { PracticeData } from '../types/pipeline';

/** Lỗi nghiệp vụ của tầng xuất tệp — route map code này ra response 500. */
export class ExportError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
  }
}

// ─── Mô hình nội dung dùng chung cho cả hai định dạng ────────────

export interface ArticleExportItem {
  /** Số thứ tự câu, bắt đầu từ 1, chỉ tính trên các câu có chữ. */
  index: number;
  en: string;
  vi: string;
}

export interface ArticleExportModel {
  title: string;
  items: ArticleExportItem[];
}

/** Ghi chú thay dòng dịch khi câu chưa có bản dịch thật (B9a). */
export const MISSING_TRANSLATION_NOTE = '(chưa có bản dịch)';

/**
 * Chuẩn hoá để nhận diện "bản dịch" fallback (hợp đồng B9, Đợt 3
 * mục 3.3): trim + thường hoá + gộp mọi khoảng trắng liên tiếp
 * thành một dấu cách. KHÔNG bỏ dấu câu/ký tự khác — câu dịch đúng
 * mà ngắn không bị nuốt nhầm chỉ vì gần giống câu gốc.
 */
export function normalizeTranslationCompare(value: string): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * true khi segment KHÔNG có bản dịch thật: translation rỗng, hoặc
 * trùng nguyên văn tiếng Anh sau chuẩn hoá (translator fallback
 * chép nguyên câu gốc làm "bản dịch").
 */
export function isMissingOrFallbackTranslation(en: string, translation: string | null | undefined): boolean {
  const vi = normalizeTranslationCompare(translation ?? '');
  if (!vi) return true;
  return vi === normalizeTranslationCompare(en);
}

/**
 * Hàm thuần: PracticeData → mô hình xuất. Segment rỗng chữ (text
 * chỉ gồm khoảng trắng) bị bỏ — câu trống trong tệp xuất chỉ gây
 * nhiễu; thứ tự + đánh số lại theo đúng thứ tự gốc sau khi lọc.
 * Câu thiếu bản dịch thật (rỗng hoặc fallback trùng nguyên văn)
 * nhận vi = '' — tầng dựng PDF/DOCX in MISSING_TRANSLATION_NOTE
 * thay dòng dịch, TUYỆT ĐỐI không in tiếng Anh làm dòng dịch (B9a).
 */
export function buildArticleExportModel(article: PracticeData): ArticleExportModel {
  const items: ArticleExportItem[] = [];
  for (const segment of article.segments ?? []) {
    const en = (segment.text ?? '').trim();
    if (!en) continue;
    const rawVi = (segment.translation ?? '').trim();
    items.push({
      index: items.length + 1,
      en,
      vi: isMissingOrFallbackTranslation(en, rawVi) ? '' : rawVi,
    });
  }
  return { title: (article.title ?? '').trim(), items };
}

/**
 * Tên tệp tải về từ tiêu đề bài: bỏ ký tự cấm của tên file
 * (/ \ ? % * : | " < > và ký tự điều khiển), gộp khoảng trắng,
 * cắt tối đa 80 ký tự; rỗng sau khi làm sạch → 'bai-luyen'.
 */
export function sanitizeExportFilename(title: string): string {
  const cleaned = (title ?? '')
    .replace(/[/\\?%*:|"<>]/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim()
    .replace(/[. ]+$/, '');
  return cleaned || 'bai-luyen';
}

// ─── DOCX (OOXML qua jszip) ──────────────────────────────────────

/** Escape đúng 5 ký tự đặc biệt của XML cho mọi chữ đưa vào document.xml. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const DOCX_CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;

const DOCX_ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

const DOCX_DOCUMENT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

// styles.xml tối thiểu: Normal + Heading1 (tiêu đề bài dùng style này).
const DOCX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="24"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style></w:styles>`;

/** Một đoạn <w:p> với một run mang định dạng trực tiếp (đậm/màu/cỡ). */
function docxParagraph(text: string, options: { bold?: boolean; color?: string; sizeHalfPoints?: number; style?: string } = {}): string {
  const pPr = options.style ? `<w:pPr><w:pStyle w:val="${options.style}"/></w:pPr>` : '';
  const rPrParts: string[] = [];
  if (options.bold) rPrParts.push('<w:b/>');
  if (options.color) rPrParts.push(`<w:color w:val="${options.color}"/>`);
  if (options.sizeHalfPoints) rPrParts.push(`<w:sz w:val="${options.sizeHalfPoints}"/>`);
  const rPr = rPrParts.length ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function buildDocumentXml(model: ArticleExportModel): string {
  const paragraphs: string[] = [];
  // Tiêu đề: style Heading1 + định dạng trực tiếp (đậm, 18pt) để hiển
  // thị đúng kể cả khi trình đọc áp style yếu.
  paragraphs.push(docxParagraph(model.title, { style: 'Heading1', bold: true, sizeHalfPoints: 36 }));
  paragraphs.push(docxParagraph(`ArticlesPractice — ${model.items.length} câu`, { color: '595959', sizeHalfPoints: 20 }));
  paragraphs.push('<w:p/>');
  for (const item of model.items) {
    paragraphs.push(docxParagraph(`${item.index}. ${item.en}`, { bold: true, sizeHalfPoints: 24 }));
    if (item.vi) {
      paragraphs.push(docxParagraph(item.vi, { color: '595959', sizeHalfPoints: 24 }));
    } else {
      paragraphs.push(docxParagraph(MISSING_TRANSLATION_NOTE, { color: '595959', sizeHalfPoints: 24 }));
    }
    paragraphs.push('<w:p/>');
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${paragraphs.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

/** Sinh tệp .docx (Buffer) từ bài luyện — OOXML hợp lệ, Word mở được. */
export async function generateArticleDocx(article: PracticeData): Promise<Buffer> {
  const model = buildArticleExportModel(article);
  const zip = new JSZip();
  zip.file('[Content_Types].xml', DOCX_CONTENT_TYPES);
  zip.file('_rels/.rels', DOCX_ROOT_RELS);
  zip.file('word/document.xml', buildDocumentXml(model));
  zip.file('word/_rels/document.xml.rels', DOCX_DOCUMENT_RELS);
  zip.file('word/styles.xml', DOCX_STYLES);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ─── PDF (pdfkit + font tiếng Việt) ──────────────────────────────

export interface PdfFontPair {
  regular: string;
  /** Font đậm cùng họ; null khi họ font không có bản bold trên đĩa. */
  bold: string | null;
}

/**
 * Các họ font ứng viên theo thứ tự ưu tiên — mỗi họ dò theo CẶP
 * regular/bold cùng thư mục để tiêu đề đậm đúng họ với thân bài.
 * DejaVu đứng đầu: Dockerfile cài fonts-dejavu-core cho production.
 */
const PDF_FONT_FAMILIES: PdfFontPair[] = [
  {
    regular: '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    bold: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  },
  {
    regular: '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
    bold: '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
  },
  {
    regular: '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    bold: '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  },
];

/**
 * Dò cặp font cho PDF: env EXPORT_PDF_FONT_PATH (đường dẫn font
 * regular) thắng mọi ứng viên; bold suy ra từ cùng thư mục khi đặt
 * tên theo quy ước (…Sans.ttf → …Sans-Bold.ttf / -Regular → -Bold).
 * Không có font regular nào tồn tại → null (bên gọi ném
 * EXPORT_FONT_UNAVAILABLE, không sinh PDF vỡ tiếng Việt).
 */
export function resolvePdfFontPair(): PdfFontPair | null {
  const envPath = process.env.EXPORT_PDF_FONT_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    const boldGuess = envPath
      .replace(/(-Regular)(\.[^.]+)$/, '-Bold$2')
      .replace(/(?<!-Bold)(\.ttf)$/i, '-Bold$1');
    return { regular: envPath, bold: boldGuess !== envPath && fs.existsSync(boldGuess) ? boldGuess : null };
  }
  for (const family of PDF_FONT_FAMILIES) {
    if (fs.existsSync(family.regular)) {
      return {
        regular: family.regular,
        bold: family.bold && fs.existsSync(family.bold) ? family.bold : null,
      };
    }
  }
  return null;
}

/** Đường dẫn font regular sẽ dùng cho PDF (null = không có font tiếng Việt). */
export function resolvePdfFontPath(): string | null {
  return resolvePdfFontPair()?.regular ?? null;
}

/** Sinh tệp .pdf (Buffer): A4, lề 56, pdfkit tự ngắt trang. */
export async function generateArticlePdf(article: PracticeData): Promise<Buffer> {
  const fonts = resolvePdfFontPair();
  if (!fonts) {
    throw new ExportError(
      'EXPORT_FONT_UNAVAILABLE',
      'Máy chủ chưa có phông chữ hỗ trợ tiếng Việt để xuất PDF. Hãy thử xuất định dạng Word (docx) hoặc liên hệ quản trị viên.',
    );
  }
  const model = buildArticleExportModel(article);

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      doc.registerFont('export-regular', fonts.regular);
      // Thiếu bản bold cùng họ thì dùng chính regular cho phần đậm —
      // chữ vẫn đúng tiếng Việt, chỉ mất độ đậm (không bao giờ vỡ chữ).
      doc.registerFont('export-bold', fonts.bold ?? fonts.regular);

      doc.font('export-bold').fontSize(20).fillColor('#111111').text(model.title);
      doc.moveDown(0.3);
      doc.font('export-regular').fontSize(10).fillColor('#595959')
        .text(`ArticlesPractice — ${model.items.length} câu`);
      doc.moveDown(1);

      for (const item of model.items) {
        doc.font('export-bold').fontSize(12).fillColor('#111111').text(`${item.index}. ${item.en}`);
        if (item.vi) {
          doc.font('export-regular').fontSize(12).fillColor('#595959').text(item.vi);
        } else {
          doc.font('export-regular').fontSize(12).fillColor('#595959').text(MISSING_TRANSLATION_NOTE);
        }
        doc.moveDown(0.8);
      }
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
