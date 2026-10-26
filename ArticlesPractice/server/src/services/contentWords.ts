/**
 * contentWords — token hoá + lọc TỪ NỘI DUNG của văn bản bài, dùng
 * chung TT-04 (articleDifficulty) và TT-03 (chọn khe quiz) về sau.
 * Thiết kế: TT04-THIET-KE-TRIEN-KHAI.md mục 3.2 (TT-03 mục 3.2 chốt
 * cùng việc tách module này khỏi vocabSessions.ts — đội nào thi
 * công trước thì tách; đợt này là TT-04).
 *
 * Đầu vào là TEXT GỐC của segment (còn nguyên chữ hoa) — KHÔNG dùng
 * chỉ mục segment_words lúc lưu bài: extractWords đã lowercase + bóc
 * dấu câu ngay lúc ghi, mất chữ hoa (hết phân biệt tên riêng) và giữ
 * cả số (mục 1.1 của thiết kế).
 *
 * Hàm trong file này THUẦN (không chạm DB): quyết định "từ này thuộc
 * rổ nào" cần resolve về dataset và nằm ở articleDifficulty.ts.
 */

import { normalizeLookupToken } from '../routes/wordchain/validation';

/**
 * Từ chức năng bị loại khỏi tập từ nội dung: chúng CÓ mặt trong
 * word_definitions nên nếu không loại, mọi thống kê theo từ đều bị
 * mạo từ/đại từ/giới từ/trợ động từ ("the, it, to, is, and...")
 * chiếm mẫu số — vô giá trị để suy độ khó (phát hiện gốc: gói phiên
 * học TT-01 toàn từ chức năng khi chỉ sắp theo tần suất, smoke live
 * đợt 2 của TT-01). Tập này chuyển nguyên vẹn từ vocabSessions.ts
 * (ARTICLE_STOPWORDS) sang đây để TT-03 dùng chung một danh sách.
 */
export const ARTICLE_STOPWORDS = new Set<string>([
  // Mạo từ
  'a', 'an', 'the',
  // Đại từ nhân xưng / sở hữu / phản thân + chỉ định / nghi vấn
  'i', 'you', 'he', 'she', 'it', 'we', 'they',
  'me', 'him', 'her', 'us', 'them',
  'my', 'your', 'his', 'its', 'our', 'their',
  'myself', 'himself', 'herself', 'itself',
  'this', 'that', 'these', 'those',
  'who', 'which', 'what',
  // Giới từ phổ biến
  'in', 'on', 'at', 'to', 'from', 'by', 'for', 'with', 'of',
  'into', 'over', 'under', 'after', 'before', 'between',
  'through', 'during', 'about', 'off', 'up', 'down', 'out',
  // Liên từ
  'and', 'or', 'but', 'so', 'if', 'as', 'because', 'when', 'while',
  // be / have / do + trợ động từ khuyết thiếu
  'be', 'am', 'is', 'are', 'was', 'were', 'been', 'being',
  'have', 'has', 'had',
  'do', 'does', 'did',
  'will', 'would', 'shall', 'should', 'can', 'could',
  'may', 'might', 'must',
  // Từ nối/phủ định tối cơ bản khác
  'not', 'just', 'there', 'here', 'where', 'why', 'how',
]);

/** Một dạng bề mặt từ nội dung PHÂN BIỆT (chưa resolve về headword). */
export interface ContentSurface {
  /** Dạng thường hoá: lõi chữ cái, thường hoá — khoá phân biệt. */
  surface: string;
  /** Ứng viên tra từ điển theo đúng luật normalizeLookupToken. */
  candidates: string[];
  /** Số lượt xuất hiện trong toàn bài. */
  occurrences: number;
}

export interface ContentAnalysis {
  /** Tổng token theo khoảng trắng của MỌI segment (kể cả từ chức
   *  năng/số/dấu câu) — tử số của tốc độ nói (WPM). */
  totalTokens: number;
  /** Số lượt token bị loại theo diện TÊN RIÊNG (heuristic 3.2.3). */
  properNounCount: number;
  /** Các dạng bề mặt từ nội dung phân biệt, theo thứ tự xuất hiện. */
  surfaces: ContentSurface[];
}

/** Lõi chữ cái: bóc mọi ký tự không phải chữ cái ở hai đầu, giữ dấu
 *  nháy/gạch nối NẰM TRONG (don't, well-known, o'clock). */
function tokenCore(raw: string): string {
  return raw.replace(/^[^A-Za-z]+/, '').replace(/[^A-Za-z]+$/, '');
}

/**
 * Phân tích danh sách text segment thành tập từ nội dung phân biệt.
 *
 * Luật lọc (thiết kế 3.2, theo thứ tự):
 *  1. Token chứa chữ số → loại (không phải từ nội dung).
 *  2. Lõi rỗng (toàn dấu câu) hoặc dài < 2 sau thường hoá → loại.
 *  3. Thuộc ARTICLE_STOPWORDS → từ chức năng, loại.
 *  4. Tên riêng (heuristic): token viết hoa chữ đầu GIỮA câu (không
 *     ở đầu segment, không ngay sau dấu kết thúc câu) được kết luận
 *     là tên riêng theo đúng mục 3.2.3. Token viết hoa ở ĐẦU câu thì
 *     không kết luận được bằng vị trí (mọi từ mở câu đều viết hoa),
 *     nhưng ca kiểm chứng khoá ở mục 8.2 của thiết kế chốt hành vi
 *     chấp nhận: VẪN LOẠI diện tên riêng — thà mất một từ nội dung
 *     mở câu còn hơn đếm tên người/địa danh vào "từ ngoài dataset"
 *     làm bài bị phạt oan (bài phỏng vấn nhiều tên riêng ở đầu câu).
 *     Cả hai diện đều bị loại khỏi mọi mẫu số và đếm vào
 *     properNounCount để truy vết (giới hạn R2 của thiết kế).
 */
export function analyzeContentWords(texts: string[]): ContentAnalysis {
  let totalTokens = 0;
  let properNounCount = 0;
  const bySurface = new Map<string, ContentSurface>();

  for (const text of texts) {
    const rawTokens = String(text ?? '').split(/\s+/).filter(Boolean);
    totalTokens += rawTokens.length;

    for (const raw of rawTokens) {
      const core = tokenCore(raw);

      if (/\d/.test(raw)) continue;
      if (core.length === 0) continue;
      const surface = core.toLowerCase();
      if (surface.length < 2) continue;
      if (ARTICLE_STOPWORDS.has(surface)) continue;

      // Heuristic tên riêng (luật 4 ở trên): token viết hoa chữ đầu
      // bị loại diện tên riêng ở MỌI vị trí — giữa câu theo kết luận
      // vị trí của 3.2.3, đầu câu theo hành vi chấp nhận khoá ở 8.2.
      if (/^[A-Z]/.test(core)) {
        properNounCount += 1;
        continue;
      }

      const existing = bySurface.get(surface);
      if (existing) {
        existing.occurrences += 1;
      } else {
        const norm = normalizeLookupToken(raw);
        bySurface.set(surface, {
          surface,
          candidates: norm.ok ? norm.candidates : [],
          occurrences: 1,
        });
      }
    }
  }

  return { totalTokens, properNounCount, surfaces: [...bySurface.values()] };
}
