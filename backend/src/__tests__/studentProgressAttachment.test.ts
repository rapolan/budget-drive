import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, mockQueryNoHoursElsewhere, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQueryNoHoursElsewhere }));
vi.mock('../services/extraLessons', () => import('./mocks/noExtraLessons'));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const STUDENT_ID = '44444444-4444-4444-4444-444444444444';

function signToken(userId: string, role = 'staff') {
  return jwt.sign(
    { userId, tenantId: TENANT_ID, email: `${userId}@example.com`, role },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

const tenYearsAgo = new Date();
tenYearsAgo.setFullYear(tenYearsAgo.getFullYear() - 10);

describe('GET /api/v1/students - progress attachment', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  const ENROLLMENT_ID = '77777777-7777-7777-7777-777777777777';

  it('attaches computed progress to every student in the list response', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    // getAllStudents: count, student rows, then attachProgress's own
    // sequence - tenant settings, active driver_training enrollments batch,
    // lessons for those enrollments, guardian counts.
    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: ENROLLMENT_ID, student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active', hours_required: 6, completed: false }])
    ); // active driver_training enrollments batch
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(
      queryResult([{ enrollment_id: ENROLLMENT_ID, status: 'completed', duration: 270, cost: 150, lesson_type: 'behind_wheel' }])
    ); // lessons for those enrollments
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched payments for those enrollments
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians (minor, none linked)

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const student = res.body.data[0];
    expect(student.progress).toBeDefined();
    expect(student.progress.track).toBe('hours');
    expect(student.progress.hoursCompleted).toBe(4.5);

    const lessonsCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('SELECT enrollment_id, status, duration')
    );
    expect(lessonsCall).toBeDefined();
    const [, params] = lessonsCall!;
    expect(params[0]).toBe(TENANT_ID);
    expect(params[1]).toEqual([ENROLLMENT_ID]);
  });

  // Regression: the Students list's History column (AuditColumn) reads
  // student.createdByName/updatedByName, but getAllStudents never resolved
  // those from created_by/updated_by - the column always fell back to
  // "Unknown" for every student, seeded or not, because the field was
  // simply never present on the response.
  it('resolves createdByName/updatedByName from a users join in the list response', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: STUDENT_ID,
        tenant_id: TENANT_ID,
        date_of_birth: tenYearsAgo.toISOString(),
        created_by_name: 'System Admin',
        updated_by_name: 'System Admin',
      }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // active driver_training enrollments batch (none)
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians (minor, none linked)

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].createdByName).toBe('System Admin');
    expect(res.body.data[0].updatedByName).toBe('System Admin');

    const studentsCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('FROM students') && sql.includes('LEFT JOIN')
    );
    expect(studentsCall).toBeDefined();
    const [studentsSql] = studentsCall!;
    expect(studentsSql).toMatch(/LEFT JOIN users/i);
    expect(studentsSql).toMatch(/created_by_name/i);
    expect(studentsSql).toMatch(/updated_by_name/i);
  });

  it('createdByName/updatedByName are null (not "Unknown" server-side) when the audit user has no name to resolve', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: STUDENT_ID,
        tenant_id: TENANT_ID,
        date_of_birth: tenYearsAgo.toISOString(),
        created_by_name: null,
        updated_by_name: null,
      }])
    ); // student rows - e.g. created_by was never set (older/seed data)
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // active driver_training enrollments batch (none)
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians (minor, none linked)

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].createdByName).toBeNull();
    expect(res.body.data[0].updatedByName).toBeNull();
  });

  // Regression: the Students list status column's amber "Outstanding Fee"
  // flag reads student.hasOutstandingFee/outstandingFeeAmount, attached in
  // the SAME batched list response getAllStudents already builds - not a
  // second round trip the frontend has to join client-side.
  it('attaches hasOutstandingFee/outstandingFeeAmount from the batched outstanding-fees query', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // active driver_training enrollments batch (none)
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts (minor, none linked)
    mockQuery.mockResolvedValueOnce(
      queryResult([{ student_id: STUDENT_ID, amount: '50.00' }, { student_id: STUDENT_ID, amount: '25.50' }])
    ); // batched outstanding fees - two flags for this student
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians (minor, none linked)

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].hasOutstandingFee).toBe(true);
    expect(res.body.data[0].outstandingFeeAmount).toBe(75.5);
  });

  it('hasOutstandingFee is false and outstandingFeeAmount is 0 when a student has no outstanding fee flags', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // active driver_training enrollments batch (none)
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees - none
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians (minor, none linked)

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].hasOutstandingFee).toBe(false);
    expect(res.body.data[0].outstandingFeeAmount).toBe(0);
  });

  // Regression: the Contact column's guardian-contact fallback
  // (getStudentContactDisplay on the frontend) needs student.primaryGuardian
  // attached for a minor - previously the list response had no guardian
  // contact info at all, only a boolean needsGuardian.
  it('attaches primaryGuardian (email/phone) from the batched primary-guardian query for a minor', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString(), email: null, phone: null }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // active driver_training enrollments batch (none)
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([{ student_id: STUDENT_ID, count: '1' }])); // batched guardian counts - one linked
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(
      queryResult([{ student_id: STUDENT_ID, id: 'guardian-1', first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com', phone: '555-2222', is_primary: true }])
    ); // batched primary guardians

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].primaryGuardian).toMatchObject({
      id: 'guardian-1',
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      phone: '555-2222',
    });
  });

  it('attaches computed progress to a single student detail response', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    // getStudentById: student row, tenant settings (age calc), guardian
    // counts (minor), guardians for student (minor), outstanding fees,
    // getEnrollmentsForStudent's tenant settings (read before its SELECT,
    // for the school-day completionDate), enrollments for student, then
    // attachProgressAndPayments' lessons + payments.
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student row
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardian counts (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardians for student (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (getEnrollmentsForStudent)
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: ENROLLMENT_ID, student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active', hours_required: 6, completed: false }])
    ); // enrollments for student
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons for enrollment (none)
    mockQuery.mockResolvedValueOnce(queryResult([])); // payments for enrollment (none)

    const res = await request(app)
      .get(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.progress).toBeDefined();
    expect(res.body.data.progress.track).toBe('hours');
    expect(res.body.data.progress.hoursCompleted).toBe(0);
  });

  it('resolves createdByName/updatedByName from a users join in the detail response', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: STUDENT_ID,
        tenant_id: TENANT_ID,
        date_of_birth: tenYearsAgo.toISOString(),
        created_by_name: 'System Admin',
        updated_by_name: 'System Admin',
      }])
    ); // student row
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardian counts (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardians for student (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (getEnrollmentsForStudent)
    mockQuery.mockResolvedValueOnce(queryResult([])); // enrollments for student (none)

    const res = await request(app)
      .get(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.createdByName).toBe('System Admin');
    expect(res.body.data.updatedByName).toBe('System Admin');

    const studentCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('FROM students')
    );
    expect(studentCall).toBeDefined();
    const [studentSql] = studentCall!;
    expect(studentSql).toMatch(/LEFT JOIN users/i);
    expect(studentSql).toMatch(/created_by_name/i);
    expect(studentSql).toMatch(/updated_by_name/i);
  });

  // Regression coverage: a completed driver_training enrollment previously
  // vanished from the list entirely (getActiveDriverTrainingEnrollmentsBatch
  // only ever matched status = 'active'), so activeEnrollment came back
  // null and studentStatus.ts's `if (!activeEnrollment)` branch fired
  // before the `if (activeEnrollment.completed)` branch could ever be
  // reached - "Completed" was unreachable for the case it exists to
  // describe. getDisplayDriverTrainingEnrollmentsBatch now resolves the
  // active enrollment if one exists, else falls back to the most recently
  // completed one.
  it('a student whose only driver_training enrollment is completed still shows a completed enrollment in the list response', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    const completedAt = new Date('2026-08-01T00:00:00.000Z');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: ENROLLMENT_ID,
        student_id: STUDENT_ID,
        tenant_id: TENANT_ID,
        program_type: 'driver_training',
        status: 'completed',
        hours_required: 6,
        completed: true,
        completed_at: completedAt.toISOString(),
        completion_reason: 'Finished all required hours',
      }])
    ); // getDisplayDriverTrainingEnrollmentsBatch - resolves the completed enrollment, not null
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(
      queryResult([{ enrollment_id: ENROLLMENT_ID, status: 'completed', duration: 360, cost: 300, lesson_type: 'behind_wheel' }])
    ); // lessons for that enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched payments
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const student = res.body.data[0];
    expect(student.activeEnrollment).not.toBeNull();
    expect(student.activeEnrollment.completed).toBe(true);
    expect(student.activeEnrollment.status).toBe('completed');
    expect(student.progress.track).toBe('completed');
  });

  // Follow-up regression coverage: withdrawn/inactive/suspended have the
  // identical bug as completed did - getActiveDriverTrainingEnrollmentsBatch's
  // literal status = 'active' filter meant NONE of these three ever
  // reached the student list either, so studentStatus.ts's dedicated
  // branches for them were unreachable. getDisplayDriverTrainingEnrollmentsBatch's
  // WHERE clause was widened to consider every status, not just active/completed.
  it('a student whose only driver_training enrollment is withdrawn shows it in the list response, with the withdrawal reason', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: ENROLLMENT_ID,
        student_id: STUDENT_ID,
        tenant_id: TENANT_ID,
        program_type: 'driver_training',
        status: 'withdrawn',
        hours_required: 6,
        completed: false,
        completed_at: null,
        completion_reason: null,
        withdrawn_reason: 'Moved out of state',
      }])
    ); // getDisplayDriverTrainingEnrollmentsBatch - resolves the withdrawn enrollment, not null
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons for that enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched payments
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const student = res.body.data[0];
    expect(student.activeEnrollment).not.toBeNull();
    expect(student.activeEnrollment.status).toBe('withdrawn');
    expect(student.activeEnrollment.withdrawnReason).toBe('Moved out of state');
  });

  it('a student whose only driver_training enrollment is inactive shows it in the list response', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: ENROLLMENT_ID,
        student_id: STUDENT_ID,
        tenant_id: TENANT_ID,
        program_type: 'driver_training',
        status: 'inactive',
        hours_required: 6,
        completed: false,
        completed_at: null,
        completion_reason: null,
        withdrawn_reason: null,
      }])
    ); // getDisplayDriverTrainingEnrollmentsBatch - resolves the inactive enrollment, not null
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons for that enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched payments
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const student = res.body.data[0];
    expect(student.activeEnrollment).not.toBeNull();
    expect(student.activeEnrollment.status).toBe('inactive');
  });

  it('a student whose only driver_training enrollment is suspended shows it in the list response', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: ENROLLMENT_ID,
        student_id: STUDENT_ID,
        tenant_id: TENANT_ID,
        program_type: 'driver_training',
        status: 'suspended',
        hours_required: 6,
        completed: false,
        completed_at: null,
        completion_reason: null,
        withdrawn_reason: null,
      }])
    ); // getDisplayDriverTrainingEnrollmentsBatch - resolves the suspended enrollment, not null
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons for that enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched payments
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const student = res.body.data[0];
    expect(student.activeEnrollment).not.toBeNull();
    expect(student.activeEnrollment.status).toBe('suspended');
  });

  it('a student with no driver_training enrollment at all still shows activeEnrollment: null (No Active Enrollment)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDisplayDriverTrainingEnrollmentsBatch - no rows at all
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const student = res.body.data[0];
    expect(student.activeEnrollment).toBeNull();
    expect(student.progress).toBeUndefined();
  });

  it('a returning student with a completed enrollment AND a new active one shows the active enrollment, not the completed one', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    const NEW_ENROLLMENT_ID = '88888888-8888-8888-8888-888888888888';

    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    // getDisplayDriverTrainingEnrollmentsBatch's own SQL prioritizes
    // status = 'active' over completed_at DESC - the mock only needs to
    // return the row the real query would resolve to (the active one),
    // since this test exercises the service's consumption of that result,
    // not the SQL's own ORDER BY (verified separately, live, against the
    // real database - see the session's manual reproduction).
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: NEW_ENROLLMENT_ID,
        student_id: STUDENT_ID,
        tenant_id: TENANT_ID,
        program_type: 'driver_training',
        status: 'active',
        hours_required: 6,
        completed: false,
        completed_at: null,
        completion_reason: null,
      }])
    );
    mockQuery.mockResolvedValueOnce(queryResult([])); // getDeEnrollmentsBatch - no DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons for the new enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched payments
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const student = res.body.data[0];
    expect(student.activeEnrollment.id).toBe(NEW_ENROLLMENT_ID);
    expect(student.activeEnrollment.status).toBe('active');
    expect(student.activeEnrollment.completed).toBe(false);
  });
});

// attachProgress's DE awaiting-certificate flag - the age-as-of-completion
// check mirrors enrollmentService's own wasMinorAtCompletion pattern (see
// docs/ARCHITECTURE.md's Students-page section), computed here from the
// raw completedAt/certificateExists getDeEnrollmentsBatch now returns.
describe('GET /api/v1/students - DE awaiting-certificate flag', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  const DE_ENROLLMENT_ID = '99999999-9999-9999-9999-999999999999';

  function mockListSequence(deEnrollmentRow: Record<string, unknown> | null, dateOfBirthIso: string) {
    mockQuery.mockResolvedValueOnce(queryResult([{ count: '1' }])); // count
    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: dateOfBirthIso }])
    ); // student rows
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // active driver_training enrollments batch (none)
    mockQuery.mockResolvedValueOnce(queryResult(deEnrollmentRow ? [deEnrollmentRow] : [])); // getDeEnrollmentsBatch
    // lessons query is skipped (enrollmentIds is empty - no active BTW enrollment),
    // but the combined BTW+DE payments query now runs whenever there's a DE
    // enrollment id to look up, even with no BTW enrollment.
    if (deEnrollmentRow) {
      mockQuery.mockResolvedValueOnce(queryResult([])); // combined payments batch (no payments recorded)
    }
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([])); // batched primary guardians
  }

  it('sets deEnrollment.awaitingCertificate=true for a completed DE enrollment, minor at completion, no certificate', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    // Born so they were 16 as of completedAt (2026-01-01) but would be an
    // adult by today if age were (wrongly) evaluated as-of-today.
    mockListSequence(
      {
        id: DE_ENROLLMENT_ID,
        student_id: STUDENT_ID,
        status: 'completed',
        completed: true,
        completed_at: '2026-01-01T00:00:00.000Z',
        de_delivery_mode: 'online',
        manual_completed_hours: '30',
        cohort_name: null,
        certificate_id: null,
      },
      '2009-06-01T00:00:00.000Z'
    );

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].deEnrollment.awaitingCertificate).toBe(true);
  });

  it('sets deEnrollment.awaitingCertificate=false when a certificate already exists', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockListSequence(
      {
        id: DE_ENROLLMENT_ID,
        student_id: STUDENT_ID,
        status: 'completed',
        completed: true,
        completed_at: '2026-01-01T00:00:00.000Z',
        de_delivery_mode: 'online',
        manual_completed_hours: '30',
        cohort_name: null,
        certificate_id: 'cert-1',
      },
      '2009-06-01T00:00:00.000Z'
    );

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].deEnrollment.awaitingCertificate).toBe(false);
  });

  it('sets deEnrollment.awaitingCertificate=false for an adult at completion even with no certificate', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    // Born so they were already 18+ as of completedAt.
    mockListSequence(
      {
        id: DE_ENROLLMENT_ID,
        student_id: STUDENT_ID,
        status: 'completed',
        completed: true,
        completed_at: '2026-01-01T00:00:00.000Z',
        de_delivery_mode: 'online',
        manual_completed_hours: '30',
        cohort_name: null,
        certificate_id: null,
      },
      '2000-01-01T00:00:00.000Z'
    );

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].deEnrollment.awaitingCertificate).toBe(false);
  });

  it('sets deEnrollment.awaitingCertificate=false for a non-completed DE enrollment', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockListSequence(
      {
        id: DE_ENROLLMENT_ID,
        student_id: STUDENT_ID,
        status: 'active',
        completed: false,
        completed_at: null,
        de_delivery_mode: 'online',
        manual_completed_hours: '12',
        cohort_name: null,
        certificate_id: null,
      },
      '2009-06-01T00:00:00.000Z'
    );

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].deEnrollment.awaitingCertificate).toBe(false);
  });

  it('leaves deEnrollment null (no crash) when the student has no DE enrollment at all', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockListSequence(null, '2009-06-01T00:00:00.000Z');

    const res = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].deEnrollment).toBeNull();
  });
});

// getStudentById (the single-student detail read) resolves its display
// enrollment independently, in-memory from getEnrollmentsForStudent's
// already-fetched list - same bug, same fix, separate code path (see
// studentService.getStudentById).
describe('GET /api/v1/students/:id - display enrollment resolution', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('a student whose only enrollment is completed shows it as activeEnrollment, not null', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    const completedAt = new Date('2026-08-01T00:00:00.000Z');
    const ONLY_ENROLLMENT_ID = '77777777-7777-7777-7777-777777777099';

    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student row
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (age calc)
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardian counts (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardians for student (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (getEnrollmentsForStudent)
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: ONLY_ENROLLMENT_ID,
        student_id: STUDENT_ID,
        tenant_id: TENANT_ID,
        program_type: 'driver_training',
        status: 'completed',
        hours_required: 6,
        completed: true,
        completed_at: completedAt.toISOString(),
        completion_reason: 'Finished all required hours',
      }])
    ); // getEnrollmentsForStudent
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons
    mockQuery.mockResolvedValueOnce(queryResult([])); // payments

    const res = await request(app)
      .get(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.activeEnrollment).not.toBeNull();
    expect(res.body.data.activeEnrollment.completed).toBe(true);
    expect(res.body.data.progress.track).toBe('completed');
  });

  it('a student with no driver_training enrollment at all shows activeEnrollment: null', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student row
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardians for student (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (getEnrollmentsForStudent)
    mockQuery.mockResolvedValueOnce(queryResult([])); // getEnrollmentsForStudent - no rows

    const res = await request(app)
      .get(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.activeEnrollment).toBeNull();
    expect(res.body.data.progress).toBeUndefined();
  });

  it('a returning student with a completed enrollment AND a new active one shows the active enrollment', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    const OLD_ENROLLMENT_ID = '77777777-7777-7777-7777-777777777001';
    const NEW_ENROLLMENT_ID = '77777777-7777-7777-7777-777777777002';

    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student row
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardians for student (minor, none linked)
    mockQuery.mockResolvedValueOnce(queryResult([])); // outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (getEnrollmentsForStudent)
    mockQuery.mockResolvedValueOnce(
      queryResult([
        {
          id: OLD_ENROLLMENT_ID,
          student_id: STUDENT_ID,
          tenant_id: TENANT_ID,
          program_type: 'driver_training',
          status: 'completed',
          hours_required: 6,
          completed: true,
          completed_at: '2025-01-01T00:00:00.000Z',
          completion_reason: 'Finished all required hours',
        },
        {
          id: NEW_ENROLLMENT_ID,
          student_id: STUDENT_ID,
          tenant_id: TENANT_ID,
          program_type: 'driver_training',
          status: 'active',
          hours_required: 6,
          completed: false,
          completed_at: null,
          completion_reason: null,
        },
      ])
    ); // getEnrollmentsForStudent - both enrollments, old completed first
    // attachProgressAndPayments runs once for BOTH enrollments in this list
    // (getEnrollmentsForStudent attaches progress/paymentSummary to every
    // enrollment it returns, not just the resolved display one).
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons for both enrollments
    mockQuery.mockResolvedValueOnce(queryResult([])); // payments for both enrollments

    const res = await request(app)
      .get(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.activeEnrollment.id).toBe(NEW_ENROLLMENT_ID);
    expect(res.body.data.activeEnrollment.status).toBe('active');
    expect(res.body.data.activeEnrollment.completed).toBe(false);
  });

  it('hasCompletedInternalDe is true when the student has a completed driver_education enrollment', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    const DE_ENROLLMENT_ID = '77777777-7777-7777-7777-777777777003';

    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student row
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardians for student
    mockQuery.mockResolvedValueOnce(queryResult([])); // outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (getEnrollmentsForStudent)
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: DE_ENROLLMENT_ID,
        student_id: STUDENT_ID,
        tenant_id: TENANT_ID,
        program_type: 'driver_education',
        de_delivery_mode: 'online',
        status: 'completed',
        hours_required: 30,
        completed: true,
        completed_at: '2026-01-01T00:00:00.000Z',
        completion_reason: null,
        manual_completed_hours: 30,
      }])
    ); // getEnrollmentsForStudent - one completed DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons
    mockQuery.mockResolvedValueOnce(queryResult([])); // payments
    // Online DE - no classroom attendance query.

    const res = await request(app)
      .get(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.hasCompletedInternalDe).toBe(true);
  });

  it('hasCompletedInternalDe is false when the DE enrollment is not yet completed', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');
    const DE_ENROLLMENT_ID = '77777777-7777-7777-7777-777777777004';

    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student row
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardians for student
    mockQuery.mockResolvedValueOnce(queryResult([])); // outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (getEnrollmentsForStudent)
    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: DE_ENROLLMENT_ID,
        student_id: STUDENT_ID,
        tenant_id: TENANT_ID,
        program_type: 'driver_education',
        de_delivery_mode: 'online',
        status: 'active',
        hours_required: 30,
        completed: false,
        completed_at: null,
        completion_reason: null,
        manual_completed_hours: 12,
      }])
    ); // getEnrollmentsForStudent - one in-progress DE enrollment
    mockQuery.mockResolvedValueOnce(queryResult([])); // lessons
    mockQuery.mockResolvedValueOnce(queryResult([])); // payments

    const res = await request(app)
      .get(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.hasCompletedInternalDe).toBe(false);
  });

  it('hasCompletedInternalDe is false when the student has no driver_education enrollment at all', async () => {
    const { default: app } = await import('../app');
    const token = signToken('staff-1');

    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: STUDENT_ID, tenant_id: TENANT_ID, date_of_birth: tenYearsAgo.toISOString() }])
    ); // student row
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardian counts
    mockQuery.mockResolvedValueOnce(queryResult([])); // guardians for student
    mockQuery.mockResolvedValueOnce(queryResult([])); // outstanding fees
    mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, standard_lesson_length_minutes: 120 }])); // tenant settings (getEnrollmentsForStudent)
    mockQuery.mockResolvedValueOnce(queryResult([])); // getEnrollmentsForStudent - no rows

    const res = await request(app)
      .get(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.hasCompletedInternalDe).toBe(false);
  });
});
