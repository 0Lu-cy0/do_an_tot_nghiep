/**
 * Lớp thẻ kỳ thi/học thuật + băng tần suất cho từ điển — đợt ÁP BẰNG
 * CHỨNG + LỚP THẺ (2026-10-24, theo Pha ĐO nguồn bổ sung
 * Oxford/Cambridge) và đợt NGSL/NAWL (2026-10-28).
 *
 * Thẻ là THẺ THÀNH VIÊN gắn trên từ điển chung (bảng word_tags,
 * migration 024) làm trục lọc khi học — không phải sổ riêng:
 *   - cambridge: từ thuộc list Cambridge PET (B1) ∪ FCE (B2)
 *   - business:  từ thuộc Cambridge Business Preliminary (B1)
 *   - academic:  từ thuộc OPAL (Oxford Academic Word List, spoken ∪ written)
 *   - ielts:     họ từ AWL (Coxhead, 2000) — nền tảng từ vựng IELTS
 *                Academic; CHỈ là thẻ thành viên, không band/không cấp.
 *   - ngsl:      toàn bộ NGSL 1.2 (2.809 từ); ngsl-1..ngsl-5 là 5 băng
 *                theo SFI Rank (băng 1–4 mỗi băng 560 từ, băng 5 có
 *                569 từ ở thứ hạng 2.241–2.809).
 *   - nawl:      NAWL 1.2 (957 từ) — từ vựng học thuật mới.
 * Thẻ TOEIC hoãn (nguồn Drive yếu — user đã duyệt 2026-10-24).
 *
 * File này giữ DANH MỤC thẻ (nay 31 thẻ: 11 thẻ kỳ thi/tần suất +
 * 20 thẻ chủ đề topic:* của đợt Phòng Nối Từ theo chủ đề 2026-10-28 —
 * key + nhãn hiển thị + mô tả) làm nguồn sự thật duy nhất cho API
 * tags, validate nguồn phiên học, endpoint duyệt từ điển và payload
 * thẻ từ; dữ liệu thật nằm ở bảng word_tags (nạp bằng các loader
 * trong dictionary-data/).
 */

import { pool } from '../db';
import type { VocabServiceResult } from './vocab';

export interface WordTagDef {
  key: string;
  label: string;
  description: string;
  /** Nhóm hiển thị tuỳ chọn — 20 thẻ chủ đề mang group 'Chủ đề'; thẻ cũ không đặt (undefined, tương thích ngược payload). */
  group?: string;
}

export const WORD_TAGS: WordTagDef[] = [
  {
    key: 'cambridge',
    label: 'Cambridge',
    description: 'Từ vựng kỳ thi Cambridge PET (B1) và FCE (B2)',
  },
  {
    key: 'business',
    label: 'Thương mại',
    description: 'Từ vựng kỳ thi Cambridge Business Preliminary (B1)',
  },
  {
    key: 'academic',
    label: 'Học thuật',
    description: 'Từ vựng học thuật OPAL (Oxford Academic Word List)',
  },
  {
    key: 'ielts',
    label: 'IELTS',
    description: 'Họ từ học thuật AWL (Coxhead, 2000) — nền tảng từ vựng IELTS Academic',
  },
  {
    key: 'ngsl',
    label: 'NGSL — Từ thông dụng',
    description: 'Toàn bộ danh sách NGSL 1.2 (2.809 từ) — từ vựng phổ thông bao phủ khoảng 92% tiếng Anh thường ngày',
  },
  {
    key: 'ngsl-1',
    label: 'NGSL băng 1',
    description: '560 từ thông dụng nhất của NGSL theo SFI Rank (thứ hạng 1–560)',
  },
  {
    key: 'ngsl-2',
    label: 'NGSL băng 2',
    description: '560 từ thông dụng tiếp theo của NGSL theo SFI Rank (thứ hạng 561–1.120)',
  },
  {
    key: 'ngsl-3',
    label: 'NGSL băng 3',
    description: '560 từ tiếp theo của NGSL theo SFI Rank (thứ hạng 1.121–1.680)',
  },
  {
    key: 'ngsl-4',
    label: 'NGSL băng 4',
    description: '560 từ tiếp theo của NGSL theo SFI Rank (thứ hạng 1.681–2.240)',
  },
  {
    key: 'ngsl-5',
    label: 'NGSL băng 5',
    description: '569 từ còn lại của NGSL theo SFI Rank (thứ hạng 2.241–2.809)',
  },
  {
    key: 'nawl',
    label: 'NAWL — Từ học thuật',
    description: 'Danh sách NAWL 1.2 (957 từ) — từ vựng học thuật mới, bổ sung cho NGSL',
  },
  // ── 20 thẻ chủ đề (đợt Phòng Nối Từ theo chủ đề, 2026-10-28) ──
  // Nhãn + phạm vi theo taxonomy mục 3 của WORDCHAIN-TOPIC-DATA-ROUND.md.
  // Gồm cả topic:science / topic:technology (vẫn vào catalog Học từ dù
  // không mở phòng đơn). Cả 20 thẻ mang group 'Chủ đề'.
  { key: 'topic:family', label: 'Gia đình & người thân', description: 'Từ vựng chủ đề gia đình & người thân', group: 'Chủ đề' },
  { key: 'topic:education', label: 'Trường học & giáo dục', description: 'Từ vựng chủ đề trường học & giáo dục', group: 'Chủ đề' },
  { key: 'topic:work', label: 'Nghề nghiệp & công việc', description: 'Từ vựng chủ đề nghề nghiệp & công việc', group: 'Chủ đề' },
  { key: 'topic:food', label: 'Ẩm thực & đồ uống', description: 'Từ vựng chủ đề ẩm thực & đồ uống', group: 'Chủ đề' },
  { key: 'topic:health', label: 'Sức khoẻ & cơ thể', description: 'Từ vựng chủ đề sức khoẻ & cơ thể', group: 'Chủ đề' },
  { key: 'topic:sports', label: 'Thể thao & vận động', description: 'Từ vựng chủ đề thể thao & vận động', group: 'Chủ đề' },
  { key: 'topic:travel', label: 'Du lịch & giao thông', description: 'Từ vựng chủ đề du lịch & giao thông', group: 'Chủ đề' },
  { key: 'topic:animals', label: 'Động vật', description: 'Từ vựng chủ đề động vật', group: 'Chủ đề' },
  { key: 'topic:plants', label: 'Thực vật', description: 'Từ vựng chủ đề thực vật', group: 'Chủ đề' },
  { key: 'topic:nature', label: 'Thiên nhiên & môi trường', description: 'Từ vựng chủ đề thiên nhiên & môi trường', group: 'Chủ đề' },
  { key: 'topic:weather', label: 'Thời tiết & khí hậu', description: 'Từ vựng chủ đề thời tiết & khí hậu', group: 'Chủ đề' },
  { key: 'topic:home', label: 'Nhà cửa & đồ dùng', description: 'Từ vựng chủ đề nhà cửa & đồ dùng', group: 'Chủ đề' },
  { key: 'topic:clothing', label: 'Quần áo & thời trang', description: 'Từ vựng chủ đề quần áo & thời trang', group: 'Chủ đề' },
  { key: 'topic:money', label: 'Tiền bạc, kinh doanh & mua sắm', description: 'Từ vựng chủ đề tiền bạc, kinh doanh & mua sắm', group: 'Chủ đề' },
  { key: 'topic:technology', label: 'Công nghệ & kỹ thuật', description: 'Từ vựng chủ đề công nghệ & kỹ thuật', group: 'Chủ đề' },
  { key: 'topic:entertainment', label: 'Giải trí, nghệ thuật & truyền thông', description: 'Từ vựng chủ đề giải trí, nghệ thuật & truyền thông', group: 'Chủ đề' },
  { key: 'topic:emotions', label: 'Cảm xúc, tính cách & con người', description: 'Từ vựng chủ đề cảm xúc, tính cách & con người', group: 'Chủ đề' },
  { key: 'topic:science', label: 'Khoa học & học thuật', description: 'Từ vựng chủ đề khoa học & học thuật', group: 'Chủ đề' },
  { key: 'topic:society', label: 'Xã hội, chính trị & luật pháp', description: 'Từ vựng chủ đề xã hội, chính trị & luật pháp', group: 'Chủ đề' },
  { key: 'topic:language', label: 'Ngôn ngữ & giao tiếp', description: 'Từ vựng chủ đề ngôn ngữ & giao tiếp', group: 'Chủ đề' },
];

export const WORD_TAG_KEYS: string[] = WORD_TAGS.map((t) => t.key);

export function isWordTagKey(value: unknown): value is string {
  return typeof value === 'string' && WORD_TAG_KEYS.includes(value);
}

export interface WordTagWithCount extends WordTagDef {
  wordCount: number;
}

/**
 * Danh mục thẻ kèm tổng số từ có thẻ trong từ điển — nguồn DÙNG CHUNG
 * cho GET /api/vocab/tags (getTags) và trường `tags` của endpoint
 * duyệt từ điển (GET /api/wordchain/words/browse), để hai nơi không
 * chép cùng một truy vấn đếm. Luôn trả đủ 31 thẻ (kể cả thẻ chưa có
 * từ nào, wordCount = 0) để FE dựng trục lọc không phải đoán.
 * Lỗi DB ném ra cho caller tự ánh xạ mã lỗi theo endpoint của mình.
 */
export async function getWordTagsWithCounts(): Promise<WordTagWithCount[]> {
  const res = await pool.query(
    `SELECT tag, COUNT(*)::int AS n FROM word_tags GROUP BY tag`
  );
  const counts = new Map<string, number>(
    res.rows.map((r: any) => [r.tag as string, r.n as number])
  );
  return WORD_TAGS.map((t) => ({
    key: t.key,
    label: t.label,
    description: t.description,
    // group chỉ hiện khi thẻ có nhóm (20 thẻ chủ đề) — thẻ cũ không
    // mang trường này trong payload như trước.
    ...(t.group ? { group: t.group } : {}),
    wordCount: counts.get(t.key) ?? 0,
  }));
}

/**
 * GET /api/vocab/tags — danh mục thẻ kèm tổng số từ có thẻ trong từ
 * điển (đọc qua getWordTagsWithCounts dùng chung với endpoint duyệt).
 */
export async function getTags(): Promise<VocabServiceResult> {
  try {
    const tags = await getWordTagsWithCounts();
    return {
      status: 200,
      body: { tags },
    };
  } catch (err) {
    console.error('[Vocab] getTags error:', err);
    return {
      status: 500,
      body: { error: { code: 'INTERNAL_ERROR', message: 'Lỗi máy chủ nội bộ' } },
    };
  }
}
