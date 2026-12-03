import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * fix/notifications-tenant-scoping-and-roles - route-level coverage for the
 * /notifications router (docs/ARCHITECTURE.md section 54):
 *   - per-route role gates: owner/admin/staff on /queue, /history, /process;
 *     owner/admin only on /:id/retry and /test; instructors get 403 everywhere
 *   - retry validates the UUID (400) and treats another school's id as 404
 *   - /process only ever processes the caller's own tenant
 *
 * requireRole's membership lookup goes through the module-level `query()`
 * (mockQuery). The notification processor's own SQL goes through
 * `pool.connect()` (mockClientQuery) and runs for real, so the tenant
 * scoping is asserted on the actual SQL/params it sends.
 */

const mockClientQuery = vi.fn();
const mockConnect = vi.fn(async () => ({ query: mockClientQuery, release: vi.fn() }));

vi.mock('../config/database', () => ({
  default: { connect: () => mockConnect() },
  query: mockQuery,
}));

vi.mock('../config/email', () => ({
  isEmailConfigured: () => true,
  getEmailConfig: () => ({ auth: { user: '', pass: '' }, from: { name: 'Test School', email: 'noreply@example.com' } }),
  createEmailTransporter: () => ({ sendMail: vi.fn() }),
}));

const mockGetNotificationQueue = vi.fn();
const mockGetNotificationHistory = vi.fn();
const mockCreateTestNotification = vi.fn();
const mockGetRandomScheduledLessonId = vi.fn();
vi.mock('../services/notificationQueueService', () => ({
  getNotificationQueue: (...args: unknown[]) => mockGetNotificationQueue(...args),
  getNotificationHistory: (...args: unknown[]) => mockGetNotificationHistory(...args),
  createTestNotification: (...args: unknown[]) => mockCreateTestNotification(...args),
  getRandomScheduledLessonId: (...args: unknown[]) => mockGetRandomScheduledLessonId(...args),
}));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const OTHER_SCHOOL_NOTIFICATION_ID = '550e8400-e29b-41d4-a716-446655440099';

function signToken(role: string) {
  return jwt.sign(
    { userId: `${role}-user`, tenantId: TENANT_ID, email: `${role}@example.com`, role },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function asRole(role: string) {
  mockQuery.mockResolvedValueOnce(queryResult([{ role, status: 'active' }]));
}

const ROUTES: { method: 'get' | 'post'; path: string }[] = [
  { method: 'get', path: '/api/v1/notifications/queue' },
  { method: 'get', path: '/api/v1/notifications/history' },
  { method: 'post', path: '/api/v1/notifications/process' },
  { method: 'post', path: `/api/v1/notifications/${OTHER_SCHOOL_NOTIFICATION_ID}/retry` },
  { method: 'post', path: '/api/v1/notifications/test' },
];

async function call(method: 'get' | 'post', path: string, role: string) {
  const { default: app } = await import('../app');
  const req = request(app)[method](path).set('Authorization', `Bearer ${signToken(role)}`);
  return method === 'post' ? req.send({ email: 'test@example.com' }) : req;
}

describe('/notifications routes: role gates and tenant scoping', () => {
  beforeEach(() => {
    resetMockQuery();
    mockClientQuery.mockReset();
    mockClientQuery.mockResolvedValue(queryResult([]));
    mockConnect.mockClear();
    mockGetNotificationQueue.mockReset().mockResolvedValue({ data: [], total: 0 });
    mockGetNotificationHistory.mockReset().mockResolvedValue({ data: [], stats: {} });
    mockCreateTestNotification.mockReset();
    mockGetRandomScheduledLessonId.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(ROUTES)('instructor gets 403 on $method $path and nothing runs', async ({ method, path }) => {
    asRole('instructor');

    const res = await call(method, path, 'instructor');

    expect(res.status).toBe(403);
    expect(mockConnect).not.toHaveBeenCalled();
    expect(mockGetNotificationQueue).not.toHaveBeenCalled();
    expect(mockGetNotificationHistory).not.toHaveBeenCalled();
    expect(mockCreateTestNotification).not.toHaveBeenCalled();
  });

  it('staff get 200 on /queue, scoped to their own tenant', async () => {
    asRole('staff');

    const res = await call('get', '/api/v1/notifications/queue', 'staff');

    expect(res.status).toBe(200);
    expect(mockGetNotificationQueue).toHaveBeenCalledWith(TENANT_ID, undefined, expect.any(Object));
  });

  it('staff get 200 on /process, and only the caller\'s tenant is processed', async () => {
    const { notificationProcessor } = await import('../services/notificationProcessor');
    const spy = vi.spyOn(notificationProcessor, 'processQueue');
    asRole('staff');

    const res = await call('post', '/api/v1/notifications/process', 'staff');

    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(TENANT_ID);

    // The real pending-rows query is filtered on the caller's tenant.
    const pendingCall = mockClientQuery.mock.calls.find(([sql]) => String(sql).includes('FROM notification_queue'));
    expect(pendingCall).toBeDefined();
    expect(String(pendingCall![0])).toMatch(/WHERE tenant_id = \$1/);
    expect((pendingCall![1] as unknown[])[0]).toBe(TENANT_ID);
  });

  it('staff get 403 on retry', async () => {
    asRole('staff');

    const res = await call('post', `/api/v1/notifications/${OTHER_SCHOOL_NOTIFICATION_ID}/retry`, 'staff');

    expect(res.status).toBe(403);
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('staff get 403 on test', async () => {
    asRole('staff');

    const res = await call('post', '/api/v1/notifications/test', 'staff');

    expect(res.status).toBe(403);
    expect(mockCreateTestNotification).not.toHaveBeenCalled();
  });

  it('retry with a malformed id is a 400 and never reaches the database', async () => {
    asRole('admin');

    const res = await call('post', '/api/v1/notifications/not-a-uuid/retry', 'admin');

    expect(res.status).toBe(400);
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('retry with another school\'s notification id is a 404, looked up by id AND the caller\'s tenant', async () => {
    asRole('admin');
    // The row exists only under a different tenant, so the tenant-scoped
    // lookup finds nothing.
    mockClientQuery.mockResolvedValue(queryResult([]));

    const res = await call('post', `/api/v1/notifications/${OTHER_SCHOOL_NOTIFICATION_ID}/retry`, 'admin');

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: 'Notification not found' });

    const [sql, params] = mockClientQuery.mock.calls[0];
    expect(sql).toMatch(/WHERE id = \$1 AND tenant_id = \$2/);
    expect(params).toEqual([OTHER_SCHOOL_NOTIFICATION_ID, TENANT_ID]);
    // Nothing was updated.
    expect(mockClientQuery.mock.calls.some(([s]) => String(s).includes('UPDATE notification_queue'))).toBe(false);
  });
});
