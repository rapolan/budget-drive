import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, mockRecordGetClient, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockRecordGetClient }));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const STUDENT_ID = '22222222-2222-2222-2222-222222222222';
const ENROLLMENT_ID = '33333333-3333-3333-3333-333333333333';

function signToken(userId: string, role = 'staff') {
  return jwt.sign(
    { userId, tenantId: TENANT_ID, email: `${userId}@example.com`, role },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('POST /api/v1/enrollments/:id/complete', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('marks an enrollment complete with an admin-supplied reason, stamping completed_by and a completion_hash', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'admin');

    const adultDob = new Date();
    adultDob.setFullYear(adultDob.getFullYear() - 25);

    // requireRole's fresh lookup, then markEnrollmentCompleted's sequence:
    // getTenantSettings for age calc, the student and the program, locked,
    // then the completion UPDATE.
    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'admin', status: 'active' }])) // requireRole
      .mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])) // tenant settings
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID, date_of_birth: adultDob.toISOString() }])) // the student, locked
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID,
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          program_type: 'driver_training',
          status: 'active',
          hours_required: 6,
          completed: false,
        }])
      ) // the program, locked
      // timezone-audit: completed_at is now read as Postgres's own now(),
      // via its own dedicated query, never a JS Date bound as a parameter.
      .mockResolvedValueOnce(queryResult([{ completed_at_iso: new Date().toISOString() }])) // SELECT to_char(now()...)
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID,
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          completed: true,
          completed_at: new Date().toISOString(),
          completed_by: 'staff-1',
          completion_reason: 'Opted not to continue after turning 18',
          completion_hash: 'abc123',
          status: 'completed',
        }])
      );

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ completionReason: 'Opted not to continue after turning 18' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.completed).toBe(true);

    const updateCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('UPDATE enrollments')
    );
    expect(updateCall).toBeDefined();
    const [sql, params] = updateCall!;
    expect(sql).toMatch(/completed_at/);
    expect(sql).toMatch(/completed_by/);
    expect(sql).toMatch(/completion_reason/);
    expect(sql).toMatch(/completion_hash/);
    expect(sql).toMatch(/status = 'completed'/);
    expect(params).toContain('staff-1');
    expect(params).toContain('Opted not to continue after turning 18');
  });

  it('returns 404 for a nonexistent enrollment', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'admin');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'admin', status: 'active' }])) // requireRole
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // tenant settings
      .mockResolvedValueOnce(queryResult([])) // no such student
      .mockResolvedValueOnce(queryResult([])); // no such program

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(404);
  });
});

describe('POST /api/v1/enrollments/:id/reopen', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('clears completion fields, resets status to active, and records reopenedBy/reopenedReason - requires a reason and owner/admin role', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'admin');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'admin', status: 'active' }])) // requireRole
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID, date_of_birth: null, archived_at: null }])) // the student, locked
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID,
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          status: 'completed',
          completed: true,
          completion_hash: 'abc123',
        }])
      ) // the program, locked
      .mockResolvedValueOnce(queryResult([])) // no other active program of this kind
      .mockResolvedValueOnce(queryResult([{ count: '0' }])) // certificate existence check
      .mockResolvedValueOnce(queryResult([{ completed_at_iso: '2026-11-01T18:00:00.000Z' }])) // the date that is cleared
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID,
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          completed: false,
          completed_at: null,
          completed_by: null,
          status: 'active',
          reopened_by: 'staff-1',
          reopened_reason: 'Booked by mistake',
          completion_hash: 'abc123', // survives the reopen, never cleared
        }])
      ); // the UPDATE

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/reopen`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Booked by mistake' });

    expect(res.status).toBe(200);
    expect(res.body.data.completed).toBe(false);
    expect(res.body.data.completionHash).toBe('abc123');
    expect(res.body.data.certificateExists).toBe(false);

    const updateCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('UPDATE enrollments')
    );
    expect(updateCall).toBeDefined();
    const [sql, params] = updateCall!;
    expect(sql).toMatch(/completed = false/);
    expect(sql).toMatch(/status = 'active'/);
    expect(sql).toMatch(/reopened_at/);
    expect(sql).toMatch(/reopened_by/);
    expect(sql).toMatch(/reopened_reason/);
    expect(sql).not.toMatch(/completion_hash = NULL/i);
    expect(params).toContain('Booked by mistake');
  });

  it('flags certificateExists=true when the student has an issued certificate', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'owner');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'owner', status: 'active' }])) // requireRole
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID, date_of_birth: null, archived_at: null }])) // the student, locked
      .mockResolvedValueOnce(
        queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, status: 'completed', completed: true }])
      ) // the program, locked
      .mockResolvedValueOnce(queryResult([])) // no other active program of this kind
      .mockResolvedValueOnce(queryResult([{ count: '1' }])) // certificate exists
      .mockResolvedValueOnce(queryResult([{ completed_at_iso: '2026-11-01T18:00:00.000Z' }])) // the date that is cleared
      .mockResolvedValueOnce(
        queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, completed: false, status: 'active' }])
      );

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/reopen`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Wrong student' });

    expect(res.status).toBe(200);
    expect(res.body.data.certificateExists).toBe(true);
  });

  it('rejects reopen with no reason (400, before hitting requireRole/service)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'admin');

    mockQuery.mockResolvedValueOnce(queryResult([{ role: 'admin', status: 'active' }])); // requireRole still runs before validateRequired in this route's middleware order

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/reopen`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(400);
  });

  it('rejects reopen for a non-owner/admin role with 403', async () => {
    const { default: app } = await import('../app');
    const token = signToken('instructor-1', 'instructor');

    mockQuery.mockResolvedValueOnce(queryResult([{ role: 'instructor', status: 'active' }])); // requireRole rejects

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/reopen`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Test' });

    expect(res.status).toBe(403);
  });

  // Regression coverage for the bug the old TODO(certificates-session)
  // comment flagged: before migration 021, this check was scoped by
  // certificates.student_id, so a person with two enrollments could see a
  // certificateExists warning that actually belonged to their OTHER
  // enrollment. It's now scoped by certificates.enrollment_id - assert the
  // actual SQL text and the enrollment's own id are what's used, not the
  // student id.
  it('scopes the certificateExists check by enrollment_id, not student_id', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'owner');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'owner', status: 'active' }])) // requireRole
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID, date_of_birth: null, archived_at: null }])) // the student, locked
      .mockResolvedValueOnce(
        queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, status: 'completed', completed: true }])
      ) // the program, locked
      .mockResolvedValueOnce(queryResult([])) // no other active program of this kind
      .mockResolvedValueOnce(queryResult([{ count: '0' }])) // certificate check
      .mockResolvedValueOnce(queryResult([{ completed_at_iso: '2026-11-01T18:00:00.000Z' }])) // the date that is cleared
      .mockResolvedValueOnce(
        queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, completed: false, status: 'active' }])
      );

    await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/reopen`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Wrong student' });

    const certCheckCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('FROM certificates')
    );
    expect(certCheckCall).toBeDefined();
    const [sql, params] = certCheckCall!;
    expect(sql).toMatch(/enrollment_id\s*=\s*\$1/);
    expect(sql).not.toMatch(/student_id/);
    expect(params).toEqual([ENROLLMENT_ID, TENANT_ID]);
  });
});

describe('POST /api/v1/enrollments/:id/withdraw', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('withdraws an active enrollment, stamping withdrawn_at/withdrawn_by/withdrawn_reason', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'admin');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'admin', status: 'active' }])) // requireRole
      .mockResolvedValueOnce(
        queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, status: 'active', completed: false }])
      ) // getEnrollmentById
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID,
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          status: 'withdrawn',
          completed: false,
          withdrawn_at: new Date().toISOString(),
          withdrawn_by: 'staff-1',
          withdrawn_reason: 'Moved out of state',
        }])
      ); // the UPDATE

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/withdraw`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Moved out of state' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('withdrawn');
    expect(res.body.data.withdrawnReason).toBe('Moved out of state');

    const updateCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('UPDATE enrollments')
    );
    expect(updateCall).toBeDefined();
    const [sql, params] = updateCall!;
    expect(sql).toMatch(/status = 'withdrawn'/);
    expect(sql).toMatch(/withdrawn_at/);
    expect(sql).toMatch(/withdrawn_by/);
    expect(sql).toMatch(/withdrawn_reason/);
    expect(params).toContain('Moved out of state');
  });

  it('rejects withdrawing a non-active enrollment with 409', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'admin');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'admin', status: 'active' }])) // requireRole
      .mockResolvedValueOnce(
        queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, status: 'completed', completed: true }])
      ); // getEnrollmentById

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/withdraw`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Too late' });

    expect(res.status).toBe(409);
  });

  it('rejects withdraw with no reason (400)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1', 'admin');

    mockQuery.mockResolvedValueOnce(queryResult([{ role: 'admin', status: 'active' }])); // requireRole

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/withdraw`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(400);
  });

  it('rejects withdraw for a non-owner/admin role with 403', async () => {
    const { default: app } = await import('../app');
    const token = signToken('instructor-1', 'instructor');

    mockQuery.mockResolvedValueOnce(queryResult([{ role: 'instructor', status: 'active' }])); // requireRole rejects

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/withdraw`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Test' });

    expect(res.status).toBe(403);
  });
});

// What completion_hash is made of, that it can be checked later and that
// nothing personal is in it: certificateRealHoursRealDb.integration.test.ts.
