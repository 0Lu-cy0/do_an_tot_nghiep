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

// Context truyền qua pipeline
export interface JobContext {
  jobId: string;
  tempDir: string;         // Đường dẫn thư mục temp tuyệt đối
  title: string;
  originalFilePath: string;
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

