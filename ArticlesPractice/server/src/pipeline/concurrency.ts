// ─── Chạy song song có giới hạn cho các lần gọi Groq ─────────────────────
//
// Trước đây bước tách câu và bước dịch gọi model TUẦN TỰ từng đoạn/batch
// một — phần lớn thời gian job là chờ mạng. Các đoạn/batch độc lập nhau
// nên chạy song song được, nhưng PHẢI có trần: gói Groq free giới hạn
// 8K token/phút, mở quá nhiều luồng cùng lúc chỉ gây 429 hàng loạt.
// Mặc định 3 luồng, chỉnh qua env GROQ_PARALLEL_LIMIT (kẹp 1..6) — khi
// nâng gói Groq (TPM cao hơn) chỉ cần tăng số này, không sửa code.

const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 6;

/** Số luồng song song tối đa cho các bước gọi Groq. */
export function groqParallelLimit(): number {
  const raw = Number(process.env.GROQ_PARALLEL_LIMIT);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(raw), MAX_LIMIT);
}

/**
 * Map qua `items` với tối đa `limit` promise chạy đồng thời.
 * Kết quả giữ đúng thứ tự của items dù các promise xong không theo thứ tự.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (true) {
      const i = nextIndex++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }

  const workerCount = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
