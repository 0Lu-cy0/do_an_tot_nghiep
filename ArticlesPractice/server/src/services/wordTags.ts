/**
 * Lớp thẻ kỳ thi/học thuật cho từ điển — đợt ÁP BẰNG CHỨNG + LỚP THẺ
 * (2026-10-24, theo Pha ĐO nguồn bổ sung Oxford/Cambridge).
 *
 * Thẻ là THẺ THÀNH VIÊN gắn trên từ điển chung (bảng word_tags,
 * migration 024) làm trục lọc khi học — không phải sổ riêng:
 *   - cambridge: từ thuộc list Cambridge PET (B1) ∪ FCE (B2)
 *   - business:  từ thuộc Cambridge Business Preliminary (B1)
 *   - academic:  từ thuộc OPAL (Oxford Academic Word List, spoken ∪ written)
 *   - ielts:     họ từ AWL (Coxhead, 2000) — nền tảng từ vựng IELTS
 *                Academic; CHỈ là thẻ thành viên, không band/không cấp.
 * Thẻ TOEIC hoãn (nguồn Drive yếu — user đã duyệt 2026-10-24).
 *
 * File này giữ DANH MỤC thẻ (key + nhãn hiển thị + mô tả) làm nguồn
 * sự thật duy nhất cho API tags, validate nguồn phiên học và payload
 * thẻ từ; dữ liệu thật nằm ở bảng word_tags (nạp bằng
 * dictionary-data/supplementary-sources/scripts/load_word_tags.py).
 */

import { pool } from '../db';
import type { VocabServiceResult } from './vocab';

export interface WordTagDef {
  key: string;
  label: string;
  description: string;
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
];

export const WORD_TAG_KEYS: string[] = WORD_TAGS.map((t) => t.key);

export function isWordTagKey(value: unknown): value is string {
  return typeof value === 'string' && WORD_TAG_KEYS.includes(value);
}

/**
 * GET /api/vocab/tags — danh mục thẻ kèm tổng số từ có thẻ trong từ
 * điển. Luôn trả đủ 4 thẻ (kể cả thẻ chưa có từ nào, wordCount = 0)
 * để FE dựng trục lọc không phải đoán.
 */
export async function getTags(): Promise<VocabServiceResult> {
  try {
    const res = await pool.query(
      `SELECT tag, COUNT(*)::int AS n FROM word_tags GROUP BY tag`
    );
    const counts = new Map<string, number>(
      res.rows.map((r: any) => [r.tag as string, r.n as number])
    );
    return {
      status: 200,
      body: {
        tags: WORD_TAGS.map((t) => ({
          key: t.key,
          label: t.label,
          description: t.description,
          wordCount: counts.get(t.key) ?? 0,
        })),
      },
    };
  } catch (err) {
    console.error('[Vocab] getTags error:', err);
    return {
      status: 500,
      body: { error: { code: 'INTERNAL_ERROR', message: 'Lỗi máy chủ nội bộ' } },
    };
  }
}
