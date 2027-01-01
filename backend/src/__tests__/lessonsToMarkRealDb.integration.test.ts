import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { withoutTriggers } from './fixtures/removePayments';

/**
 * Real-Postgres proof of "a lesson nobody marked comes first" (docs/ARCHITECTURE.md
 * §108), through the routes the pages use: Students, the student's own page and
 * the Review Queue name the same lessons, whatever became of the student. Fake
 * schools and names only. The single situations are in fixtures/nextStepCases.json.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const LA = 'America/Los_Angeles';

type Role = 'owner' | 'admin' | 'staff' | 'viewer' | 'instructor';
const EVERYONE: Role[] = ['owner', 'admin', 'staff', 'viewer', 'instructor'];
interface School { tid: string; tz: string; instructorId: string; people: Record<Role, string> }
/** [day from today or the date, status, start, end, kind] */
type L = [day: number | string, status: string, start?: string, end?: string, kind?: string];
interface Over { adult?: boolean; status?: string; completed?: boolean; fee?: number; owed?: number; alert?: boolean; permit?: number; archived?: boolean; program?: 'driver_training' | 'driver_education' }
interface Waiting { id: string; date: string; startTime: string; endTime: string; instructorName: string | null }
interface Row { id: string; fullName: string; lifecycleStatus: string; nextStep: string | null; attention: boolean; group: string | null; reason: Record<string, unknown> | null; nextLesson: { id: string; endTime: string } | null; lessonsToMark?: Waiting[] }

describe.runIf(TEST_DATABASE_URL)('real-Postgres: a lesson nobody marked (§108)', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  const tenants: string[] = [];
  const users: string[] = [];

  const localDay = (days: number, tz = LA) => {
    const d = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date())}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  async function insert(table: string, values: Record<string, unknown>): Promise<string> {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  }
  async function makeSchool(tz = LA): Promise<School> {
    const mark = crypto.randomUUID();
    const tid = await insert('tenants', { name: `Mark ${mark}`, slug: `mark-${mark}`, email: `${mark}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, standard_lesson_length_minutes) VALUES ($1, 'Mark', $2, 120)`, [tid, tz]);
    const instructorId = await insert('instructors', { tenant_id: tid, full_name: 'Ivy Instructor', email: `i-${mark}@example.com`, phone: '555-0199', hire_date: '2026-01-01', hourly_rate: 30 });
    const people = {} as Record<Role, string>;
    for (const role of EVERYONE) {
      people[role] = await insert('users', { email: `${role}-${mark}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: 'Fake Person' });
      users.push(people[role]);
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`, [people[role], tid, role, role === 'instructor' ? instructorId : null]);
    }
    return { tid, tz, instructorId, people };
  }

  /** A 16-year-old with a guardian in a program of 6 hours; each lesson is 2. */
  async function seed(s: School, name: string, lessons: L[], over: Over = {}) {
    const [first, last] = name.split(' ');
    const id = await insert('students', {
      tenant_id: s.tid, full_name: name, first_name: first, last_name: last, phone: '555-0100', created_at: '2026-01-01T12:00:00Z',
      date_of_birth: over.adult ? '1990-05-05' : `${Number(localDay(0).slice(0, 4)) - 16}-01-01`,
      learner_permit_expiration: over.permit === undefined ? null : localDay(over.permit, s.tz),
    });
    if (!over.adult) {
      const guardian = await insert('guardians', { tenant_id: s.tid, first_name: 'Gil', last_name: 'Fake', phone: '555-0101' });
      await insert('student_guardians', { tenant_id: s.tid, student_id: id, guardian_id: guardian, is_primary: true });
    }
    const program = over.program ?? 'driver_training';
    const enrollmentId = await insert('enrollments', {
      tenant_id: s.tid, student_id: id, program_type: program, status: over.status ?? 'active', completed: over.completed ?? false, hours_required: 6, enrollment_date: '2026-01-01', total_cost: over.owed ?? 0,
      ...(program === 'driver_education' && { de_delivery_mode: 'classroom' }),
    });
    const ids: string[] = [];
    for (const lesson of lessons) ids.push(await addLesson(s, enrollmentId, lesson));
    if (over.fee) await insert('fee_flags', { tenant_id: s.tid, student_id: id, lesson_id: ids[0], enrollment_id: enrollmentId, amount: over.fee, reason: 'No-show', payee: 'school' });
    if (over.alert) {
      await insert('notifications', { tenant_id: s.tid, user_id: s.people.owner, type: 'follow_up_due', title: 'No-show follow-up needed', message: 'Missed a lesson', related_entity_type: 'student', related_entity_id: id });
    }
    if (over.archived) await pool.query('UPDATE students SET archived_at = now() WHERE id = $1', [id]);
    return { id, enrollmentId, lessons: ids };
  }
  const addLesson = (s: School, enrollmentId: string, [day, status, start = '09:00', end = '11:00', kind = 'behind_wheel']: L) =>
    insert('lessons', {
      tenant_id: s.tid, instructor_id: s.instructorId, enrollment_id: enrollmentId, date: typeof day === 'string' ? day : localDay(day, s.tz), start_time: start, end_time: end, duration: 120, lesson_type: kind, cost: 0, status,
    });

  const auth = (s: School, role: Role) =>
    `Bearer ${jwt.sign({ userId: s.people[role], tenantId: s.tid, email: 'o@example.com', role, tv: 0, ...(role === 'instructor' && { instructorId: s.instructorId }) }, JWT_SECRET, { expiresIn: '1h', ...(vi.isFakeTimers() && {}) })}`;
  const ask = (s: School, url: string, role: Role = 'owner') => request(app).get(`/api/v1${url}`).set('Authorization', auth(s, role));
  const get = async (s: School, url: string, role?: Role) => {
    const res = await ask(s, url, role);
    expect(res.status, `${url}: ${res.text}`).toBe(200);
    return res.body;
  };
  const press = (s: School, lesson: string, how: 'complete' | 'no-show' | 'cancel', role: Role = 'owner') =>
    request(app).post(`/api/v1/lessons/${lesson}/${how}`).set('Authorization', auth(s, role)).send({});
  const own = async (s: School, id: string, role?: Role) => (await get(s, `/students/${id}/overview`, role)).data as Row;
  const names = async (s: School, query = '') => ((await get(s, `/students/overview?limit=100${query}`)).data as Row[]).map((r) => r.fullName);
  /** Home's own list. */
  const queue = async (s: School) => {
    const { data } = await get(s, '/dashboard/review-queue');
    return (data.days as { lessons: { id: string; studentId: string }[] }[]).flatMap((d) => d.lessons);
  };
  const at = async <T>(instant: string, run: () => Promise<T>): Promise<T> => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
    try {
      return await run();
    } finally {
      vi.useRealTimers();
    }
  };
  const four: L[] = [[-12, 'completed'], [-10, 'completed']];
  const MARK = (date: string, count = 1) => ({ nextStep: 'mark', attention: true, group: 'next', reason: { code: 'not_marked', date, count } });

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
  }, 60_000);
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await withoutTriggers(client, async () => {
        for (const table of ['audit_log', 'student_close_outs']) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1)`, [tenants]);
      });
      for (const table of ['fee_flags', 'notifications', 'students', 'guardians', 'instructors', 'user_tenant_memberships', 'tenant_settings']) {
        await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1)`, [tenants]);
      }
      await client.query('DELETE FROM tenants WHERE id = ANY($1)', [tenants]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
    await appPool.end();
  }, 60_000);

  it('4 of 6 hours and a third lesson nobody marked: Mark, not Book; the lesson itself is there to mark', async () => {
    const s = await makeSchool();
    const isla = await seed(s, 'Isla Brown', [...four, [-5, 'scheduled']]);
    const row = await own(s, isla.id);
    expect(row).toMatchObject(MARK(localDay(-5)));
    expect(row.lessonsToMark).toEqual([{ id: isla.lessons[2], date: localDay(-5), startTime: '09:00:00', endTime: '11:00:00', instructorName: 'Ivy Instructor' }]);
    expect(row.nextLesson).toBeNull();
    const { counts } = await get(s, '/students/overview');
    expect(counts).toMatchObject({ toMark: 1, toBook: 0, followUp: 0 });
  });

  it('the order: ready to finish, then the oldest lesson to mark first, then who to call', async () => {
    const s = await makeSchool();
    await seed(s, 'Cal Call', [[-3, 'no_show']]);
    await seed(s, 'Sam Early', [...four, [-2, 'scheduled', '08:00', '10:00']]);
    await seed(s, 'Abe Late', [...four, [-2, 'scheduled', '14:00', '16:00']]);
    await seed(s, 'Zed Oldest', [...four, [-9, 'scheduled']]);
    await seed(s, 'Fay Finish', [...four, [-8, 'completed']]);
    expect(await names(s)).toEqual(['Fay Finish', 'Zed Oldest', 'Sam Early', 'Abe Late', 'Cal Call']);
    expect(await names(s, '&step=mark')).toEqual(['Zed Oldest', 'Sam Early', 'Abe Late']);
  });

  it('the pill, the list and the Review Queue name the same students: also a dropped, a completed and an archived one', async () => {
    const s = await makeSchool();
    await seed(s, 'Ann Active', [[-1, 'scheduled'], [-2, 'scheduled']]);
    await seed(s, 'Pau Paused', [[-3, 'scheduled']], { status: 'suspended' });
    const dropped = await seed(s, 'Dee Dropped', [[-70, 'scheduled']], { status: 'withdrawn' });
    await seed(s, 'Col Completed', [[-5, 'scheduled']], { status: 'completed', completed: true });
    const archived = await seed(s, 'Arch Ived', [[-6, 'scheduled']], { status: 'completed', completed: true, archived: true });
    await seed(s, 'Cla Ssroom', [[-7, 'scheduled', '09:00', '11:00', 'road_test_prep']], { program: 'driver_education' });
    await seed(s, 'No Lesson', [[2, 'scheduled']]);

    const waiting = await queue(s);
    const all = ['Dee Dropped', 'Cla Ssroom', 'Arch Ived', 'Col Completed', 'Pau Paused', 'Ann Active'];
    expect(new Set(waiting.map((l) => l.studentId)).size).toBe(all.length);
    const list = await get(s, '/students/overview?step=mark&limit=100');
    expect((list.data as Row[]).map((r) => r.fullName)).toEqual(all);
    expect([list.pagination.total, list.counts.toMark]).toEqual([all.length, all.length]);
    expect((list.data as Row[]).flatMap((r) => r.lessonsToMark!.map((l) => l.id)).sort()).toEqual(waiting.map((l) => l.id).sort());
    // The same number whatever else is asked, and page by page.
    for (const query of ['', '?step=pay', '?status=dropped', '?group=quiet', '?sort=name']) expect((await get(s, `/students/overview${query}`)).counts.toMark, query).toBe(all.length);
    const pages = [];
    for (let page = 1; page <= 3; page++) pages.push(...((await get(s, `/students/overview?step=mark&limit=2&page=${page}`)).data as Row[]).map((r) => r.fullName));
    expect(pages).toEqual(all);
    // The program narrows both alike.
    const wheel = await get(s, '/students/overview?step=mark&program=btw');
    expect([wheel.pagination.total, wheel.counts.toMark]).toEqual([5, 5]);

    for (const [who, lifecycleStatus] of [[dropped, 'dropped'], [archived, 'archived']] as const) {
      const row = await own(s, who.id);
      expect(row).toMatchObject({ lifecycleStatus, nextStep: 'mark', group: null, lessonsToMark: [{ id: who.lessons[0] }] });
      expect((await press(s, who.lessons[0], 'complete')).status).toBe(200);
      expect(await own(s, who.id)).toMatchObject({ lifecycleStatus, nextStep: null, reason: null, lessonsToMark: [] });
    }
  });

  it.each([LA, 'America/New_York', 'UTC'])('a lesson of today, by the clock of a school in %s', async (tz) => {
    const s = await makeSchool(tz);
    // 2027-03-10, before daylight saving time starts.
    const offset = { [LA]: 8, 'America/New_York': 5, UTC: 0 }[tz]!;
    const clock = (hour: number, minute = 0, second = 0) => new Date(Date.UTC(2027, 2, 10, hour + offset, minute, second)).toISOString();
    const { id, lessons } = await seed(s, 'Tia Today', [['2027-03-10', 'scheduled', '09:00', '11:00']]);
    const on = (instant: string) => at(instant, async () => {
      const row = await own(s, id);
      const list = await get(s, '/students/overview');
      expect(list.counts.toMark).toBe((await queue(s)).length);
      return { step: row.nextStep, next: row.nextLesson?.id ?? null, ends: list.lessonEndsAt };
    });
    const booked = { step: null, next: lessons[0], ends: '11:00:00' };
    expect(await on(clock(8, 59)), 'not started').toEqual(booked);
    expect(await on(clock(10)), 'going on').toEqual(booked);
    expect(await on(clock(10, 59, 59)), 'its last second').toEqual(booked);
    expect(await on(clock(11, 1)), 'over for a minute').toEqual({ step: 'mark', next: null, ends: null });
  });

  it('around midnight the day is the school’s, and a lesson late in the evening waits only once it is over', async () => {
    const s = await makeSchool();
    const { id } = await seed(s, 'Nia Night', [['2027-03-10', 'scheduled', '21:30', '23:30'], ['2027-03-11', 'scheduled', '00:30', '02:30']]);
    // Already March 11 in UTC all along.
    expect(await at('2027-03-11T07:29:00Z', () => own(s, id))).toMatchObject({ nextStep: null, nextLesson: { endTime: '23:30:00' } });
    expect(await at('2027-03-11T07:31:00Z', () => own(s, id))).toMatchObject({ ...MARK('2027-03-10'), nextLesson: { endTime: '02:30:00' } });
    expect(await at('2027-03-11T08:01:00Z', () => own(s, id))).toMatchObject(MARK('2027-03-10'));
    expect(await at('2027-03-11T10:31:00Z', () => own(s, id))).toMatchObject({ ...MARK('2027-03-10', 2), nextLesson: null });
  });

  it('marked completed, as a no-show and cancelled: the normal next step comes back', async () => {
    const s = await makeSchool();
    const last: L = [-5, 'scheduled'];
    const done = await seed(s, 'Dan Done', [...four, last]);
    const missed = await seed(s, 'Mia Missed', [...four, last]);
    const off = await seed(s, 'Oli Off', [...four, last]);
    const more = await seed(s, 'Mo More', [...four, [-8, 'completed'], last]);
    expect((await press(s, done.lessons[2], 'complete', 'staff')).body.ready).toMatchObject([{ studentId: done.id }]);
    expect(await own(s, done.id)).toMatchObject({ nextStep: 'finish', group: 'finish', lessonsToMark: [] });
    expect((await press(s, missed.lessons[2], 'no-show', 'admin')).status).toBe(200);
    expect(await own(s, missed.id)).toMatchObject({ nextStep: 'call', reason: { code: 'no_show', date: localDay(-5) } });
    expect((await press(s, off.lessons[2], 'cancel')).status).toBe(200);
    expect(await own(s, off.id)).toMatchObject({ nextStep: 'call', reason: { code: 'cancelled', date: localDay(-5) } });
    // All hours done and one lesson more: first Mark, then Finish.
    expect(await own(s, more.id)).toMatchObject(MARK(localDay(-5)));
    await press(s, more.lessons[3], 'complete');
    expect(await own(s, more.id)).toMatchObject({ nextStep: 'finish', reason: { code: 'lessons_done' } });
  });

  it('two at once, and somebody who comes too late: saved once, and the second is told', async () => {
    const s = await makeSchool();
    const { id, lessons } = await seed(s, 'Two Tabs', [...four, [-5, 'scheduled']]);
    const answers = await Promise.all([press(s, lessons[2], 'no-show'), press(s, lessons[2], 'no-show')]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    const late = await press(s, lessons[2], 'complete', 'staff');
    expect(late.status).toBe(409);
    expect(late.body.error).toMatch(/already no show/);
    expect(await own(s, id)).toMatchObject({ nextStep: 'call', lessonsToMark: [] });
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM notifications WHERE related_entity_id = $1 AND type = 'follow_up_due'`, [id]);
    expect(rows[0].n).toBe(1);
  });

  it('"To pay" and "Follow up" keep who belongs there; "To book" does not', async () => {
    const s = await makeSchool();
    const w: L = [-5, 'scheduled'];
    await seed(s, 'Fee Due', [...four, w], { fee: 40 });
    await seed(s, 'Owe Ing', [...four, w], { owed: 150 });
    await seed(s, 'Ale Rt', [[-20, 'no_show'], w], { alert: true });
    await seed(s, 'Per Mit', [...four, w], { permit: -1 });
    await seed(s, 'Gap Only', [[-22, 'completed'], w]);
    for (const row of (await get(s, '/students/overview')).data as Row[]) expect(row.nextStep, row.fullName).toBe('mark');
    expect((await names(s, '&step=pay')).sort()).toEqual(['Fee Due', 'Owe Ing']);
    expect((await names(s, '&step=call')).sort()).toEqual(['Ale Rt', 'Per Mit']);
    expect(await names(s, '&step=book')).toEqual([]);
  });

  it('"Mark as contacted" promises no day while a lesson waits, and says who stays', async () => {
    const s = await makeSchool();
    const w: L = [-5, 'scheduled'];
    const contacted = async (id: string) => (await request(app).post(`/api/v1/students/${id}/contacted`).set('Authorization', auth(s, 'owner')).send({})).body.data;
    const gap = await seed(s, 'Gap Only', [[-22, 'completed'], w]);
    const alert = await seed(s, 'Ale Rt', [[-4, 'no_show'], w], { alert: true });
    const expired = await seed(s, 'Per Mit', [...four, w], { permit: -1 });
    const soon = await seed(s, 'Per Soon', [...four, w], { permit: 3 });
    expect(await contacted(gap.id)).toEqual({ onList: false, back: null });
    expect(await contacted(alert.id)).toEqual({ onList: false, back: null });
    expect(await contacted(expired.id)).toEqual({ onList: true, back: null });
    expect(await contacted(soon.id)).toEqual({ onList: false, back: { date: localDay(4), reason: 'permit_expired' } });
    expect(await names(s, '&step=call')).toEqual(['Per Mit']);
  });

  describe('who', () => {
    let s: School;
    let student: Awaited<ReturnType<typeof seed>>;
    beforeAll(async () => {
      s = await makeSchool();
      student = await seed(s, 'Una Marked', [...four, [-5, 'scheduled']]);
    });

    it.each(['owner', 'admin', 'staff'] as const)('%s: the step and the number', async (role) => {
      expect(await own(s, student.id, role)).toMatchObject(MARK(localDay(-5)));
      expect((await get(s, '/students/overview?step=mark', role)).counts.toMark).toBe(1);
    });

    it('a viewer reads that it waits, and hears no number; asking for the list and marking are refused', async () => {
      expect(await own(s, student.id, 'viewer')).toMatchObject({ ...MARK(localDay(-5)), nextLesson: null });
      const { data, counts } = await get(s, '/students/overview', 'viewer');
      expect(data[0]).toMatchObject(MARK(localDay(-5)));
      expect(counts.toMark).toBeNull();
      expect((await ask(s, '/students/overview?step=mark', 'viewer')).status).toBe(403);
      for (const how of ['complete', 'no-show', 'cancel'] as const) expect((await press(s, student.lessons[2], how, 'viewer')).status).toBe(403);
    });

    it('an instructor gets what they got before, and not a word about it', async () => {
      await pool.query('UPDATE enrollments SET assigned_instructor_id = $1 WHERE id = $2', [s.instructorId, student.enrollmentId]);
      const row = await own(s, student.id, 'instructor');
      expect(row).toMatchObject({ nextStep: 'book', reason: { code: 'no_lesson_booked' } });
      expect(row).not.toHaveProperty('lessonsToMark');
      const list = await get(s, '/students/overview', 'instructor');
      expect(list.counts.toMark).toBeNull();
      expect(list).not.toHaveProperty('lessonEndsAt');
      expect((await ask(s, '/students/overview?step=mark', 'instructor')).status).toBe(403);
    });

    it('another school never hears of it', async () => {
      const other = await makeSchool();
      await seed(other, 'Calm Cleo', [[2, 'scheduled']]);
      const { counts, data, lessonEndsAt } = await get(other, '/students/overview');
      expect([counts.toMark, data.length, data[0].nextStep, lessonEndsAt]).toEqual([0, 1, null, null]);
      expect((await get(other, '/students/overview?step=mark')).data).toEqual([]);
      expect((await ask(other, `/students/${student.id}/overview`)).status).toBe(404);
      expect((await press(other, student.lessons[2], 'complete')).status).toBe(404);
    });
  });
});
