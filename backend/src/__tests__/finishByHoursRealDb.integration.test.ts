import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §122: a student with required
 * hours is done when the hours are done, whatever the number of lessons, and
 * every place says the same. Fake schools and names only.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TZ = 'America/Los_Angeles';

vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: vi.fn(async () => undefined) } }));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<typeof import('../services/googleCalendarSyncService')>()),
  syncLessonToGoogle: vi.fn(async () => undefined),
  removeLessonEventFromInstructorCalendar: vi.fn(async () => undefined),
  queueStudentCalendarResync: vi.fn(async () => undefined),
}));

type Kind = 'behind_wheel' | 'classroom';
type Status = 'scheduled' | 'completed' | 'cancelled' | 'no_show';
type L = [kind: Kind, minutes: number, status?: Status, cost?: number];
const drives = (...minutes: number[]): L[] => minutes.map((m) => ['behind_wheel', m]);

interface School { tid: string; owner: string; instructorId: string }
type Role = 'owner' | 'admin' | 'staff' | 'viewer';
interface Seeded { school: School; studentId: string; enrollmentId: string; lessonIds: string[] }

describe.runIf(TEST_DATABASE_URL)('real-Postgres: finish goes by hours', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let school: School;
  let hourLong: School;
  let ninety: School;
  const tenants: string[] = [];
  const users: string[] = [];

  const localDay = (days: number) => {
    const d = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const birth = (age: number) => {
    const today = localDay(-30);
    return `${Number(today.slice(0, 4)) - age}${today.slice(4).replace('02-29', '02-28')}`;
  };

  async function insert(table: string, values: Record<string, unknown>): Promise<string> {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  }

  async function makeSchool(standard = 120): Promise<School> {
    const mark = crypto.randomUUID();
    const tid = await insert('tenants', { name: `Hours ${mark}`, slug: `hours-${mark}`, email: `${mark}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, standard_lesson_length_minutes) VALUES ($1, 'Hours', $2, $3)`, [tid, TZ, standard]);
    const instructorId = await insert('instructors', { tenant_id: tid, full_name: 'Ivy Instructor', email: `i-${mark}@example.com`, phone: '555-0199', hire_date: '2026-01-01', hourly_rate: 30 });
    const owner = await insert('users', { email: `o-${mark}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: 'Fake Owner' });
    users.push(owner);
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'owner', 'active')`, [owner, tid]);
    return { tid, owner, instructorId };
  }

  /** Completed lessons are on the last days, booked ones on the next. Free, unless a cost is given: then Pay would come before Book. */
  async function seed(lessons: L[], over: { age?: number | null; enrollment?: Record<string, unknown>; at?: School } = {}): Promise<Seeded> {
    const at = over.at ?? school;
    const studentId = await insert('students', { tenant_id: at.tid, full_name: 'Fay Fake', first_name: 'Fay', last_name: 'Fake', date_of_birth: over.age === null ? null : birth(over.age ?? 16) });
    const guardianId = await insert('guardians', { tenant_id: at.tid, first_name: 'Gil', last_name: 'Fake', phone: '555-0101' });
    await insert('student_guardians', { tenant_id: at.tid, student_id: studentId, guardian_id: guardianId, is_primary: true });
    const enrollmentId = await insert('enrollments', { tenant_id: at.tid, student_id: studentId, program_type: 'driver_training', status: 'active', hours_required: 6, enrollment_date: localDay(-40), ...over.enrollment });
    const lessonIds: string[] = [];
    for (const [i, [kind, minutes, status = 'completed', cost = 0]] of lessons.entries()) {
      lessonIds.push(await insert('lessons', {
        tenant_id: at.tid, instructor_id: at.instructorId, enrollment_id: enrollmentId, date: localDay(status === 'scheduled' ? i + 1 : i - lessons.length),
        start_time: '09:00', end_time: `${9 + Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`, duration: minutes, lesson_type: kind, cost, status,
      }));
    }
    return { school: at, studentId, enrollmentId, lessonIds };
  }

  const auth = (s: School) => `Bearer ${jwt.sign({ userId: s.owner, tenantId: s.tid, email: 'o@example.com', role: 'owner', tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`;
  const get = async (s: School, url: string) => {
    const res = await request(app).get(`/api/v1${url}`).set('Authorization', auth(s));
    expect(res.status, `${url}: ${res.text}`).toBe(200);
    return res;
  };

  const listRow = async (s: Seeded) => (await get(s.school, '/students/overview?limit=100')).body.data.find((r: { id: string }) => r.id === s.studentId);
  const page = async (s: Seeded) => (await get(s.school, `/students/${s.studentId}/overview`)).body.data;
  const worksheet = async (s: Seeded) =>
    (await get(s.school, `/certificate-stock/students/${s.studentId}/btw`)).body.data.enrollments.find((e: { enrollmentId: string }) => e.enrollmentId === s.enrollmentId);
  const panel = async (s: Seeded) => (await get(s.school, `/enrollments/${s.enrollmentId}`)).body.data;
  const calendarNote = async (s: Seeded) => {
    const { getLessonForCalendarEvent, buildLessonEventContent } = await import('../services/calendarFeedService');
    return buildLessonEventContent((await getLessonForCalendarEvent(s.lessonIds[0], s.school.tid))!, TZ).description;
  };

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    [school, hourLong, ninety] = [await makeSchool(), await makeSchool(60), await makeSchool(90)];
  });

  afterAll(async () => {
    // Test teardown only: certificates and the audit log refuse deletes, so
    // triggers are off for THIS transaction only.
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    for (const table of ['certificates', 'audit_log', 'approval_requests']) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await client.query('COMMIT');
    client.release();
    for (const table of ['notification_queue', 'fee_flags', 'lessons', 'student_guardians', 'guardians', 'enrollments', 'students'])
      await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await pool.end();
    await appPool.end();
  });

  /** What the app needs to say about a student, and what they can do next. */
  const said = async (s: Seeded) => {
    const { progress, nextStep, reason } = await listRow(s);
    return { ...progress, nextStep, reason: reason?.code ?? null };
  };

  it('three 1-hour drives at a school with 2-hour lessons: 3 of 6 hours, 50%, 2 to go, and no Finish', async () => {
    expect(await said(await seed(drives(60, 60, 60)))).toMatchObject({
      hoursCompleted: 3, hoursRequired: 6, percentComplete: 50, lessonsCompleted: 3, hoursToDo: 3, lessonsToDo: 2, hoursToBook: 3, lessonsToBook: 2, nextStep: 'book', reason: 'no_lesson_booked',
    });
  });

  it.each([
    ['six of 1 hour', Array(6).fill(60), 6],
    ['four of 1.5 hours', Array(4).fill(90), 6],
    ['three of 2 hours', Array(3).fill(120), 6],
    ['7 hours', [120, 120, 120, 60], 7],
  ])('%s: done, and Finish', async (_what, minutes, hoursCompleted) => {
    expect(await said(await seed(drives(...minutes)))).toMatchObject({ hoursCompleted, percentComplete: 100, hoursToDo: 0, hoursToBook: 0, lessonsToDo: 0, lessonsToBook: 0, nextStep: 'finish', reason: 'lessons_done' });
  });

  it('5.5 hours: not done, 1 to go; one minute short: the same', async () => {
    expect(await said(await seed(drives(120, 120, 90)))).toMatchObject({ hoursCompleted: 5.5, percentComplete: 92, hoursToDo: 0.5, lessonsToDo: 1, nextStep: 'book' });
    expect(await said(await seed(drives(120, 120, 119)))).toMatchObject({ percentComplete: 99, lessonsToDo: 1, nextStep: 'book' });
  });

  it('4 hours done and 2 booked: 1 to go, nothing left to book, not done', async () => {
    const s = await seed([...drives(120, 120), ['behind_wheel', 120, 'scheduled']]);
    expect(await said(s)).toMatchObject({ hoursCompleted: 4, hoursScheduled: 2, percentComplete: 67, lessonsCompleted: 2, lessonsToDo: 1, hoursToBook: 0, lessonsToBook: 0, nextStep: null });
  });

  it('every hour done with a lesson still on the calendar: no Finish yet, as before', async () => {
    expect(await said(await seed([...drives(120, 120, 120), ['behind_wheel', 120, 'scheduled']]))).toMatchObject({ percentComplete: 100, nextStep: null });
  });

  it('other schools: 10 hours required, 1-hour lessons, 1.5-hour lessons', async () => {
    expect(await said(await seed(drives(120, 120, 120), { enrollment: { hours_required: 10 } }))).toMatchObject({ percentComplete: 60, hoursToDo: 4, lessonsToDo: 2, nextStep: 'book' });
    expect(await said(await seed([], { at: hourLong }))).toMatchObject({ percentComplete: 0, lessonsToDo: 6, lessonsToBook: 6 });
    expect(await said(await seed([], { at: ninety }))).toMatchObject({ percentComplete: 0, lessonsToDo: 4, lessonsToBook: 4 });
  });

  it('a lesson corrected from completed to no-show: not done any more', async () => {
    const s = await seed(drives(120, 120, 120));
    expect(await said(s)).toMatchObject({ percentComplete: 100, nextStep: 'finish' });
    const res = await request(app).post(`/api/v1/lessons/${s.lessonIds[2]}/no-show`).set('Authorization', auth(s.school)).send({ allowCorrection: true });
    expect(res.status, res.text).toBe(200);
    const now = await said(s);
    expect(now).toMatchObject({ hoursCompleted: 4, percentComplete: 67, lessonsToDo: 1 });
    expect(now.nextStep).not.toBe('finish');
  });

  it('who counts as hours: no date of birth, and an adult pinned to them', async () => {
    expect(await said(await seed(drives(60, 60, 60), { age: null }))).toMatchObject({ track: 'hours', needsDateOfBirth: true, percentComplete: 50, nextStep: 'book' });
    expect(await said(await seed(drives(60, 60, 60), { age: 30, enrollment: { track_override: 'hours' } }))).toMatchObject({ track: 'hours', percentComplete: 50, lessonsToDo: 2, nextStep: 'book' });
  });

  // Word for word what the code before §122 answered; run against it, this passed.
  it('any other adult: exactly as before', async () => {
    const some = await seed([...drives(60, 60, 60), ['behind_wheel', 120, 'no_show'], ['behind_wheel', 120, 'cancelled']], { age: 30 });
    expect(await said(some)).toEqual({ track: 'lessons', lessonsCompleted: 3, lessonsBooked: 4, lessonsRequired: 4, lessonsPercent: 75, displayLabel: '3 of 4 lessons (75%)', percentComplete: 75, needsDateOfBirth: false, nextStep: 'call', reason: 'cancelled' });
    const none = await seed([], { age: 30 });
    expect(await said(none)).toMatchObject({ track: 'lessons', lessonsCompleted: 0, lessonsBooked: 0, lessonsRequired: 0, displayLabel: 'No lessons booked', percentComplete: 0 });
  });

  it('an older classroom lesson counts for nothing, done or booked', async () => {
    expect(await said(await seed([...drives(120, 120), ['classroom', 120], ['classroom', 120, 'scheduled']]))).toMatchObject({ hoursCompleted: 4, hoursScheduled: 0, lessonsCompleted: 2, lessonsToBook: 1, nextStep: 'book' });
  });

  it('every place gives the same hours, and the worksheet warns exactly when they are not reached', async () => {
    for (const [minutes, hours, percentComplete, underRequired] of [[[60, 60, 60], 3, 50, true], [[90, 90, 90, 90], 6, 100, false], [[120, 120, 119], 5.98, 99, true]] as const) {
      const s = await seed(drives(...minutes));
      const [row, own, record, lesson, program] = await Promise.all([listRow(s), page(s), get(s.school, `/students/${s.studentId}`), panel(s), get(s.school, `/students/${s.studentId}/enrollments`)]);
      for (const place of [row, own, record.body.data, lesson, program.body.data[0]]) expect(place.progress).toMatchObject({ hoursCompleted: hours, hoursRequired: 6, percentComplete });
      expect(await worksheet(s)).toMatchObject({ hoursCompleted: hours.toFixed(2), hoursRequired: '6.00', underRequired });
      expect(await calendarNote(s)).toContain(`${hours} of 6 hours done`);
    }
  });

  it('"Closest to done" goes by hours', async () => {
    const at = await makeSchool();
    const [short, far, done] = [await seed(drives(60, 60, 60), { at }), await seed(drives(120, 120), { at }), await seed(drives(120, 120, 120), { at })];
    const rows = (await get(at, '/students/overview?sort=progress')).body.data as { id: string }[];
    expect(rows.map((r) => r.id)).toEqual([done, far, short].map((s) => s.studentId));
  });

  it('turning 18: on the list while there are hours to book, off it when they are booked', async () => {
    const at = await makeSchool();
    const pinned = { age: 18, at, enrollment: { track_override: 'hours' } };
    const [open] = [await seed(drives(60, 60, 60), pinned), await seed([...drives(120, 120), ['behind_wheel', 120, 'scheduled']], pinned)];
    const rows = (await get(at, '/students/overview?only=turning_18')).body.data as { id: string }[];
    expect(rows.map((r) => r.id)).toEqual([open.studentId]);
  });

  describe('completing with too few hours: refused for nobody who could, allowed for nobody who could not', () => {
    it.each([['owner', 200], ['admin', 200], ['staff', 200], ['viewer', 403]] as [Role, number][])('%s: %i', async (role, status) => {
      const s = await seed(drives(60, 60, 60));
      const user = await insert('users', { email: `${role}-${crypto.randomUUID()}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: 'Fake Person' });
      users.push(user);
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`, [user, s.school.tid, role]);
      const token = jwt.sign({ userId: user, tenantId: s.school.tid, email: 'p@example.com', role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
      const res = await request(app).post(`/api/v1/enrollments/${s.enrollmentId}/complete`).set('Authorization', `Bearer ${token}`).send({});
      expect(res.status, res.text).toBe(status);
      expect((await pool.query('SELECT completed FROM enrollments WHERE id = $1', [s.enrollmentId])).rows[0].completed).toBe(status === 200);
    });
  });
});
