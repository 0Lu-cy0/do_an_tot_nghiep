import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';

// Mock DB pool
vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// Mock groq-sdk and translators to prevent API initialization errors in test env
vi.mock('groq-sdk', () => {
  return {
    default: vi.fn().mockImplementation(() => ({})),
  };
});
vi.mock('../../pipeline/translator', () => ({
  translateText: vi.fn(),
}));

// Mock pipeline runners so they don't run during unit test
vi.mock('../../pipeline/runner', () => ({
  runPipelineAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/urlRunner', () => ({
  runUrlPipeline: vi.fn().mockResolvedValue(undefined),
}));

describe('IDOR Security Boundary Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('Practice Upload Endpoint must ignore client-supplied guestId/profileId in body and use server-verified token profileId', async () => {
    // 1. Import practice routes and isolate the upload controller handler
    const practiceRoute = await import('../../routes/practice.route');
    const uploadHandler = practiceRoute.default.stack.find(
      (s: any) => s.route?.path === '/upload' && s.route?.methods?.post
    )?.route?.stack?.slice(-1)[0]?.handle;

    expect(uploadHandler).toBeDefined();

    // 2. Set up request with Profile A in token (server-resolved) and Profile B in body (attack payload)
    const req = {
      file: { originalname: 'audio.mp3', path: 'temp/audio.mp3' },
      body: {
        title: 'Valid Lesson Title',
        guestId: 'ProfileB', // Attempted exploit
        profileId: 'ProfileB', // Attempted exploit
      },
      profileId: 'ProfileA', // Server-resolved & trusted
    } as unknown as Request;

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as unknown as Response;

    // 3. Mock database calls
    const mockCreateJob = vi.spyOn(await import('../../db/jobs'), 'createJob').mockResolvedValue();
    const runnerMock = vi.spyOn(await import('../../pipeline/runner'), 'runPipelineAsync');

    // 4. Invoke upload handler
    await uploadHandler(req, res);

    // 5. Verify Profile A was used for runner execution and Profile B was ignored
    expect(mockCreateJob).toHaveBeenCalled();
    expect(runnerMock).toHaveBeenCalledWith(
      req.file,
      'Valid Lesson Title',
      expect.any(String),
      'ProfileA' // Crucial: must be Profile A
    );
    expect(runnerMock).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      'ProfileB'
    );
  });

  it('Practice Delete Endpoint must verify ownership based on server-verified token profileId and ignore body guestId', async () => {
    const practiceRoute = await import('../../routes/practice.route');
    const deleteHandler = practiceRoute.default.stack.find(
      (s: any) => s.route?.path === '/:articleId' && s.route?.methods?.delete
    )?.route?.stack?.slice(-1)[0]?.handle;

    expect(deleteHandler).toBeDefined();

    const req = {
      params: { articleId: 'article_123' },
      body: { guestId: 'ProfileB' }, // Attack payload
      profileId: 'ProfileA', // Server-resolved
    } as unknown as Request;

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as unknown as Response;

    // Mock checkOwnership check
    const ownershipMock = vi.spyOn(await import('../../middleware/auth'), 'checkOwnership').mockResolvedValue(false);

    await deleteHandler(req, res);

    // Verify ownership check was requested with ProfileA and not ProfileB
    expect(ownershipMock).toHaveBeenCalledWith('practice_articles', 'article_123', 'ProfileA');
    expect(ownershipMock).not.toHaveBeenCalledWith('practice_articles', 'article_123', 'ProfileB');
    expect(res.status).toHaveBeenCalledWith(403); // Forbidden because Profile A doesn't own it
  });

  it('User Registration Endpoint must reject attempts to register or modify another existing profile ID without token ownership', async () => {
    const usersRoute = await import('../../routes/wordchain/users.route');
    const registerHandler = usersRoute.default.stack.find(
      (s: any) => s.route?.path === '/' && s.route?.methods?.post
    )?.route?.stack?.slice(-1)[0]?.handle;

    expect(registerHandler).toBeDefined();

    // Request with no token trying to claim Profile B (which exists in DB)
    const req = {
      body: {
        id: 'ProfileB', // Attempt to hijack
        displayName: 'Hacker',
        avatar: '🐱',
      },
      cookies: {},
      headers: {},
    } as unknown as Request;

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as unknown as Response;

    // Mock database check: Profile B exists in the database
    vi.mocked(pool.query).mockResolvedValueOnce({
      rows: [{ id: 'ProfileB' }],
    } as any);

    await registerHandler(req, res);

    // Should return 403 Forbidden
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      error: {
        code: 'FORBIDDEN',
        message: expect.stringContaining('Hồ sơ đã tồn tại'),
      },
    });
  });

  it('Practice Attempts Endpoint must ignore profile_id/user_id in body and use server-verified token profileId', async () => {
    const practiceRoute = await import('../../routes/practice.route');
    const attemptsHandler = practiceRoute.default.stack.find(
      (s: any) => s.route?.path === '/:articleId/attempts' && s.route?.methods?.post
    )?.route?.stack?.slice(-1)[0]?.handle;

    expect(attemptsHandler).toBeDefined();

    const req = {
      params: { articleId: 'article_abc' },
      body: {
        accuracy: 95.5,
        durationSeconds: 120,
        profile_id: 'ProfileB', // Attack payload
        profileId: 'ProfileB', // Attack payload
      },
      profileId: 'ProfileA', // Server-resolved
    } as unknown as Request;

    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as unknown as Response;

    // Mock DB calls: 1. check article exists, 2. insert attempt record
    vi.mocked(pool.query)
      .mockResolvedValueOnce({ rows: [{ id: 'article_abc' }] } as any) // article check
      .mockResolvedValueOnce({
        rows: [{
          id: 'attempt_uuid',
          profile_id: 'ProfileA',
          article_id: 'article_abc',
          accuracy: 95.5,
          duration_seconds: 120,
        }],
      } as any); // insert result

    await attemptsHandler(req, res);

    // Verify DB insert received ProfileA, not ProfileB
    expect(pool.query).toHaveBeenLastCalledWith(
      expect.stringContaining('INSERT INTO article_attempts'),
      [expect.any(String), 'ProfileA', 'article_abc', 95.5, 120]
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      profile_id: 'ProfileA',
    }));
  });
});
