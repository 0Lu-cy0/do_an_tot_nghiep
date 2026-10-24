/**
 * Service chẩn đoán lỗi gõ — phía client cho TT-02 (AI Gia sư lỗi gõ).
 *
 * Hợp đồng đóng băng từ đợt 2 (TT02-CHECKPOINT mục đợt 2):
 *   GET  /api/practice/stats/error-diagnosis — trạng thái tươi,
 *        không sinh mới.
 *   POST /api/practice/stats/error-diagnosis — theo sự kiện bấm
 *        nút; body { force?: boolean }; trả cùng hình dạng, cộng
 *        `cached` khi bản trả về là cache của kỳ hiện tại.
 *
 * Cả hai đều trả { status, gate, diagnosis }:
 * - status 'insufficient': cổng dữ liệu chưa đạt, `gate` là số thật
 *   của cửa sổ có tiến độ cao nhất — FE vẽ tiến độ từ đây.
 * - status 'ready' + diagnosis null: đủ dữ kiện, chưa có bản lưu.
 * - diagnosis: bản chẩn đoán đã validate phía server (số liệu hiển
 *   thị luôn là số server tính — FE không tự suy diễn thêm).
 *
 * Lỗi ném VocabApiError (dùng chung với services/vocab) để panel
 * hiển thị message tiếng Việt từ server.
 */

import { VocabApiError } from './vocab';

// ─── Kiểu dữ liệu theo payload server ───────────────────────

export interface DiagnosisGate {
  attempts: number;
  wrongOccurrences: number;
  distinctWrongWords: number;
  thresholds: {
    attempts: number;
    wrongOccurrences: number;
    distinctWrongWords: number;
  };
  passed: boolean;
}

export interface DiagnosisEvidence {
  word: string;
  /** Tổng lượt chốt-sai của từ trong cửa sổ — số của server. */
  occurrences: number;
  /** Mẫu gõ sai đại diện; null khi không có mẫu nào được ghi. */
  typedSample: string | null;
}

export interface DiagnosisPattern {
  /** Một trong 8 mã taxonomy cố định do server sở hữu. */
  code: string;
  title: string;
  description: string;
  action: string;
  evidence: DiagnosisEvidence[];
  /** Từ luyện của mẫu (đã validate thuộc dataset); < 3 → ẩn nút luyện. */
  drillWords: string[];
}

export interface TypingDiagnosis {
  id: string;
  /** Cửa sổ dữ kiện đã dùng: 7 ngày, hoặc 28 khi 7 ngày chưa đủ. */
  windowDays: number;
  source: 'ai' | 'rules';
  promptVersion: string | null;
  generatedAt: string;
  /** true khi đã có dữ liệu luyện mới đáng kể kể từ lúc sinh. */
  stale: boolean;
  summary: string;
  patterns: DiagnosisPattern[];
}

export interface ErrorDiagnosisState {
  status: 'ready' | 'insufficient';
  gate: DiagnosisGate;
  diagnosis: TypingDiagnosis | null;
  /** Chỉ POST trả: true khi bản chẩn đoán là cache của kỳ hiện tại. */
  cached?: boolean;
}

// ─── Gọi API ────────────────────────────────────────────────

async function diagnosisFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new VocabApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Yêu cầu thất bại (${res.status})`
    );
  }
  return body as T;
}

/** Trạng thái chẩn đoán hiện hành (không kích hoạt sinh mới). */
export async function getErrorDiagnosis(): Promise<ErrorDiagnosisState> {
  return diagnosisFetch<ErrorDiagnosisState>('/api/practice/stats/error-diagnosis');
}

/**
 * Sinh chẩn đoán theo sự kiện bấm nút. `force = true` bỏ qua cache
 * của kỳ hiện tại (nút "Chẩn đoán lại" khi bản cũ bị đánh dấu stale).
 */
export async function requestErrorDiagnosis(force = false): Promise<ErrorDiagnosisState> {
  return diagnosisFetch<ErrorDiagnosisState>('/api/practice/stats/error-diagnosis', {
    method: 'POST',
    body: JSON.stringify({ force }),
  });
}
