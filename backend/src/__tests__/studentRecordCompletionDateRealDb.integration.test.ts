import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof of fix/student-record-certificate-date
 * (docs/ARCHITECTURE.md §97, docs/TESTING.md §2.135).
 *
 * The student record's "Record certificate" form pre-fills the issue date
 * from the enrollment's completion. enrollments.completed_at is a
 * `timestamp without time zone` holding UTC, so a 5:30 PM completion in Los
 * Angeles is stored as 01:30 the next day, and the form used to pre-fill
 * that next day. getEnrollmentsForStudent (GET /students/:id/enrollments)
 * now sends `completionDate`: the SCHOOL's calendar day, resolved in SQL and
 * read back as text.
 *
 * Two schools, Los Angeles and New York. Run it under TZ=UTC,
 * TZ=America/Los_Angeles and TZ=Pacific/Kiritimati (UTC+14): every answer
 * must be identical.
 *
 * Fake data only. Gated behind TEST_DATABASE_URL (early return per test),
 * same convention as every other *RealDb.integration.test.ts file.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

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
} as const;
type CaseName = keyof typeof CASES;

describe('real-Postgres: the student record sends the school day of each completion (fix/student-record-certificate-date)', () => {
  let pool: Pool;
  let enrollmentService: typeof import('../services/enrollmentService');
  let keysToCamel: typeof import('../utils/caseConversion').keysToCamel;

  const stamp = Date.now();
  const tenants: string[] = [];

  let la: string;
  let ny: string;
  // One student per school per case, with one completed BTW enrollment.
  const btwStudents: Record<string, Partial<Record<CaseName, string>>> = {};
  // Per school: a student with a completed DE (evening) and then an active,
  // not-completed BTW enrollment - created in that order.
  const mixedStudents: Record<string, string> = {};
  // LA: a legacy row marked completed with no completed_at.
  let legacyStudent: string;

  async function makeTenant(label: string, timezone: string): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Record Date ${label}`, `record-date-${label}-${stamp}`, `record-date-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number) VALUES ($1, $2, $3, 'E0000')`,
      [tid, `Record Date ${label} School`, timezone]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeStudent(tid: string, name: string): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
         VALUES ($1, $2, $3, 'Fake', '2010-03-15') RETURNING id`,
        [tid, name, name.split(' ')[0]]
      )
    ).rows[0].id;
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    const { vi } = await import('vitest');
    vi.resetModules();
    enrollmentService = await import('../services/enrollmentService');
    keysToCamel = (await import('../utils/caseConversion')).keysToCamel;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    la = await makeTenant('la', 'America/Los_Angeles');
    ny = await makeTenant('ny', 'America/New_York');

    for (const [tid, label] of [[la, 'LA'], [ny, 'NY']] as const) {
      btwStudents[tid] = {};
      for (const name of Object.keys(CASES) as CaseName[]) {
        const studentId = await makeStudent(tid, `${label}-${name} Student`);
        await pool.query(
          `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, completed, completed_at, status)
           VALUES ($1, $2, 'driver_training', 6, true, $3, 'completed')`,
          [tid, studentId, CASES[name].utc]
        );
        btwStudents[tid][name] = studentId;
      }

      const mixed = await makeStudent(tid, `${label}-mixed Student`);
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, de_delivery_mode,
                                  manual_completed_hours, completed, completed_at, status, created_at)
         VALUES ($1, $2, 'driver_education', 30, 'online', 30, true, $3, 'completed', '2026-06-01 12:00:00')`,
        [tid, mixed, CASES.evening.utc]
      );
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, completed, status, created_at)
         VALUES ($1, $2, 'driver_training', 6, false, 'active', '2026-12-22 12:00:00')`,
        [tid, mixed]
      );
      mixedStudents[tid] = mixed;
    }

    legacyStudent = await makeStudent(la, 'LA-legacy Student');
    await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, completed, completed_at, status)
       VALUES ($1, $2, 'driver_training', 6, true, NULL, 'completed')`,
      [la, legacyStudent]
    );
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) {
      for (const table of ['enrollments', 'students', 'scheduling_settings', 'tenant_settings']) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
      }
      await pool.query('DELETE FROM tenants WHERE id = $1', [tid]);
    }
    await pool.end();
  });

  const read = (studentId: string, tenantId: string) =>
    enrollmentService.getEnrollmentsForStudent(studentId, tenantId, { dateOfBirth: new Date('2010-03-15T12:00:00Z') });

  it('reports which process time zone this run used (run under UTC, America/Los_Angeles and Pacific/Kiritimati)', () => {
    if (!TEST_DATABASE_URL) return;
    expect(typeof Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('string');
  });

  it.each(Object.keys(CASES) as CaseName[])('Los Angeles: the %s completion sends the school day', async (name) => {
    if (!TEST_DATABASE_URL) return;
    const [enrollment] = await read(btwStudents[la][name]!, la);
    expect(enrollment.completionDate).toBe(CASES[name].la);
  });

  it.each(Object.keys(CASES) as CaseName[])('New York: the %s completion sends the school day', async (name) => {
    if (!TEST_DATABASE_URL) return;
    const [enrollment] = await read(btwStudents[ny][name]!, ny);
    expect(enrollment.completionDate).toBe(CASES[name].ny);
  });

  it('the same instant (2026-12-22T06:30Z) is the 21st in Los Angeles and the 22nd in New York', async () => {
    if (!TEST_DATABASE_URL) return;
    expect((await read(btwStudents[la].lateEvening!, la))[0].completionDate).toBe('2026-12-21');
    expect((await read(btwStudents[ny].lateEvening!, ny))[0].completionDate).toBe('2026-12-22');
  });

  it('a driver education completion gets the school day; an enrollment not completed gets null; order is unchanged', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of [la, ny]) {
      const enrollments = await read(mixedStudents[tid], tid);
      expect(enrollments.map((e) => e.programType)).toEqual(['driver_education', 'driver_training']);
      expect(enrollments[0].completionDate).toBe('2026-12-21');
      expect(enrollments[1].completed).toBe(false);
      expect(enrollments[1].completionDate).toBeNull();
    }
  });

  it('a row marked completed with no completed_at gets null, not a made-up day', async () => {
    if (!TEST_DATABASE_URL) return;
    const [enrollment] = await read(legacyStudent, la);
    expect(enrollment.completed).toBe(true);
    expect(enrollment.completionDate).toBeNull();
  });

  it('completedAt and every other column come back exactly as before', async () => {
    if (!TEST_DATABASE_URL) return;
    const studentId = mixedStudents[la];
    const plain = (
      await pool.query(`SELECT * FROM enrollments WHERE student_id = $1 AND tenant_id = $2 ORDER BY created_at ASC`, [studentId, la])
    ).rows.map(keysToCamel) as Record<string, unknown>[];
    const enrollments = (await read(studentId, la)) as unknown as Record<string, unknown>[];
    expect(enrollments).toHaveLength(plain.length);
    enrollments.forEach((e, i) => {
      for (const [key, value] of Object.entries(plain[i])) {
        expect(e[key], key).toEqual(value);
      }
    });
  });

  it("one school never sees another school's enrollments", async () => {
    if (!TEST_DATABASE_URL) return;
    expect(await read(btwStudents[la].evening!, ny)).toEqual([]);
    expect(await read(btwStudents[ny].evening!, la)).toEqual([]);
    expect(await read(mixedStudents[la], ny)).toEqual([]);
  });
});
