/**
 * Service vocab — phía client cho TT-01/TT-05 (Đợt 1):
 * - recordLookup: ghi vết một lượt tra THÀNH CÔNG vào hàng đợi ôn
 *   (POST /api/vocab/lookups). Fire-and-forget: nuốt mọi lỗi — ghi
 *   vết là việc nền, không bao giờ được làm phiền luồng tra từ.
 * - setWordSaved: đặt/bỏ Lưu từ (POST /api/vocab/words/:word/favorite)
 *   cho nút Lưu trong popup tra từ; trả trạng thái saved SAU khi ghi
 *   từ chính response của endpoint, hoặc null khi ghi thất bại để
 *   UI giữ nguyên trạng thái cũ.
 *
 * Mọi endpoint /api/vocab bắt buộc xác thực tài khoản (cookie JWT)
 * nên luôn kèm credentials: 'include' như các service khác.
 */

export interface LookupContext {
  articleId?: string | null;
  segmentIndex?: number | null;
  sentence?: string | null;
}

export async function recordLookup(word: string, context?: LookupContext): Promise<void> {
  try {
    await fetch('/api/vocab/lookups', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word,
        articleId: context?.articleId ?? null,
        segmentIndex: context?.segmentIndex ?? null,
        sentence: context?.sentence ?? null,
      }),
    });
  } catch {
    // Nuốt lỗi có chủ đích: mất một vết tra không được phép ảnh hưởng
    // tới trải nghiệm tra từ đang diễn ra.
  }
}

export async function setWordSaved(word: string, saved: boolean): Promise<boolean | null> {
  try {
    const res = await fetch(
      `/api/vocab/words/${encodeURIComponent(word)}/favorite`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ saved }),
      },
    );
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && typeof (body as { saved?: unknown }).saved === 'boolean') {
      return (body as { saved: boolean }).saved;
    }
    return null;
  } catch {
    return null;
  }
}
