import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * fix/availability-roles-and-transaction (docs/ARCHITECTURE.md section 57):
 * the instructor-HOURS routes are gated per route to owner/admin/staff, for
 * reads and writes alike. No instructor-role screen reads or edits hours
 * (only the owner/admin/staff Lessons and Scheduling pages do), so an
 * instructor - or a viewer - gets 403 on every hours route, including for
 * their OWN hours, and nothing behind the gate runs.
 *
 * requireRole's membership lookup goes through `query()` (mockQuery); the
 * service layer is mocked so this file tests only the routing/gating.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

const service = {
  getAllInstructorsAvailability: vi.fn(),
  getInstructorAvailability: vi.fn(),
  createAvailability: vi.fn(),
  setInstructorSchedule: vi.fn(),
  setWeekAvailability: vi.fn(),
  updateAvailability: vi.fn(),
  deleteAvailability: vi.fn(),
};
vi.mock('../services/availabilityService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/availabilityService')>();
  return { ...actual, ...service };
});

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const OWN_INSTRUCTOR_ID = '550e8400-e29b-41d4-a716-446655440001';
const OTHER_INSTRUCTOR_ID = '550e8400-e29b-41d4-a716-446655440002';
const SLOT_ID = '550e8400-e29b-41d4-a716-446655440003';

function tokenFor(role: string, instructorId?: string) {
  return jwt.sign(
    { userId: `${role}-user`, tenantId: TENANT_ID, email: `${role}@example.com`, role, instructorId },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function asRole(role: string) {
  mockQuery.mockResolvedValueOnce(queryResult([{ role, status: 'active' }]));
}

type Route = { name: string; method: 'get' | 'post' | 'put' | 'delete'; path: (instructorId: string) => string; body?: object; ok: number };

const ROUTES: Route[] = [
  { name: 'read all hours', method: 'get', path: () => '/api/v1/availability/all', ok: 200 },
  { name: 'read one instructor\'s hours', method: 'get', path: (id) => `/api/v1/availability/instructor/${id}`, ok: 200 },
  {
    name: 'create a slot', method: 'post', path: (id) => `/api/v1/availability/instructor/${id}`,
    body: { dayOfWeek: 1, startTime: '09:00', endTime: '17:00' }, ok: 201,
  },
  {
    name: 'replace the schedule', method: 'post', path: (id) => `/api/v1/availability/instructor/${id}/schedule`,
    body: { schedule: [{ dayOfWeek: 1, startTime: '09:00', endTime: '17:00' }] }, ok: 200,
  },
  {
    name: 'save the week', method: 'put', path: (id) => `/api/v1/availability/instructor/${id}/week`,
    body: { days: [{ dayOfWeek: 1, isActive: true, startTime: '09:00', endTime: '17:00' }] }, ok: 200,
  },
  { name: 'update a slot', method: 'put', path: () => `/api/v1/availability/${SLOT_ID}`, body: { endTime: '16:00' }, ok: 200 },
  { name: 'delete a slot', method: 'delete', path: () => `/api/v1/availability/${SLOT_ID}`, ok: 200 },
];

async function call(route: Route, token: string, instructorId: string) {
  const { default: app } = await import('../app');
  const req = request(app)[route.method](route.path(instructorId)).set('Authorization', `Bearer ${token}`);
  return route.body ? req.send(route.body) : req;
}

function expectNoServiceCalls() {
  for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
}

describe('instructor-hours routes: role gates (owner/admin/staff only)', () => {
  beforeEach(() => {
    resetMockQuery();
    for (const fn of Object.values(service)) {
      fn.mockReset();
      fn.mockResolvedValue([]);
    }
    service.createAvailability.mockResolvedValue({ id: SLOT_ID });
    service.updateAvailability.mockResolvedValue({ id: SLOT_ID });
    service.deleteAvailability.mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it.each(ROUTES)('an instructor gets 403 when trying to $name for ANOTHER instructor', async (route) => {
    asRole('instructor');
    const res = await call(route, tokenFor('instructor', OWN_INSTRUCTOR_ID), OTHER_INSTRUCTOR_ID);
    expect(res.status).toBe(403);
    expectNoServiceCalls();
  });

  it.each(ROUTES)('an instructor also gets 403 when trying to $name for THEMSELVES (no instructor screen edits or reads hours)', async (route) => {
    asRole('instructor');
    const res = await call(route, tokenFor('instructor', OWN_INSTRUCTOR_ID), OWN_INSTRUCTOR_ID);
    expect(res.status).toBe(403);
    expectNoServiceCalls();
  });

  it.each(ROUTES)('a viewer gets 403 when trying to $name', async (route) => {
    asRole('viewer');
    const res = await call(route, tokenFor('viewer'), OTHER_INSTRUCTOR_ID);
    expect(res.status).toBe(403);
    expectNoServiceCalls();
  });

  for (const role of ['owner', 'admin', 'staff']) {
    it.each(ROUTES)(`${role} can $name for any instructor`, async (route) => {
      asRole(role);
      const res = await call(route, tokenFor(role), OTHER_INSTRUCTOR_ID);
      expect(res.status).toBe(route.ok);
      expect(res.body.success).toBe(true);
    });
  }

  it('the role is read fresh from the database, not the JWT: an instructor token whose membership is now staff is allowed', async () => {
    asRole('staff');
    const res = await call(ROUTES[3], tokenFor('instructor', OWN_INSTRUCTOR_ID), OTHER_INSTRUCTOR_ID);
    expect(res.status).toBe(200);
    expect(service.setInstructorSchedule).toHaveBeenCalledWith(TENANT_ID, OTHER_INSTRUCTOR_ID, expect.any(Array));
  });

  it('a malformed id is still a 400 for an allowed role (role gate runs first, then validation)', async () => {
    asRole('admin');
    const res = await call(ROUTES[2], tokenFor('admin'), 'not-a-uuid');
    expect(res.status).toBe(400);
    expectNoServiceCalls();
  });

  it('routes outside instructor hours are not gated by the hours gate (reading scheduling settings: viewer 200, instructor 403 by its own §70 rule)', async () => {
    // (This originally used the time-off read; section 58 later gated
    // time-off on purpose, so it now uses the settings read.) Since §70 the
    // settings read has its own rule - every role but instructor, read from
    // the role authenticate() loaded, with no membership lookup: if the
    // hours gate ran here it would take this settings row as the membership
    // and refuse the viewer.
    const { default: app } = await import('../app');
    mockQuery.mockResolvedValue(queryResult([{ id: 'settings-1', tenant_id: TENANT_ID, buffer_time_between_lessons: 30 }]));
    const asViewer = await request(app)
      .get('/api/v1/availability/settings')
      .set('Authorization', `Bearer ${tokenFor('viewer')}`);
    expect(asViewer.status).toBe(200);
    const asInstructor = await request(app)
      .get('/api/v1/availability/settings')
      .set('Authorization', `Bearer ${tokenFor('instructor', OWN_INSTRUCTOR_ID)}`);
    expect(asInstructor.status).toBe(403);
  });
});
