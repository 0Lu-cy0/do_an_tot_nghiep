/**
 * Password Hasher — Argon2id wrapper
 * Spec: SR-01, NFR-01
 */

import argon2 from 'argon2';

/**
 * Hash a plaintext password using Argon2id
 */
export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: 65536,  // 64 MB
    timeCost: 3,
    parallelism: 1,
  });
}

/**
 * Verify a plaintext password against a stored hash
 */
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

/**
 * Perform a dummy hash operation to equalize timing
 * Used in forgot-password to prevent timing attacks (NFR-05)
 */
export async function dummyHash(): Promise<void> {
  await argon2.hash('dummy-password-for-timing-equalization', {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}
