import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

// recordVoid runs its own transaction since §73 (the void and its audit
// line commit together): the client's statements go to the same mockQuery,
// BEGIN/COMMIT/ROLLBACK and the hours of a program (§125: none) aside, so call indexes below read straight through.
vi.mock('../config/database', () => ({
  query: mockQuery,
  getClient: async () => ({
    query: (sql: string, params?: unknown[]) =>
      /^(BEGIN|COMMIT|ROLLBACK)$|^SELECT duration, lesson_type, status FROM lessons|FROM other_school_hours/.test(sql)
        ? Promise.resolve({ rows: [], rowCount: 0 })
        : mockQuery(sql, params),
    release: () => undefined,
  }),
}));

const TENANT_ID = '11111111-1111-4111-8111-111111111111'; // uuids: the canonical record (§73) validates them
const ENROLLMENT_ID = '22222222-2222-4222-8222-222222222222';
const STUDENT_ID = 'student-1';
const INSTRUCTOR_ID = '33333333-3333-4333-8333-333333333333';

describe('certificateService.getAwaitingCertificateWorklist', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  // Since fix/certificate-completion-dates the worklist query itself returns
  // the school's completion day (completion_date, text) and the age on that
  // day (age_at_completion, computed in SQL from date_of_birth). The rows
  // below are that shape; the SQL is proven against a real database in
  // certificateCompletionDatesRealDb.integration.test.ts.
  it('includes a completed enrollment whose student was a minor AS OF the completion date, even if they are an adult today', async () => {
    const { getAwaitingCertificateWorklist } = await import('../services/certificateService');

    // Completed 3 years ago at 17 (a minor) - an adult today, but
    // eligibility is the age on the completion day, never today's age.
    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(
        queryResult([
          {
            enrollment_id: ENROLLMENT_ID,
            student_id: STUDENT_ID,
            completion_date: '2023-12-21',
            age_at_completion: 17,
            student_name: 'Jane Minor',
            last_lesson_instructor_id: INSTRUCTOR_ID,
            assigned_instructor_id: null,
          },
        ])
      ) // the worklist query
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID, full_name: 'Coach Lee' }])); // instructor name lookup

    const worklist = await getAwaitingCertificateWorklist(TENANT_ID);

    expect(worklist).toHaveLength(1);
    expect(worklist[0].enrollmentId).toBe(ENROLLMENT_ID);
    expect(worklist[0].completedAt).toBe('2023-12-21');
    expect(worklist[0].suggestedInstructorId).toBe(INSTRUCTOR_ID);
    expect(worklist[0].suggestedInstructorName).toBe('Coach Lee');

    // The age is taken on the school's completion day, in the school's zone.
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toMatch(/age\(\(\(\(e\.completed_at AT TIME ZONE 'UTC'\) AT TIME ZONE \$2\)::date::text\)::date, s\.date_of_birth\)/);
    expect(params).toEqual([TENANT_ID, 'America/Los_Angeles']);
  });

  it('excludes a completed enrollment whose student was already an adult AS OF the completion date', async () => {
    const { getAwaitingCertificateWorklist } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]))
      .mockResolvedValueOnce(
        queryResult([
          {
            enrollment_id: ENROLLMENT_ID,
            student_id: STUDENT_ID,
            completion_date: '2026-12-21',
            age_at_completion: 25, // adult at completion
            student_name: 'John Adult',
            last_lesson_instructor_id: null,
            assigned_instructor_id: null,
          },
        ])
      );

    const worklist = await getAwaitingCertificateWorklist(TENANT_ID);
    expect(worklist).toHaveLength(0);
  });

  it('surfaces a completed classroom driver_education enrollment, defaulting the instructor to the home cohort teacher', async () => {
    const { getAwaitingCertificateWorklist } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]))
      .mockResolvedValueOnce(
        queryResult([
          {
            enrollment_id: ENROLLMENT_ID,
            student_id: STUDENT_ID,
            completion_date: '2026-12-21',
            age_at_completion: 16,
            student_name: 'Jane Minor',
            last_lesson_instructor_id: null, // classroom DE has no lessons
            cohort_teacher_instructor_id: INSTRUCTOR_ID,
            assigned_instructor_id: null,
          },
        ])
      )
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID, full_name: 'Ms. Rivera' }]));

    const worklist = await getAwaitingCertificateWorklist(TENANT_ID);

    expect(worklist).toHaveLength(1);
    expect(worklist[0].suggestedInstructorId).toBe(INSTRUCTOR_ID);
    expect(worklist[0].suggestedInstructorName).toBe('Ms. Rivera');
  });

  it('falls back to assigned_instructor_id when the enrollment has no completed lesson', async () => {
    const { getAwaitingCertificateWorklist } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]))
      .mockResolvedValueOnce(
        queryResult([
          {
            enrollment_id: ENROLLMENT_ID,
            student_id: STUDENT_ID,
            completion_date: '2026-12-21',
            age_at_completion: 16,
            student_name: 'Jane Minor',
            last_lesson_instructor_id: null,
            assigned_instructor_id: INSTRUCTOR_ID,
          },
        ])
      )
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID, full_name: 'Coach Lee' }]));

    const worklist = await getAwaitingCertificateWorklist(TENANT_ID);
    expect(worklist[0].suggestedInstructorId).toBe(INSTRUCTOR_ID);
  });
});

describe('certificateService.getDeReadyForIssuanceWorklist', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('surfaces a classroom enrollment with 4/4 attendance, not yet completed, as readyReason=attendance_complete', async () => {
    const { getDeReadyForIssuanceWorklist } = await import('../services/certificateService');

    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 16);

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(queryResult([])) // branch 1: completed DE, no cert - none
      .mockResolvedValueOnce(
        queryResult([{
          enrollment_id: ENROLLMENT_ID,
          student_id: STUDENT_ID,
          student_name: 'Jane Minor',
          date_of_birth: dob.toISOString(),
          cohort_teacher_instructor_id: INSTRUCTOR_ID,
          cohort_name: 'Fall Weekend Class',
          assigned_instructor_id: null,
        }])
      ) // branch 2: classroom, not completed - one candidate
      .mockResolvedValueOnce(
        queryResult([
          { enrollment_id: ENROLLMENT_ID, curriculum_day: 1 },
          { enrollment_id: ENROLLMENT_ID, curriculum_day: 2 },
          { enrollment_id: ENROLLMENT_ID, curriculum_day: 3 },
          { enrollment_id: ENROLLMENT_ID, curriculum_day: 4 },
        ])
      ) // getClassroomAttendanceSummaries - 4/4
      .mockResolvedValueOnce(
        queryResult([{ enrollment_id: ENROLLMENT_ID, last_session_date: '2026-08-15' }])
      ) // last attended session date
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID, full_name: 'Ms. Rivera' }])); // instructor name lookup

    const worklist = await getDeReadyForIssuanceWorklist(TENANT_ID);

    expect(worklist).toHaveLength(1);
    expect(worklist[0].readyAt).toBe('2026-08-15'); // a plain date, unshifted
    expect(worklist[0].readyReason).toBe('attendance_complete');
    expect(worklist[0].deDeliveryMode).toBe('classroom');
    expect(worklist[0].cohortName).toBe('Fall Weekend Class');
    expect(worklist[0].suggestedInstructorName).toBe('Ms. Rivera');
  });

  it('excludes a classroom enrollment with fewer than 4 days attended', async () => {
    const { getDeReadyForIssuanceWorklist } = await import('../services/certificateService');

    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 16);

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(queryResult([])) // branch 1
      .mockResolvedValueOnce(
        queryResult([{
          enrollment_id: ENROLLMENT_ID,
          student_id: STUDENT_ID,
          student_name: 'Jane Minor',
          date_of_birth: dob.toISOString(),
          cohort_teacher_instructor_id: null,
          cohort_name: 'Fall Weekend Class',
          assigned_instructor_id: null,
        }])
      ) // branch 2
      .mockResolvedValueOnce(
        queryResult([
          { enrollment_id: ENROLLMENT_ID, curriculum_day: 1 },
          { enrollment_id: ENROLLMENT_ID, curriculum_day: 2 },
        ])
      ); // only 2/4 days

    const worklist = await getDeReadyForIssuanceWorklist(TENANT_ID);
    expect(worklist).toHaveLength(0);
  });

  it('surfaces a completed online enrollment with no certificate as readyReason=completed', async () => {
    const { getDeReadyForIssuanceWorklist } = await import('../services/certificateService');

    const completedAt = new Date();
    const dob = new Date(completedAt);
    dob.setFullYear(dob.getFullYear() - 17);

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(
        queryResult([{
          enrollment_id: ENROLLMENT_ID,
          student_id: STUDENT_ID,
          de_delivery_mode: 'online',
          ready_date: '2026-12-21',
          ready_instant: completedAt,
          student_name: 'Jamie Online',
          date_of_birth: dob.toISOString(),
          cohort_teacher_instructor_id: null,
          cohort_name: null,
          assigned_instructor_id: INSTRUCTOR_ID,
        }])
      ) // branch 1: completed DE - one online student
      .mockResolvedValueOnce(queryResult([])) // branch 2: classroom candidates - none
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID, full_name: 'Coach Lee' }])); // instructor name lookup

    const worklist = await getDeReadyForIssuanceWorklist(TENANT_ID);

    expect(worklist).toHaveLength(1);
    expect(worklist[0].readyAt).toBe('2026-12-21');
    expect(worklist[0].readyReason).toBe('completed');
    expect(worklist[0].deDeliveryMode).toBe('online');
    // The school's day is resolved in SQL, in the school's zone.
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toMatch(/\(\(e\.completed_at AT TIME ZONE 'UTC'\) AT TIME ZONE \$2\)::date::text AS ready_date/);
    expect(params).toEqual([TENANT_ID, 'America/Los_Angeles']);
    expect(worklist[0].suggestedInstructorName).toBe('Coach Lee');
  });

  // Regression coverage for the bug this fixes: an earlier version of
  // this function wrongly inherited the BTW worklist's minors-only
  // surfacing rule, making every adult DE completion permanently
  // invisible here with no error. DE certificates (DL 400B/400C) have no
  // minors-only requirement - adults take DE too, and recordCertificate
  // itself has never been age-gated for any program.
  it('includes an adult student (unlike the BTW worklist, this one is never age-filtered)', async () => {
    const { getDeReadyForIssuanceWorklist } = await import('../services/certificateService');

    const completedAt = new Date();
    const dob = new Date(completedAt);
    dob.setFullYear(dob.getFullYear() - 25); // adult

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(
        queryResult([{
          enrollment_id: ENROLLMENT_ID,
          student_id: STUDENT_ID,
          de_delivery_mode: 'online',
          ready_date: '2026-12-21',
          ready_instant: completedAt,
          student_name: 'Adult Student',
          date_of_birth: dob.toISOString(),
          cohort_teacher_instructor_id: null,
          cohort_name: null,
          assigned_instructor_id: null,
        }])
      )
      .mockResolvedValueOnce(queryResult([])); // branch 2 - no instructor ids to resolve since both are null, so the instructor lookup query never fires

    const worklist = await getDeReadyForIssuanceWorklist(TENANT_ID);

    expect(worklist).toHaveLength(1);
    expect(worklist[0].studentName).toBe('Adult Student');
    expect(worklist[0].readyReason).toBe('completed');
  });
});

describe('certificateService.recordCertificate', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('records a certificate for a completed enrollment, no age check, defaulting the instructor from the most recent completed lesson', async () => {
    const { recordCertificate } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID,
          program_type: 'driver_training', completed: true, assigned_instructor_id: null,
        }])
      ) // enrollment lookup
      .mockResolvedValueOnce(queryResult([{ date_of_birth: '2000-01-01' }])) // student-dob-optional: DOB-on-file check
      .mockResolvedValueOnce(queryResult([])) // no existing certificate for this enrollment
      .mockResolvedValueOnce(queryResult([])) // serial not in use
      .mockResolvedValueOnce(queryResult([{ instructor_id: INSTRUCTOR_ID }])) // default instructor lookup
      .mockResolvedValueOnce(queryResult([])) // §74: serial not in the school's stock (records as before)
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // §73: tenant zone for the canonical record
      .mockResolvedValueOnce(queryResult([{ program_type: 'driver_training', completion_date: '2026-07-31' }])) // §73: enrollment facts
      .mockResolvedValueOnce(queryResult([{ identity_id: null }])) // §73: preparer = approver identity (one lookup)
      .mockResolvedValueOnce(
        queryResult([{
          id: 'cert-1',
          tenant_id: TENANT_ID,
          enrollment_id: ENROLLMENT_ID,
          serial_number: 'CS7218767',
          form_type: 'DL_400D',
          issue_date: '2026-08-01',
          status: 'issued',
          issued_by_instructor_id: INSTRUCTOR_ID,
          recorded_by: 'user-1',
          completion_hash: 'abc123',
        }])
      ); // INSERT

    const certificate = await recordCertificate(
      ENROLLMENT_ID,
      TENANT_ID,
      { serialNumber: 'CS7218767', issueDate: '2026-08-01' },
      'user-1'
    );

    expect(certificate.serialNumber).toBe('CS7218767');
    expect(certificate.formType).toBe('DL_400D');
    expect(certificate.issuedByInstructorId).toBe(INSTRUCTOR_ID);
    expect(certificate.completionHash).toBe('abc123');

    const [insertSql, insertParams] = mockQuery.mock.calls[9];
    expect(insertSql).toMatch(/form_type/);
    expect(insertParams).toContain('DL_400D');
  });

  // student-dob-optional (rule 3): completion itself already requires a
  // DOB (see enrollmentService's own requireDateOfBirth calls), so this
  // is normally unreachable - but DOB can be cleared again afterward via
  // updateStudent, so recordCertificate checks it directly too.
  it('rejects recording a certificate when the student has no date of birth on file, with a DOB_REQUIRED code', async () => {
    const { recordCertificate } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID,
          program_type: 'driver_training', completed: true, assigned_instructor_id: null,
        }])
      ) // enrollment lookup
      .mockResolvedValueOnce(queryResult([{ date_of_birth: null }])); // DOB-on-file check: none

    await expect(
      recordCertificate(ENROLLMENT_ID, TENANT_ID, { serialNumber: 'CS1', issueDate: '2026-08-01' }, 'user-1')
    ).rejects.toMatchObject({ statusCode: 400, code: 'DOB_REQUIRED' });
  });

  it('rejects recording a certificate for a driver_education enrollment with no delivery mode set', async () => {
    const { recordCertificate } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID,
          program_type: 'driver_education', de_delivery_mode: null, completed: true, assigned_instructor_id: null,
        }])
      )
      .mockResolvedValueOnce(queryResult([{ date_of_birth: '2000-01-01' }])) // student-dob-optional: DOB-on-file check
      .mockResolvedValueOnce(queryResult([])) // no existing certificate for this enrollment
      .mockResolvedValueOnce(queryResult([])) // serial not in use
      .mockResolvedValueOnce(queryResult([])) // default instructor lookup: no completed lesson
      .mockResolvedValueOnce(queryResult([])); // default instructor lookup: no home cohort either

    await expect(
      recordCertificate(ENROLLMENT_ID, TENANT_ID, { serialNumber: 'CS1', issueDate: '2026-08-01' }, 'user-1')
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('records a classroom driver_education certificate as DL_400B', async () => {
    const { recordCertificate } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID,
          program_type: 'driver_education', de_delivery_mode: 'classroom', completed: true, assigned_instructor_id: null,
        }])
      )
      .mockResolvedValueOnce(queryResult([{ date_of_birth: '2000-01-01' }])) // student-dob-optional: DOB-on-file check
      .mockResolvedValueOnce(queryResult([])) // no existing certificate for this enrollment
      .mockResolvedValueOnce(queryResult([])) // serial not in use
      .mockResolvedValueOnce(queryResult([])) // default instructor lookup: no completed lesson
      .mockResolvedValueOnce(queryResult([{ teacher_instructor_id: INSTRUCTOR_ID }])) // home cohort's teacher
      .mockResolvedValueOnce(queryResult([])) // §74: serial not in stock
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // §73: tenant zone
      .mockResolvedValueOnce(queryResult([])) // §73: enrollment facts
      .mockResolvedValueOnce(queryResult([])) // §73: identity lookup
      .mockResolvedValueOnce(
        queryResult([{
          id: 'cert-de-1',
          tenant_id: TENANT_ID,
          enrollment_id: ENROLLMENT_ID,
          serial_number: 'CS-DE-1',
          form_type: 'DL_400B',
          issue_date: '2026-08-01',
          status: 'issued',
          issued_by_instructor_id: INSTRUCTOR_ID,
          recorded_by: 'user-1',
          completion_hash: 'def456',
        }])
      ); // INSERT

    const certificate = await recordCertificate(
      ENROLLMENT_ID,
      TENANT_ID,
      { serialNumber: 'CS-DE-1', issueDate: '2026-08-01' },
      'user-1'
    );

    expect(certificate.formType).toBe('DL_400B');
    expect(certificate.issuedByInstructorId).toBe(INSTRUCTOR_ID);

    const [insertSql, insertParams] = mockQuery.mock.calls[10];
    expect(insertSql).toMatch(/form_type/);
    expect(insertParams).toContain('DL_400B');
  });

  it('records an online driver_education certificate as DL_400C', async () => {
    const { recordCertificate } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(
        queryResult([{
          id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID,
          program_type: 'driver_education', de_delivery_mode: 'online', completed: true, assigned_instructor_id: null,
        }])
      )
      .mockResolvedValueOnce(queryResult([{ date_of_birth: '2000-01-01' }])) // student-dob-optional: DOB-on-file check
      .mockResolvedValueOnce(queryResult([])) // no existing certificate for this enrollment
      .mockResolvedValueOnce(queryResult([])) // serial not in use
      .mockResolvedValueOnce(queryResult([])) // default instructor lookup: no completed lesson
      .mockResolvedValueOnce(queryResult([])) // default instructor lookup: no home cohort (online has none)
      .mockResolvedValueOnce(queryResult([])) // §74: serial not in stock
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // §73: tenant zone
      .mockResolvedValueOnce(queryResult([])) // §73: enrollment facts
      .mockResolvedValueOnce(queryResult([])) // §73: identity lookup
      .mockResolvedValueOnce(
        queryResult([{
          id: 'cert-de-2',
          tenant_id: TENANT_ID,
          enrollment_id: ENROLLMENT_ID,
          serial_number: 'CS-DE-2',
          form_type: 'DL_400C',
          issue_date: '2026-08-01',
          status: 'issued',
          issued_by_instructor_id: null,
          recorded_by: 'user-1',
          completion_hash: 'ghi789',
        }])
      ); // INSERT

    const certificate = await recordCertificate(
      ENROLLMENT_ID,
      TENANT_ID,
      { serialNumber: 'CS-DE-2', issueDate: '2026-08-01' },
      'user-1'
    );

    expect(certificate.formType).toBe('DL_400C');

    const [insertSql, insertParams] = mockQuery.mock.calls[10];
    expect(insertSql).toMatch(/form_type/);
    expect(insertParams).toContain('DL_400C');
  });

  it('rejects recording a certificate for a not-yet-completed enrollment', async () => {
    const { recordCertificate } = await import('../services/certificateService');

    mockQuery.mockResolvedValueOnce(
      queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, completed: false }])
    );

    await expect(
      recordCertificate(ENROLLMENT_ID, TENANT_ID, { serialNumber: 'CS1', issueDate: '2026-08-01' }, 'user-1')
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects recording a second certificate for the same enrollment (409)', async () => {
    const { recordCertificate } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(
        queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, completed: true }])
      )
      .mockResolvedValueOnce(queryResult([{ date_of_birth: '2000-01-01' }])) // student-dob-optional: DOB-on-file check
      .mockResolvedValueOnce(queryResult([{ id: 'existing-cert' }])); // already has one

    await expect(
      recordCertificate(ENROLLMENT_ID, TENANT_ID, { serialNumber: 'CS1', issueDate: '2026-08-01' }, 'user-1')
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('rejects a serial number already recorded for this tenant', async () => {
    const { recordCertificate } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(
        queryResult([{ id: ENROLLMENT_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, completed: true }])
      )
      .mockResolvedValueOnce(queryResult([{ date_of_birth: '2000-01-01' }])) // student-dob-optional: DOB-on-file check
      .mockResolvedValueOnce(queryResult([])) // no existing cert for this enrollment
      .mockResolvedValueOnce(queryResult([{ id: 'other-cert' }])); // serial already used

    await expect(
      recordCertificate(ENROLLMENT_ID, TENANT_ID, { serialNumber: 'CS1', issueDate: '2026-08-01' }, 'user-1')
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('certificateService.recordVoid', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('records a void certificate with no enrollment, using the NOT_APPLICABLE form-type sentinel', async () => {
    const { recordVoid } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(queryResult([])) // serial not in use
      .mockResolvedValueOnce(queryResult([])) // §74: serial not in stock
      .mockResolvedValueOnce(
        queryResult([{
          id: 'cert-void-1',
          tenant_id: TENANT_ID,
          enrollment_id: null,
          serial_number: 'CS9999999',
          form_type: 'NOT_APPLICABLE',
          issue_date: '2026-08-01',
          status: 'void',
          void_reason: 'Damaged in storage',
          issued_by_instructor_id: null,
          recorded_by: 'user-1',
        }])
      )
      .mockResolvedValueOnce(queryResult([])); // §73: audit line (certificate.blank_voided)

    const certificate = await recordVoid(
      TENANT_ID,
      { serialNumber: 'CS9999999', voidReason: 'Damaged in storage', issueDate: '2026-08-01' },
      'user-1'
    );

    expect(certificate.status).toBe('void');
    expect(certificate.enrollmentId).toBeNull();
    expect(certificate.voidReason).toBe('Damaged in storage');
    expect(certificate.formType).toBe('NOT_APPLICABLE');

    const [insertSql, insertParams] = mockQuery.mock.calls[2];
    expect(insertSql).toMatch(/form_type/);
    expect(insertParams).toContain('NOT_APPLICABLE');
  });

  it('rejects a duplicate serial number', async () => {
    const { recordVoid } = await import('../services/certificateService');

    mockQuery.mockResolvedValueOnce(queryResult([{ id: 'existing' }]));

    await expect(
      recordVoid(TENANT_ID, { serialNumber: 'CS1', voidReason: 'Lost', issueDate: '2026-08-01' }, 'user-1')
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('certificateService.getCertificateDetail', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('assembles school, student, instructor, and dates for an issued certificate, resolved in tenant time', async () => {
    const { getCertificateDetail } = await import('../services/certificateService');

    // Since fix/certificate-completion-dates, settings are read FIRST (the
    // query needs the school's timezone) and every date arrives as
    // YYYY-MM-DD text: completion_date is the school's day of completed_at.
    mockQuery
      .mockResolvedValueOnce(
        queryResult([{
          tenant_id: TENANT_ID,
          timezone: 'America/Los_Angeles',
          business_name: 'Budget Driving School',
          license_number: 'E1234',
          address_line1: '123 Main St',
          address_line2: null,
          city: 'Sacramento',
          state: 'CA',
          zip_code: '95814',
          support_phone: '916-555-0100',
        }])
      ) // getTenantSettings
      .mockResolvedValueOnce(
        queryResult([{
          id: 'cert-1',
          serial_number: 'CS1000001',
          form_type: 'DL_400D',
          status: 'issued',
          issue_date: '2026-08-20',
          student_name: 'Ruby Sandoval',
          date_of_birth: '2009-05-10',
          completion_date: '2026-08-19',
          instructor_name: 'Coach Lee',
          instructor_license_number: 'INS-555',
        }])
      ); // certificate detail join

    const detail = await getCertificateDetail('cert-1', TENANT_ID);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toMatch(/\(\(e\.completed_at AT TIME ZONE 'UTC'\) AT TIME ZONE \$3\)::date::text AS completion_date/);
    expect(sql).toMatch(/c\.issue_date::text AS issue_date/);
    expect(sql).toMatch(/s\.date_of_birth::text AS date_of_birth/);
    expect(params).toEqual(['cert-1', TENANT_ID, 'America/Los_Angeles']);

    expect(detail.serialNumber).toBe('CS1000001');
    expect(detail.formType).toBe('DL_400D');
    expect(detail.school.businessName).toBe('Budget Driving School');
    expect(detail.school.licenseNumber).toBe('E1234');
    expect(detail.student.fullName).toBe('Ruby Sandoval');
    expect(detail.student.dateOfBirthLocal).toBe('May 10, 2009');
    expect(detail.completionDateLocal).toBe('August 19, 2026');
    expect(detail.issueDateLocal).toBe('August 20, 2026');
    expect(detail.instructor).toEqual({ fullName: 'Coach Lee', licenseNumber: 'INS-555' });
  });

  it('rejects viewing a void certificate - it was never issued to a student', async () => {
    const { getCertificateDetail } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(
        queryResult([{
          id: 'cert-void-1',
          serial_number: 'CS9999999',
          form_type: 'NOT_APPLICABLE',
          status: 'void',
          issue_date: '2026-08-20',
          student_name: null,
          date_of_birth: null,
          completion_date: null,
          instructor_name: null,
          instructor_license_number: null,
        }])
      );

    await expect(getCertificateDetail('cert-void-1', TENANT_ID)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects an unknown certificate id (404)', async () => {
    const { getCertificateDetail } = await import('../services/certificateService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(queryResult([]));

    await expect(getCertificateDetail('missing', TENANT_ID)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('certificateService.getIssuedVoidCounts', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('returns issued and void counts from grouped rows', async () => {
    const { getIssuedVoidCounts } = await import('../services/certificateService');

    mockQuery.mockResolvedValueOnce(
      queryResult([
        { status: 'issued', count: '5' },
        { status: 'void', count: '2' },
      ])
    );

    const counts = await getIssuedVoidCounts(TENANT_ID);
    expect(counts).toEqual({ issued: 5, void: 2 });
  });

  it('defaults to zero for a status with no rows', async () => {
    const { getIssuedVoidCounts } = await import('../services/certificateService');

    mockQuery.mockResolvedValueOnce(queryResult([{ status: 'issued', count: '3' }]));

    const counts = await getIssuedVoidCounts(TENANT_ID);
    expect(counts).toEqual({ issued: 3, void: 0 });
  });
});

describe('certificateService.getIssuedLog', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('returns an issued record with student and instructor names joined in', async () => {
    const { getIssuedLog } = await import('../services/certificateService');

    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // §73: tenant zone (voided-on date)
    mockQuery.mockResolvedValueOnce(
      queryResult([
        {
          id: 'cert-1',
          serial_number: 'CS0000001',
          status: 'issued',
          form_type: 'DL_400D',
          issue_date: '2026-08-01',
          void_reason: null,
          student_id: STUDENT_ID,
          student_name: 'Leo Whitfield',
          instructor_id: INSTRUCTOR_ID,
          instructor_name: 'Devon Ashby',
        },
      ])
    );

    const log = await getIssuedLog(TENANT_ID);

    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      id: 'cert-1',
      serialNumber: 'CS0000001',
      status: 'issued',
      formType: 'DL_400D',
      studentName: 'Leo Whitfield',
      instructorName: 'Devon Ashby',
    });
  });

  it('carries formType for a DE certificate too - the program-tab filter discriminator on this ONE unified log', async () => {
    const { getIssuedLog } = await import('../services/certificateService');

    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // §73: tenant zone (voided-on date)
    mockQuery.mockResolvedValueOnce(
      queryResult([
        {
          id: 'cert-de-1',
          serial_number: 'CS-DE-1',
          status: 'issued',
          form_type: 'DL_400B',
          issue_date: '2026-08-01',
          void_reason: null,
          student_id: STUDENT_ID,
          student_name: 'Jane Minor',
          instructor_id: INSTRUCTOR_ID,
          instructor_name: 'Ms. Rivera',
        },
      ])
    );

    const log = await getIssuedLog(TENANT_ID);
    expect(log[0].formType).toBe('DL_400B');
  });

  // A void record has no enrollment_id and no issued_by_instructor_id by
  // construction (recordVoid inserts both NULL) - the LEFT JOINs correctly
  // resolve to null student/instructor fields, never a join failure that
  // drops the row.
  it('returns a void record with null student and instructor fields', async () => {
    const { getIssuedLog } = await import('../services/certificateService');

    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // §73: tenant zone (voided-on date)
    mockQuery.mockResolvedValueOnce(
      queryResult([
        {
          id: 'cert-2',
          serial_number: 'CS0000099',
          status: 'void',
          issue_date: '2026-08-29',
          void_reason: 'Damaged during printing',
          student_id: null,
          student_name: null,
          instructor_id: null,
          instructor_name: null,
        },
      ])
    );

    const log = await getIssuedLog(TENANT_ID);

    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      id: 'cert-2',
      status: 'void',
      voidReason: 'Damaged during printing',
      studentId: null,
      studentName: null,
      instructorId: null,
      instructorName: null,
    });
  });

  it('returns an empty array when nothing has been recorded', async () => {
    const { getIssuedLog } = await import('../services/certificateService');

    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // §73: tenant zone (voided-on date)
    mockQuery.mockResolvedValueOnce(queryResult([]));

    const log = await getIssuedLog(TENANT_ID);
    expect(log).toEqual([]);
  });
});
