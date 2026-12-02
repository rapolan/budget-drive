import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * GET /health (fix/health-check-and-small-fixes, docs/ARCHITECTURE.md
 * section 56): tests only that the database answers `SELECT 1`.
 * - reachable -> HTTP 200, database "healthy"
 * - unreachable -> HTTP 503, database "unreachable"
 * It used to look for the demo seed account, so a clean production database
 * (no seed data) reported "degraded (missing admin)" forever, and it
 * answered HTTP 200 even when the database was down.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

describe('GET /health', () => {
  beforeEach(() => {
    resetMockQuery();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('returns 200 and database "healthy" when the database answers SELECT 1', async () => {
    const { default: app } = await import('../app');
    mockQuery.mockResolvedValueOnce(queryResult([{ '?column?': 1 }]));

    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, status: 'UP', database: 'healthy' });
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery).toHaveBeenCalledWith('SELECT 1');
  });

  it('is healthy on a clean database with no demo account (no table lookups at all)', async () => {
    const { default: app } = await import('../app');
    mockQuery.mockResolvedValueOnce(queryResult([{ '?column?': 1 }]));

    const res = await request(app).get('/health');

    expect(res.body.database).toBe('healthy');
    for (const [sql] of mockQuery.mock.calls) {
      expect(String(sql)).not.toMatch(/users|admin@/i);
    }
  });

  it('returns 503 and database "unreachable" when the database query fails', async () => {
    const { default: app } = await import('../app');
    mockQuery.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:5432'));

    const res = await request(app).get('/health');

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ success: false, database: 'unreachable' });
    // The connection error itself is never echoed to the caller.
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
  });
});
