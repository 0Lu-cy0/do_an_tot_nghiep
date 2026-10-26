import { describe, it, expect, afterEach } from 'vitest';

import {
  normalizeMimeType,
  isAllowedUploadMime,
  uploadMaxDurationSec,
  evaluateMediaGate,
} from '../../pipeline/uploadGate';

// ─── normalizeMimeType / isAllowedUploadMime (A1) ─────────────────────

describe('uploadGate — chuẩn hoá + allowlist MIME', () => {
  it('normalize: bỏ tham số codecs của MediaRecorder', () => {
    expect(normalizeMimeType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeMimeType('audio/ogg; codecs="vorbis"')).toBe('audio/ogg');
  });

  it('normalize: trim + lowercase + MIME rỗng', () => {
    expect(normalizeMimeType('  Audio/MP4 ')).toBe('audio/mp4');
    expect(normalizeMimeType('')).toBe('');
  });

  it('chấp nhận 5 MIME bổ sung của A1', () => {
    for (const mime of ['video/x-matroska', 'audio/webm', 'audio/opus', 'audio/flac', 'audio/x-flac']) {
      expect(isAllowedUploadMime(mime), mime).toBe(true);
    }
  });

  it('chấp nhận MIME kèm tham số codecs + viết hoa (sau chuẩn hoá)', () => {
    expect(isAllowedUploadMime('audio/webm;codecs=opus')).toBe(true);
    expect(isAllowedUploadMime('VIDEO/X-MATROSKA')).toBe(true);
  });

  it('giữ nguyên 9 MIME cũ', () => {
    for (const mime of [
      'video/mp4', 'video/webm', 'video/quicktime',
      'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4',
      'audio/x-m4a', 'audio/aac',
    ]) {
      expect(isAllowedUploadMime(mime), mime).toBe(true);
    }
  });

  it('từ chối định dạng ngoài danh sách', () => {
    for (const mime of ['text/plain', 'application/pdf', 'video/x-msvideo', 'image/png', '']) {
      expect(isAllowedUploadMime(mime), mime).toBe(false);
    }
  });
});

// ─── uploadMaxDurationSec (A2 — env trần thời lượng) ──────────────────

describe('uploadGate — uploadMaxDurationSec', () => {
  const ORIGINAL = process.env.UPLOAD_MAX_DURATION_SEC;

  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.UPLOAD_MAX_DURATION_SEC;
    else process.env.UPLOAD_MAX_DURATION_SEC = ORIGINAL;
  });

  it('mặc định 5400 (90 phút) khi không đặt env', () => {
    delete process.env.UPLOAD_MAX_DURATION_SEC;
    expect(uploadMaxDurationSec()).toBe(5400);
  });

  it('đọc giá trị hợp lệ từ env', () => {
    process.env.UPLOAD_MAX_DURATION_SEC = '1800';
    expect(uploadMaxDurationSec()).toBe(1800);
  });

  it('env không phải số / quá nhỏ → mặc định', () => {
    process.env.UPLOAD_MAX_DURATION_SEC = 'abc';
    expect(uploadMaxDurationSec()).toBe(5400);
    process.env.UPLOAD_MAX_DURATION_SEC = '30';
    expect(uploadMaxDurationSec()).toBe(5400);
    process.env.UPLOAD_MAX_DURATION_SEC = '-5';
    expect(uploadMaxDurationSec()).toBe(5400);
  });

  it('kẹp trần trên 86400 (24 giờ)', () => {
    process.env.UPLOAD_MAX_DURATION_SEC = '99999999';
    expect(uploadMaxDurationSec()).toBe(86400);
  });
});

// ─── evaluateMediaGate (A2 — quyết định cổng) ─────────────────────────

describe('uploadGate — evaluateMediaGate', () => {
  const MAX = 5400;

  it('probe null (ffprobe lỗi) → INVALID_MEDIA_FILE', () => {
    const d = evaluateMediaGate(null, MAX);
    expect(d.accepted).toBe(false);
    if (!d.accepted) {
      expect(d.code).toBe('INVALID_MEDIA_FILE');
      expect(d.message).toContain('không đọc được hoặc đã hỏng');
    }
  });

  it('không có stream audio → NO_AUDIO_STREAM', () => {
    const d = evaluateMediaGate({ durationSeconds: 120, hasAudioStream: false }, MAX);
    expect(d.accepted).toBe(false);
    if (!d.accepted) {
      expect(d.code).toBe('NO_AUDIO_STREAM');
      expect(d.message).toContain('không có âm thanh');
    }
  });

  it('có audio nhưng không xác định được thời lượng → INVALID_MEDIA_FILE', () => {
    for (const durationSeconds of [null, 0, -3, Number.NaN]) {
      const d = evaluateMediaGate({ durationSeconds, hasAudioStream: true }, MAX);
      expect(d.accepted, String(durationSeconds)).toBe(false);
      if (!d.accepted) expect(d.code).toBe('INVALID_MEDIA_FILE');
    }
  });

  it('thời lượng vượt trần → MEDIA_TOO_LONG, thông điệp nêu rõ số phút của file và trần', () => {
    const d = evaluateMediaGate({ durationSeconds: 91 * 60, hasAudioStream: true }, MAX);
    expect(d.accepted).toBe(false);
    if (!d.accepted) {
      expect(d.code).toBe('MEDIA_TOO_LONG');
      expect(d.message).toContain('91 phút');
      expect(d.message).toContain('90 phút');
    }
  });

  it('thời lượng ĐÚNG BẰNG trần → cho qua (chỉ vượt mới chặn)', () => {
    const d = evaluateMediaGate({ durationSeconds: MAX, hasAudioStream: true }, MAX);
    expect(d.accepted).toBe(true);
    if (d.accepted) expect(d.durationSeconds).toBe(MAX);
  });

  it('file hợp lệ dưới trần → cho qua kèm thời lượng', () => {
    const d = evaluateMediaGate({ durationSeconds: 89 * 60, hasAudioStream: true }, MAX);
    expect(d.accepted).toBe(true);
    if (d.accepted) expect(d.durationSeconds).toBe(89 * 60);
  });

  it('tôn trọng trần tuỳ chỉnh qua tham số (không khoá cứng 5400)', () => {
    const d = evaluateMediaGate({ durationSeconds: 3600, hasAudioStream: true }, 1800);
    expect(d.accepted).toBe(false);
    if (!d.accepted) {
      expect(d.code).toBe('MEDIA_TOO_LONG');
      expect(d.message).toContain('giới hạn 30 phút');
    }
  });
});
