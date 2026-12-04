import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';
import { TIME_OFF_REASONS } from '../utils/timeOffReasons';

/**
 * fix/time-off-reason-dropdown (docs/ARCHITECTURE.md section 59): a
 * time-off reason must be one of the fixed codes the database allows
 * (instructor_time_off_reason_check). Anything else is a 400 that lists the
 * choices - it used to reach Postgres and come back as a 500.
 *
 * The service layer is mocked; this file tests the route validation. The
 * real-DB file (timeOffReasonsRealDb.integration.test.ts) proves every
 * value actually saves.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

const service = { createTimeOff: vi.fn(), updateTimeOff: vi.fn() };
vi.mock('../services/availabilityService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/availabilityService')>();
  return { ...actual, ...service };
});

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const INSTRUCTOR_ID = '550e8400-e29b-41d4-a716-446655440001';
const TIME_OFF_ID = '550e8400-e29b-41d4-a716-446655440003';
const EXPECTED_MESSAGE = 'Invalid reason. Choose one of: vacation, sick, personal, training, maintenance, holiday, other.';

const token = jwt.sign({ userId: 'staff-user', tenantId: TENANT_ID, email: 'staff@example.com', role: 'staff' }, JWT_SECRET, {
  expiresIn: '1h',
});
const asStaff = () => mockQuery.mockResolvedValueOnce(queryResult([{ role: 'staff', status: 'active' }]));

async function create(body: Record<string, unknown>) {
  const { default: app } = await import('../app');
  return request(app)
    .post(`/api/v1/availability/instructor/${INSTRUCTOR_ID}/time-off`)
    .set('Authorization', `Bearer ${token}`)
    .send({ startDate: '2099-07-01', endDate: '2099-07-03', ...body });
}
async function update(body: Record<string, unknown>) {
  const { default: app } = await import('../app');
  return request(app).put(`/api/v1/availability/time-off/${TIME_OFF_ID}`).set('Authorization', `Bearer ${token}`).send(body);
}

beforeEach(() => {
  resetMockQuery();
  service.createTimeOff.mockReset().mockResolvedValue({ id: TIME_OFF_ID });
  service.updateTimeOff.mockReset().mockResolvedValue({ id: TIME_OFF_ID });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('the one backend list of time-off reasons', () => {
  it('is exactly the seven lowercase codes the database allows, in this order', () => {
    expect([...TIME_OFF_REASONS]).toEqual(['vacation', 'sick', 'personal', 'training', 'maintenance', 'holiday', 'other']);
  });

  it('matches the frontend dropdown\'s values exactly (frontend/src/utils/timeOffReasons.ts)', () => {
    const frontendSource = fs.readFileSync(
      path.resolve(__dirname, '../../../frontend/src/utils/timeOffReasons.ts'),
      'utf8'
    );
    const frontendValues = [...frontendSource.matchAll(/value:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(frontendValues).toEqual([...TIME_OFF_REASONS]);
  });
});

describe('POST /availability/instructor/:id/time-off - reason', () => {
  it.each([...TIME_OFF_REASONS])('accepts "%s" (201) and passes it through unchanged', async (reason) => {
    asStaff();
    const res = await create({ reason });
    expect(res.status).toBe(201);
    expect(service.createTimeOff).toHaveBeenCalledWith(TENANT_ID, INSTRUCTOR_ID, expect.objectContaining({ reason }));
  });

  it.each([
    ['"Vacation" (wrong case)', 'Vacation'],
    ['"Sick leave" (free text)', 'Sick leave'],
    ['"" (empty)', ''],
    ['null', null],
    ['a number', 7],
  ])('rejects %s with a 400 listing the allowed reasons, and saves nothing', async (_label, reason) => {
    asStaff();
    const res = await create({ reason });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, error: EXPECTED_MESSAGE });
    expect(service.createTimeOff).not.toHaveBeenCalled();
  });

  it('surrounding spaces are trimmed by the app-wide body sanitizer first, so " vacation " is saved as "vacation" (case is never changed)', async () => {
    asStaff();
    const res = await create({ reason: ' vacation ' });
    expect(res.status).toBe(201);
    expect(service.createTimeOff).toHaveBeenCalledWith(TENANT_ID, INSTRUCTOR_ID, expect.objectContaining({ reason: 'vacation' }));
  });

  it('a missing reason is the same 400 listing the choices (not a generic "missing field")', async () => {
    asStaff();
    const res = await create({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(EXPECTED_MESSAGE);
    expect(service.createTimeOff).not.toHaveBeenCalled();
  });

  it('missing dates are still the existing required-field 400', async () => {
    asStaff();
    const { default: app } = await import('../app');
    const res = await request(app)
      .post(`/api/v1/availability/instructor/${INSTRUCTOR_ID}/time-off`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'vacation' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/startDate/);
  });
});

describe('PUT /availability/time-off/:id - reason', () => {
  it('approving without a reason still works (reason is optional on update)', async () => {
    asStaff();
    const res = await update({ isApproved: true });
    expect(res.status).toBe(200);
    expect(service.updateTimeOff).toHaveBeenCalledWith(TIME_OFF_ID, TENANT_ID, { isApproved: true });
  });

  it.each([...TIME_OFF_REASONS])('accepts changing the reason to "%s"', async (reason) => {
    asStaff();
    const res = await update({ reason });
    expect(res.status).toBe(200);
  });

  it('reason: null means "not provided" - the reason is left unchanged, never set to NULL', async () => {
    asStaff();
    const res = await update({ isApproved: true, reason: null });
    expect(res.status).toBe(200);
    expect(service.updateTimeOff).toHaveBeenCalledWith(TIME_OFF_ID, TENANT_ID, { isApproved: true });
  });

  it.each([['Vacation'], ['Sick leave'], ['']])('rejects reason %j with the same 400 and saves nothing', async (reason) => {
    asStaff();
    const res = await update({ reason });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(EXPECTED_MESSAGE);
    expect(service.updateTimeOff).not.toHaveBeenCalled();
  });
});
