/**
 * TT-02 đợt v1.1 — HỢP ĐỒNG PROMPT tt02-v1.1:
 *
 *  1. PROMPT_VERSION đã tăng thành 'tt02-v1.1' (chẩn đoán lưu
 *     bằng v1 giữ nguyên — không migrate).
 *  2. System prompt chứa luật cứng 10 (mới ở v1.1): chỉ mô tả
 *     biến dạng NHÌN THẤY trong typedSamples; cấm khẳng định
 *     một cơ chế nguyên nhân duy nhất cho cả nhóm khi các
 *     typedSample cho thấy biến dạng khác nhau.
 *  3. Luật 1–9 của v1 giữ nguyên văn (chốt bằng các neo đặc
 *     trưng của từng luật).
 */
import { describe, it, expect } from 'vitest';
import {
  DIAGNOSIS_SYSTEM_PROMPT,
  PROMPT_VERSION,
} from '../../services/typingDiagnosisPrompt';

describe('typing-diagnosis prompt — tt02-v1.1', () => {
  it('PROMPT_VERSION là tt02-v1.1', () => {
    expect(PROMPT_VERSION).toBe('tt02-v1.1');
  });

  it('system prompt chứa luật 10: chỉ mô tả biến dạng nhìn thấy trong typedSamples, cấm khẳng định một cơ chế duy nhất khi các mẫu khác nhau', () => {
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain('10.');
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'Describe ONLY the deformations actually visible',
    );
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain('typedSamples');
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'Never assert one single cause or mechanism for a whole pattern',
    );
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'show different deformations',
    );
  });

  it('luật 1–9 của tt02-v1 giữ nguyên văn (neo đặc trưng từng luật)', () => {
    // Luật 1–2: JSON duy nhất + đúng shape
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'Reply with ONE JSON object only',
    );
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain('"evidenceWords"');
    // Luật 3: 2–3 mẫu, mạnh nhất trước
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain('Return 2 or 3 patterns');
    // Luật 4: taxonomy 8 mã cố định
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'PAST_ED, LONG_MULTISYLLABLE, SILENT_LETTER, DOUBLE_LETTER, IE_EI, SUFFIX_COMPLEX, ABOVE_LEVEL, MIXED_OTHER',
    );
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain('Never invent a new code');
    // Luật 5: bằng chứng chỉ từ hồ sơ
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'must be copied verbatim from the profile',
    );
    // Luật 6: drillWords 5–10
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      '5 to 10 lowercase English words',
    );
    // Luật 7: văn bản hiển thị tiếng Việt + trần ký tự
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain('must be in Vietnamese');
    // Luật 8: chỉ dùng dữ kiện hồ sơ, cefrSuggested không khẳng định cấp
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'Use ONLY the data in the profile',
    );
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain('cefrSuggested: true');
    // Luật 9: không bịa mẫu khi thiếu tín hiệu
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'never pad with a pattern that has no evidence',
    );
  });

  it('ví dụ few-shot của v1 vẫn gắn cuối system prompt', () => {
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain(
      'Example — a small profile and the correct reply format',
    );
    expect(DIAGNOSIS_SYSTEM_PROMPT).toContain('Correct reply:');
  });
});
