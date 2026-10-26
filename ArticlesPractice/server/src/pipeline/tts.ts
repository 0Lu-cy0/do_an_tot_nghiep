// ─── Tổng hợp giọng đọc TTS theo câu (đợt tích hợp TTS, 2026-10-27) ──
//
// Nguồn giọng cho bài tạo từ VĂN BẢN (documentPipeline): mỗi câu
// được tổng hợp MỘT lần rồi cache VĨNH VIỄN trên kho lưu trữ theo
// khoá nội dung (ttsCacheKey) — bài sau chứa câu trùng thì dùng
// lại, không gọi API, không tính trần ngày (tts_usage chỉ đếm câu
// tổng hợp thật, xem services/ttsUsage.ts).
//
// Chuỗi nhà cung cấp (graceful degradation — chốt ở checkpoint):
//   Fish Audio (model ghim s2.1-pro-free) là đường CHÍNH vì đọc
//   được tag cảm xúc ([laughing]…) thành diễn cảm thật; lỗi thì
//   rơi sang Edge TTS (msedge-tts, giọng en-US-AriaNeural, miễn
//   phí không cần key nhưng đọc PHẲNG); Edge cũng hỏng thì thử
//   lại Fish một lần cuối trước khi chịu thua.
//   KHÔNG có key Fish: đi thẳng Edge; Edge hỏng → ném
//   TtsNotConfiguredError để job failed với thông điệp TRUNG
//   THỰC "chưa cấu hình giọng đọc" thay vì lỗi kỹ thuật khó hiểu.

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { mapWithConcurrency } from './concurrency';
import { downloadBuffer, objectExists, uploadBuffer } from './uploader';

/**
 * Model Fish Audio GHIM CỨNG — ⚠️ giá trị này PHẢI đúng
 * 's2.1-pro-free': header model sai/khác khiến Fish ÂM THẦM rơi
 * về model TRẢ PHÍ (tính tiền thật vào tài khoản) thay vì báo lỗi.
 * Đừng "nâng cấp" chuỗi này khi chưa có quyết định riêng.
 */
export const FISH_TTS_MODEL = 's2.1-pro-free';

/** Giọng Edge TTS dự phòng (giọng nữ en-US, khớp mẫu vòng thử nguồn). */
const EDGE_TTS_VOICE = 'en-US-AriaNeural';

/** Timeout một lượt gọi Fish — vòng thử đo ~9,5s/lượt, 60s là trần hào phóng cho câu dài. */
const FISH_TIMEOUT_MS = 60_000;

/** Timeout tổng cho một lượt Edge (kết nối WebSocket + nhận stream). */
const EDGE_TIMEOUT_MS = 45_000;

/**
 * Base URL của Fish API. Env FISH_API_BASE_URL (mặc định
 * 'https://api.fish.audio') — biến này tồn tại chủ yếu để kiểm
 * thử/proxy (vd kiểm chứng local qua shim không cần key thật
 * trong code); bỏ slash cuối để nối '/v1/tts' không thành '//'.
 */
export function fishApiBaseUrl(): string {
  const raw = (process.env.FISH_API_BASE_URL ?? '').trim();
  const base = raw.length > 0 ? raw : 'https://api.fish.audio';
  return base.replace(/\/+$/, '');
}

/** Server đã có key Fish chưa (chỉ kiểm tra hiện diện — KHÔNG bao giờ log giá trị key). */
export function fishApiKeyConfigured(): boolean {
  return (process.env.FISH_API_KEY ?? '').trim().length > 0;
}

/**
 * Số câu TTS tổng hợp song song tối đa. Env TTS_PARALLEL_LIMIT:
 * mặc định 5, kẹp 1..8; giá trị không hợp lệ rơi về mặc định.
 * (Vòng thử: Fish ~9,5s/câu tuần tự → phải song song mới kịp
 * trần 200 câu; 5 luồng ≈ 6–7 phút trường hợp xấu nhất.)
 */
export function ttsParallelLimit(): number {
  const raw = Number(process.env.TTS_PARALLEL_LIMIT);
  if (!Number.isFinite(raw) || raw < 1) return 5;
  return Math.min(Math.floor(raw), 8);
}

/**
 * Lỗi "chưa cấu hình giọng đọc": không có key Fish VÀ đường Edge
 * dự phòng cũng không cứu được. Thông điệp viết cho NGƯỜI DÙNG
 * đọc (runner ghi nguyên vào jobs.error_message) — trung thực về
 * tình trạng máy chủ, kèm lối thoát (tạo bài từ video/âm thanh).
 */
export class TtsNotConfiguredError extends Error {
  constructor() {
    super(
      'Tính năng tạo bài từ văn bản chưa sẵn sàng trên máy chủ (chưa cấu hình giọng đọc). ' +
        'Vui lòng thử lại sau hoặc tạo bài từ video/âm thanh.',
    );
    this.name = 'TtsNotConfiguredError';
  }
}

/** Lỗi tổng hợp TTS (mọi đường đều hỏng / nhà cung cấp trả lỗi) — message kèm ngữ cảnh kỹ thuật. */
export class TtsSynthesisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TtsSynthesisError';
  }
}

/**
 * Tổng hợp MỘT câu bằng Fish Audio. Chưa có key →
 * TtsNotConfiguredError; API trả !ok / buffer rỗng / lỗi mạng →
 * TtsSynthesisError (bên gọi quyết định rơi dự phòng hay không).
 */
export async function synthesizeWithFish(text: string): Promise<Buffer> {
  if (!fishApiKeyConfigured()) throw new TtsNotConfiguredError();
  let response: Response;
  try {
    response = await fetch(`${fishApiBaseUrl()}/v1/tts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.FISH_API_KEY}`,
        'Content-Type': 'application/json',
        // Header model RIÊNG của Fish — xem cảnh báo ở FISH_TTS_MODEL.
        model: FISH_TTS_MODEL,
      },
      body: JSON.stringify({ text, format: 'mp3', reference_id: null }),
      signal: AbortSignal.timeout(FISH_TIMEOUT_MS),
    });
  } catch (err) {
    throw new TtsSynthesisError(
      `Fish Audio không phản hồi: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!response.ok) {
    throw new TtsSynthesisError(`Fish Audio trả lỗi HTTP ${response.status} khi tổng hợp giọng đọc.`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0) {
    throw new TtsSynthesisError('Fish Audio trả về audio rỗng.');
  }
  return buffer;
}

/**
 * Tổng hợp MỘT câu bằng Edge TTS (msedge-tts qua WebSocket của
 * Microsoft — miễn phí, không key, nhưng đọc phẳng không diễn
 * tag cảm xúc). Mọi lỗi đều bọc thành TtsSynthesisError; client
 * luôn được close() trong finally để không rò kết nối WebSocket.
 */
export async function synthesizeWithEdge(text: string): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(EDGE_TTS_VOICE, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text);

    // Thu toàn bộ stream thành Buffer, có timeout tổng: stream
    // treo (mạng/WebSocket đứt giữa chừng) phải thành lỗi để
    // chuỗi dự phòng còn cơ hội, không treo job vô hạn.
    const collect = (async (): Promise<Buffer> => {
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      return Buffer.concat(chunks);
    })();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        audioStream.destroy();
        reject(new Error(`Edge TTS quá ${Math.round(EDGE_TIMEOUT_MS / 1000)} giây không xong`));
      }, EDGE_TIMEOUT_MS);
    });
    const buffer = await Promise.race([collect, timeout]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    if (buffer.length === 0) {
      throw new TtsSynthesisError('Edge TTS trả về audio rỗng.');
    }
    return buffer;
  } catch (err) {
    if (err instanceof TtsSynthesisError) throw err;
    throw new TtsSynthesisError(
      `Edge TTS thất bại: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    try {
      tts.close();
    } catch {
      // Đóng client lỗi không được che lỗi chính — bỏ qua.
    }
  }
}

/** Kết quả tổng hợp một câu: audio + nhà cung cấp ĐÃ THẮNG (để đếm chẩn đoán/quota). */
export interface SynthesizedSpeech {
  buffer: Buffer;
  provider: 'fish' | 'edge';
}

/**
 * Tổng hợp một câu theo CHUỖI DỰ PHÒNG đã chốt (xem đầu file):
 * có key Fish → Fish; Fish lỗi → Edge; Edge lỗi → thử lại Fish
 * một lần; hết đường → TtsSynthesisError. Không key Fish → Edge
 * trước; Edge hỏng → TtsNotConfiguredError (thông điệp trung
 * thực về cấu hình máy chủ). Mỗi lần rơi dự phòng đều
 * console.warn — KHÔNG bao giờ log key.
 */
export async function synthesizeSpeech(text: string): Promise<SynthesizedSpeech> {
  const hasKey = fishApiKeyConfigured();

  if (hasKey) {
    try {
      return { buffer: await synthesizeWithFish(text), provider: 'fish' };
    } catch (err) {
      console.warn(
        `[TTS] Fish Audio thất bại — rơi sang Edge TTS dự phòng:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  try {
    return { buffer: await synthesizeWithEdge(text), provider: 'edge' };
  } catch (edgeErr) {
    console.warn(
      `[TTS] Edge TTS thất bại:`,
      edgeErr instanceof Error ? edgeErr.message : edgeErr,
    );
    if (!hasKey) {
      // Không key Fish + Edge hỏng = máy chủ chưa sẵn sàng cho
      // tính năng này — nói thẳng thay vì phơi lỗi WebSocket.
      throw new TtsNotConfiguredError();
    }
    // Còn một cơ hội cuối: thử lại Fish một lần (lỗi Fish trước
    // đó có thể chỉ là chập chờn mạng/5xx thoáng qua).
    try {
      return { buffer: await synthesizeWithFish(text), provider: 'fish' };
    } catch (fishErr) {
      throw new TtsSynthesisError(
        `Mọi đường tổng hợp giọng đọc đều thất bại. ` +
          `Fish: ${fishErr instanceof Error ? fishErr.message : String(fishErr)}; ` +
          `Edge: ${edgeErr instanceof Error ? edgeErr.message : String(edgeErr)}`,
      );
    }
  }
}

/**
 * Khoá cache TTS của một câu trên kho lưu trữ:
 * `tts-cache/<sha256("fish-audio|<model>|default|<speechText>")>.mp3`.
 * speechText là bản NGUYÊN tag cảm xúc nên câu khác tag → khoá
 * khác (diễn cảm khác nhau, không dùng chung cache được). Voice
 * cố định 'default' trong khoá — đổi giọng mặc định trong tương
 * lai phải đổi nhãn này để không dùng nhầm cache giọng cũ.
 */
export function ttsCacheKey(speechText: string): string {
  const hash = createHash('sha256')
    .update(`fish-audio|${FISH_TTS_MODEL}|default|${speechText}`)
    .digest('hex');
  return `tts-cache/${hash}.mp3`;
}

/** Kết quả bước tổng hợp của cả bài — pipeline dùng để ghi tts_usage + chẩn đoán job. */
export interface SynthesizeSentencesResult {
  /** Đường dẫn MP3 từng câu trong workDir, ĐÚNG thứ tự câu đầu vào. */
  mp3Paths: string[];
  /** Số câu phải tổng hợp THẬT (cache miss) — con số ghi vào tts_usage. */
  synthesized: number;
  /** Số câu dùng lại từ cache. */
  cacheHits: number;
  /** Phân bổ câu tổng hợp thật theo provider thắng, vd { fish: 12, edge: 1 }. */
  providers: Record<string, number>;
}

/**
 * Tổng hợp (hoặc lấy từ cache) MP3 cho MỌI câu của bài, song song
 * có trần ttsParallelLimit(). Mỗi câu:
 *   cache hit (objectExists + tải về được, buffer không rỗng)
 *     → ghi thẳng ra workDir, KHÔNG gọi API, KHÔNG tính quota;
 *   tải cache lỗi → coi như miss, tổng hợp mới;
 *   miss → synthesizeSpeech → ghi file + đẩy lại lên cache
 *     (đẩy cache là best-effort: lỗi chỉ warn, không fail câu).
 * File câu đặt tên tts_000.mp3, tts_001.mp3… trong workDir;
 * onProgress(done, total) được gọi sau mỗi câu xong (kể cả câu
 * hit) để pipeline báo tiến độ giai đoạn 'synthesizing'.
 * Một câu tổng hợp hỏng ở mọi đường → ném lỗi, cả bước hỏng.
 */
export async function synthesizeSentences(
  sentences: { speechText: string }[],
  workDir: string,
  onProgress?: (done: number, total: number) => void | Promise<void>,
): Promise<SynthesizeSentencesResult> {
  let done = 0;
  let synthesized = 0;
  let cacheHits = 0;
  const providers: Record<string, number> = {};

  const mp3Paths = await mapWithConcurrency(sentences, ttsParallelLimit(), async (sentence, i) => {
    const filePath = path.join(workDir, `tts_${String(i).padStart(3, '0')}.mp3`);
    const cacheKey = ttsCacheKey(sentence.speechText);

    let servedFromCache = false;
    if (await objectExists(cacheKey)) {
      try {
        const cached = await downloadBuffer(cacheKey);
        if (cached.length > 0) {
          await fs.promises.writeFile(filePath, cached);
          servedFromCache = true;
        }
      } catch (err) {
        // Cache đọc hỏng → coi như miss (tổng hợp mới), không fail câu.
        console.warn(
          `[TTS] Tải cache câu ${i + 1} thất bại — tổng hợp mới:`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    if (servedFromCache) {
      cacheHits++;
    } else {
      const { buffer, provider } = await synthesizeSpeech(sentence.speechText);
      await fs.promises.writeFile(filePath, buffer);
      synthesized++;
      providers[provider] = (providers[provider] ?? 0) + 1;
      try {
        await uploadBuffer(buffer, cacheKey, 'audio/mpeg');
      } catch (err) {
        // Đẩy cache hỏng chỉ mất lợi ích dùng lại lần sau — không fail câu.
        console.warn(
          `[TTS] Đẩy cache câu ${i + 1} lên kho lưu trữ thất bại — bỏ qua:`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    done++;
    if (onProgress) {
      try {
        await onProgress(done, sentences.length);
      } catch {
        // Báo tiến độ là phụ trợ — lỗi callback không được làm hỏng bước tổng hợp.
      }
    }
    return filePath;
  });

  return { mp3Paths, synthesized, cacheHits, providers };
}
