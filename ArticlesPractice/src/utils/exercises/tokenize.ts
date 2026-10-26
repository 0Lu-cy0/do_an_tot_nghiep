/**
 * Tách câu thành token hiển thị cho bộ sinh bài tập.
 *
 * Token ở đây là "cụm hiển thị" tách theo khoảng trắng — dấu câu giữ
 * dính với từ (vd "home!") để người học dựng lại đúng câu gốc từng
 * chữ, giống cách các app mẫu trình bày chip từ. Khi luật sinh cần
 * xét "từ" thật (độ dài, hoán đổi từ đóng…), dùng coreOf/splitToken
 * để bỏ dấu câu ở hai đầu token.
 */

/** Tách câu thành các token hiển thị theo khoảng trắng. */
export function tokenize(text: string): string[] {
  return text
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

const LEAD_RE = /^[^\p{L}\p{N}]+/u;
const TRAIL_RE = /[^\p{L}\p{N}]+$/u;

/** Lõi chữ/số của token: bỏ dấu câu ở hai đầu, giữ ' và - ở giữa từ. */
export function coreOf(token: string): string {
  return token.replace(LEAD_RE, '').replace(TRAIL_RE, '');
}

export interface TokenParts {
  lead: string;
  core: string;
  trail: string;
}

/** Tách token thành dấu đầu + lõi + dấu cuối để thay lõi rồi ghép lại. */
export function splitToken(token: string): TokenParts {
  const lead = token.match(LEAD_RE)?.[0] ?? '';
  const rest = token.slice(lead.length);
  const trail = rest.match(TRAIL_RE)?.[0] ?? '';
  const core = rest.slice(0, rest.length - trail.length);
  return { lead, core, trail };
}

/** Token có lõi là từ chữ (bắt đầu bằng chữ cái) — phân biệt với số/ký hiệu. */
export function isLetterCore(core: string): boolean {
  return core.length > 0 && /^\p{L}/u.test(core);
}
