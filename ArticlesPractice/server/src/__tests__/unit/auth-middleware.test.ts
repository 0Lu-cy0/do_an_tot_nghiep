import { describe, it, expect, vi } from 'vitest';
import { Request, Response, NextFunction } from 'express';
import { authenticateProfile } from '../../middleware/auth';
import { signToken } from '../../auth/jwt';
import { pool } from '../../db';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
  },
}));

describe('authenticateProfile Middleware', () => {
  it('should verify valid guest JWT cookie and attach profileId', async () => {
    const token = signToken({ profileId: 'guest_123', isGuest: true });
    
    // Mock db check for profile
    vi.mocked(pool.query).mockResolvedValueOnce({
      rows: [{ id: 'guest_123' }],
    } as any);

    const req = {
      cookies: {
        auth_token: token,
      },
      headers: {},
    } as unknown as Request;

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as unknown as Response;

    const next = vi.fn() as unknown as NextFunction;

    await authenticateProfile(req, res, next);

    expect(req.profileId).toBe('guest_123');
    expect(next).toHaveBeenCalled();
  });

  it('should verify valid Authorization Bearer token and attach profileId', async () => {
    const token = signToken({ profileId: 'guest_456', isGuest: true });
    
    vi.mocked(pool.query).mockResolvedValueOnce({
      rows: [{ id: 'guest_456' }],
    } as any);

    const req = {
      cookies: {},
      headers: {
        authorization: `Bearer ${token}`,
      },
    } as unknown as Request;

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as unknown as Response;

    const next = vi.fn() as unknown as NextFunction;

    await authenticateProfile(req, res, next);

    expect(req.profileId).toBe('guest_456');
    expect(next).toHaveBeenCalled();
  });

  it('should fail and return 401 if token is invalid and no guest header exists', async () => {
    const req = {
      cookies: {
        auth_token: 'invalid-token-123',
      },
      headers: {},
    } as unknown as Request;

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as unknown as Response;

    const next = vi.fn() as unknown as NextFunction;

    await authenticateProfile(req, res, next);

    expect(req.profileId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(401);
  });
});
