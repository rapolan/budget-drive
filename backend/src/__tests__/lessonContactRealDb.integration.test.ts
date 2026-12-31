import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof of who an instructor can call (docs/ARCHITECTURE.md §28,
 * §72): for a lesson they teach, also one they only cover, the student's phone,
 * and for a student under 18 the main guardian's name and phone. Nothing else,
 * nobody else, and not for a lesson that is cancelled, or one that was taught
 * while the last lesson with that student is more than 90 days ago.
 *
 * Fake data only. Gated behind TEST_DATABASE_URL (early return per test).
 */
vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: vi.fn(async () => {}), triggerStudentCalendarResync: vi.fn() };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** What must never reach an instructor through a lesson. */
const SECRET = ['secret-mail', '2011-02-03', '1999-02-03', '12 HOMESECRET', 'PERMITSECRET', 'OFFICESECRET', 'GUARDIANMAIL', 'SECONDPARENT', '555-0188', 'EMERGENCY'];

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

describe('real-Postgres: who an instructor can call (§28)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let school: CorrectionSchool;
  let other: CorrectionSchool;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL), { JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long' });
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    app = (await import('../app')).default;
    [school, other] = [await createCorrectionSchool(pool, app), await createCorrectionSchool(pool, app)];
  });
  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const s of [school, other]) await s.removeAll();
    await pool.end();
  });
  beforeEach((context) => {
    if (!TEST_DATABASE_URL) context.skip();
  });

  let n = 0;
  interface Who { born?: string | null; phone?: string | null; parents?: { first: string; phone: string | null; main: boolean }[]; name?: string }
  /** A student with everything filled in that must stay hidden, on nobody's roster, and one lesson taught by `instructorId`. */
  async function lessonFor(who: Who = {}, { s = school, instructorId = s.mine, status = 'scheduled', reviewed = null as string | null, date = '2027-03-03' } = {}) {
    const studentId = await s.student();
    const enrollmentId = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [studentId])).rows[0].id;
    await pool.query(
      `UPDATE students SET full_name = $2, phone = $3, date_of_birth = $4, email = $5, address_line1 = '12 HOMESECRET St', city = 'Homeville',
              learner_permit_number = 'PERMITSECRET', notes = 'OFFICESECRET', emergency_contact_first_name = 'EMERGENCY', emergency_contact_phone = '555-0177'
        WHERE id = $1`,
      [studentId, who.name ?? 'Casey Covered', who.phone === undefined ? '555-0101' : who.phone, who.born === undefined ? '2011-02-03' : who.born, `secret-mail-${++n}@example.com`]
    );
    for (const { first, phone, main } of who.parents ?? []) {
      const { rows } = await pool.query(
        `INSERT INTO guardians (tenant_id, first_name, last_name, phone, email) VALUES ($1, $2, 'Covered', $3, $4) RETURNING id`,
        [s.tenantId, first, phone, `GUARDIANMAIL-${++n}@example.com`]
      );
      await pool.query(`INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary) VALUES ($1, $2, $3, 'mother', $4)`, [s.tenantId, studentId, rows[0].id, main]);
    }
    const lesson = (await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, date, start_time, end_time, duration, cost, lesson_type, status, reviewed_at, pickup_address)
       VALUES ($1, $2, $3, $4, '09:00', '11:00', 120, 111, 'behind_wheel', $5, $6::timestamp, '5 Pickup Road') RETURNING id`,
      [s.tenantId, enrollmentId, instructorId, date, status, reviewed]
    )).rows[0].id as string;
    return { id: lesson, studentId };
  }
  const ROSA = { first: 'Rosa', phone: '555-0111', main: true };
  const SECOND = { first: 'SECONDPARENT', phone: '555-0188', main: false };

  const mine = async (s = school) => {
    const answer = await s.send('get', `/lessons/instructor/${s.mine}`, 'instructor');
    expect(answer.status).toBe(200);
    return answer.body.data as Record<string, unknown>[];
  };
  const shown = async (id: string) => (await mine()).find((l) => l.id === id);
  const daysAgo = async (days: number) => (await pool.query(`SELECT ((now() - make_interval(days => $1)) AT TIME ZONE 'UTC')::text AS t`, [days])).rows[0].t as string;

  it('under 18, only covered: the student\'s phone and the main guardian\'s name and phone, and nothing more', async () => {
    const { id, studentId } = await lessonFor({ parents: [SECOND, ROSA] });
    const lesson = (await shown(id))!;
    expect(lesson.contact).toEqual({ studentPhone: '555-0101', guardian: { firstName: 'Rosa', lastName: 'Covered', phone: '555-0111' } });
    const text = JSON.stringify(lesson);
    for (const secret of SECRET) expect(text, secret).not.toContain(secret);
    for (const key of ['cost', 'deDiscountApplied', 'email', 'dateOfBirth', 'isMinor', 'learnerPermitNumber', 'balance']) expect(lesson).not.toHaveProperty(key);
    // Teaching this one lesson makes the student theirs, with the same limits.
    for (const path of ['', '/guardians', '/enrollments']) {
      const answer = await school.send('get', `/students/${studentId}${path}`, 'instructor');
      expect(answer.status, path).toBe(200);
      // The home address is the pickup address here, and the page lists every guardian (§72).
      const open = ['12 HOMESECRET', ...(path === '/guardians' ? ['SECONDPARENT', '555-0188'] : [])];
      for (const secret of SECRET.filter((s) => !open.includes(s))) expect(answer.text, `${path} ${secret}`).not.toContain(secret);
    }
  });

  it.each([
    ['an adult with a guardian on file: only their own phone', { born: '1999-02-03', parents: [ROSA] }, { studentPhone: '555-0101', guardian: null }],
    ['an adult without a guardian', { born: '1999-02-03' }, { studentPhone: '555-0101', guardian: null }],
    ['under 18 without a guardian', {}, { studentPhone: '555-0101', guardian: null }],
    ['no date of birth: as under 18, like the rest of the app', { born: null, parents: [ROSA] }, { studentPhone: '555-0101', guardian: { firstName: 'Rosa', lastName: 'Covered', phone: '555-0111' } }],
    ['no phone at all', { phone: null, parents: [{ ...ROSA, phone: null }] }, { studentPhone: null, guardian: { firstName: 'Rosa', lastName: 'Covered', phone: null } }],
    ['an empty phone is none', { phone: ' ', parents: [ROSA] }, { studentPhone: null, guardian: { firstName: 'Rosa', lastName: 'Covered', phone: '555-0111' } }],
  ] as [string, Who, unknown][])('%s', async (_what, who, contact) => {
    const { id } = await lessonFor(who);
    expect((await shown(id))!.contact).toEqual(contact);
  });

  it('18 today in the school\'s time zone: no guardian any more; tomorrow: still', async () => {
    const today = (await pool.query(`SELECT (now() AT TIME ZONE (SELECT timezone FROM tenant_settings WHERE tenant_id = $1))::date::text AS d`, [school.tenantId])).rows[0].d as string;
    const day = (offset: number) => pool.query(`SELECT ($1::date + $2::int - interval '18 years')::date::text AS d`, [today, offset]).then((r) => r.rows[0].d as string);
    const [adult, minor] = [await lessonFor({ born: await day(0), parents: [ROSA] }), await lessonFor({ born: await day(1), parents: [ROSA] })];
    expect((await shown(adult.id))!.contact).toMatchObject({ guardian: null });
    expect((await shown(minor.id))!.contact).toMatchObject({ guardian: { firstName: 'Rosa' } });
  });

  it.each([
    ['scheduled, also one that was never marked', 'scheduled', null, true, '2026-01-05'],
    ['completed 8 days ago: the note is closed, the contact stays', 'completed', 8, true, ago(8)],
    ['completed 80 days ago', 'completed', 80, true, ago(80)],
    ['completed 100 days ago', 'completed', 100, false, ago(100)],
    ['marked today, but taught 100 days ago', 'completed', 0, false, ago(100)],
    ['cancelled', 'cancelled', 0, false],
    ['a no-show', 'no_show', 0, false],
  ] as [string, string, number | null, boolean, string?][])('%s', async (_what, status, days, there, date) => {
    const { id } = await lessonFor({ parents: [ROSA] }, { status, reviewed: days === null ? null : await daysAgo(days), ...(date && { date }) });
    const lesson = (await shown(id))!;
    if (there) expect(lesson.contact).toMatchObject({ studentPhone: '555-0101' });
    else expect(lesson.contact).toBeNull();
    // The pickup address goes with it.
    expect(lesson.pickupAddress).toBe(there ? '5 Pickup Road' : null);
  });

  it('given to somebody else in the meantime: it is gone, with the phone', async () => {
    const { id } = await lessonFor({ parents: [ROSA], phone: '555-0144' });
    expect((await shown(id))!.contact).toBeTruthy();
    await pool.query('UPDATE lessons SET instructor_id = $2 WHERE id = $1', [id, await school.instructor()]);
    const all = await mine();
    expect(all.find((l) => l.id === id)).toBeUndefined();
    expect(JSON.stringify(all)).not.toContain('555-0144');
  });

  it('another instructor, another school: nothing', async () => {
    const colleague = await school.instructor();
    const { id } = await lessonFor({ parents: [ROSA], phone: '555-0155' }, { instructorId: colleague });
    expect(JSON.stringify(await mine())).not.toContain('555-0155');
    const asked = await school.send('get', `/lessons/instructor/${colleague}`, 'instructor');
    expect(asked.status).toBe(403);
    expect(asked.text).not.toContain('555-0155');
    expect(JSON.stringify(await mine(other))).not.toContain(id);
    const foreign = await other.send('get', `/lessons/instructor/${colleague}`, 'instructor');
    expect(foreign.status).toBe(403);
    // Also not when the other school's instructor has this one's id in a row of their own.
    expect((await other.send('get', `/lessons/instructor/${colleague}`, 'owner')).body.data).toEqual([]);
  });

  it('the office and a viewer get the answer they always got', async () => {
    const { id } = await lessonFor({ parents: [ROSA] });
    for (const role of ['owner', 'admin', 'staff', 'viewer'] as const) {
      const lesson = (await school.send('get', `/lessons/instructor/${school.mine}`, role)).body.data.find((l: { id: string }) => l.id === id);
      expect(lesson, role).not.toHaveProperty('contact');
      expect(lesson, role).toHaveProperty('cost');
    }
  });

  it('no lessons: an empty list', async () => {
    expect(await mine(other)).toEqual([]);
  });
});
