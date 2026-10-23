import { describe, it, expect } from 'vitest';

import { mapWithConcurrency } from '../../pipeline/concurrency';

describe('concurrency — mapWithConcurrency', () => {
  it('giữ đúng thứ tự kết quả dù các promise hoàn thành không theo thứ tự', async () => {
    const items = [0, 1, 2, 3, 4, 5];
    // Item đầu chờ lâu nhất → hoàn thành cuối cùng; kết quả vẫn phải đúng thứ tự.
    const out = await mapWithConcurrency(items, 3, async (n) => {
      await new Promise((resolve) => setTimeout(resolve, (items.length - n) * 10));
      return n * 10;
    });
    expect(out).toEqual([0, 10, 20, 30, 40, 50]);
  });

  it('không bao giờ vượt quá giới hạn promise chạy đồng thời', async () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    let inFlight = 0;
    let maxInFlight = 0;
    const out = await mapWithConcurrency(items, 3, async (n) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight--;
      return n;
    });
    expect(out).toEqual(items);
    expect(maxInFlight).toBeLessThanOrEqual(3);
    // Với 10 item và mỗi item chờ 15ms, 3 worker phải thực sự chạy song song.
    expect(maxInFlight).toBe(3);
  });

  it('mảng rỗng trả về mảng rỗng', async () => {
    const out = await mapWithConcurrency([], 3, async (n: number) => n);
    expect(out).toEqual([]);
  });
});
