/**
 * OUT-01 (rà soát bảo mật 2026-10-28) — header bảo mật backend.
 *
 * Dựng một app Express tối thiểu TRÊN CỔNG EPHEMERAL dùng CHÍNH
 * middleware `securityHeaders` (và đúng thứ tự gắn như index.ts:
 * disable x-powered-by → securityHeaders → cors → json), rồi gọi
 * bằng Node fetch thật. Không thêm dependency test mới.
 *
 * Kiểm chứng:
 *  - Không còn X-Powered-By.
 *  - Có Strict-Transport-Security, X-Content-Type-Options: nosniff,
 *    Referrer-Policy, X-Frame-Options: DENY.
 *  - CSP chứa default-src 'none' và frame-ancestors 'none'.
 *  - Cross-Origin-Resource-Policy: cross-origin (FE khác origin tải
 *    audio qua /api/audio/* — không được để mặc định same-origin).
 *  - Header CORS vẫn do cors() gắn nguyên vẹn; thân JSON trả nguyên.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { securityHeaders } from '../../middleware/securityHeaders';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  // Gắn đúng như index.ts: tắt x-powered-by, helmet sớm nhất, rồi cors.
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(cors({ origin: 'http://localhost:5173', credentials: true }));
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: '2026-10-28T00:00:00.000Z' });
  });
  app.get('/api/sample', (_req, res) => {
    res.json({ items: [1, 2, 3], nested: { ok: true } });
  });

  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('securityHeaders (OUT-01)', () => {
  it('không lộ X-Powered-By', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('có đủ header bảo mật cốt lõi', async () => {
    const res = await fetch(`${baseUrl}/health`);

    const hsts = res.headers.get('strict-transport-security');
    expect(hsts).toBeTruthy();
    expect(hsts).toContain('max-age=15552000');
    expect(hsts).toContain('includeSubDomains');
    expect(hsts).not.toContain('preload');

    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it("CSP tối thiểu cho API: default-src 'none' + frame-ancestors 'none'", async () => {
    const res = await fetch(`${baseUrl}/health`);
    const csp = res.headers.get('content-security-policy');
    expect(csp).toBeTruthy();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("form-action 'none'");
  });

  it('Cross-Origin-Resource-Policy: cross-origin (không chặn audio từ FE khác origin)', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    // COEP tắt có chủ đích — header không được xuất hiện.
    expect(res.headers.get('cross-origin-embedder-policy')).toBeNull();
  });

  it('thân JSON trả nguyên vẹn, status 200', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      status: 'ok',
      timestamp: '2026-10-28T00:00:00.000Z',
    });

    const apiRes = await fetch(`${baseUrl}/api/sample`);
    expect(apiRes.status).toBe(200);
    await expect(apiRes.json()).resolves.toEqual({
      items: [1, 2, 3],
      nested: { ok: true },
    });
    // Route API cũng mang header bảo mật như /health.
    expect(apiRes.headers.get('x-powered-by')).toBeNull();
    expect(apiRes.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('header CORS vẫn do cors() gắn như cũ (helmet không ghi đè)', async () => {
    const res = await fetch(`${baseUrl}/api/sample`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });
});
