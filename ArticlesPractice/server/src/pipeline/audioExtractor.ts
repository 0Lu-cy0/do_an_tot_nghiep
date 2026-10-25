import ffmpeg from 'fluent-ffmpeg';
import path from 'path';

/**
 * Extract audio từ video/audio file đầu vào.
 * Output: 16kHz mono PCM WAV — đúng format Groq Whisper yêu cầu.
 */
export function extractAudio(
  inputPath: string,
  outputPath: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .noVideo()
      .audioChannels(1)          // mono
      .audioFrequency(16000)     // 16kHz
      .audioCodec('pcm_s16le')   // PCM WAV
      .format('wav')
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err) => reject(new Error(`FFmpeg extractAudio: ${err.message}`)))
      .run();
  });
}

/**
 * Compress audio to MP3 for API upload.
 * Groq Whisper accepts mp3 and has a 25MB limit — MP3 is ~10x smaller than PCM WAV.
 * Output: 16kHz mono MP3 at 64kbps (good enough for speech, very small).
 */
export function compressAudio(
  inputPath: string,
  outputPath: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .noVideo()
      .audioChannels(1)          // mono
      .audioFrequency(16000)     // 16kHz — Whisper standard
      .audioCodec('libmp3lame')  // MP3
      .audioBitrate('64k')       // 64kbps — enough for speech recognition
      .format('mp3')
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err) => reject(new Error(`FFmpeg compressAudio: ${err.message}`)))
      .run();
  });
}

/**
 * Trích xuất WAV + nén MP3 trong MỘT lượt ffmpeg (hai output, giải mã
 * nguồn một lần duy nhất) — thay cho hai lượt extractAudio/compressAudio
 * riêng lẻ phải giải mã lại toàn bộ file ở lượt thứ hai. Thông số hai
 * output giữ đúng như hai hàm gốc: WAV 16kHz mono PCM (để lưu trữ/phát)
 * và MP3 16kHz mono 64kbps (để gửi Whisper).
 */
export function extractAndCompressAudio(
  inputPath: string,
  wavOutputPath: string,
  mp3OutputPath: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .output(wavOutputPath)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioCodec('pcm_s16le')
      .format('wav')
      .output(mp3OutputPath)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioCodec('libmp3lame')
      .audioBitrate('64k')
      .format('mp3')
      .on('end', () => resolve())
      .on('error', (err) => reject(new Error(`FFmpeg extractAndCompressAudio: ${err.message}`)))
      .run();
  });
}

/**
 * Split audio into chunks of specified duration (seconds).
 * Returns array of chunk file paths.
 */
export async function splitAudio(
  inputPath: string,
  outputDir: string,
  chunkDurationSec: number = 600, // 10 minutes default
): Promise<string[]> {
  // Get total duration first
  const duration = await getAudioDuration(inputPath);
  const chunks: string[] = [];
  const numChunks = Math.ceil(duration / chunkDurationSec);

  for (let i = 0; i < numChunks; i++) {
    const startTime = i * chunkDurationSec;
    const chunkPath = path.join(outputDir, `chunk_${String(i).padStart(3, '0')}.mp3`);

    await new Promise<void>((resolve, reject) => {
      ffmpeg(inputPath)
        .setStartTime(startTime)
        .setDuration(chunkDurationSec)
        .audioChannels(1)
        .audioFrequency(16000)
        .audioCodec('libmp3lame')
        .audioBitrate('64k')
        .format('mp3')
        .output(chunkPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(new Error(`FFmpeg splitAudio chunk ${i}: ${err.message}`)))
        .run();
    });

    chunks.push(chunkPath);
    console.log(`[AudioExtractor] Split chunk ${i + 1}/${numChunks}: ${chunkPath}`);
  }

  return chunks;
}

/**
 * Cắt một lát audio ngắn tại mốc bắt đầu cho trước (MP3 16kHz mono
 * 64kbps — cùng thông số chunk gửi Whisper). Dùng cho cổng chặn ngôn
 * ngữ: chỉ cần ~60 giây đầu có lời để Whisper tự nhận diện ngôn ngữ,
 * không phải gửi cả file.
 */
export function cutAudioSlice(
  inputPath: string,
  outputPath: string,
  startSeconds: number,
  durationSeconds: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .setStartTime(startSeconds)
      .setDuration(durationSeconds)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioCodec('libmp3lame')
      .audioBitrate('64k')
      .format('mp3')
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err) => reject(new Error(`FFmpeg cutAudioSlice: ${err.message}`)))
      .run();
  });
}

/**
 * Get audio duration in seconds using ffprobe.
 */
export function getAudioDuration(inputPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, metadata) => {
      if (err) return reject(new Error(`FFprobe error: ${err.message}`));
      const duration = metadata.format.duration || 0;
      resolve(duration);
    });
  });
}

/**
 * Cắt clip audio theo startTime / endTime.
 * Dùng cho từng segment sau khi transcribe.
 */
export function cutClip(
  inputPath: string,
  outputPath: string,
  startTime: number,
  endTime: number,
): Promise<void> {
  const duration = endTime - startTime;
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .setStartTime(startTime)
      .setDuration(duration)
      .audioChannels(1)
      .audioFrequency(16000)
      .audioCodec('pcm_s16le')
      .format('wav')
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err) =>
        reject(new Error(`FFmpeg cutClip [${startTime}-${endTime}]: ${err.message}`)),
      )
      .run();
  });
}
