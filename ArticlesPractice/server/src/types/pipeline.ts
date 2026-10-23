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
  | 'saving';

/** Tiến độ con trong một giai đoạn đếm được (đoạn tách câu / batch dịch). */
export interface StageSubProgress {
  done: number;
  total: number;
}

// Context truyền qua pipeline
export interface JobContext {
  jobId: string;
  tempDir: string;         // Đường dẫn thư mục temp tuyệt đối
  title: string;
  originalFilePath: string;
  /**
   * Callback báo tiến độ (tuỳ chọn): pipeline gọi khi bước vào một giai
   * đoạn (không kèm `sub`) và khi có tiến độ con trong tách câu/dịch
   * (kèm `sub`). Bên nhận (runner) ghi xuống DB. Pipeline LUÔN bọc các
   * lần gọi trong best-effort — callback ném lỗi không được làm hỏng job.
   */
  onStage?: (stage: StageCode, sub?: StageSubProgress) => Promise<void>;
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

