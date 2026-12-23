import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import crypto from 'crypto';

/**
 * Real-Postgres proof of fix/certificate-completion-dates
 * (docs/ARCHITECTURE.md §97, docs/TESTING.md §2.134).
 *
 * enrollments.completed_at is a `timestamp without time zone` holding UTC.
 * Every completion date a person sees on the Certificates page, the
 * pre-filled issue date, and the "Completed" line on a viewed/printed
 * certificate must be the SCHOOL's calendar day - never the UTC day. A 5:30
 * PM completion in Los Angeles is stored as 01:30 the next day, and used to
 * show as that next day.
 *
 * Two schools, Los Angeles and New York. Run it three times, under
 * TZ=UTC, TZ=America/Los_Angeles and TZ=Pacific/Kiritimati (UTC+14): every
 * answer must be identical, because the day is resolved in SQL and read
 * back as text, never parsed into a JS Date.
 *
 * Fake data only. Gated behind TEST_DATABASE_URL (early return per test),
 * same convention as every other *RealDb.integration.test.ts file.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);

function parseDbUrl(url: string) {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
}

// Completion instants (UTC), and the school day each one is in.
const CASES = {
  evening: { utc: '2026-12-22 01:30:00', la: '2026-12-21', ny: '2026-12-21' }, // LA 5:30 PM, NY 8:30 PM on the 21st
  lateEvening: { utc: '2026-12-22 06:30:00', la: '2026-12-21', ny: '2026-12-22' }, // LA 10:30 PM on the 21st, NY 1:30 AM on the 22nd
  summer: { utc: '2026-07-16 00:30:00', la: '2026-07-15', ny: '2026-07-15' }, // LA 5:30 PM PDT, NY 8:30 PM EDT
  morning: { utc: '2026-12-21 17:00:00', la: '2026-12-21', ny: '2026-12-21' }, // LA 9:00 AM, NY noon - UTC day already right
  newYear: { utc: '2027-01-01 01:00:00', la: '2026-12-31', ny: '2026-12-31' }, // LA 5:00 PM on New Year's Eve
} as const;
type CaseName = keyof typeof CASES;

describe('real-Postgres: certificate completion dates are the school day (fix/certificate-completion-dates)', () => {
  let pool: Pool;
  let certificateService: typeof import('../services/certificateService');
  let classroomService: typeof import('../services/classroomService');

  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];

  let la: string;
  let ny: string;
  let laInstructor: string;
  // enrollment id per school per case
  const enrollmentIds: Record<string, Partial<Record<CaseName, string>>> = {};
  let laCertificateId: string;
  let laNewYearCertificateId: string;
  let laClassroomEnrollmentId: string;
  let turns18Evening: string;
  let turns18NextMorning: string;
  let leapDayEvening: string;
  let noDobEnrollment: string;

  async function makeTenant(label: string, timezone: string): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Completion Dates ${label}`, `completion-dates-${label}-${stamp}`, `completion-dates-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number) VALUES ($1, $2, $3, 'E0000')`,
      [tid, `Completion Dates ${label} School`, timezone]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeStudent(tid: string, name: string, dob: string): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
         VALUES ($1, $2, $3, 'Fake', $4) RETURNING id`,
        [tid, name, name.split(' ')[0], dob]
      )
    ).rows[0].id;
  }

  /** A completed online DE enrollment: shows on BOTH worklists (BTW list includes DE with a delivery mode). */
  async function makeCompletedOnlineDe(tid: string, name: string, completedAtUtc: string, dob = '2010-03-15'): Promise<string> {
    const studentId = await makeStudent(tid, name, dob);
    return (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, de_delivery_mode,
                                  manual_completed_hours, completed, completed_at, status)
         VALUES ($1, $2, 'driver_education', 30, 'online', 30, true, $3, 'completed') RETURNING id`,
        [tid, studentId, completedAtUtc]
      )
    ).rows[0].id;
  }

  async function issueCertificate(tid: string, enrollmentId: string, serial: string, issueDate: string): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO certificates (tenant_id, enrollment_id, serial_number, form_type, issue_date, status, issued_by_instructor_id)
         VALUES ($1, $2, $3, 'DL_400C', $4, 'issued', $5) RETURNING id`,
        [tid, enrollmentId, serial, issueDate, laInstructor]
      )
    ).rows[0].id;
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    const { vi } = await import('vitest');
    vi.resetModules();
    certificateService = await import('../services/certificateService');
    classroomService = await import('../services/classroomService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    la = await makeTenant('la', 'America/Los_Angeles');
    ny = await makeTenant('ny', 'America/New_York');

    laInstructor = (
      await pool.query(
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date)
         VALUES ($1, 'Fake Instructor', $2, '555-0199', '2026-01-01') RETURNING id`,
        [la, `instructor-${crypto.randomUUID()}@completion-dates.example.com`]
      )
    ).rows[0].id;
    const adminId = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Fake Admin') RETURNING id`, [
        `admin-${crypto.randomUUID()}@completion-dates.example.com`,
        PASSWORD_HASH,
      ])
    ).rows[0].id;
    users.push(adminId);

    for (const [tid, label] of [[la, 'LA'], [ny, 'NY']] as const) {
      enrollmentIds[tid] = {};
      for (const name of Object.keys(CASES) as CaseName[]) {
        enrollmentIds[tid][name] = await makeCompletedOnlineDe(tid, `${label}-${name} Student`, CASES[name].utc);
      }
    }

    // Issued certificates (LA): an evening completion and a New Year's Eve one.
    const certEnrollment = await makeCompletedOnlineDe(la, 'LA-certificate Student', CASES.evening.utc, '2010-01-01');
    laCertificateId = await issueCertificate(la, certEnrollment, `CD${stamp}A`, '2026-12-21');
    const newYearEnrollment = await makeCompletedOnlineDe(la, 'LA-newyear-cert Student', CASES.newYear.utc, '2010-01-01');
    laNewYearCertificateId = await issueCertificate(la, newYearEnrollment, `CD${stamp}B`, '2027-01-04');

    // Under-18 boundary (BTW list is minors-only): born 2008-12-22, so 18
    // on the school day 2026-12-22. Evening of the 21st (LA) is still 17;
    // 1:00 AM on the 22nd (LA) is 18.
    const minorStudent = await makeStudent(la, 'LA-turns18-evening Student', '2008-12-22');
    turns18Evening = (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, completed, completed_at, status)
         VALUES ($1, $2, 'driver_training', 6, true, '2026-12-22 01:30:00', 'completed') RETURNING id`,
        [la, minorStudent]
      )
    ).rows[0].id;
    const adultStudent = await makeStudent(la, 'LA-turns18-morning Student', '2008-12-22');
    turns18NextMorning = (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, completed, completed_at, status)
         VALUES ($1, $2, 'driver_training', 6, true, '2026-12-22 09:00:00', 'completed') RETURNING id`,
        [la, adultStudent]
      )
    ).rows[0].id;
    // Leap-day birthday: born 2008-02-29, completed 6:00 PM on 2026-02-28
    // in LA (stored 2026-03-01 02:00 UTC) - still 17 on the school day.
    const leapStudent = await makeStudent(la, 'LA-leapday Student', '2008-02-29');
    leapDayEvening = (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, completed, completed_at, status)
         VALUES ($1, $2, 'driver_training', 6, true, '2026-03-01 02:00:00', 'completed') RETURNING id`,
        [la, leapStudent]
      )
    ).rows[0].id;
    // No date of birth on file: surfaces, as before.
    const noDobStudent = (
      await pool.query(
        `INSERT INTO students (tenant_id, full_name, first_name, last_name) VALUES ($1, 'LA-nodob Student', 'LA-nodob', 'Fake') RETURNING id`,
        [la]
      )
    ).rows[0].id;
    noDobEnrollment = (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, completed, completed_at, status)
         VALUES ($1, $2, 'driver_training', 6, true, '2026-12-22 01:30:00', 'completed') RETURNING id`,
        [la, noDobStudent]
      )
    ).rows[0].id;

    // Classroom DE, 4/4 days attended, not yet completed (the DE list's
    // attendance-complete branch). Last attended day: 2026-12-20.
    const classroomStudent = await makeStudent(la, 'LA-classroom Student', '2010-03-15');
    laClassroomEnrollmentId = (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, de_delivery_mode, completed, status)
         VALUES ($1, $2, 'driver_education', 30, 'classroom', false, 'active') RETURNING id`,
        [la, classroomStudent]
      )
    ).rows[0].id;
    const cohortId = (
      await pool.query(
        `INSERT INTO de_cohorts (tenant_id, name, teacher_instructor_id, capacity) VALUES ($1, 'Fake Weekend Class', $2, 20) RETURNING id`,
        [la, laInstructor]
      )
    ).rows[0].id;
    await pool.query(`INSERT INTO de_cohort_enrollments (tenant_id, cohort_id, enrollment_id) VALUES ($1, $2, $3)`, [
      la,
      cohortId,
      laClassroomEnrollmentId,
    ]);
    const sessionDates = ['2026-12-13', '2026-12-14', '2026-12-19', '2026-12-20'];
    for (let day = 1; day <= 4; day++) {
      const sessionId = (
        await pool.query(
          `INSERT INTO de_cohort_sessions (tenant_id, cohort_id, curriculum_day, session_date) VALUES ($1, $2, $3, $4) RETURNING id`,
          [la, cohortId, day, sessionDates[day - 1]]
        )
      ).rows[0].id;
      await pool.query(
        `INSERT INTO de_attendance (tenant_id, enrollment_id, session_id, present, recorded_by) VALUES ($1, $2, $3, true, $4)`,
        [la, laClassroomEnrollmentId, sessionId, adminId]
      );
    }
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    const inTransaction = async (work: (c: PoolClient) => Promise<void>) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await work(client);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    };
    // Test teardown only: certificates refuse deletes, so triggers are off
    // for THIS transaction only.
    await inTransaction(async (client) => {
      await client.query("SET LOCAL session_replication_role = 'replica'");
      for (const tid of tenants) {
        for (const table of ['certificates', 'audit_log', 'de_attendance', 'de_cohort_sessions', 'de_cohort_enrollments', 'de_cohorts']) {
          await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
        }
      }
    });
    await inTransaction(async (client) => {
      for (const tid of tenants) {
        for (const table of ['enrollments', 'students', 'instructors', 'user_tenant_memberships', 'scheduling_settings', 'tenant_settings']) {
          await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
        }
        await client.query('DELETE FROM tenants WHERE id = $1', [tid]);
      }
    });
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
  });

  async function btwDates(tid: string): Promise<Map<string, string | null>> {
    const list = await certificateService.getAwaitingCertificateWorklist(tid);
    return new Map(list.map((e) => [e.enrollmentId, e.completedAt]));
  }
  async function deDates(tid: string): Promise<Map<string, string | null>> {
    const list = await certificateService.getDeReadyForIssuanceWorklist(tid);
    return new Map(list.map((e) => [e.enrollmentId, e.readyAt]));
  }

  it('reports which process time zone this run used (run under UTC, America/Los_Angeles and Pacific/Kiritimati)', () => {
    if (!TEST_DATABASE_URL) return;
    // Not an assertion about the zone: the same expectations below must
    // hold whichever one this is.
    expect(typeof Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('string');
  });

  it.each(Object.keys(CASES) as CaseName[])(
    'Los Angeles: the %s completion shows the school day on both worklists',
    async (name) => {
      if (!TEST_DATABASE_URL) return;
      const id = enrollmentIds[la][name]!;
      expect((await btwDates(la)).get(id)).toBe(CASES[name].la);
      expect((await deDates(la)).get(id)).toBe(CASES[name].la);
    }
  );

  it.each(Object.keys(CASES) as CaseName[])(
    'New York: the %s completion shows the school day on both worklists',
    async (name) => {
      if (!TEST_DATABASE_URL) return;
      const id = enrollmentIds[ny][name]!;
      expect((await btwDates(ny)).get(id)).toBe(CASES[name].ny);
      expect((await deDates(ny)).get(id)).toBe(CASES[name].ny);
    }
  );

  it('the same instant (2026-12-22T06:30Z) is the 21st in Los Angeles and the 22nd in New York', async () => {
    if (!TEST_DATABASE_URL) return;
    expect((await deDates(la)).get(enrollmentIds[la].lateEvening!)).toBe('2026-12-21');
    expect((await deDates(ny)).get(enrollmentIds[ny].lateEvening!)).toBe('2026-12-22');
  });

  it('both worklists keep the real completion-time order, not just the day', async () => {
    if (!TEST_DATABASE_URL) return;
    // Real instants, oldest first: summer, morning (21st 17:00Z), evening
    // (22nd 01:30Z), lateEvening (22nd 06:30Z), newYear. morning/evening/
    // lateEvening are all the 21st in LA - only the real time orders them.
    const expected = ['summer', 'morning', 'evening', 'lateEvening', 'newYear'].map((n) => enrollmentIds[la][n as CaseName]);
    const btw = (await certificateService.getAwaitingCertificateWorklist(la)).map((e) => e.enrollmentId);
    const de = (await certificateService.getDeReadyForIssuanceWorklist(la)).map((e) => e.enrollmentId);
    expect(btw.filter((id) => expected.includes(id))).toEqual(expected);
    expect(de.filter((id) => expected.includes(id))).toEqual(expected);
  });

  it('every date on both worklists is a plain YYYY-MM-DD string', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const e of await certificateService.getAwaitingCertificateWorklist(la)) {
      expect(e.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    for (const e of await certificateService.getDeReadyForIssuanceWorklist(la)) {
      expect(e.readyAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("the attendance-complete DE row shows the last attended session's date, unshifted", async () => {
    if (!TEST_DATABASE_URL) return;
    const entry = (await certificateService.getDeReadyForIssuanceWorklist(la)).find(
      (e) => e.enrollmentId === laClassroomEnrollmentId
    );
    expect(entry?.readyReason).toBe('attendance_complete');
    expect(entry?.readyAt).toBe('2026-12-20');
  });

  it('the under-18 check answers as before: 17 on the evening of the 21st (LA), 18 at 1:00 AM on the 22nd', async () => {
    if (!TEST_DATABASE_URL) return;
    const ids = (await certificateService.getAwaitingCertificateWorklist(la)).map((e) => e.enrollmentId);
    expect(ids).toContain(turns18Evening);
    expect(ids).not.toContain(turns18NextMorning);
    expect(ids).toContain(leapDayEvening);
    expect(ids).toContain(noDobEnrollment);
  });

  it('the certificate says "Completed: December 21, 2026" for a 5:30 PM completion in Los Angeles', async () => {
    if (!TEST_DATABASE_URL) return;
    const detail = await certificateService.getCertificateDetail(laCertificateId, la);
    expect(detail.completionDateLocal).toBe('December 21, 2026');
  });

  it('a New Year\'s Eve evening completion prints as December 31, 2026', async () => {
    if (!TEST_DATABASE_URL) return;
    const detail = await certificateService.getCertificateDetail(laNewYearCertificateId, la);
    expect(detail.completionDateLocal).toBe('December 31, 2026');
  });

  it('issue date and date of birth on the certificate never shift', async () => {
    if (!TEST_DATABASE_URL) return;
    const detail = await certificateService.getCertificateDetail(laCertificateId, la);
    expect(detail.issueDateLocal).toBe('December 21, 2026');
    expect(detail.student.dateOfBirthLocal).toBe('January 1, 2010');
    const newYear = await certificateService.getCertificateDetail(laNewYearCertificateId, la);
    expect(newYear.issueDateLocal).toBe('January 4, 2027');
  });

  it('the Classroom page\'s completed online list shows the school day too', async () => {
    if (!TEST_DATABASE_URL) return;
    const laList = await classroomService.getOnlineDeCompleted(la);
    const nyList = await classroomService.getOnlineDeCompleted(ny);
    for (const name of Object.keys(CASES) as CaseName[]) {
      expect(laList.find((e) => e.enrollmentId === enrollmentIds[la][name])?.completedAt).toBe(CASES[name].la);
      expect(nyList.find((e) => e.enrollmentId === enrollmentIds[ny][name])?.completedAt).toBe(CASES[name].ny);
    }
  });

  it("one school never sees another school's rows", async () => {
    if (!TEST_DATABASE_URL) return;
    const laIds = new Set(Object.values(enrollmentIds[la]));
    const nyIds = new Set(Object.values(enrollmentIds[ny]));
    for (const id of (await btwDates(ny)).keys()) expect(laIds.has(id)).toBe(false);
    for (const id of (await deDates(ny)).keys()) expect(laIds.has(id)).toBe(false);
    for (const id of (await btwDates(la)).keys()) expect(nyIds.has(id)).toBe(false);
    for (const id of (await deDates(la)).keys()) expect(nyIds.has(id)).toBe(false);
    for (const e of await classroomService.getOnlineDeCompleted(ny)) expect(laIds.has(e.enrollmentId)).toBe(false);
    expect((await deDates(ny)).has(laClassroomEnrollmentId)).toBe(false);
    await expect(certificateService.getCertificateDetail(laCertificateId, ny)).rejects.toMatchObject({ statusCode: 404 });
  });
});
