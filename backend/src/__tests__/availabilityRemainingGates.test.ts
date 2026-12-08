import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';
import { isValidTimeOfDay } from '../middleware/validate';

/**
 * fix/availability-remaining-gates (docs/ARCHITECTURE.md section 58):
 *   1. PUT /availability/settings (school-wide scheduling settings) is
 *      owner/admin only; GET stays open.
 *   2. Time-off routes (read + write) are owner/admin/staff only.
 *   3. Invalid times ("25:99", "abc", ...) on every availability, schedule
 *      and time-off write are a 400 with a clear message, before anything
 *      reaches the service or the database (they used to be a generic 500).
 *
 * requireRole's membership lookup goes through `query()` (mockQuery); the
 * service layer is mocked so this file tests only routing, gating and
 * validation.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

const service = {
  getSchedulingSettings: vi.fn(),
  updateSchedulingSettings: vi.fn(),
  getInstructorTimeOff: vi.fn(),
  createTimeOff: vi.fn(),
  updateTimeOff: vi.fn(),
  deleteTimeOff: vi.fn(),
  createAvailability: vi.fn(),
  setInstructorSchedule: vi.fn(),
  setWeekAvailability: vi.fn(),
  updateAvailability: vi.fn(),
};
vi.mock('../services/availabilityService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/availabilityService')>();
  return { ...actual, ...service };
});

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const INSTRUCTOR_ID = '550e8400-e29b-41d4-a716-446655440001';
const ROW_ID = '550e8400-e29b-41d4-a716-446655440003';

function tokenFor(role: string) {
  return jwt.sign(
    { userId: `${role}-user`, tenantId: TENANT_ID, email: `${role}@example.com`, role, instructorId: INSTRUCTOR_ID },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}
const asRole = (role: string) => mockQuery.mockResolvedValueOnce(queryResult([{ role, status: 'active' }]));

type Method = 'get' | 'post' | 'put' | 'delete';
async function call(method: Method, path: string, role: string, body?: object) {
  const { default: app } = await import('../app');
  const req = request(app)[method](path).set('Authorization', `Bearer ${tokenFor(role)}`);
  return body ? req.send(body) : req;
}
const noServiceCalls = () => Object.values(service).forEach((fn) => expect(fn).not.toHaveBeenCalled());

beforeEach(() => {
  resetMockQuery();
  for (const fn of Object.values(service)) {
    fn.mockReset();
    fn.mockResolvedValue({ id: ROW_ID });
  }
  service.getInstructorTimeOff.mockResolvedValue([]);
  service.setInstructorSchedule.mockResolvedValue([]);
  service.setWeekAvailability.mockResolvedValue([]);
  service.deleteTimeOff.mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('1. scheduling settings: writes owner/admin only, reads unchanged', () => {
  const SETTINGS = '/api/v1/availability/settings';

  it.each(['instructor', 'staff', 'viewer'])('%s gets 403 on PUT /availability/settings and nothing is saved', async (role) => {
    asRole(role);
    const res = await call('put', SETTINGS, role, { bufferTimeBetweenLessons: 15 });
    expect(res.status).toBe(403);
    noServiceCalls();
  });

  it.each(['owner', 'admin'])('%s can save scheduling settings (200)', async (role) => {
    asRole(role);
    const res = await call('put', SETTINGS, role, { bufferTimeBetweenLessons: 15 });
    expect(res.status).toBe(200);
    expect(service.updateSchedulingSettings).toHaveBeenCalledWith(TENANT_ID, { bufferTimeBetweenLessons: 15 });
  });

  it('the onboarding wizard\'s exact save (StepDefaults: bufferTimeBetweenLessons) succeeds for the owner', async () => {
    asRole('owner');
    const res = await call('put', SETTINGS, 'owner', { bufferTimeBetweenLessons: 30 });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it.each(['staff', 'viewer', 'owner'])('%s can still READ scheduling settings (no membership lookup on GET)', async (role) => {
    // No membership mock: requireRole would consume this as the membership row.
    const res = await call('get', SETTINGS, role);
    expect(res.status).toBe(200);
    expect(service.getSchedulingSettings).toHaveBeenCalledWith(TENANT_ID);
  });

  // No instructor screen reads scheduling settings: 403 since
  // fix/permissions-rest-of-api (docs/ARCHITECTURE.md §70).
  it('instructor gets 403 reading scheduling settings, and the service is never called', async () => {
    const res = await call('get', SETTINGS, 'instructor');
    expect(res.status).toBe(403);
    expect(service.getSchedulingSettings).not.toHaveBeenCalled();
  });
});

describe('2. time-off routes: owner/admin/staff only', () => {
  const ROUTES: { name: string; method: Method; path: string; body?: object; ok: number; fn: keyof typeof service }[] = [
    { name: 'read time off', method: 'get', path: `/api/v1/availability/instructor/${INSTRUCTOR_ID}/time-off`, ok: 200, fn: 'getInstructorTimeOff' },
    {
      name: 'create time off', method: 'post', path: `/api/v1/availability/instructor/${INSTRUCTOR_ID}/time-off`,
      body: { startDate: '2099-07-01', endDate: '2099-07-03', reason: 'vacation' }, ok: 201, fn: 'createTimeOff',
    },
    { name: 'update time off', method: 'put', path: `/api/v1/availability/time-off/${ROW_ID}`, body: { isApproved: true }, ok: 200, fn: 'updateTimeOff' },
    { name: 'delete time off', method: 'delete', path: `/api/v1/availability/time-off/${ROW_ID}`, ok: 200, fn: 'deleteTimeOff' },
  ];

  it.each(ROUTES)('an instructor gets 403 on "$name" (even for their own instructor id)', async (route) => {
    asRole('instructor');
    const res = await call(route.method, route.path, 'instructor', route.body);
    expect(res.status).toBe(403);
    noServiceCalls();
  });

  it.each(ROUTES)('a viewer gets 403 on "$name"', async (route) => {
    asRole('viewer');
    const res = await call(route.method, route.path, 'viewer', route.body);
    expect(res.status).toBe(403);
    noServiceCalls();
  });

  for (const role of ['owner', 'admin', 'staff']) {
    it.each(ROUTES)(`${role} can "$name"`, async (route) => {
      asRole(role);
      const res = await call(route.method, route.path, role, route.body);
      expect(res.status).toBe(route.ok);
      expect(service[route.fn]).toHaveBeenCalled();
    });
  }
});

describe('3. invalid times are a 400 on every write that carries a time', () => {
  type WriteRoute = { name: string; method: Method; path: string; body: (bad: unknown) => object; label: string };
  const WRITES: WriteRoute[] = [
    {
      name: 'create a slot', method: 'post', path: `/api/v1/availability/instructor/${INSTRUCTOR_ID}`,
      body: (bad) => ({ dayOfWeek: 1, startTime: bad, endTime: '17:00' }), label: 'startTime',
    },
    {
      name: 'update a slot', method: 'put', path: `/api/v1/availability/${ROW_ID}`,
      body: (bad) => ({ endTime: bad }), label: 'endTime',
    },
    {
      name: 'replace the schedule', method: 'post', path: `/api/v1/availability/instructor/${INSTRUCTOR_ID}/schedule`,
      body: (bad) => ({ schedule: [{ dayOfWeek: 1, startTime: '09:00', endTime: '12:00' }, { dayOfWeek: 2, startTime: bad, endTime: '12:00' }] }),
      label: 'schedule[1].startTime',
    },
    {
      name: 'save the week', method: 'put', path: `/api/v1/availability/instructor/${INSTRUCTOR_ID}/week`,
      body: (bad) => ({ days: [{ dayOfWeek: 3, isActive: true, startTime: '09:00', endTime: bad }] }), label: 'days[0].endTime',
    },
    {
      name: 'create time off', method: 'post', path: `/api/v1/availability/instructor/${INSTRUCTOR_ID}/time-off`,
      body: (bad) => ({ startDate: '2099-07-01', endDate: '2099-07-01', reason: 'personal', startTime: bad, endTime: '12:00' }),
      label: 'startTime',
    },
    {
      name: 'update time off', method: 'put', path: `/api/v1/availability/time-off/${ROW_ID}`,
      body: (bad) => ({ endTime: bad }), label: 'endTime',
    },
  ];

  for (const bad of ['25:99', 'abc', '12:60', '9.30', 930, '24:00']) {
    it.each(WRITES)(`"$name" with time ${JSON.stringify(bad)} is a 400 naming the field, and nothing is saved`, async (route) => {
      asRole('admin');
      const res = await call(route.method, route.path, 'admin', route.body(bad));
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toBe(`Invalid time for ${route.label}. Use 24-hour HH:MM, for example 09:30.`);
      noServiceCalls();
    });
  }

  it.each(WRITES)('"$name" with valid times (HH:MM, H:MM and HH:MM:SS) still succeeds', async (route) => {
    for (const good of ['09:30', '9:30', '23:59:59']) {
      asRole('admin');
      const res = await call(route.method, route.path, 'admin', route.body(good));
      expect(res.status).toBeLessThan(300);
    }
  });

  it('creating time off with empty times still means "no time" (unchanged behaviour)', async () => {
    asRole('staff');
    const res = await call('post', `/api/v1/availability/instructor/${INSTRUCTOR_ID}/time-off`, 'staff', {
      startDate: '2099-07-01', endDate: '2099-07-01', reason: 'personal', startTime: '', endTime: '',
    });
    expect(res.status).toBe(201);
    expect(service.createTimeOff).toHaveBeenCalled();
  });

  it('updating with an empty time is a 400 that says to send null; null itself is allowed (clears it)', async () => {
    asRole('admin');
    const empty = await call('put', `/api/v1/availability/time-off/${ROW_ID}`, 'admin', { startTime: '' });
    expect(empty.status).toBe(400);
    expect(empty.body.error).toContain('To clear it, send null.');

    asRole('admin');
    const cleared = await call('put', `/api/v1/availability/time-off/${ROW_ID}`, 'admin', { startTime: null });
    expect(cleared.status).toBe(200);
  });

  it('a schedule entry with a missing time is a 400 (it used to reach the database)', async () => {
    asRole('admin');
    const res = await call('post', `/api/v1/availability/instructor/${INSTRUCTOR_ID}/schedule`, 'admin', {
      schedule: [{ dayOfWeek: 1, startTime: '09:00' }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Missing time for schedule[0].endTime.');
  });

  it('schedule/days that are not a list of objects are a 400', async () => {
    asRole('admin');
    const notList = await call('post', `/api/v1/availability/instructor/${INSTRUCTOR_ID}/schedule`, 'admin', { schedule: 'monday' });
    expect(notList.status).toBe(400);
    expect(notList.body.error).toBe('schedule must be a list');

    asRole('admin');
    const notObject = await call('put', `/api/v1/availability/instructor/${INSTRUCTOR_ID}/week`, 'admin', { days: ['monday'] });
    expect(notObject.status).toBe(400);
    expect(notObject.body.error).toBe('days[0] must be an object');
  });

  it('a week day marked as NOT working is not time-checked (its times are never saved)', async () => {
    asRole('admin');
    const res = await call('put', `/api/v1/availability/instructor/${INSTRUCTOR_ID}/week`, 'admin', {
      days: [{ dayOfWeek: 0, isActive: false, startTime: 'leftover', endTime: '' }],
    });
    expect(res.status).toBe(200);
    expect(service.setWeekAvailability).toHaveBeenCalled();
  });

  it('a caller without the role still gets 403, not a validation message (role check runs first)', async () => {
    asRole('instructor');
    const res = await call('post', `/api/v1/availability/instructor/${INSTRUCTOR_ID}`, 'instructor', {
      dayOfWeek: 1, startTime: '25:99', endTime: '17:00',
    });
    expect(res.status).toBe(403);
  });
});

describe('isValidTimeOfDay', () => {
  it.each(['00:00', '9:05', '09:05', '23:59', '23:59:59', '12:00:00'])('accepts %s', (t) => {
    expect(isValidTimeOfDay(t)).toBe(true);
  });
  it.each(['25:99', '24:00', '12:60', '12:00:60', 'abc', '', ' 09:00', '09:00 ', '9', '930', '9.30', '09-30'])('rejects %j', (t) => {
    expect(isValidTimeOfDay(t)).toBe(false);
  });
  it.each([930, null, undefined, {}, ['09:00']])('rejects non-strings (%j)', (t) => {
    expect(isValidTimeOfDay(t)).toBe(false);
  });
});
