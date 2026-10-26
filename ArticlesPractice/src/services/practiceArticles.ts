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
