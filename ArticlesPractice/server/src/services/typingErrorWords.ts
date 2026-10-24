/**
 * TT-02 đợt 1 — hợp đồng ghi `wordErrors` trong POST /attempts
 * (TT02-THIET-KE-TRIEN-KHAI.md mục 2.3).
 *
 * Hàm thuần, không chạm DB: validate + chuẩn hoá + khử trùng danh
 * sách lỗi theo từ mà client trích từ trạng thái chốt của engine
 * gõ. Route attempts là nơi duy nhất gọi — mọi sai lệch đều thành
 * 422 VALIDATION_ERROR cho TOÀN BỘ attempt (không ghi nửa vời),
 * vì attempt là một sự kiện nguyên tử.
 */

export interface AttemptWordErrorEntry {
  /** Dạng bề mặt đã chuẩn hoá (thường hoá + bóc dấu câu ở hai đầu). */
  word: string;
  /** Mẫu input chốt sai đại diện (của dòng có errorPositions lớn nhất); null khi không có mẫu. */
  typedSample: string | null;
  /** Tổng vị trí ký tự lệch (sau khử trùng là tổng qua các dòng trùng khoá). */
  errorPositions: number;
  /** Số lần xuất hiện chốt-sai trong attempt (sau khử trùng là tổng). */
  occurrences: number;
}

export const MAX_WORD_ERRORS_PER_ATTEMPT = 200;

/**
 * Chuẩn hoá một từ lỗi về dạng khoá: trim + lowercase + nháy cong
 * → nháy thẳng + cắt ký tự không phải chữ cái/nháy ở HAI ĐẦU (giữ
 * nháy trong lõi như `don't`) — cùng luật với normalizeLookupToken
 * của endpoint tra từ (wordchain/validation.ts). Trả null khi sau
 * chuẩn hoá không còn ký tự chữ cái nào (không thể là một từ).
 */
export function normalizeErrorWord(raw: string): string | null {
  const lowered = raw.trim().toLowerCase().replace(/[‘’ʼ]/g, "'");
  const core = lowered.replace(/^[^a-z']+/, '').replace(/[^a-z']+$/, '');
  if (!/[a-z]/.test(core)) return null;
  return core;
}

export type ValidateWordErrorsResult =
  | { ok: true; entries: AttemptWordErrorEntry[] }
  | { ok: false; error: string };

/**
 * Validate danh sách wordErrors thô từ body:
 * - Là mảng, tối đa 200 mục.
 * - Mỗi mục: word là chuỗi 1–64 ký tự (sau trim) và chuẩn hoá được
 *   về một khoá có chữ cái; errorPositions là số nguyên 1–200;
 *   occurrences là số nguyên 1–50; typedSample (tuỳ chọn) là chuỗi
 *   tối đa 64 ký tự.
 * - Khử trùng theo khoá đã chuẩn hoá (client đã gom, server gom
 *   lại phòng thủ): cộng dồn errorPositions/occurrences, giữ
 *   typedSample của dòng có errorPositions lớn nhất.
 */
export function validateWordErrors(raw: unknown): ValidateWordErrorsResult {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'wordErrors phải là một mảng' };
  }
  if (raw.length > MAX_WORD_ERRORS_PER_ATTEMPT) {
    return { ok: false, error: `wordErrors tối đa ${MAX_WORD_ERRORS_PER_ATTEMPT} mục cho một lượt luyện` };
  }

  const merged = new Map<string, AttemptWordErrorEntry & { bestErrorPositions: number }>();
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Mỗi mục của wordErrors phải là một đối tượng' };
    }
    const { word, typedSample, errorPositions, occurrences } = item as Record<string, unknown>;

    if (typeof word !== 'string') {
      return { ok: false, error: 'wordErrors.word phải là chuỗi ký tự' };
    }
    const trimmed = word.trim();
    if (trimmed.length === 0) {
      return { ok: false, error: 'wordErrors.word không được để trống' };
    }
    if (trimmed.length > 64) {
      return { ok: false, error: 'wordErrors.word tối đa 64 ký tự' };
    }
    const normalized = normalizeErrorWord(trimmed);
    if (!normalized) {
      return { ok: false, error: 'wordErrors.word không chứa ký tự chữ cái nào' };
    }

    if (
      typeof errorPositions !== 'number'
      || !Number.isInteger(errorPositions)
      || errorPositions < 1
      || errorPositions > 200
    ) {
      return { ok: false, error: 'wordErrors.errorPositions phải là số nguyên từ 1 đến 200' };
    }
    if (
      typeof occurrences !== 'number'
      || !Number.isInteger(occurrences)
      || occurrences < 1
      || occurrences > 50
    ) {
      return { ok: false, error: 'wordErrors.occurrences phải là số nguyên từ 1 đến 50' };
    }

    let sample: string | null = null;
    if (typedSample !== undefined && typedSample !== null) {
      if (typeof typedSample !== 'string' || typedSample.length > 64) {
        return { ok: false, error: 'wordErrors.typedSample phải là chuỗi tối đa 64 ký tự' };
      }
      sample = typedSample.length > 0 ? typedSample : null;
    }

    const existing = merged.get(normalized);
    if (!existing) {
      merged.set(normalized, {
        word: normalized,
        typedSample: sample,
        errorPositions,
        occurrences,
        bestErrorPositions: errorPositions,
      });
    } else {
      existing.errorPositions += errorPositions;
      existing.occurrences += occurrences;
      if (errorPositions > existing.bestErrorPositions) {
        existing.bestErrorPositions = errorPositions;
        existing.typedSample = sample;
      }
    }
  }

  return {
    ok: true,
    entries: [...merged.values()].map((entry) => ({
      word: entry.word,
      typedSample: entry.typedSample,
      errorPositions: entry.errorPositions,
      occurrences: entry.occurrences,
    })),
  };
}
