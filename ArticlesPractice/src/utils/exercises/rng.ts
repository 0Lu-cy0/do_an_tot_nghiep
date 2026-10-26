/**
 * Nguồn ngẫu nhiên tiêm được cho bộ sinh bài tập (gói bài tập nhẹ,
 * 2026-10-26). Generator KHÔNG tự gọi Math.random — mọi ngẫu nhiên
 * đi qua `Rng` để test chạy tất định bằng seed (mulberry32) và bản
 * thật dùng Math.random do component truyền vào.
 */

/** Hàm sinh số ngẫu nhiên trong [0, 1). */
export type Rng = () => number;

/** PRNG nhỏ, tất định theo seed — dùng cho test và phiên tái lập được. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Số nguyên trong [0, maxExclusive). */
export function randomInt(rng: Rng, maxExclusive: number): number {
  if (maxExclusive <= 0) return 0;
  return Math.floor(rng() * maxExclusive);
}

/** Fisher–Yates trên bản sao — không sửa mảng gốc. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}
