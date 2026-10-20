/**
 * JWT utilities — sign and verify tokens
 * Spec: NFR-02, SR-02
 */

import jwt from 'jsonwebtoken';

export interface JwtPayload {
  accountId?: string;
  email?: string;
  profileId?: string;
  isGuest?: boolean;
}

const JWT_SECRET = process.env.JWT_SECRET || 'dev-jwt-secret-change-in-production';
const JWT_EXPIRY = '7d';

/**
 * Sign a JWT token with account or guest info
 */
export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRY });
}

/**
 * Verify and decode a JWT token
 * Throws if invalid or expired
 */
export function verifyToken(token: string): JwtPayload {
  const decoded = jwt.verify(token, JWT_SECRET) as any;
  return {
    accountId: decoded.accountId,
    email: decoded.email,
    profileId: decoded.profileId,
    isGuest: decoded.isGuest,
  };
}
