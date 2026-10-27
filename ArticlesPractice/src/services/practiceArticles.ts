/**
 * practiceArticles — service mỏng cho các endpoint thư viện bài
 * luyện (TT-04 lập file này cho lời gọi next-suggestion; các lời
 * gọi danh sách/chi tiết hiện hữu vẫn nằm inline ở ListPage và
 * PracticePage theo khuôn cũ, không di chuyển trong đợt này).
 */

import type { ArticleDifficultyInfo } from '../types';

export interface NextSuggestion {
  articleId: string;
  title: string;
  difficulty: ArticleDifficultyInfo;
}

/**
 * TT-04 mục 6.2/7.2: tối đa 3 bài "vừa sức" tiếp theo của người
 * dùng. Gợi ý là lớp phụ trợ của thư viện — mọi lỗi (mạng, 4xx/5xx,
 * shape lạ) đều rơi về mảng rỗng để FE ẩn dải gợi ý thay vì chặn
 * cả trang thư viện.
 */
export async function getNextSuggestion(): Promise<NextSuggestion[]> {
  try {
    const res = await fetch('/api/practice/next-suggestion', {
      credentials: 'include',
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    const suggestions = (data as { suggestions?: unknown } | null)?.suggestions;
    return Array.isArray(suggestions) ? (suggestions as NextSuggestion[]) : [];
  } catch {
    return [];
  }
}

export interface LatestOwnArticle {
  id: string;
  title: string;
  /** ISO string ngày tạo (đã chuẩn hoá từ createdAt/created_at). */
  createdAt: string;
  segmentCount: number;
}

/**
 * Da-4 chặng 6: bài MỚI NHẤT của chính người dùng cho khối phụ
 * "Bài bạn vừa tạo" ở trang Tạo bài. Cùng endpoint danh sách mà
 * thư viện dùng (GET /api/practice — server chỉ trả bài của chủ
 * phiên/guests' bài free); KHÔNG có endpoint liệt kê job nên khối
 * này chỉ nói về BÀI đã tạo xong, tuyệt đối không suy trạng thái
 * job. Lớp phụ trợ: mọi lỗi (mạng, chưa đăng nhập, shape lạ, danh
 * sách rỗng) đều rơi về null để trang ẩn khối thay vì báo lỗi.
 * Tên trường chấp cả hai dạng camelCase/snake_case như
 * normalizeArticle ở ListPage.
 */
export async function getLatestOwnArticle(): Promise<LatestOwnArticle | null> {
  try {
    const res = await fetch('/api/practice', { credentials: 'include' });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data)) return null;
    let latest: LatestOwnArticle | null = null;
    for (const raw of data as Array<Record<string, unknown>>) {
      const id = typeof raw.id === 'string' ? raw.id : null;
      const title = typeof raw.title === 'string' ? raw.title : null;
      const createdAt =
        (typeof raw.createdAt === 'string' && raw.createdAt) ||
        (typeof raw.created_at === 'string' && raw.created_at) ||
        '';
      if (!id || !title) continue;
      const segmentRaw = raw.segmentCount ?? raw.segment_count;
      const segmentCount = typeof segmentRaw === 'number' ? segmentRaw : 0;
      if (!latest || createdAt > latest.createdAt) {
        latest = { id, title, createdAt, segmentCount };
      }
    }
    return latest;
  } catch {
    return null;
  }
}
