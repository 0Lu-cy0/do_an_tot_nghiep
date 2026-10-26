// ─── Hàng đợi pipeline tạo bài (chống OOM trên instance nhỏ) ──────────
//
// Bằng chứng live 2026-10-26 (Render Events): instance gói free bị
// oomKilled (giới hạn 512Mi) 21–32 giây sau khi HAI pipeline tạo bài
// chạy ĐỒNG THỜI (4/4 lần tái hiện) — job chết theo tiến trình và DB
// kẹt 'processing' vĩnh viễn. Một pipeline chạy một mình thì khoẻ:
// video YouTube 22 phút hoàn tất toàn trình trong ~2 phút 40 giây.
// → Giới hạn số pipeline chạy đồng thời bằng một semaphore FIFO dùng
// chung cho CẢ HAI mode tạo bài (URL: urlRunner, file: runner). Job
// nộp khi đang bận vẫn được chấp nhận (route trả 202 như cũ) và tự
// chạy khi job trước xong — không bao giờ từ chối vì "bận".
//
// Phạm vi: hàng đợi CHỈ nằm trong tiến trình (đúng bản chất instance
// đơn của gói free). Tiến trình restart thì hàng đợi mất — job đã tạo
// trong DB vẫn 'processing' và được reaper job mồ côi
// (services/jobReaper.ts) dọn sau.
//
// Lớp này khác hẳn pipeline/concurrency.ts: file đó lo song song hoá
// các LỜI GỌI GROQ BÊN TRONG một pipeline (bounded map qua các đoạn),
// còn gate ở đây giữ slot cho TOÀN BỘ một job tạo bài. Chỉ dùng chung
// phong cách đọc/kẹp env với groqParallelLimit().

const DEFAULT_LIMIT = 1;
const MAX_LIMIT = 4;

/**
 * Số pipeline tạo bài được chạy đồng thời tối đa.
 * Env PIPELINE_MAX_CONCURRENT: mặc định 1, kẹp 1..4; giá trị không
 * hợp lệ (không phải số, < 1) rơi về mặc định 1 — mức an toàn đã có
 * bằng chứng trên instance 512Mi.
 */
export function pipelineMaxConcurrent(): number {
  const raw = Number(process.env.PIPELINE_MAX_CONCURRENT);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(raw), MAX_LIMIT);
}

/**
 * Semaphore FIFO: tối đa `limit` tác vụ chạy đồng thời, các tác vụ
 * còn lại xếp hàng theo đúng thứ tự gọi run(). Lỗi của một tác vụ
 * được truyền nguyên ra ngoài cho bên gọi và slot luôn được nhả
 * (finally) — tác vụ chết không bao giờ kẹt hàng đợi phía sau.
 */
export class PipelineGate {
  private running = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  get activeCount(): number {
    return this.running;
  }

  get queuedCount(): number {
    return this.waiters.length;
  }

  get maxConcurrent(): number {
    return this.limit;
  }

  /** true khi một tác vụ gọi run() ngay lúc này sẽ phải xếp hàng chờ. */
  wouldWait(): boolean {
    return this.running >= this.limit;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.running < this.limit) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.running++;
        resolve();
      });
    });
  }

  private release(): void {
    this.running--;
    const next = this.waiters.shift();
    if (next) next();
  }
}

// Singleton dùng chung cho mọi runner trong tiến trình — limit đọc từ
// env một lần ở lần dùng đầu tiên (env không đổi trong lúc chạy).
let sharedGate: PipelineGate | null = null;

export function getSharedPipelineGate(): PipelineGate {
  if (!sharedGate) {
    sharedGate = new PipelineGate(pipelineMaxConcurrent());
  }
  return sharedGate;
}

/**
 * Chạy `fn` qua gate dùng chung. `label` (vd "url job <id>") chỉ để
 * log khi tác vụ phải xếp hàng chờ — giúp truy vết trên server mà
 * không đổi hành vi hay thứ tự stage của job.
 */
export async function runWithPipelineGate<T>(fn: () => Promise<T>, label?: string): Promise<T> {
  const gate = getSharedPipelineGate();
  if (label && gate.wouldWait()) {
    console.log(
      `[PipelineGate] ${label} — đang chờ lượt (đang chạy ${gate.activeCount}/${gate.maxConcurrent}, hàng đợi ${gate.queuedCount})`,
    );
  }
  return gate.run(fn);
}
