// ─── Trần TTS theo ngày (đợt tích hợp TTS, 2026-10-27) ──────────────
//
// Nguồn sự thật của trần: bảng tts_usage (migration 038), đếm số
// câu TTS đã TỔNG HỢP THẬT (cache miss) theo (profile, ngày
// Asia/Saigon) — cùng khuôn đếm ngày với TT-03/gói bài tập
// (exercise_ai_usage, migration 031; ngày lấy từ saigonToday).
//
// Hai điểm chạm:
//   - Route POST /upload-document kiểm tra TRƯỚC bằng
//     checkTtsQuota theo TỔNG số câu của văn bản (bảo thủ: câu đã
//     có cache vẫn bị tính ở vòng kiểm này) để chặn 422 sớm, không
//     sinh job đốt quota vô ích.
//   - Pipeline văn bản cộng số câu miss THẬT sau bước tổng hợp
//     bằng addTtsUsage — câu cache hit không bị trừ.

import { pool } from '../db';
import { saigonToday } from './vocabSessions';

const DEFAULT_DAILY_LIMIT = 1000;
const MAX_DAILY_LIMIT = 100000;

/**
 * Trần số câu TTS được tổng hợp thật mỗi ngày cho một người dùng.
 * Env TTS_DAILY_LIMIT: mặc định 1000, kẹp 1..100000; giá trị không
 * hợp lệ (không phải số, < 1) rơi về mặc định.
 */
export function ttsDailyLimit(): number {
  const raw = Number(process.env.TTS_DAILY_LIMIT);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_DAILY_LIMIT;
  return Math.min(Math.floor(raw), MAX_DAILY_LIMIT);
}

/** Số câu TTS đã tổng hợp thật hôm nay (ngày Asia/Saigon) của một hồ sơ; chưa có dòng → 0. */
export async function getTtsUsageToday(profileId: string): Promise<number> {
  const result = await pool.query(
    `SELECT sentences FROM tts_usage WHERE profile_id = $1 AND day = $2::date`,
    [profileId, saigonToday()],
  );
  return Number(result.rows[0]?.sentences ?? 0);
}

/**
 * Cộng dồn số câu vừa tổng hợp thật vào bộ đếm hôm nay (upsert:
 * chưa có dòng thì tạo, có rồi thì cộng). Số câu ≤ 0 là no-op —
 * pipeline chỉ gọi khi có ít nhất một câu miss thật.
 */
export async function addTtsUsage(profileId: string, sentences: number): Promise<void> {
  if (!Number.isFinite(sentences) || sentences <= 0) return;
  await pool.query(
    `INSERT INTO tts_usage (profile_id, day, sentences, updated_at)
     VALUES ($1, $2::date, $3, NOW())
     ON CONFLICT (profile_id, day)
     DO UPDATE SET sentences = tts_usage.sentences + EXCLUDED.sentences, updated_at = NOW()`,
    [profileId, saigonToday(), Math.floor(sentences)],
  );
}

/** Kết quả kiểm tra trần: qua, hoặc bị chặn kèm số đã dùng + trần để route nêu trong thông điệp 422. */
export type TtsQuotaCheck =
  | { ok: true }
  | { ok: false; used: number; limit: number };

/**
 * Kiểm tra một hồ sơ còn đủ trần cho `sentencesNeeded` câu nữa
 * không. Dùng ở route với sentencesNeeded = TỔNG số câu của văn
 * bản (kiểm bảo thủ trước khi sinh job — xem ghi chú đầu file).
 */
export async function checkTtsQuota(
  profileId: string,
  sentencesNeeded: number,
): Promise<TtsQuotaCheck> {
  const limit = ttsDailyLimit();
  const used = await getTtsUsageToday(profileId);
  if (used + Math.max(0, sentencesNeeded) <= limit) return { ok: true };
  return { ok: false, used, limit };
}
