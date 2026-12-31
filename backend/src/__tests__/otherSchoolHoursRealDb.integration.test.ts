import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { readFileSync } from 'fs';
import path from 'path';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §123: hours a student drove at
 * another school. Fake schools and names only.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TZ = 'America/Los_Angeles';

const resync = vi.hoisted(() => vi.fn(async () => undefined));
const sent = vi.hoisted(() => [] as { attachments: { content: string }[] }[]);
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<typeof import('../services/googleCalendarSyncService')>()),
  syncLessonToGoogle: vi.fn(async () => undefined),
  removeLessonEventFromInstructorCalendar: vi.fn(async () => undefined),
  queueStudentCalendarResync: resync,
}));
vi.mock('../config/email', async (original) => ({
  ...(await original<typeof import('../config/email')>()),
  isEmailConfigured: () => true,
  createEmailTransporter: () => ({ sendMail: async (mail: { attachments: { content: string }[] }) => void sent.push(mail) }),
}));

type Role = 'owner' | 'admin' | 'staff' | 'viewer' | 'instructor';
type Status = 'scheduled' | 'completed' | 'cancelled' | 'no_show';
type L = [minutes: number, status?: Status, cost?: number];
interface School { tid: string; users: Record<Role, string>; instructorId: string }
interface Seeded { school: School; studentId: string; enrollmentId: string; lessonIds: string[] }

describe.runIf(TEST_DATABASE_URL)('real-Postgres: hours from another school', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let school: School;
  let other: School;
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

  async function makeSchool(): Promise<School> {
    const mark = crypto.randomUUID();
    const tid = await insert('tenants', { name: `Else ${mark}`, slug: `else-${mark}`, email: `${mark}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, standard_lesson_length_minutes) VALUES ($1, 'Else', $2, 120)`, [tid, TZ]);
    const people = {} as Record<Role, string>;
    for (const role of ['owner', 'admin', 'staff', 'viewer', 'instructor'] as Role[]) {
      people[role] = await insert('users', { email: `${role}-${mark}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: `Fake ${role}` });
      users.push(people[role]);
    }
    const instructorId = await insert('instructors', { tenant_id: tid, full_name: 'Ivy Instructor', email: `i-${mark}@example.com`, phone: '555-0199', hire_date: '2026-01-01', hourly_rate: 30 });
    for (const [role, user] of Object.entries(people))
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`, [user, tid, role, role === 'instructor' ? instructorId : null]);
    return { tid, users: people, instructorId };
  }

  async function seed(lessons: L[] = [], over: { age?: number; enrollment?: Record<string, unknown>; at?: School } = {}): Promise<Seeded> {
    const at = over.at ?? school;
    const studentId = await insert('students', { tenant_id: at.tid, full_name: 'Mia Fake', first_name: 'Mia', last_name: 'Fake', date_of_birth: birth(over.age ?? 16) });
    const guardianId = await insert('guardians', { tenant_id: at.tid, first_name: 'Gil', last_name: 'Fake', phone: '555-0101' });
    await insert('student_guardians', { tenant_id: at.tid, student_id: studentId, guardian_id: guardianId, is_primary: true });
    const enrollmentId = await insert('enrollments', {
      tenant_id: at.tid, student_id: studentId, program_type: 'driver_training', status: 'active', hours_required: 6, enrollment_date: localDay(-40), assigned_instructor_id: at.instructorId, ...over.enrollment,
    });
    const lessonIds: string[] = [];
    for (const [i, [minutes, status = 'completed', cost = 0]] of lessons.entries()) {
      lessonIds.push(await insert('lessons', {
        tenant_id: at.tid, instructor_id: at.instructorId, enrollment_id: enrollmentId, date: localDay(status === 'scheduled' ? i + 1 : i - lessons.length), lesson_number: i + 1,
        start_time: '09:00', end_time: '11:00', duration: minutes, lesson_type: 'behind_wheel', cost, status,
      }));
    }
    return { school: at, studentId, enrollmentId, lessonIds };
  }

  const token = (s: School, role: Role = 'owner') =>
    `Bearer ${jwt.sign({ userId: s.users[role], tenantId: s.tid, email: 'o@example.com', role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`;
  const get = async (s: School, url: string, role: Role = 'owner') => {
    const res = await request(app).get(`/api/v1${url}`).set('Authorization', token(s, role));
    expect(res.status, `${url}: ${res.text}`).toBe(200);
    return res;
  };
  const post = (s: School, url: string, body: object = {}, role: Role = 'owner') => request(app).post(`/api/v1${url}`).set('Authorization', token(s, role)).send(body);

  /** The body as HoursElsewhereSheet.tsx and enrollmentsApi.addOtherSchoolHours send it. */
  const form = (over: Record<string, unknown> = {}) => ({ schoolName: 'Golden State Driving School', hours: 2, proofDate: '2025-11-14', proofKind: 'transcript', proofSeen: true, ...over });
  const url = (s: Seeded) => `/enrollments/${s.enrollmentId}/other-school-hours`;
  const add = async (s: Seeded, over: Record<string, unknown> = {}): Promise<string> => {
    const res = await post(s.school, url(s), form(over));
    expect(res.status, res.text).toBe(201);
    return res.body.data.id;
  };
  const remove = (s: Seeded, id: string, role: Role = 'owner') => post(s.school, `${url(s)}/${id}/remove`, {}, role);
  const entries = async (s: Seeded) => (await pool.query('SELECT * FROM other_school_hours WHERE enrollment_id = $1 ORDER BY added_at, id', [s.enrollmentId])).rows;
  const audit = async (s: Seeded) =>
    (await pool.query(`SELECT action, actor_user_id, old_value, new_value FROM audit_log WHERE tenant_id = $1 AND subject_id = $2 AND action LIKE 'other_school_hours.%' ORDER BY created_at, id`, [s.school.tid, s.studentId])).rows;

  const listRow = async (s: Seeded) => (await get(s.school, '/students/overview?limit=100')).body.data.find((r: { id: string }) => r.id === s.studentId);
  const said = async (s: Seeded) => {
    const { progress, nextStep, reason } = await listRow(s);
    return { ...progress, nextStep, reason: reason?.code ?? null };
  };
  const program = async (s: Seeded) => (await get(s.school, `/students/${s.studentId}/enrollments`)).body.data.find((e: { id: string }) => e.id === s.enrollmentId);
  const worksheet = async (s: Seeded) =>
    (await get(s.school, `/certificate-stock/students/${s.studentId}/btw`)).body.data.enrollments.find((e: { enrollmentId: string }) => e.enrollmentId === s.enrollmentId);
  const calendarNote = async (s: Seeded) => {
    const { getLessonForCalendarEvent, buildLessonEventContent } = await import('../services/calendarFeedService');
    return buildLessonEventContent((await getLessonForCalendarEvent(s.lessonIds[0], s.school.tid))!, TZ).description;
  };
  const inviteLine = async (s: Seeded, lesson = 0) => {
    const { sendLessonInviteForLesson } = await import('../services/lessonInviteService');
    sent.length = 0;
    expect(await sendLessonInviteForLesson(s.lessonIds[lesson], s.school.tid)).toBe(true);
    return /Lesson: [^\\]*/.exec(sent[0].attachments[0].content)?.[0];
  };
  const transcript = async (s: Seeded) => (await get(s.school, `/enrollments/${s.enrollmentId}/withdrawal-transcript`)).text;
  const complete = (s: Seeded) => post(s.school, `/enrollments/${s.enrollmentId}/complete`, {});
  const reopen = (s: Seeded) => post(s.school, `/enrollments/${s.enrollmentId}/reopen`, { reason: 'Wrong hours' });

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
    [school, other] = [await makeSchool(), await makeSchool()];
  });

  afterAll(async () => {
    // Test teardown only: these tables refuse deletes, so triggers are off for
    // THIS transaction only.
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    for (const table of ['certificates', 'audit_log', 'approval_requests', 'other_school_hours', 'student_close_outs']) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await client.query('COMMIT');
    client.release();
    for (const table of ['notification_queue', 'fee_flags', 'payments', 'lessons', 'student_guardians', 'guardians', 'enrollments', 'students'])
      await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  describe('what they do to the hours', () => {
    it('2 hours elsewhere and two 2-hour lessons here: 6 of 6, and Finish', async () => {
      const s = await seed([[120], [120]]);
      await add(s);
      expect(await said(s)).toMatchObject({ hoursCompleted: 6, hoursElsewhere: 2, percentComplete: 100, lessonsCompleted: 2, hoursToDo: 0, lessonsToDo: 0, hoursToBook: 0, nextStep: 'finish', reason: 'lessons_done' });
    });

    it('with one lesson here: 4 of 6 and no Finish; the entry removed again: back to 2 of 6', async () => {
      const s = await seed([[120]]);
      const id = await add(s);
      expect(await said(s)).toMatchObject({ hoursCompleted: 4, hoursElsewhere: 2, percentComplete: 67, lessonsCompleted: 1, lessonsToDo: 1, lessonsToBook: 1, hoursToBook: 2, displayLabel: '4 / 6 hrs', nextStep: 'book' });
      expect((await remove(s, id)).status).toBe(200);
      expect(await said(s)).toMatchObject({ hoursCompleted: 2, hoursElsewhere: 0, percentComplete: 33, lessonsCompleted: 1, lessonsToDo: 2, nextStep: 'book' });
    });

    it('1.75 hours is exactly 105 minutes: 1 minute short is not done, the last minute is', async () => {
      const short = await seed([[120], [120], [14]]);
      await add(short, { hours: 1.75 });
      expect((await entries(short))[0].minutes).toBe(105);
      expect(await said(short)).toMatchObject({ percentComplete: 99, lessonsToDo: 1 });
      expect((await said(short)).nextStep).not.toBe('finish');
      const exact = await seed([[120], [120], [15]]);
      await add(exact, { hours: 1.75 });
      expect(await said(exact)).toMatchObject({ hoursCompleted: 6, percentComplete: 100, nextStep: 'finish' });
    });

    it('two other schools add up; all 6 hours elsewhere and no lesson here: done', async () => {
      const s = await seed([[120]]);
      await add(s, { hours: 1 });
      await add(s, { schoolName: 'Harbor Driving School', hours: 1.5, proofKind: 'letter' });
      expect(await said(s)).toMatchObject({ hoursCompleted: 4.5, hoursElsewhere: 2.5, lessonsCompleted: 1 });
      const all = await seed();
      await add(all, { hours: 6 });
      expect(await said(all)).toMatchObject({ hoursCompleted: 6, hoursElsewhere: 6, percentComplete: 100, lessonsCompleted: 0, lessonsToDo: 0, nextStep: 'finish' });
    });

    it('every place says the same total', async () => {
      const s = await seed([[120], [120, 'scheduled']]);
      await add(s, { hours: 1.75 });
      const [row, own, record, one, enrollment] = await Promise.all([
        listRow(s), get(school, `/students/${s.studentId}/overview`).then((r) => r.body.data), get(school, `/students/${s.studentId}`).then((r) => r.body.data), get(school, `/enrollments/${s.enrollmentId}`).then((r) => r.body.data), program(s),
      ]);
      for (const place of [row, own, record, record.enrollments[0], one, enrollment]) {
        expect(place.progress).toMatchObject({ hoursCompleted: 3.75, hoursElsewhere: 1.75, hoursRequired: 6, percentComplete: 63 });
        expect(place.progress).toEqual(row.progress);
      }
      expect(await calendarNote(s)).toContain('3.75 of 6 hours done');
      expect(await worksheet(s)).toMatchObject({ hoursTotal: '3.75' });
    });

    it('one query for all the students of a list, not one for each', async () => {
      await add(await seed([[120]]));
      const seen = vi.spyOn(appPool, 'query');
      await get(school, '/students/overview?limit=100');
      // The hours themselves, and once more in the rule for deleting (studentDeleteRule.ts).
      expect(seen.mock.calls.filter(([sql]) => String(sql).includes('other_school_hours'))).toHaveLength(2);
      seen.mockRestore();
    });

    it("the calendar's notes are written again after both", async () => {
      const s = await seed([[120, 'scheduled']]);
      resync.mockClear();
      const id = await add(s);
      expect(resync).toHaveBeenLastCalledWith(school.tid, s.studentId);
      await remove(s, id);
      expect(resync).toHaveBeenCalledTimes(2);
    });

    it('an adult who is not counted in hours: nothing changes, and nothing can be added', async () => {
      const s = await seed([[120]]);
      const id = await add(s);
      await pool.query('UPDATE students SET date_of_birth = $1 WHERE id = $2', [birth(30), s.studentId]);
      const without = await seed([[120]], { age: 30 });
      expect((await listRow(s)).progress).toEqual((await listRow(without)).progress);
      expect((await program(s)).otherSchoolHours).toHaveLength(1);
      const res = await post(school, url(s), form({ hours: 1 }));
      expect(res.status).toBe(409);
      expect((await remove(s, id)).status).toBe(200);
    });

    it("pinned to hours after turning 18: counted, and on the turning-18 list only while there are hours to book", async () => {
      const at = await makeSchool();
      const s = await seed([[120], [120]], { age: 18, at, enrollment: { track_override: 'hours' } });
      const list = async () => (await get(at, '/students/overview?only=turning_18')).body.data.map((r: { id: string }) => r.id);
      expect(await list()).toEqual([s.studentId]);
      await add(s);
      expect(await list()).toEqual([]);
    });
  });

  describe('what is refused', () => {
    it.each([
      ['no tick', { proofSeen: false }, /seen the proof/],
      ['no tick at all', { proofSeen: undefined }, /seen the proof/],
      ['a tick that is only a word', { proofSeen: 'true' }, /seen the proof/],
      ['a blank school', { schoolName: '   ' }, /school's name/],
      ['no school', { schoolName: null }, /school's name/],
      ['a school that is too long', { schoolName: 'x'.repeat(121) }, /120 characters/],
      ['0 hours', { hours: 0 }, /more than 0/],
      ['below 0', { hours: -2 }, /more than 0/],
      ['above the maximum', { hours: 200.25 }, /at most 200/],
      ['not a quarter', { hours: 1.8 }, /quarter hours/],
      ['hours as a word', { hours: 'two' }, /number/],
      ['no hours', { hours: null }, /number/],
      ['a date that does not exist', { proofDate: '2025-02-30' }, /real date/],
      ['no date', { proofDate: '' }, /real date/],
      ['an unknown kind of proof', { proofKind: 'photo' }, /Choose the proof/],
      ['no kind of proof', { proofKind: null }, /Choose the proof/],
    ])('%s: 400, nothing saved', async (_what, over, words) => {
      const s = await seed();
      const res = await post(school, url(s), form(over));
      expect(res.status, res.text).toBe(400);
      expect(res.text).toMatch(words);
      expect(await entries(s)).toEqual([]);
      expect(await audit(s)).toEqual([]);
    });

    it('the longest name and the most hours are fine', async () => {
      await add(await seed(), { schoolName: 'x'.repeat(120), hours: 200 });
    });

    it("a date in the future on the school's own calendar, also around midnight in Los Angeles", async () => {
      const s = await seed();
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        // 23:30 on Nov 14 in Los Angeles, Nov 15 in UTC.
        vi.setSystemTime(new Date('2026-11-15T07:30:00Z'));
        const late = await post(school, url(s), form({ proofDate: '2026-11-15' }));
        expect(late.status).toBe(400);
        expect(late.text).toMatch(/can't be in the future/);
        expect((await post(school, url(s), form({ proofDate: '2026-11-14' }))).status).toBe(201);
        // 00:30 on Nov 15 there.
        vi.setSystemTime(new Date('2026-11-15T08:30:00Z'));
        expect((await post(school, url(s), form({ proofDate: '2026-11-15' }))).status).toBe(201);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a copy: also with other capitals and spaces; not once it is removed, and not other hours or another date', async () => {
      const s = await seed();
      const id = await add(s);
      const copy = await post(school, url(s), form({ schoolName: ' golden  STATE drivingschool ', proofKind: 'letter' }));
      expect(copy.status).toBe(409);
      expect(copy.text).toContain('These hours are already here.');
      await add(s, { hours: 1 });
      await add(s, { proofDate: '2025-11-15' });
      expect((await remove(s, id)).status).toBe(200);
      await add(s);
      expect(await entries(s)).toHaveLength(4);
    });

    it('a completed, withdrawn, suspended or archived one, and driver education: neither added nor removed', async () => {
      const cases: [string, (s: Seeded) => Promise<unknown>, number][] = [
        ['completed', async (s) => expect((await complete(s)).status).toBe(200), 409],
        ['withdrawn', (s) => pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Moved' WHERE id = $1`, [s.enrollmentId]), 409],
        ['suspended', (s) => pool.query(`UPDATE enrollments SET status = 'suspended' WHERE id = $1`, [s.enrollmentId]), 409],
        ['archived', (s) => pool.query(`UPDATE students SET archived_at = now() WHERE id = $1`, [s.studentId]), 409],
        ['driver education', (s) => pool.query(`UPDATE enrollments SET program_type = 'driver_education' WHERE id = $1`, [s.enrollmentId]), 400],
      ];
      for (const [what, change, status] of cases) {
        const s = await seed();
        const id = await add(s);
        await change(s);
        expect((await post(school, url(s), form({ hours: 1 }))).status, what).toBe(status);
        expect((await remove(s, id)).status, what).toBe(status);
        expect(await entries(s), what).toMatchObject([{ id, removed_at: null }]);
        expect(await audit(s), what).toHaveLength(1);
      }
    });

    it('reopened by the owner: possible again', async () => {
      const s = await seed();
      const id = await add(s);
      await complete(s);
      expect((await reopen(s)).status).toBe(200);
      expect((await remove(s, id)).status).toBe(200);
      await add(s, { hours: 3 });
    });

    it('an unknown entry, and one of another enrollment: 404', async () => {
      const [s, t] = [await seed(), await seed()];
      const id = await add(t);
      expect((await remove(s, id)).status).toBe(404);
      expect((await remove(s, crypto.randomUUID())).status).toBe(404);
      expect(await entries(t)).toMatchObject([{ removed_at: null }]);
    });
  });

  describe('who', () => {
    it.each([['owner', 201, 200], ['admin', 201, 200], ['staff', 201, 200], ['viewer', 403, 403], ['instructor', 403, 403]] as [Role, number, number][])('%s: adding %i, removing %i', async (role, adding, removing) => {
      const s = await seed();
      const id = await add(s);
      expect((await post(school, url(s), form({ hours: 1 }), role)).status).toBe(adding);
      expect((await remove(s, id, role)).status).toBe(removing);
      const rows = await entries(s);
      expect(rows).toHaveLength(adding === 201 ? 2 : 1);
      expect(rows[0].removed_by).toBe(removing === 200 ? school.users[role] : null);
    });

    it('another school: 404 for both, and nothing in its answers', async () => {
      const s = await seed();
      const id = await add(s);
      expect((await post(other, url(s), form({ hours: 1 }))).status).toBe(404);
      expect((await post(other, `${url(s)}/${id}/remove`)).status).toBe(404);
      expect(await entries(s)).toMatchObject([{ id, removed_at: null, tenant_id: school.tid }]);
    });

    it('nobody signed in: 401', async () => {
      const s = await seed();
      expect((await request(app).post(`/api/v1${url(s)}`).send(form())).status).toBe(401);
      expect(await entries(s)).toEqual([]);
    });

    it("the office and viewers read the entries; the student's instructor gets the hours in the progress and no entries", async () => {
      const s = await seed([[120]]);
      await add(s);
      const viewer = (await get(school, `/students/${s.studentId}/enrollments`, 'viewer')).body.data[0];
      expect(viewer.otherSchoolHours).toMatchObject([{ schoolName: 'Golden State Driving School', hours: 2, proofDate: '2025-11-14', proofKind: 'transcript', addedByName: 'Fake owner', removedAt: null }]);
      const instructor = await get(school, `/students/${s.studentId}/enrollments`, 'instructor');
      expect(instructor.body.data[0].progress).toMatchObject({ hoursCompleted: 4, hoursElsewhere: 2 });
      expect(instructor.text).not.toContain('Golden State');
    });
  });

  describe('at the same moment', () => {
    it('two saves: one entry, one history line', async () => {
      const s = await seed();
      const answers = await Promise.all([post(school, url(s), form()), post(school, url(s), form({ schoolName: 'GOLDEN STATE DRIVING SCHOOL' }), 'staff')]);
      expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
      expect(await entries(s)).toHaveLength(1);
      expect(await audit(s)).toHaveLength(1);
    });

    it('two removals: one removal, one history line', async () => {
      const s = await seed();
      const id = await add(s);
      const answers = await Promise.all([remove(s, id), remove(s, id, 'staff')]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      expect((await audit(s)).map((a) => a.action)).toEqual(['other_school_hours.added', 'other_school_hours.removed']);
    });

    it('adding while somebody completes the program: it waits, and is refused', async () => {
      const s = await seed();
      const client = await pool.connect();
      await client.query('BEGIN');
      await client.query(`UPDATE enrollments SET completed = true, status = 'completed', completed_at = now() WHERE id = $1`, [s.enrollmentId]);
      const { pid } = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0];
      const adding = post(school, url(s), form()).then((r) => r);
      await vi.waitFor(async () => {
        const { rows } = await pool.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid]);
        expect(rows).toHaveLength(1);
      }, { timeout: 5000 });
      await client.query('COMMIT');
      client.release();
      expect((await adding).status).toBe(409);
      expect(await entries(s)).toEqual([]);
    });

    it('both at once, twenty times: an entry is never younger than the completion', async () => {
      for (let i = 0; i < 20; i++) {
        const s = await seed();
        const [adding, completing] = await Promise.all([post(school, url(s), form()), complete(s)]);
        expect(completing.status).toBe(200);
        expect([201, 409]).toContain(adding.status);
        expect(await entries(s)).toHaveLength(adding.status === 201 ? 1 : 0);
      }
    });
  });

  it('balance, instructor hours and pay, and the money on Home: the same before and after', async () => {
    const at = await makeSchool();
    const s = await seed([[120, 'completed', 80], [120, 'scheduled', 80]], { at, enrollment: { total_cost: 300 } });
    const range = `start=${localDay(-60)}&end=${localDay(60)}`;
    const money = async () => {
      const record = (await get(at, `/students/${s.studentId}`)).body.data;
      const [earnings, owes, revenue, lessons] = await Promise.all([
        get(at, `/instructors/${at.instructorId}/earnings`), get(at, '/payments/who-owes-you'), get(at, `/payments/period-summary?${range}`), get(at, `/lessons/student/${s.studentId}`),
      ]);
      return [record.balance, record.paymentSummary, record.enrollments[0].paymentSummary, earnings.body.data, owes.body.data, revenue.body.data, lessons.body.data];
    };
    const before = await money();
    const id = await add(s);
    expect(await money()).toEqual(before);
    await remove(s, id);
    expect(await money()).toEqual(before);
  });

  describe('the lesson invite', () => {
    it('counts what is left for us: "1 of 2"; without entries "1 of 3"', async () => {
      const s = await seed([[120, 'scheduled']]);
      expect(await inviteLine(s)).toBe('Lesson: 1 of 3');
      const id = await add(s);
      expect(await inviteLine(s)).toBe('Lesson: 1 of 2');
      await remove(s, id);
      expect(await inviteLine(s)).toBe('Lesson: 1 of 3');
    });

    it('nothing left for us: only the number; an adult not counted in hours: as before', async () => {
      const s = await seed([[120, 'scheduled']]);
      await add(s, { hours: 6 });
      expect(await inviteLine(s)).toBe('Lesson: #1');
      await pool.query('UPDATE students SET date_of_birth = $1 WHERE id = $2', [birth(30), s.studentId]);
      expect(await inviteLine(s)).toBe('Lesson: 1 of 3');
    });
  });

  describe('the worksheet', () => {
    it('ours, theirs and the total apart; the warning goes by the total', async () => {
      const s = await seed([[120], [120]]);
      expect(await worksheet(s)).toMatchObject({ hoursCompleted: '4.00', hoursElsewhere: '0.00', hoursTotal: '4.00', otherSchools: [], underRequired: true });
      const id = await add(s, { hours: 1 });
      await add(s, { hours: 0.5, proofDate: '2025-11-20', schoolName: 'golden state driving school' });
      await add(s, { schoolName: 'Harbor Driving School', hours: 0.25 });
      expect(await worksheet(s)).toMatchObject({
        hoursCompleted: '4.00', hoursElsewhere: '1.75', hoursTotal: '5.75', hoursRequired: '6.00', underRequired: true, lessonsCompleted: 2,
        otherSchools: [{ schoolName: 'Golden State Driving School', hours: 1.5 }, { schoolName: 'Harbor Driving School', hours: 0.25 }],
      });
      await add(s, { schoolName: 'Harbor Driving School', hours: 0.5 });
      expect(await worksheet(s)).toMatchObject({ hoursTotal: '6.25', underRequired: false });
      await remove(s, id);
      expect(await worksheet(s)).toMatchObject({ hoursTotal: '5.25', underRequired: true });
    });
  });

  describe('a certificate waiting for approval', () => {
    let serial = 0;
    const ask = async (s: Seeded) => {
      const res = await post(school, '/approvals', {
        requestType: 'certificate_issue', subjectId: s.enrollmentId, reasonCode: null, note: null,
        details: { serialNumber: `EL${process.pid}${++serial}`, issueDate: localDay(0), issuedByInstructorId: null, mode: 'record' },
      }, 'staff');
      expect(res.status, res.text).toBe(201);
      return res.body.data as { id: string; snapshot: Record<string, unknown> };
    };
    const approve = (id: string, confirmSnapshotHash: string | null = null) => post(school, `/approvals/${id}/approve`, { confirmSnapshotHash });
    const completed = async (withEntry = false) => {
      const s = await seed([[120], [120], [120]]);
      const id = withEntry ? await add(s) : null;
      await complete(s);
      return { ...s, entryId: id };
    };
    // What the code before §123 stored, field for field.
    const OLD_FIELDS = ['classroomDaysAttended', 'completed', 'completionDate', 'deDeliveryMode', 'dobOnFile', 'enrollmentId', 'hoursCompleted', 'hoursRequired', 'issuedCertificateId', 'lessonsCompleted', 'lessonsStillScheduled', 'programType', 'serialAlreadyRecorded', 'studentId'];

    it('asked before this existed: the same fields, so not "changed", and approved', async () => {
      const s = await completed();
      const { id, snapshot } = await ask(s);
      expect(Object.keys(snapshot).sort()).toEqual(OLD_FIELDS);
      expect((await approve(id)).status).toBe(200);
    });

    it('hours from elsewhere added since: changed, and it says so', async () => {
      const s = await completed();
      const { id } = await ask(s);
      await reopen(s);
      await add(s);
      await complete(s);
      const res = await approve(id);
      expect(res.status).toBe(409);
      expect(res.text).toContain('RECORD_CHANGED');
      expect(res.text).toContain('2 hours at Golden State Driving School, transcript of 2025-11-14');
    });

    it('added and removed again since, and one swapped for the same hours: changed as well', async () => {
      const s = await completed();
      const first = await ask(s);
      await reopen(s);
      await remove(s, await add(s));
      await complete(s);
      expect((await approve(first.id)).status).toBe(409);

      const t = await completed(true);
      const second = await ask(t);
      await reopen(t);
      await remove(t, t.entryId!);
      await add(t);
      await complete(t);
      expect((await approve(second.id)).status).toBe(409);
    });

    it('nothing changed since: approved, and the certificate says what it always did', async () => {
      const [plain, s] = [await completed(), await completed(true)];
      for (const one of [plain, s]) expect((await approve((await ask(one)).id)).status).toBe(200);
      const { rows } = await pool.query('SELECT * FROM certificates WHERE enrollment_id = ANY($1::uuid[]) ORDER BY enrollment_id = $2 DESC', [[plain.enrollmentId, s.enrollmentId], plain.enrollmentId]);
      expect(Object.keys(rows[0])).toEqual(Object.keys(rows[1]));
      expect(JSON.stringify(rows[1])).not.toContain('Golden State');
      const facts = (await import('../services/certificateService')).getCertificateDetail;
      const [a, b] = [await facts(rows[0].id, school.tid), await facts(rows[1].id, school.tid)] as unknown as { hoursCompleted: unknown }[];
      expect(b.hoursCompleted).toEqual(a.hoursCompleted);
    });
  });

  describe('the transcript', () => {
    const cut = (text: string) => text.replace(/Generated: .*/, 'Generated: X').replace(/^\d{4}-\d{2}-\d{2} {2}/gm, 'DAY  ');

    it('without entries: letter for letter as it was, also once one is removed', async () => {
      const s = await seed([[120], [90]]);
      const expected = [
        'TRAINING RECEIVED TRANSCRIPT', '13 CCR §340.27', '', 'Student: Mia Fake', 'Program: Driver Training', `Enrollment date: ${localDay(-40)}`, 'Status: active', '', 'LESSONS', '',
        'DAY  09:00-11:00  120.00 min  completed  Ivy Instructor', 'DAY  09:00-11:00  90.00 min  completed  Ivy Instructor', '', 'Total completed hours: 3.50', '', 'Generated: X',
      ].join('\n');
      expect(cut(await transcript(s))).toBe(expected);
      await remove(s, await add(s));
      expect(cut(await transcript(s))).toBe(expected);
    });

    it('with entries: our total stays ours, and theirs stand in a part of their own', async () => {
      const s = await seed([[120]]);
      await add(s, { hours: 1.75 });
      await add(s, { schoolName: 'Harbor Driving School', hours: 1, proofKind: 'letter' });
      const text = cut(await transcript(s));
      expect(text).toContain('Total completed hours: 2.00\n\nHOURS REPORTED FROM ANOTHER SCHOOL\n\nGolden State Driving School  1.75 hours  Date on the proof: 2025-11-14  Proof: Transcript\nHarbor Driving School  1.00 hours  Date on the proof: 2025-11-14  Proof: Letter\n\nThis school did not give this training. It is not in the total above.\n\nGenerated: X');
    });
  });

  describe('keeping the records', () => {
    it('both are in the audit log, with everything', async () => {
      const s = await seed();
      const id = await add(s);
      await remove(s, id, 'staff');
      const what = { entryId: id, enrollmentId: s.enrollmentId, schoolName: 'Golden State Driving School', minutes: 120, proofDate: '2025-11-14', proofKind: 'transcript' };
      expect(await audit(s)).toEqual([
        { action: 'other_school_hours.added', actor_user_id: school.users.owner, old_value: null, new_value: what },
        { action: 'other_school_hours.removed', actor_user_id: school.users.staff, old_value: what, new_value: null },
      ]);
    });

    it('no log line, no entry: they are one transaction', async () => {
      const s = await seed();
      const auditService = await import('../services/auditService');
      const broken = vi.spyOn(auditService, 'recordAudit').mockRejectedValue(new Error('audit is down'));
      expect((await post(school, url(s), form())).status).toBe(500);
      broken.mockRestore();
      expect(await entries(s)).toEqual([]);
    });

    it('a student with entries, or only removed ones, is not deleted, and the answer says why', async () => {
      for (const removed of [false, true]) {
        const s = await seed();
        const id = await add(s);
        if (removed) await remove(s, id);
        const res = await request(app).delete(`/api/v1/students/${s.studentId}`).set('Authorization', token(school));
        expect(res.status).toBe(409);
        expect(res.text).toContain('This student has hours from another school, which must be kept');
        expect(await entries(s)).toHaveLength(1);
      }
      const none = await seed();
      expect((await request(app).delete(`/api/v1/students/${none.studentId}`).set('Authorization', token(school))).status).toBe(200);
    });

    it('archiving keeps the rows, and the seal has the hours but not the name of the school (§124)', async () => {
      const s = await seed([[120], [120], [120]]);
      await add(s);
      await complete(s);
      const { archiveStudent } = await import('../services/studentService');
      await archiveStudent(s.studentId, school.tid, school.users.owner);
      expect(await entries(s)).toMatchObject([{ removed_at: null, minutes: 120 }]);
      const { rows } = await pool.query('SELECT * FROM students WHERE id = $1', [s.studentId]);
      expect(rows[0].archive_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(rows[0])).not.toContain('Golden State');
      const { rows: [line] } = await pool.query(`SELECT new_value FROM audit_log WHERE subject_id = $1 AND action = 'student.archived'`, [s.studentId]);
      expect(line.new_value.facts.enrollments[0]).toMatchObject({ hoursTaught: 6, hoursElsewhere: 2, hoursTotal: 8 });
      expect(JSON.stringify(line)).not.toContain('Golden State');
    });

    it('dropping keeps the rows', async () => {
      const s = await seed();
      await add(s);
      const res = await post(school, `/students/${s.studentId}/close-out`, { reasonCode: 'moved_away', note: null, expectedOutstanding: 0, expectedCredit: 0, expectedFutureLessonIds: [], lateFeeLessonIds: [], notifyStudent: false });
      expect(res.status, res.text).toBeLessThan(300);
      expect(await entries(s)).toMatchObject([{ removed_at: null }]);
    });
  });

  describe('the table itself', () => {
    const raw = (s: Seeded, over: Record<string, unknown> = {}) =>
      insert('other_school_hours', { tenant_id: school.tid, enrollment_id: s.enrollmentId, school_name: 'Harbor', minutes: 60, proof_date: '2025-11-14', proof_kind: 'letter', added_by: school.users.owner, ...over });

    it('refuses what must never be in it', async () => {
      const s = await seed();
      for (const over of [{ minutes: 0 }, { minutes: -60 }, { school_name: ' \t ' }, { proof_kind: 'photo' }, { removed_at: new Date() }, { removed_by: school.users.owner }])
        await expect(raw(s, over), JSON.stringify(over)).rejects.toThrow(/check constraint/);
    });

    it('an entry is never edited, deleted or brought back, and holds its enrollment', async () => {
      const s = await seed();
      const id = await raw(s);
      await expect(pool.query('UPDATE other_school_hours SET minutes = 90 WHERE id = $1', [id])).rejects.toThrow(/only be marked removed/);
      await expect(pool.query('DELETE FROM other_school_hours WHERE id = $1', [id])).rejects.toThrow(/never deleted/);
      await expect(pool.query('TRUNCATE other_school_hours')).rejects.toThrow(/never deleted/);
      await expect(pool.query('DELETE FROM enrollments WHERE id = $1', [s.enrollmentId])).rejects.toThrow(/foreign key/);
      await remove(s, id);
      await expect(pool.query('UPDATE other_school_hours SET removed_at = NULL, removed_by = NULL WHERE id = $1', [id])).rejects.toThrow(/never changes/);
    });

    it('the migration goes onto a database that has data, and its rollback note takes it off again', async () => {
      const sql = readFileSync(path.join(__dirname, '../../database/migrations/017_other_school_hours.sql'), 'utf8');
      const inOneSchema = (text: string) => text.replace(/^(BEGIN|COMMIT);$/gm, '');
      const rollback = sql.slice(sql.indexOf('-- Rollback note')).split('\n').filter((l) => /^-- {3}\S/.test(l)).map((l) => l.replace(/^--\s+/, '')).join('\n');
      expect(rollback).toContain('DROP TABLE');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // In a schema of its own, on copies of what is there: taking the real table
        // off would lock the tables that the other test files are using.
        await client.query('CREATE SCHEMA before_017');
        await client.query('SET LOCAL search_path = before_017');
        for (const table of ['tenants', 'users', 'students', 'enrollments', 'lessons']) {
          await client.query(`CREATE TABLE ${table} AS SELECT * FROM public.${table}`);
          await client.query(`ALTER TABLE ${table} ADD PRIMARY KEY (id)`);
        }
        await client.query('CREATE TABLE schema_migrations AS SELECT * FROM public.schema_migrations');
        const count = async () => (await client.query('SELECT (SELECT count(*) FROM enrollments) AS e, (SELECT count(*) FROM lessons) AS l, (SELECT count(*) FROM students) AS s')).rows[0];
        const before = await count();
        expect(Number(before.e)).toBeGreaterThan(0);
        await client.query(inOneSchema(sql));
        expect(await count()).toEqual(before);
        expect((await client.query('SELECT count(*)::int AS n FROM other_school_hours')).rows[0].n).toBe(0);
        await client.query(inOneSchema(rollback));
        expect((await client.query(`SELECT to_regclass('other_school_hours') AS t, to_regproc('other_school_hours_guard') AS f`)).rows[0]).toEqual({ t: null, f: null });
        expect(await count()).toEqual(before);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });
  });
});
