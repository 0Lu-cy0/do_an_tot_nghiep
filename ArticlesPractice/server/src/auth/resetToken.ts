/**
 * Reset Token utilities
 * Spec: NFR-04, SR-03
 * - Token stored as SHA-256 hash in DB
 * - Expires after 30 minutes
 * - Single use only
 */

import crypto from 'crypto';

const TOKEN_EXPIRY_MINUTES = 30;

/**
 * Generate a reset token pair: raw token (sent in email) + hashed (stored in DB)
 */
export function generateResetToken(): { raw: string; hashed: string } {
  const raw = crypto.randomBytes(32).toString('hex');
  const hashed = hashToken(raw);
  return { raw, hashed };
}

/**
 * Hash a raw reset token using SHA-256
 */
export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Check if a token has expired
 */
export function isTokenExpired(expiresAt: Date): boolean {
  return new Date() > expiresAt;
}

/**
 * Get the expiration timestamp for a new token (30 minutes from now)
 */
export function getTokenExpiry(): Date {
  return new Date(Date.now() + TOKEN_EXPIRY_MINUTES * 60 * 1000);
}
