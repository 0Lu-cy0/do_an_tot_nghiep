// ─── Tách câu văn bản THUẦN LUẬT (đợt tích hợp TTS, 2026-10-27) ──────
//
// Khác pipeline media (bản chép Whisper phải nhờ LLM tách câu — xem
// sentenceSplitter.ts), văn bản người dùng tải lên là chữ SẠCH có dấu
// câu đầy đủ nên tách bằng luật xác định: tất định (cùng đầu vào →
// cùng đầu ra, không tốn quota LLM, test được từng ca). Luật bảo vệ
// các trường hợp cổ điển làm tách câu ngây thơ vỡ: viết tắt (Dr.,
// e.g., U.S.A.), số thập phân (3.14), tên viết tắt một chữ (J. R. R.
// Tolkien), dấu ba chấm là MỘT kết thúc câu.
//
// Tag cảm xúc cho TTS (Fish S2 đọc tag kiểu "[laughing]" thành tiếng
// cười thật): lexicon ĐÓNG các tag đã biết. displayText (chữ người
// học phải gõ + đầu vào dịch) = câu ĐÃ BỎ tag; speechText (đưa TTS) =
// câu NGUYÊN tag. Bracket ngoài lexicon (citation [1], [sic]…) không
// phải tag cảm xúc → GIỮ NGUYÊN ở cả hai bản.

/** Một câu đã tách, sẵn sàng cho dịch + TTS + lắp segment. */
export interface DocumentSentence {
  /** Câu nguyên bản sau khi tách (còn nguyên tag cảm xúc và dấu câu cuối câu). */
  text: string;
  /** Bản hiển thị/phải gõ: đã bỏ tag cảm xúc; rỗng sau khi bỏ tag thì rơi về text gốc. */
  displayText: string;
  /** Bản đưa TTS đọc: bằng text gốc (tag cảm xúc còn nguyên để TTS diễn). */
  speechText: string;
  /** Chỉ số đoạn văn (0-based) câu này thuộc về — pipeline dùng để chèn khoảng lặng dài giữa đoạn. */
  paragraphIndex: number;
}

/**
 * Lexicon ĐÓNG các tag cảm xúc TTS đã biết (dạng chuẩn hoá: lowercase,
 * gộp khoảng trắng). stripEmotionTags chỉ bỏ tag ngoặc vuông mà nội
 * dung sau chuẩn hoá nằm trong danh sách này; thêm tag mới = thêm một
 * dòng ở đây + một ca test.
 */
export const EMOTION_TAGS: readonly string[] = [
  'laughing', 'laughter', 'laugh',
  'chuckling', 'chuckle',
  'giggling', 'giggle',
  'whispering', 'whisper',
  'sighing', 'sigh',
  'coughing', 'cough',
  'crying', 'sobbing',
  'shouting', 'screaming',
  'gasping', 'gasp',
  'yawning',
  'groaning', 'moaning',
  'sniffing',
  'excited', 'happily', 'sadly', 'angrily', 'surprised', 'nervous', 'calm',
];

const EMOTION_TAG_SET: ReadonlySet<string> = new Set(EMOTION_TAGS);

/**
 * Bỏ MỌI tag cảm xúc (theo EMOTION_TAGS) khỏi câu, ở bất kỳ vị trí nào
 * (đầu/giữa/cuối). Tag so khớp không phân biệt hoa thường và chịu
 * khoảng trắng thừa bên trong ngoặc ("[ Laughing ]" cũng là tag).
 * Bracket ngoài lexicon được giữ nguyên cả dấu ngoặc. Sau khi bỏ tag:
 * gộp khoảng trắng thừa và kéo dấu câu về sát chữ trước nó (tránh để
 * lại "word ." khi tag đứng giữa từ và dấu chấm).
 */
export function stripEmotionTags(text: string): string {
  const stripped = (text ?? '').replace(/\[([^\]]*)\]/g, (whole, inner: string) => {
    const normalized = String(inner).trim().toLowerCase().replace(/\s+/g, ' ');
    return EMOTION_TAG_SET.has(normalized) ? '' : whole;
  });
  return stripped
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?…;:])/g, '$1')
    .trim();
}

// ─── Tách câu trong một đoạn ──────────────────────────────────────────

/**
 * Viết tắt KHÔNG kết thúc câu khi có dấu chấm theo sau (so khớp
 * lowercase trên "cụm ngay trước dấu chấm" — cụm này giữ cả các dấu
 * chấm nội bộ nên 'e.g', 'u.s.a', 'a.m' là khoá riêng).
 * Đánh đổi có chủ đích: một câu KẾT THÚC bằng viết tắt ("…in the
 * U.S.A. She left.") sẽ dính với câu sau thành một câu — luật xác
 * định không phân biệt được ca này với viết tắt giữa câu ("…the
 * U.S.A. Congress…") nếu không có từ điển/ngữ cảnh. Chọn bảo thủ
 * không tách: dính câu chỉ làm câu dài ra (TTS/dịch vẫn đúng nghĩa),
 * còn tách nhầm GIỮA câu sẽ sinh câu cụt sai nghĩa cho người học.
 */
const ABBREVIATIONS: ReadonlySet<string> = new Set([
  'mr', 'mrs', 'ms', 'dr', 'st', 'vs', 'etc',
  'e.g', 'i.e', 'u.s', 'u.s.a', 'a.m', 'p.m',
  'prof', 'sr', 'jr', 'fig', 'no', 'vol', 'pp',
]);

/** Ký tự kết thúc câu. */
const TERMINATORS = new Set(['.', '!', '?', '…']);

/** Dấu đóng đi kèm ngay sau dấu kết thúc thuộc về câu vừa kết thúc ("…!" — ngoặc kép đóng…). */
const CLOSERS = new Set(['"', "'", '”', '’', ')', ']', '}']);

function isUppercaseLetter(ch: string): boolean {
  return ch.length === 1 && ch.toUpperCase() === ch && ch.toLowerCase() !== ch;
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

/**
 * Cụm chữ/chấm ngay trước vị trí `dotIndex` (lùi tới khoảng trắng gần
 * nhất) — dùng để nhận diện viết tắt: "Dr" trong "Dr.", "U.S.A" trong
 * "U.S.A.", "e.g" trong "e.g.".
 */
function tokenBeforeDot(text: string, dotIndex: number): string {
  let start = dotIndex;
  while (start > 0 && !/\s/.test(text[start - 1])) start--;
  return text.slice(start, dotIndex);
}

/** Dấu chấm này có được bảo vệ (không phải ranh giới câu) không. */
function isProtectedDot(text: string, dotIndex: number): boolean {
  const prev = text[dotIndex - 1] ?? '';
  const next = text[dotIndex + 1] ?? '';
  // Số thập phân / số phiên bản: chữ số hai phía (3.14, 1.2.3).
  if (isDigit(prev) && isDigit(next)) return true;
  const token = tokenBeforeDot(text, dotIndex);
  // Viết tắt trong lexicon (Mr., Dr., e.g., U.S.A., a.m.…).
  if (ABBREVIATIONS.has(token.toLowerCase())) return true;
  // Tên viết tắt một chữ hoa: "J. R. R. Tolkien".
  if (token.length === 1 && isUppercaseLetter(token)) return true;
  return false;
}

/**
 * Tách một đoạn (đã gộp dòng, gộp khoảng trắng) thành các câu thô.
 * Ranh giới câu = cụm dấu kết thúc (+ dấu đóng đi kèm) theo sau là
 * khoảng trắng + ký tự viết hoa/mở ngoặc/mở ngoặc kép, hoặc hết đoạn.
 * Cụm dấu kết thúc gồm nhiều ký tự liên tiếp ("...", "?!", "!!") tính
 * là MỘT kết thúc. Dấu kết thúc theo sau bởi chữ thường (vd "Wait…
 * what?") KHÔNG tách — câu còn tiếp tục.
 */
function splitParagraphSentences(paragraph: string): string[] {
  const sentences: string[] = [];
  const len = paragraph.length;
  let start = 0;
  let i = 0;
  while (i < len) {
    const ch = paragraph[i];
    if (!TERMINATORS.has(ch)) {
      i++;
      continue;
    }
    if (ch === '.' && isProtectedDot(paragraph, i)) {
      i++;
      continue;
    }
    // Cụm kết thúc: nuốt mọi dấu kết thúc liên tiếp (ba chấm, ?!, !!…).
    let end = i;
    while (end < len && TERMINATORS.has(paragraph[end])) end++;
    // Dấu đóng đi kèm thuộc về câu này.
    while (end < len && CLOSERS.has(paragraph[end])) end++;

    if (end >= len) {
      // Kết thúc đúng ở cuối đoạn → ranh giới chắc chắn.
      const sentence = paragraph.slice(start, end).trim();
      if (sentence) sentences.push(sentence);
      start = end;
      i = end;
      continue;
    }
    if (!/\s/.test(paragraph[end])) {
      // Dấu chấm dính liền chữ sau (Hello.World, file.txt) → không tách.
      i = end;
      continue;
    }
    // Nhìn ký tự có nghĩa tiếp theo sau khoảng trắng.
    let next = end;
    while (next < len && /\s/.test(paragraph[next])) next++;
    const nextCh = paragraph[next] ?? '';
    const looksLikeSentenceStart =
      isUppercaseLetter(nextCh) || isDigit(nextCh) || nextCh === '"' || nextCh === '“' || nextCh === '(' || nextCh === '[';
    if (!looksLikeSentenceStart) {
      i = end;
      continue;
    }
    const sentence = paragraph.slice(start, end).trim();
    if (sentence) sentences.push(sentence);
    start = next;
    i = next;
  }
  const rest = paragraph.slice(start).trim();
  if (rest) sentences.push(rest);
  return sentences;
}

// ─── Cắt mềm câu quá dài ──────────────────────────────────────────────

/** Câu dài hơn mức này (ký tự) sẽ bị cắt mềm — TTS đọc câu khổng lồ dễ nuốt chữ/đứt hơi. */
export const MAX_SENTENCE_CHARS = 500;

/** Điểm cắt mềm nhắm quanh mức này (ký tự) để các mảnh đều dưới trần mà không vụn. */
const SOFT_CUT_TARGET_CHARS = 300;

/** Cửa sổ tìm điểm cắt quanh điểm nhắm: lùi tối đa 100 / tiến tối đa 60 ký tự. */
const SOFT_CUT_BACKTRACK = 100;
const SOFT_CUT_FORWARD = 60;

/**
 * Cắt mềm MỘT câu quá dài thành các mảnh ≤ MAX_SENTENCE_CHARS:
 * nhắm điểm cắt quanh SOFT_CUT_TARGET_CHARS, ưu tiên ranh giới dấu
 * phẩy (mảnh trước GIỮ dấu phẩy ở cuối) trong cửa sổ
 * [target-100, target+60]; không có dấu phẩy thì lùi về khoảng trắng
 * gần nhất trong cửa sổ; không có cả khoảng trắng (một "từ" khổng lồ)
 * thì cắt cứng tại target để vòng lặp luôn tiến. Lặp trên phần còn
 * lại chừng nào nó vẫn vượt trần. Câu ≤ trần trả về nguyên trạng.
 */
export function softCutLongSentence(sentence: string): string[] {
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_SENTENCE_CHARS) {
    const windowStart = SOFT_CUT_TARGET_CHARS - SOFT_CUT_BACKTRACK;
    const windowEnd = SOFT_CUT_TARGET_CHARS + SOFT_CUT_FORWARD;
    // Ưu tiên 1: dấu phẩy cuối cùng trong cửa sổ (cắt NGAY SAU dấu phẩy).
    let cut = -1;
    const commaIndex = rest.lastIndexOf(', ', windowEnd);
    if (commaIndex >= windowStart) {
      cut = commaIndex + 1; // mảnh trái gồm cả dấu phẩy
    } else {
      // Ưu tiên 2: khoảng trắng cuối cùng trong cửa sổ.
      const spaceIndex = rest.lastIndexOf(' ', windowEnd);
      if (spaceIndex >= windowStart) cut = spaceIndex;
    }
    if (cut <= 0) cut = SOFT_CUT_TARGET_CHARS; // cắt cứng — đảm bảo tiến triển
    const left = rest.slice(0, cut).trim();
    if (left) pieces.push(left);
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

// ─── Hàm chính ────────────────────────────────────────────────────────

/**
 * Tách toàn bộ văn bản thô thành danh sách câu có paragraphIndex.
 * Đoạn = khối chữ ngăn bằng dòng trống; dòng đơn trong đoạn được gộp
 * bằng khoảng trắng (văn bản tải lên hay ngắt dòng giữa câu). Câu rỗng
 * bị bỏ qua. Mỗi câu thô sau đó qua cắt mềm nếu quá dài, rồi sinh
 * displayText (bỏ tag cảm xúc) / speechText (nguyên bản).
 */
export function splitDocumentText(rawText: string): DocumentSentence[] {
  const normalized = (rawText ?? '').replace(/\r\n?/g, '\n');
  const paragraphs = normalized
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 0);

  const result: DocumentSentence[] = [];
  paragraphs.forEach((paragraph, paragraphIndex) => {
    for (const rawSentence of splitParagraphSentences(paragraph)) {
      for (const piece of softCutLongSentence(rawSentence)) {
        const text = piece.trim();
        if (!text) continue;
        const display = stripEmotionTags(text);
        result.push({
          text,
          // Câu chỉ gồm tag cảm xúc (vd "[laughing]") → displayText rỗng;
          // rơi về text gốc để người học không phải gõ một câu trống.
          displayText: display.length > 0 ? display : text,
          speechText: text,
          paragraphIndex,
        });
      }
    }
  });
  return result;
}
