// ─── Cổng kiểm tra tệp VĂN BẢN tải lên (đợt tích hợp TTS, 2026-10-27) ──
//
// Khuôn mẫu: uploadGate.ts của media (cổng A1/A2) — validate NGAY ở
// route, trước khi sinh job, để file sai bị chặn bằng 422 rõ ràng thay
// vì chết sâu trong pipeline. Cổng văn bản có 3 lớp, theo thứ tự route
// sẽ dùng:
//   1. isAllowedDocumentFile(fileName, mime) — cửa sớm theo đuôi + MIME
//      ở multer fileFilter (chỉ chặn file RÕ RÀNG không phải văn bản).
//   2. detectDocumentKind(buffer, fileName) — lớp nội dung thật: magic
//      bytes (%PDF- / PK zip) hoặc giải mã thử thành chữ. File .exe
//      đổi tên thành .pdf KHÔNG qua được lớp này.
//   3. evaluateExtractedText(text, sentenceCount) — sau khi trích chữ:
//      rỗng / quá dài / không phải tiếng Anh → 422 kèm mã lỗi riêng.
// Mọi hàm ở đây đều THUẦN (trừ các hàm đọc env có kẹp) để unit test
// không cần chạm DB/mạng — đúng phong cách uploadGate.

/** Loại văn bản hệ thống trích chữ được — cũng là khoá chọn bộ trích ở documentExtractor. */
export type DocumentKind = 'txt' | 'md' | 'docx' | 'pdf';

/**
 * Đuôi file được nhận (KHÔNG có dấu chấm, viết thường) — NGUỒN SỰ THẬT
 * phía server. PHẢI sửa đồng bộ với DOC_ACCEPTED_EXTENSIONS trong FE
 * src/pages/CreatePage.tsx (FE cũng khai báo không dấu chấm).
 * Lưu ý: định dạng .doc (Word nhị phân cũ) KHÔNG được nhận — bộ trích
 * docx chỉ đọc OOXML (zip); file .doc thật sẽ khai MIME/đuôi .doc nên
 * bị chặn ngay ở lớp 1, khỏi phải đoán nội dung.
 */
export const ALLOWED_DOCUMENT_EXTENSIONS: readonly string[] = ['txt', 'md', 'docx', 'pdf'];

/**
 * MIME được nhận cho tệp văn bản. Mỗi đuôi có bộ MIME riêng (xem
 * MIME_BY_EXTENSION bên dưới) — danh sách phẳng này là hợp của các bộ
 * đó cộng 'application/octet-stream' (MIME "không rõ" mà nhiều hệ điều
 * hành/trình duyệt gắn cho .md/.txt; nó không mang thông tin nên chỉ
 * được THẢ QUA ở lớp 1, lớp magic bytes phía sau mới là lớp quyết).
 */
export const ALLOWED_DOCUMENT_MIME_TYPES: readonly string[] = [
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
  'application/x-pdf',
  'application/octet-stream',
];

/** Nhãn định dạng thân thiện dùng trong thông điệp lỗi (khớp danh sách FE hiển thị). */
export const SUPPORTED_DOCUMENT_FORMATS_LABEL = 'TXT, MD, DOCX, PDF';

/** Cặp đuôi ↔ MIME được chấp nhận; MIME ngoài cặp của đuôi đó (dù nằm trong allowlist phẳng) vẫn bị chặn. */
const MIME_BY_EXTENSION: Readonly<Record<string, readonly string[]>> = {
  txt: ['text/plain', 'text/markdown', 'text/x-markdown'],
  md: ['text/markdown', 'text/x-markdown', 'text/plain'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  pdf: ['application/pdf', 'application/x-pdf'],
};

/** MIME "không mang thông tin": trình duyệt/HĐH không map được đuôi thì hay gắn hai giá trị này. */
const GENERIC_MIME_TYPES: readonly string[] = ['', 'application/octet-stream'];

/**
 * Chuẩn hoá MIME trước khi so khớp: bỏ tham số (vd ";charset=utf-8"),
 * trim, lowercase — cùng luật với normalizeMimeType của uploadGate.
 */
export function normalizeDocumentMime(rawMime: string): string {
  return (rawMime ?? '').split(';')[0].trim().toLowerCase();
}

/** Đuôi file viết thường không dấu chấm ('Bai Hoc.PDF' → 'pdf'); không có đuôi → ''. */
export function documentExtensionOf(fileName: string): string {
  const name = (fileName ?? '').trim();
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

/**
 * Cửa sớm lớp 1 cho multer fileFilter: đuôi phải thuộc allowlist VÀ
 * MIME (sau chuẩn hoá) phải khớp cặp của đuôi đó. MIME rỗng /
 * application/octet-stream được thả qua vì không mang thông tin —
 * nội dung thật do detectDocumentKind quyết ở lớp 2.
 */
export function isAllowedDocumentFile(fileName: string, rawMime: string): boolean {
  const ext = documentExtensionOf(fileName);
  if (!ALLOWED_DOCUMENT_EXTENSIONS.includes(ext)) return false;
  const mime = normalizeDocumentMime(rawMime);
  if (GENERIC_MIME_TYPES.includes(mime)) return true;
  return (MIME_BY_EXTENSION[ext] ?? []).includes(mime);
}

// ─── Lớp 2: nhận diện loại theo nội dung (magic bytes) ───────────────

const PDF_MAGIC: readonly number[] = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const ZIP_MAGIC: readonly number[] = [0x50, 0x4b, 0x03, 0x04]; // "PK\x03\x04" — đầu mọi file zip/docx

function startsWithBytes(buffer: Buffer, bytes: readonly number[]): boolean {
  if (buffer.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buffer[i] !== bytes[i]) return false;
  }
  return true;
}

/**
 * Mẫu đầu file CÓ THỂ là văn bản thuần không: không chứa byte NUL trong
 * 8KB đầu và giải mã được theo UTF-8 (hoặc UTF-16 khi có BOM — văn bản
 * UTF-16LE/BE luôn chứa NUL ở nửa byte của ký tự ASCII nên phải xét
 * riêng theo BOM trước khi áp luật NUL). Khi mẫu là PREFIX của file
 * dài hơn, 3 byte cuối mẫu bị bỏ trước khi decode vì một ký tự UTF-8
 * nhiều byte có thể bị cắt đúng ở biên mẫu (không phải lỗi của file).
 */
function looksLikePlainText(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 8192);
  // BOM UTF-16: decode thử theo đúng chiều; hỏng → không phải văn bản.
  const isUtf16Le = sample.length >= 2 && sample[0] === 0xff && sample[1] === 0xfe;
  const isUtf16Be = sample.length >= 2 && sample[0] === 0xfe && sample[1] === 0xff;
  if (isUtf16Le || isUtf16Be) {
    try {
      const evenLength = sample.length - (sample.length % 2); // tránh cắt giữa một đơn vị mã 2 byte ở biên mẫu
      new TextDecoder(isUtf16Le ? 'utf-16le' : 'utf-16be', { fatal: true }).decode(
        sample.subarray(0, evenLength),
      );
      return true;
    } catch {
      return false;
    }
  }
  if (sample.includes(0)) return false;
  const toDecode =
    buffer.length > sample.length ? sample.subarray(0, sample.length - 3) : sample;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(toDecode);
    return true;
  } catch {
    return false;
  }
}

/**
 * Nhận diện loại văn bản theo NỘI DUNG thật (không tin đuôi file):
 *   - đầu '%PDF-' → 'pdf'
 *   - đầu PK\x03\x04 (zip) → 'docx' (docx là zip; bộ trích sẽ đòi
 *     word/document.xml — zip thường đổi tên .docx vẫn bị chặn ở đó)
 *   - còn lại: giải mã thử thành chữ được → 'md' nếu đuôi là .md,
 *     ngược lại 'txt'
 *   - không khớp gì → null (route trả 422 INVALID_DOCUMENT_FILE).
 */
export function detectDocumentKind(buffer: Buffer, fileName: string): DocumentKind | null {
  if (!buffer || buffer.length === 0) return null;
  if (startsWithBytes(buffer, PDF_MAGIC)) return 'pdf';
  if (startsWithBytes(buffer, ZIP_MAGIC)) return 'docx';
  if (looksLikePlainText(buffer)) {
    return documentExtensionOf(fileName) === 'md' ? 'md' : 'txt';
  }
  return null;
}

// ─── Các trần (env có kẹp — cùng phong cách uploadMaxDurationSec) ────

const DEFAULT_MAX_FILE_MB = 10;
const MIN_MAX_FILE_MB = 1;
const MAX_MAX_FILE_MB = 50;

/**
 * Trần dung lượng MỘT tệp văn bản (byte) — trần này là giới hạn multer
 * (LIMIT_FILE_SIZE) nên phải đọc từ env DOC_MAX_FILE_MB: mặc định
 * 10MB; không phải số / < 1 → mặc định; kẹp trần trên 50MB chống gõ
 * thừa số 0 trong env.
 */
export function documentMaxFileBytes(): number {
  const raw = Number(process.env.DOC_MAX_FILE_MB);
  if (!Number.isFinite(raw) || raw < MIN_MAX_FILE_MB) {
    return DEFAULT_MAX_FILE_MB * 1024 * 1024;
  }
  return Math.floor(Math.min(raw, MAX_MAX_FILE_MB) * 1024 * 1024);
}

/** Đọc env số nguyên dương: không phải số / < 1 → mặc định (không kẹp trên — trần nghiệp vụ do người vận hành quyết). */
function positiveIntEnv(envName: string, defaultValue: number): number {
  const raw = Number(process.env[envName]);
  if (!Number.isFinite(raw) || raw < 1) return defaultValue;
  return Math.floor(raw);
}

/** Trần ký tự của văn bản sau khi trích (env DOC_MAX_CHARS, mặc định 50000). */
export function documentMaxChars(): number {
  return positiveIntEnv('DOC_MAX_CHARS', 50000);
}

/** Trần số câu của một bài tạo từ văn bản (env DOC_MAX_SENTENCES, mặc định 200). */
export function documentMaxSentences(): number {
  return positiveIntEnv('DOC_MAX_SENTENCES', 200);
}

/** Trần giải nén docx: tổng dung lượng đã bung của mọi entry — chống zip-bomb (hằng số, không env). */
export const DOCX_MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;

/** Trần số entry trong một docx — docx thật sinh bởi Word chỉ vài chục entry (hằng số, không env). */
export const DOCX_MAX_ENTRIES = 200;

/** Trần số trang PDF được nhận (hằng số, không env — chặn PDF sách giáo khoa nghìn trang đốt quota TTS). */
export const DOC_MAX_PDF_PAGES = 100;

// ─── Lớp 3: quyết định trên văn bản đã trích ─────────────────────────

export type DocumentGateDecision =
  | { accepted: true }
  | { accepted: false; code: string; message: string };

/**
 * Từ có "dấu tiếng Việt đặc trưng" không — phục vụ isPrimarilyEnglish.
 * Ba dấu hiệu (chỉ cần một):
 *   - chứa ă â đ ê ô ơ ư (ký tự nền tiếng Việt, dạng NFC);
 *   - chứa ký tự thuộc khối Latin Extended Additional (U+1EA0–U+1EF9)
 *     — khối này chứa các nguyên âm tiếng Việt ĐÃ GHÉP dấu dạng NFC
 *     (ế U+1EBF, ộ U+1ED9, ữ U+1EEF, ạ U+1EA1…);
 *   - chứa dấu TỔ HỢP ngay trong chuỗi gốc (văn bản mã hoá NFD: dấu
 *     thanh 0300/0301/0303/0309/0323 + dấu cấu tạo 0302/0306/031B).
 * Kiểm trên chuỗi GỐC (không normalize trước) để từ tiếng Pháp dạng
 * NFC như "café" (é = U+00E9, không thuộc ba dấu hiệu trên) KHÔNG bị
 * tính nhầm là từ tiếng Việt.
 */
function isVietnameseMarkedWord(word: string): boolean {
  if (/[ăâđêôơưĂÂĐÊÔƠƯ]/.test(word)) return true;
  for (const ch of word) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x1ea0 && cp <= 0x1ef9) return true;
  }
  return /[\u0300\u0301\u0302\u0303\u0306\u0309\u031b\u0323]/.test(word);
}

/**
 * Văn bản có phải tiếng Anh là chính không — hàm thuần, quy tắc BẢO
 * THỦ kiểu fail-open như cổng ngôn ngữ của transcriber (chỉ kết luận
 * "không phải tiếng Anh" khi bằng chứng mạnh, còn lại cho qua):
 *   - Tỉ lệ chữ cái thuộc script Latin trên TỔNG số chữ cái < 0.5 →
 *     không phải tiếng Anh (văn bản Hán/Hàn/Cyrillic/Ả Rập… dù có xen
 *     vài từ tiếng Anh vẫn bị chặn; tiếng Việt dùng script Latin nên
 *     qua được cửa này và bị xét tiếp ở cửa dưới).
 *   - Tỉ lệ từ mang dấu tiếng Việt đặc trưng trên tổng số từ > 0.25 →
 *     không phải tiếng Anh (văn bản tiếng Việt đầy đủ thường > 0.4;
 *     văn bản tiếng Anh xen vài từ lạ/mượn không chạm ngưỡng này).
 * Văn bản không có chữ cái nào → coi là tiếng Anh (fail-open; ca rỗng
 * đã bị NO_TEXT_EXTRACTED chặn trước ở evaluateExtractedText).
 */
export function isPrimarilyEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return true;
  const latinLetters = text.match(/\p{Script=Latin}/gu) ?? [];
  if (latinLetters.length / letters.length < 0.5) return false;

  const words = text.match(/[\p{L}\p{M}]+/gu) ?? [];
  if (words.length === 0) return true;
  const vietnameseMarked = words.filter(isVietnameseMarkedWord).length;
  if (vietnameseMarked / words.length > 0.25) return false;

  return true;
}

/**
 * Quyết định của cổng lớp 3 trên văn bản ĐÃ trích — hàm thuần để unit
 * test; route dùng kết quả này để trả 422 TRƯỚC khi sinh job. Thứ tự
 * kiểm: rỗng → quá dài theo ký tự → quá dài theo câu → ngôn ngữ, để
 * thông điệp luôn chỉ đúng vấn đề đầu tiên người dùng cần sửa.
 * Số ký tự tính theo text.length của chuỗi đã trích.
 */
export function evaluateExtractedText(text: string, sentenceCount: number): DocumentGateDecision {
  if (!text || text.trim().length === 0) {
    return {
      accepted: false,
      code: 'NO_TEXT_EXTRACTED',
      message:
        'Không trích xuất được chữ nào từ tệp — nếu đây là PDF scan dạng ảnh ' +
        'thì hệ thống chưa hỗ trợ OCR. Vui lòng dùng PDF có lớp chữ hoặc tệp văn bản (TXT, MD, DOCX).',
    };
  }
  const maxChars = documentMaxChars();
  if (text.length > maxChars) {
    return {
      accepted: false,
      code: 'DOCUMENT_TOO_LONG',
      message:
        `Văn bản dài ${text.length} ký tự, vượt quá giới hạn ${maxChars} ký tự cho mỗi bài. ` +
        'Vui lòng rút gọn văn bản trước khi tải lên.',
    };
  }
  const maxSentences = documentMaxSentences();
  if (sentenceCount > maxSentences) {
    return {
      accepted: false,
      code: 'DOCUMENT_TOO_LONG',
      message:
        `Văn bản có ${sentenceCount} câu, vượt quá giới hạn ${maxSentences} câu cho mỗi bài. ` +
        'Vui lòng chia nhỏ văn bản trước khi tải lên.',
    };
  }
  if (!isPrimarilyEnglish(text)) {
    return {
      accepted: false,
      code: 'DOCUMENT_NOT_ENGLISH',
      message:
        'Văn bản dường như không phải tiếng Anh là chính. Hệ thống hiện chỉ tạo bài luyện ' +
        'từ văn bản tiếng Anh — vui lòng chọn văn bản tiếng Anh.',
    };
  }
  return { accepted: true };
}
