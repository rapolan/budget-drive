import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, mockGetClient, mockClientQuery, resetMockClient, mockRoleLookup } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockGetClient }));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';

function signToken(userId: string, role = 'staff') {
  return jwt.sign(
    { userId, tenantId: TENANT_ID, email: `${userId}@example.com`, role },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

const basePayload = {
  fullName: 'Test Student',
  phone: '555-0100',
};

// student-dob-optional: creating a student must NEVER require a date of
// birth (rule 1) - a missing DOB is treated as a minor everywhere age
// matters (rule 4), the safest assumption, until it's filled in later via
// updateStudent (rule 6). Replaces studentCreateDobRequired.test.ts, which
// tested the opposite (now-removed) behavior.
describe('POST /api/v1/students - date of birth is optional', () => {
  beforeEach(() => {
    resetMockQuery();
    resetMockClient();
  });

  it('creates a student with no dateOfBirth at all - never touches age/email-required logic since calculateAge(null) is null', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    // getTenantSettings (age check, pre-transaction) - calculateAge(null)
    // short-circuits to null before this result is even used for an
    // age comparison, but the call still fires.
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'tenant-1', default_hours_required: 6 }],
      rowCount: 1,
    });

    mockClientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      // No duplicate-email check query fires - data.email is undefined,
      // and createStudent only runs that check `if (data.email)`.
      .mockResolvedValueOnce({
        rows: [{ id: 'student-1', tenant_id: TENANT_ID, date_of_birth: null }],
        rowCount: 1,
      }) // INSERT INTO students
      .mockResolvedValueOnce({ rows: [{ id: 'enrollment-1', student_id: 'student-1', program_type: 'driver_training' }], rowCount: 1 }) // INSERT INTO enrollments
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT

    // getStudentById re-fetch at the end of createStudent
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'student-1', tenant_id: TENANT_ID, date_of_birth: null }], rowCount: 1 }); // student row
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // tenant settings
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // guardian counts (minor - unknown DOB treated as minor)
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'enrollment-1', student_id: 'student-1', tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active', hours_required: 6, completed: false }],
      rowCount: 1,
    }); // enrollments for student
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // tenant settings (attachProgressAndPayments)
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // lessons for enrollment
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // payments for enrollment

    const res = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send(basePayload);

    expect(res.status).toBe(201);
    expect(res.body.data.dateOfBirth).toBeNull();
  });

  it('creates a student with an empty-string dateOfBirth exactly like one with none at all (both resolve to null)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'tenant-1', default_hours_required: 6 }], rowCount: 1 });

    mockClientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id: 'student-1', tenant_id: TENANT_ID, date_of_birth: null }],
        rowCount: 1,
      }) // INSERT INTO students
      .mockResolvedValueOnce({ rows: [{ id: 'enrollment-1', student_id: 'student-1', program_type: 'driver_training' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT

    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'student-1', tenant_id: TENANT_ID, date_of_birth: null }], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'enrollment-1', student_id: 'student-1', tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active', hours_required: 6, completed: false }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...basePayload, dateOfBirth: '' });

    expect(res.status).toBe(201);
  });

  it('still requires email for an adult once a DOB making them 18+ is actually provided', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'tenant-1', default_hours_required: 6 }], rowCount: 1 });

    const res = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...basePayload, dateOfBirth: '1990-01-01' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/email is required for adult/i);
    // The transaction never opens - the adult-email check runs before getClient().
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it('accepts a valid dateOfBirth for a minor with no email, unchanged from before', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'tenant-1', default_hours_required: 6 }],
      rowCount: 1,
    }); // getTenantSettings (age check, pre-transaction)

    mockClientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id: 'student-1', tenant_id: TENANT_ID, date_of_birth: '2010-01-01' }],
        rowCount: 1,
      }) // INSERT INTO students
      .mockResolvedValueOnce({ rows: [{ id: 'enrollment-1', student_id: 'student-1', program_type: 'driver_training' }], rowCount: 1 }) // INSERT INTO enrollments
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT

    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'student-1', tenant_id: TENANT_ID, date_of_birth: '2010-01-01' }], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'enrollment-1', student_id: 'student-1', tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active', hours_required: 6, completed: false }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...basePayload, dateOfBirth: '2010-01-01' });

    expect(res.status).toBe(201);
  });
});
