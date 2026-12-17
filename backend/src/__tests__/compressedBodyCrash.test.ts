import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { gzipSync } from 'zlib';
import { mockQuery } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

// GHSA-27r3-jxmh-p828 (body-parser < 1.20.9): with a Content-Encoding,
// body-parser pipes the request into a decompression stream. Once the body
// was read, older versions left that stream piped with no error listener.
// Node's gunzip treats zero bytes after a gzip member as padding and
// finishes, so a gzip frame + zero padding + any other bytes made body-parser
// answer normally, and the later bytes then hit the finished decoder: an
// uncaught Z_DATA_ERROR that kills the process (reproduced on Node 22.20
// with body-parser 1.20.3). express.json() runs before any route or auth
// check, so one unauthenticated request was enough.
//
// The other cases are the same attack's near misses: there the decoder fails
// while body-parser is still reading, which it reports as a 400. Those must
// reach the client as 4xx, not 500.
//
// The real frontend never compresses request bodies; these are an attacker's
// requests, sent over a real socket with a pause between chunks so the
// trailing bytes arrive after the decoder has had its first frame, as they
// would in the wild.

let server: http.Server;
let port: number;

beforeAll(async () => {
  const { default: app } = await import('../app');
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

interface RawResponse {
  status: number;
  body: string;
}

/** POST /api/v1/auth/login, writing each chunk separately with a pause between. */
function postChunks(chunks: Buffer[], headers: Record<string, string>): Promise<RawResponse> {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/api/v1/auth/login',
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(total), ...headers },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (body += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      }
    );
    // The server may answer (413) before the client has finished writing;
    // a reset on the rest of the upload is fine, the response is what counts.
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code !== 'ECONNRESET' && err.code !== 'EPIPE') reject(err);
    });
    (async () => {
      for (const chunk of chunks) {
        if (req.destroyed) break;
        req.write(chunk);
        await new Promise((r) => setTimeout(r, 50));
      }
      if (!req.destroyed) req.end();
    })().catch(reject);
  });
}

// {} - the login handler answers 400 "Email and password are required"
// without touching the database, so any body that does get through is
// answered without a mock.
const smallFrame = gzipSync(Buffer.from('{}'));
// Over express.json's 1mb limit once decoded; about 2 KB on the wire.
const bombFrame = gzipSync(Buffer.from(`{"pad":"${'x'.repeat(2 * 1024 * 1024)}"}`));
const trailing = Buffer.from('trailing-bytes-after-the-gzip-frame');

const zeroPadding = Buffer.alloc(64 * 1024, 0);
const nonZero = Buffer.alloc(64 * 1024, 1);

const cases: { name: string; chunks: Buffer[] }[] = [
  {
    name: 'gzip frame, zero padding, then other bytes (the crash)',
    chunks: [smallFrame, zeroPadding, nonZero, nonZero],
  },
  { name: 'gzip frame + trailing bytes in the same chunk', chunks: [Buffer.concat([smallFrame, trailing])] },
  { name: 'gzip frame, then trailing bytes in a later chunk', chunks: [smallFrame, trailing] },
  { name: 'gzip frame over the size limit, then trailing bytes in a later chunk', chunks: [bombFrame, trailing] },
];

describe('client errors raised by body-parser reach the client as 4xx', () => {
  it('malformed (uncompressed) JSON gets 400, not 500', async () => {
    const res = await postChunks([Buffer.from('{"email": ')], {});
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).success).toBe(false);
  });

  it('an internal error without expose still gets a generic 500', async () => {
    const { errorHandler } = await import('../middleware/errorHandler');
    const err = Object.assign(new Error('db password is hunter2'), { status: 400 });
    let sentStatus = 0;
    let sentBody: { error?: string } = {};
    const res = {
      status(code: number) {
        sentStatus = code;
        return this;
      },
      json(body: { error?: string }) {
        sentBody = body;
        return this;
      },
    };
    errorHandler(err, { path: '/x', method: 'GET' } as never, res as never, () => undefined);
    expect(sentStatus).toBe(500);
    expect(sentBody.error).toBe('Internal server error');
  });
});

describe('compressed request body with trailing bytes (body-parser DoS)', () => {
  it.each(cases)('$name: answers 4xx and the server keeps answering', async ({ chunks }) => {
    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown) => uncaught.push(err);
    process.on('uncaughtException', onUncaught);
    try {
      const attack = await postChunks(chunks, { 'Content-Encoding': 'gzip' });
      expect(attack.status).toBeGreaterThanOrEqual(400);
      expect(attack.status).toBeLessThan(500);

      // Give a late decoder error time to surface.
      await new Promise((r) => setTimeout(r, 300));
      expect(uncaught).toEqual([]);

      const next = await postChunks([Buffer.from('{}')], {});
      expect(next.status).toBe(400);
      expect(JSON.parse(next.body).success).toBe(false);
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });
});
