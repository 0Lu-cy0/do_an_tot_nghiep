import { describe, it, expect } from 'vitest';
import { generateResetToken, hashToken, isTokenExpired, getTokenExpiry } from '../../auth/resetToken';
import { validateEmail, validatePassword, validateDisplayName } from '../../auth/validators';

describe('Auth Validators', () => {
  describe('validateEmail', () => {
    it('should pass valid email', () => {
      expect(validateEmail('test@example.com').valid).toBe(true);
    });

    it('should fail on empty string', () => {
      expect(validateEmail('').valid).toBe(false);
    });

    it('should fail on missing @', () => {
      expect(validateEmail('test.example.com').valid).toBe(false);
    });

    it('should fail on non-string', () => {
      expect(validateEmail(123).valid).toBe(false);
    });
  });

  describe('validatePassword', () => {
    it('should pass 8+ character password', () => {
      expect(validatePassword('12345678').valid).toBe(true);
    });

    it('should fail on short password', () => {
      const res = validatePassword('1234567');
      expect(res.valid).toBe(false);
      expect(res.error).toContain('8 ký tự');
    });

    it('should fail on non-string', () => {
      expect(validatePassword(null).valid).toBe(false);
    });
  });

  describe('validateDisplayName', () => {
    it('should pass valid name', () => {
      expect(validateDisplayName('Alice').valid).toBe(true);
    });

    it('should fail on too short', () => {
      expect(validateDisplayName('A').valid).toBe(false);
    });

    it('should fail on too long', () => {
      expect(validateDisplayName('A'.repeat(21)).valid).toBe(false);
    });
  });
});

describe('Reset Token Utilities', () => {
  it('should generate token pair with raw and hashed', () => {
    const { raw, hashed } = generateResetToken();
    expect(raw).toHaveLength(64); // 32 bytes hex
    expect(hashed).toHaveLength(64); // SHA-256 hex
    expect(raw).not.toBe(hashed);
  });

  it('should hash consistently', () => {
    const token = 'test-token-abc123';
    const hash1 = hashToken(token);
    const hash2 = hashToken(token);
    expect(hash1).toBe(hash2);
  });

  it('should detect expired token', () => {
    const pastDate = new Date(Date.now() - 60 * 1000);
    expect(isTokenExpired(pastDate)).toBe(true);
  });

  it('should detect non-expired token', () => {
    const futureDate = new Date(Date.now() + 60 * 1000);
    expect(isTokenExpired(futureDate)).toBe(false);
  });

  it('should generate expiry 30 minutes from now', () => {
    const expiry = getTokenExpiry();
    const diff = expiry.getTime() - Date.now();
    // Should be roughly 30 minutes (±1 second)
    expect(diff).toBeGreaterThan(29 * 60 * 1000);
    expect(diff).toBeLessThan(31 * 60 * 1000);
  });
});
