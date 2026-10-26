/**
 * Cache LRU trong tiến trình (thuần, không phụ thuộc ngoài).
 *
 * Dựa trên Map: thứ tự chèn = độ cũ — mục được chèn/truy cập gần nhất
 * nằm ở cuối, mục cũ nhất ở đầu. Mỗi mục mang hạn dùng riêng (TTL);
 * get vào mục đã hết hạn = miss + xoá mục. Trần số mục cứng: khi vượt
 * trần, đuổi mục cũ nhất cho tới khi về đúng trần.
 */

interface LruEntry<V> {
  value: V;
  expiresAt: number;
}

export class LruCache<V> {
  private readonly entries = new Map<string, LruEntry<V>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options: { maxEntries: number; ttlMs: number }) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries) || 1);
    this.ttlMs = Math.max(0, options.ttlMs);
  }

  /** Lấy giá trị theo khoá; hết hạn hoặc không có → undefined. Lượt get trúng làm mới thứ tự (mục thành mới nhất). */
  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    // Chèn lại để mục này thành mới nhất.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  /** Ghi giá trị (ghi lại cùng khoá = làm mới thứ tự + hạn dùng); vượt trần thì đuổi mục cũ nhất. */
  set(key: string, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  /** Số mục đang giữ (mục hết hạn chưa từng được chạm tới sẽ bị dọn trước khi đếm). */
  get size(): number {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now >= entry.expiresAt) this.entries.delete(key);
    }
    return this.entries.size;
  }
}
