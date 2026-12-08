import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult, mockGetClient, mockClientQuery, resetMockClient, mockRoleLookup } from './mocks/database';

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

const MINOR_DOB = '2015-01-01'; // well under 18 relative to any plausible test-run date
const ADULT_DOB = '1990-01-01'; // well over 18

function minorPayload(overrides: Record<string, unknown> = {}) {
  return {
    fullName: 'Minor Sibling',
    dateOfBirth: MINOR_DOB,
    phone: '555-0100',
    licenseType: 'car',
    ...overrides,
  };
}

function adultPayload(overrides: Record<string, unknown> = {}) {
  return {
    fullName: 'Adult Student',
    dateOfBirth: ADULT_DOB,
    phone: '555-0200',
    email: 'adult@example.com',
    licenseType: 'car',
    ...overrides,
  };
}

// Full mock sequence for a successful createStudent call: getTenantSettings
// (pre-transaction), then INSERT INTO students + INSERT INTO enrollments
// inside the transaction, then the getStudentById re-fetch at the end.
function mockCreateStudentSequence(studentId: string) {
  mockQuery.mockResolvedValueOnce(queryResult([])); // getTenantSettings - no row, falls back to default

  mockClientQuery
    .mockResolvedValueOnce(queryResult([])) // BEGIN
    .mockResolvedValueOnce(queryResult([{ id: studentId, tenant_id: TENANT_ID, date_of_birth: MINOR_DOB, email: null }])) // INSERT INTO students (no email provided, no duplicate-email check)
    .mockResolvedValueOnce(queryResult([{ id: 'enrollment-1', student_id: studentId, tenant_id: TENANT_ID, program_type: 'driver_training' }])) // INSERT INTO enrollments
    .mockResolvedValueOnce(queryResult([])); // COMMIT

  mockQuery
    .mockResolvedValueOnce(queryResult([{ id: studentId, tenant_id: TENANT_ID, date_of_birth: MINOR_DOB, email: null }])) // getStudentById: student row
    .mockResolvedValueOnce(queryResult([])) // tenant settings
    .mockResolvedValueOnce(queryResult([])) // guardian counts
    .mockResolvedValueOnce(queryResult([])) // guardians for student (minor, none linked)
    .mockResolvedValueOnce(queryResult([])) // outstanding fees
    .mockResolvedValueOnce(
      queryResult([{ id: 'enrollment-1', student_id: studentId, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active', hours_required: 6, completed: false }])
    ) // enrollments for student
    .mockResolvedValueOnce(queryResult([])) // tenant settings (attachProgressAndPayments)
    .mockResolvedValueOnce(queryResult([])) // lessons for enrollment
    .mockResolvedValueOnce(queryResult([])); // payments for enrollment
}

describe('student email optional for minors, required for adults', () => {
  beforeEach(() => {
    resetMockQuery();
    resetMockClient();
  });

  it('creates a minor student with no email', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    mockCreateStudentSequence('student-1');

    const res = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send(minorPayload());

    expect(res.status).toBe(201);
    const insertCall = mockClientQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO students')
    );
    expect(insertCall).toBeDefined();
  });

  it('creates a second minor sibling with no email under the same tenant', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    mockCreateStudentSequence('student-1');

    const res1 = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send(minorPayload({ fullName: 'Sibling One' }));
    expect(res1.status).toBe(201);

    mockRoleLookup('staff');
    mockCreateStudentSequence('student-2');

    const res2 = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send(minorPayload({ fullName: 'Sibling Two' }));
    expect(res2.status).toBe(201);
  });

  it('rejects creating an adult student with no email', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    mockQuery.mockResolvedValueOnce(queryResult([])); // getTenantSettings - resolves the tenant's timezone for the age check

    const res = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send(adultPayload({ email: undefined }));

    expect(res.status).toBe(400);
  });

  it('two adult students cannot share an email within a tenant', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    mockQuery.mockResolvedValueOnce(queryResult([])); // getTenantSettings (pre-transaction)
    mockClientQuery
      .mockResolvedValueOnce(queryResult([])) // BEGIN
      .mockResolvedValueOnce(queryResult([{ id: 'existing-student' }])) // duplicate-email check finds a match
      .mockResolvedValueOnce(queryResult([])); // ROLLBACK

    const res = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send(adultPayload({ email: 'shared@example.com' }));

    expect(res.status).toBe(400);
  });

  it('two students of any age sharing a non-null email are rejected (the partial index does not special-case age)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    mockRoleLookup('staff'); // requireRole's membership lookup runs first

    mockQuery.mockResolvedValueOnce(queryResult([])); // getTenantSettings (pre-transaction)
    mockClientQuery
      .mockResolvedValueOnce(queryResult([])) // BEGIN
      .mockResolvedValueOnce(queryResult([{ id: 'existing-minor' }])) // duplicate-email check finds a match
      .mockResolvedValueOnce(queryResult([])); // ROLLBACK

    const res = await request(app)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .send(minorPayload({ email: 'shared@example.com' }));

    expect(res.status).toBe(400);
  });

  it('updating an adult student email to empty is rejected', async () => {
    const studentService = await import('../services/studentService');

    // getStudentById's fetch-before-write pre-check (adult - no guardian-
    // count/guardians query, but outstanding fees always runs regardless
    // of age): 1. the student row 2. tenant settings (age calc)
    // 3. outstanding fees 4. enrollments for student
    // 5. tenant settings (attachProgressAndPayments) 6. lessons for
    // enrollment 7. payments for enrollment. Then updateStudent's own
    // age-check tenant-settings lookup.
    mockQuery
      .mockResolvedValueOnce(
        queryResult([{ id: 'student-3', tenant_id: TENANT_ID, date_of_birth: ADULT_DOB, email: 'adult@example.com' }])
      )
      .mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }]))
      .mockResolvedValueOnce(queryResult([])) // outstanding fees
      .mockResolvedValueOnce(queryResult([])) // enrollments for student - none
      .mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // updateStudent's own age-check tenant-settings lookup

    await expect(
      studentService.updateStudent('student-3', TENANT_ID, { email: '' })
    ).rejects.toThrow('Email is required for adult students');
  });
});
