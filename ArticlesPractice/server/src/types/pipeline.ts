// Types cho pipeline — khớp với schema frontend React app

export interface PracticeData {
  id: string;
  title: string;
  audioUrl: string;        // URL full audio trên MinIO
  segments: Segment[];
}

export interface Segment {
  id: string;
  startTime: number;       // seconds (float)
  endTime: number;         // seconds (float)
  text: string;            // Transcript tiếng Anh
  translation: string;     // Bản dịch tiếng Việt
  audioClipUrl?: string;   // URL clip từng câu trên MinIO (tùy chọn cho bài viết cũ)
}

// Groq Whisper verbose_json segment response
export interface GroqSegment {
  id: number;
  seek: number;
  start: number;
  end: number;
  text: string;
  tokens: number[];
  temperature: number;
  avg_logprob: number;
  compression_ratio: number;
  no_speech_prob: number;
}

/**
 * Mã giai đoạn xử lý của một job tạo bài — pipeline báo qua
 * JobContext.onStage, runner ghi vào jobs.stage (migration 017) và
 * GET /api/practice/job/:jobId trả về để FE hiển thị tiến độ.
 * Thứ tự trong một mode chạy: URL có đủ 7 giai đoạn; mode file bỏ
 * 'downloading' (file đã nằm sẵn trên server), còn 6.
 */
export type StageCode =
  | 'downloading'
  | 'extracting'
  | 'uploading'
  | 'transcribing'
  | 'splitting'
  | 'translating'
  | 'saving'
  // Đợt tích hợp TTS (2026-10-27): hai giai đoạn riêng của pipeline
  // văn bản (documentPipeline) — 'reading' đọc + trích chữ từ tệp tài
  // liệu, 'synthesizing' tổng hợp giọng đọc TTS theo câu. Mode media
  // không dùng hai mã này.
  | 'reading'
  | 'synthesizing';

/** Tiến độ con trong một giai đoạn đếm được (đoạn tách câu / batch dịch). */
export interface StageSubProgress {
  done: number;
  total: number;
}

/**
 * Chẩn đoán theo job (migration 029 — đợt khoá tách câu + cổng phủ
 * cứng 2026-10-26): các số đo của riêng lượt chạy này, ghi best-effort
 * vào jobs.diagnostics để hồi cứu dao động về sau (trước đợt này jobs
 * không lưu bản chép/độ phủ/model nên điều tra phải suy từ segments).
 * Mọi trường đều tuỳ chọn — job chết sớm thì chỉ có phần đã kịp đo.
 */
export interface JobDiagnostics {
  /** Số từ bản chép (token nguồn của bước tách câu: Whisper words, thiếu thì tokenize fullText). */
  transcriptWords?: number;
  /** Tổng số từ của các câu đầu ra bước tách câu. */
  outputWords?: number;
  /** Số câu đầu ra bước tách câu. */
  outputSentences?: number;
  /** Độ phủ toàn bài % (outputWords / transcriptWords × 100, 1 chữ số lẻ). */
  coveragePct?: number;
  /** Provider LLM theo cấu hình env tại lúc tách câu ('groq' | 'gemini'). */
  splitProvider?: string;
  /** Model LLM theo cấu hình env tại lúc tách câu. */
  splitModel?: string;
  /**
   * Route thực served ở lời gọi tách câu cuối: 'gemini' | 'groq' |
   * 'groq-failover' (Gemini dính 429, Groq dự phòng served) — xem
   * lastChatRouteInfo trong pipeline/llm.ts.
   */
  splitRoute?: string;
  /** Giai đoạn pipeline đang chạy khi job failed (chỉ có ở job failed). */
  failedStage?: StageCode;
  /**
   * Provider TTS thắng ở bước tổng hợp giọng (chỉ job văn bản):
   * 'fish' | 'edge' | 'fish+edge' khi hai chặng cùng thắng ở các câu
   * khác nhau trong cùng một bài.
   */
  ttsProvider?: string;
  /** Số câu TTS phải tổng hợp THẬT (cache miss) — khớp số câu ghi vào tts_usage. */
  ttsSynthesized?: number;
  /** Số câu TTS lấy từ cache trên kho lưu trữ (không gọi API, không tính quota). */
  ttsCacheHits?: number;
}

// Context truyền qua pipeline
export interface JobContext {
  jobId: string;
  tempDir: string;         // Đường dẫn thư mục temp tuyệt đối
  title: string;
  originalFilePath: string;
  /**
   * Hồ sơ sở hữu job (tuỳ chọn): CHỈ documentRunner đặt — pipeline
   * văn bản cần biết chủ bài để ghi số câu TTS đã tổng hợp thật vào
   * trần ngày (bảng tts_usage, migration 038). Pipeline media không
   * cần trường này (quota của nó nằm ở tầng khác).
   */
  profileId?: string;
  /**
   * Callback báo tiến độ (tuỳ chọn): pipeline gọi khi bước vào một giai
   * đoạn (không kèm `sub`) và khi có tiến độ con trong tách câu/dịch
   * (kèm `sub`). Bên nhận (runner) ghi xuống DB. Pipeline LUÔN bọc các
   * lần gọi trong best-effort — callback ném lỗi không được làm hỏng job.
   */
  onStage?: (stage: StageCode, sub?: StageSubProgress) => Promise<void>;
  /**
   * Callback ghi chẩn đoán (tuỳ chọn, đợt 2026-10-26): pipeline gọi
   * dạng PATCH (gộp vào chẩn đoán đã ghi) sau các mốc đo được và khi
   * job sắp failed. Bên nhận (runner) ghi xuống jobs.diagnostics.
   * Pipeline LUÔN bọc best-effort — ghi chẩn đoán không bao giờ được
   * làm hỏng job.
   */
  onDiagnostics?: (patch: Partial<JobDiagnostics>) => Promise<void>;
}

export interface WhisperWord {
  word: string;
  start: number;
  end: number;
}

export interface TranscribeResult {
  text: string;
  words: WhisperWord[];
}

