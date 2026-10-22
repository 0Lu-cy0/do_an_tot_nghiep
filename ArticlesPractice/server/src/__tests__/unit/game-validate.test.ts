import { describe, it, expect } from 'vitest';
import {
  validateDisplayName,
  validateAvatar,
  validateWord,
  validateRoomCode,
  validateMode,
  validateParticipants,
  sanitizeWord,
  generateRoomCode,
} from '../../routes/wordchain/validation';

describe('Validation Utilities', () => {
  describe('validateDisplayName', () => {
    it('should pass on valid name', () => {
      expect(validateDisplayName('Alice').valid).toBe(true);
    });

    it('should fail on too short name', () => {
      const res = validateDisplayName('A');
      expect(res.valid).toBe(false);
      expect(res.error).toContain('ít nhất 2 ký tự');
    });

    it('should fail on too long name', () => {
      const res = validateDisplayName('AliceVeryLongNameGreater20Characters');
      expect(res.valid).toBe(false);
      expect(res.error).toContain('tối đa 20 ký tự');
    });
  });

  describe('validateAvatar', () => {
    it('should pass on whitelist emoji', () => {
      expect(validateAvatar('😀').valid).toBe(true);
      expect(validateAvatar('🐼').valid).toBe(true);
      // '👤' is the system default avatar (guest auto-registration +
      // account profile creation) — regression guard for the 422 cascade.
      expect(validateAvatar('👤').valid).toBe(true);
    });

    it('should fail on non-whitelist emoji', () => {
      expect(validateAvatar('🚀').valid).toBe(false);
      expect(validateAvatar('invalid').valid).toBe(false);
    });
  });

  describe('validateWord', () => {
    it('should pass on single alphabetic word', () => {
      expect(validateWord('apple').valid).toBe(true);
    });

    it('should fail on non-alphabetic characters', () => {
      expect(validateWord('apple123').valid).toBe(false);
      expect(validateWord('apple-pie').valid).toBe(false);
    });
  });

  describe('validateRoomCode', () => {
    it('should pass on valid 6-char uppercase alphanumeric code', () => {
      expect(validateRoomCode('ABC123').valid).toBe(true);
    });

    it('should fail on lowercase characters', () => {
      expect(validateRoomCode('abc123').valid).toBe(false);
    });
  });

  describe('sanitizeWord', () => {
    it('should clean and lowercase the word', () => {
      expect(sanitizeWord('  ApPlE-pIe  ')).toBe('applepie');
    });
  });

  describe('generateRoomCode', () => {
    it('should generate a 6-character code', () => {
      const code = generateRoomCode();
      expect(code).toHaveLength(6);
      expect(validateRoomCode(code).valid).toBe(true);
    });
  });
});
