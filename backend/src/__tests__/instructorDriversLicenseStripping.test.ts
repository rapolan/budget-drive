import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const INSTRUCTOR_A = '11111111-1111-1111-1111-111111111111';
const INSTRUCTOR_B = '22222222-2222-2222-2222-222222222222';

function signToken(userId: string, role?: string, instructorId?: string) {
  return jwt.sign(
    { userId, tenantId: TENANT_ID, email: `${userId}@example.com`, role, instructorId },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

// driversLicenseNumber/driversLicenseExpiration is the instructor's own
// personal driver's license - a distinct credential from the Driving
// School Instructor License (docs/BLUEPRINTS.md), never wired into the
// UI yet but already returned unconditionally by GET /instructors and
// GET /instructors/:id (both plain SELECT * reads). This is real PII
// that must never be visible to a DIFFERENT instructor's session, even
// though nothing writes it today (found while auditing
// createInstructor/updateInstructor for field completeness).
describe('driversLicenseNumber/driversLicenseExpiration stripping for instructor-role callers', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  // Since fix/permissions-rest-of-api (docs/ARCHITECTURE.md §70) an
  // instructor cannot read other instructors' records at all - GET
  // /instructors and /instructors/:id are 403 for them before any query
  // runs; their own record comes from GET /instructors/me. The controller's
  // stripping stays as a second line of defence.
  it('GET /instructors is 403 for an instructor-role caller, before any query (no colleague record at all)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('user-1', 'instructor', INSTRUCTOR_A);

    const res = await request(app)
      .get('/api/v1/instructors')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('DL-');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('GET /instructors keeps driversLicenseNumber/driversLicenseExpiration for an admin caller', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');

    mockQuery.mockResolvedValueOnce(
      queryResult([
        {
          id: INSTRUCTOR_A,
          tenant_id: TENANT_ID,
          full_name: 'Someone',
          drivers_license_number: 'DL-1',
          drivers_license_expiration: '2030-01-01',
        },
      ])
    );

    const res = await request(app)
      .get('/api/v1/instructors')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0]).toHaveProperty('driversLicenseNumber', 'DL-1');
  });

  it.each([
    ['a DIFFERENT instructor', INSTRUCTOR_B],
    ['their OWN record by id (they use GET /instructors/me)', INSTRUCTOR_A],
  ])('GET /instructors/:id is 403 for an instructor viewing %s, before any query', async (_label, id) => {
    const { default: app } = await import('../app');
    const token = signToken('user-1', 'instructor', INSTRUCTOR_A);

    const res = await request(app)
      .get(`/api/v1/instructors/${id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('GET /instructors/:id keeps driversLicenseNumber/driversLicenseExpiration for an admin viewing any instructor', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');

    mockQuery.mockResolvedValueOnce(
      queryResult([
        {
          id: INSTRUCTOR_B,
          tenant_id: TENANT_ID,
          full_name: 'Colleague',
          drivers_license_number: 'DL-OTHER-2',
          drivers_license_expiration: '2031-01-01',
        },
      ])
    );

    const res = await request(app)
      .get(`/api/v1/instructors/${INSTRUCTOR_B}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('driversLicenseNumber', 'DL-OTHER-2');
  });
});
