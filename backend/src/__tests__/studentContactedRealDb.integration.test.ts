import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof for "Mark as contacted" (docs/ARCHITECTURE.md §108):
 * one press saves the contact and closes the student's no-show alerts, both or
 * neither, and says on which day the server's own rule (§108) asks again.
 *
 * The day it says is not compared with a sum made here: the clock is moved a
 * day at a time and the Students page is asked. Fake schools and names only.
 * Gated behind TEST_DATABASE_URL; all migrations must already be applied.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const API = '/api/v1';
const ZONE = 'America/Los_Angeles';
/** Noon on Wednesday, March 3, 2027, in Los Angeles. */
const NOON = '2027-03-03T20:00:00Z';
const TODAY = '2027-03-03';

const ROLES = ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const;
type Role = (typeof ROLES)[number];

const plus = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

describe('real-Postgres: "Mark as contacted" clears the notice (§108)', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let app: import('express').Express;
  let shared: School;
  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];

  /** The server's clock, in UTC. */
  const clock = (instant: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
  /** Noon in Los Angeles on that day, winter time or summer time. */
  const noonOf = (day: string) => clock(`${day}T19:30:00Z`);

  async function insert(table: string, values: Record<string, unknown>): Promise<string> {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  }

  async function makeSchool(label: string) {
    const slug = `contacted-${label}-${stamp}`;
    const tid = await insert('tenants', { name: slug, slug, email: `${slug}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query('INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, $3)', [tid, slug, ZONE]);
    const instructorId = await insert('instructors', {
      tenant_id: tid, full_name: 'Ivy Instructor', email: `${crypto.randomUUID()}@example.com`, phone: '555-0199', hire_date: '2026-01-01',
    });
    const user = {} as Record<Role, string>;
    for (const role of ROLES) {
      user[role] = await insert('users', { email: `${crypto.randomUUID()}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: `Test ${role}` });
      users.push(user[role]);
      await pool.query(
        `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
        [user[role], tid, role, role === 'instructor' ? instructorId : null]
      );
    }
    return { tid, instructorId, user };
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;

  const as = (s: School, role: Role, call: request.Test) =>
    call.set(
      'Authorization',
      `Bearer ${jwt.sign({ userId: s.user[role], tenantId: s.tid, email: `${role}@example.com`, role, tv: 0, ...(role === 'instructor' && { instructorId: s.instructorId }) }, JWT_SECRET, { expiresIn: '1h' })}`
    );
  const get = async (s: School, path: string) => {
    const res = await as(s, 'owner', request(app).get(`${API}${path}`));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  };
  /** What the button sends. */
  const press = (s: School, id: string, role: Role = 'owner') => as(s, role, request(app).post(`${API}/students/${id}/contacted`)).send({});
  const pressed = async (s: School, id: string) => {
    const res = await press(s, id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data as { onList: boolean; back: { date: string; reason: string } | null } | null;
  };
  const read = async (s: School, id: string) => (await get(s, `/students/${id}/overview`)).data;

  interface Facts {
    lessons?: [day: number, status: string][];
    alerts?: number;
    permit?: number;
    enrolled?: number;
    fee?: number;
  }
  /** An adult in a behind-the-wheel program. Days count from TODAY. */
  async function seed(s: School, { lessons = [], alerts = 0, permit, enrolled = -40, fee }: Facts = {}): Promise<string> {
    const id = await insert('students', {
      tenant_id: s.tid, full_name: 'Chloe Test', first_name: 'Chloe', last_name: 'Test', phone: '555-0100', date_of_birth: '1990-05-05',
      learner_permit_expiration: permit === undefined ? null : plus(TODAY, permit),
    });
    const enrollment = await insert('enrollments', {
      tenant_id: s.tid, student_id: id, program_type: 'driver_training', status: 'active', enrollment_date: plus(TODAY, enrolled), hours_required: 6, total_cost: 0, assigned_instructor_id: s.instructorId,
    });
    for (const [day, status] of lessons) {
      const lesson = await insert('lessons', {
        tenant_id: s.tid, enrollment_id: enrollment, instructor_id: s.instructorId, lesson_type: 'behind_wheel', date: plus(TODAY, day),
        start_time: '09:00', end_time: '11:00', duration: 120, cost: 0, status,
      });
      if (fee && status === 'no_show') {
        await insert('fee_flags', { tenant_id: s.tid, student_id: id, lesson_id: lesson, enrollment_id: enrollment, amount: fee, reason: 'No-show', payee: 'school' });
      }
    }
    for (let i = 0; i < alerts; i++) await addAlert(s, id);
    return id;
  }
  const addAlert = (s: School, studentId: string) =>
    insert('notifications', {
      tenant_id: s.tid, user_id: s.user.owner, type: 'follow_up_due', title: 'No-show follow-up needed', message: 'Chloe Test missed a scheduled lesson',
      related_entity_type: 'student', related_entity_id: studentId,
    });
  const stored = async (id: string) => {
    const { rows: [student] } = await pool.query('SELECT last_contacted_at::text AS contacted, updated_by FROM students WHERE id = $1', [id]);
    const { rows: [alerts] } = await pool.query('SELECT (COUNT(*) FILTER (WHERE NOT is_read))::int AS open, COUNT(*)::int AS all FROM notifications WHERE related_entity_id = $1', [id]);
    return { contacted: student.contacted as string | null, by: student.updated_by as string | null, alerts: alerts as { open: number; all: number } };
  };

  /** Not to call any more: on the page, in both lists and on Home. */
  async function expectGone(s: School, id: string) {
    const student = await read(s, id);
    expect(student.nextStep).not.toBe('call');
    expect(student.noShowAlert).toBeNull();
    const ids = async (query: string) => (await get(s, `/students/overview?limit=100&${query}`)).data.map((r: { id: string }) => r.id);
    expect(await ids('step=call')).not.toContain(id);
    expect(await ids('only=no_show')).not.toContain(id);
    expect((await get(s, '/dashboard/no-show-alerts')).data.map((a: { studentId: string }) => a.studentId)).not.toContain(id);
    return student;
  }
  /** Moves the clock a day at a time: the first day the page asks for a call again. */
  async function firstDayBack(s: School, id: string, from = TODAY): Promise<string | null> {
    for (let day = 1; day <= 16; day++) {
      noonOf(plus(from, day));
      if ((await read(s, id)).nextStep === 'call') return plus(from, day);
    }
    return null;
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    own = await ownDatabase();
    const u = new URL(own.url);
    Object.assign(process.env, {
      DB_HOST: u.hostname, DB_PORT: u.port || '5432', DB_NAME: u.pathname.slice(1), DB_USER: decodeURIComponent(u.username), DB_PASSWORD: decodeURIComponent(u.password),
      RATE_LIMIT_MAX_REQUESTS: '100000',
    });
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
    shared = await makeSchool('shared');
  }, 60_000);

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) {
      for (const table of ['fee_flags', 'notifications', 'lessons', 'enrollments', 'students', 'user_tenant_memberships', 'instructors', 'tenant_settings']) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
      }
      await pool.query('DELETE FROM tenants WHERE id = $1', [tid]);
    }
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [users]);
    await pool.end();
    await (await import('../config/database')).default.end();
    await own.drop();
  }, 60_000);

  describe('a no-show', () => {
    // The 7 days end on March 11: at the start of March 10 it is 6.5 days ago.
    it.each([
      { ago: 0, back: '2027-03-11' },
      { ago: 3, back: '2027-03-11' },
      // Longer than 14 days ago by then.
      { ago: 13, back: null },
    ].flatMap((c) => [0, 1, 2].map((alerts) => ({ ...c, alerts }))))('$ago days ago, $alerts alerts: one press and it is gone, until $back', async ({ ago, alerts, back }) => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      const s = shared;
      const id = await seed(s, { lessons: [[-ago, 'no_show']], alerts });
      expect(await read(s, id)).toMatchObject({ nextStep: 'call', reason: { code: 'no_show' }, contactedOn: null });

      expect(await pressed(s, id)).toEqual({ onList: false, back: back && { date: back, reason: 'no_show' } });

      expect(await stored(id)).toEqual({ contacted: '2027-03-03 20:00:00', by: s.user.owner, alerts: { open: 0, all: alerts } });
      expect(await expectGone(s, id)).toMatchObject({ nextStep: 'book', contactedOn: TODAY });
      expect(await firstDayBack(s, id)).toBe(back);
    }, 30_000);

    it('with a lesson booked nothing would come back, and nothing is said about it', async () => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      const id = await seed(shared, { lessons: [[-3, 'no_show'], [30, 'scheduled']], alerts: 1 });
      expect((await read(shared, id)).nextStep).toBe('call');
      expect(await pressed(shared, id)).toEqual({ onList: false, back: null });
      await expectGone(shared, id);
      expect(await firstDayBack(shared, id)).toBeNull();
    }, 30_000);

    it('one that happens later asks again, also within the 7 days, and one press clears that too', async () => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      const id = await seed(shared, { lessons: [[-3, 'no_show']], alerts: 1 });
      await pressed(shared, id);
      noonOf('2027-03-05');
      await addAlert(shared, id);
      expect(await read(shared, id)).toMatchObject({ nextStep: 'call', reason: { code: 'no_show' }, noShowAlert: expect.anything() });
      await pressed(shared, id);
      await expectGone(shared, id);
      expect((await stored(id)).alerts).toEqual({ open: 0, all: 2 });
    });

    it('an unpaid fee stays: the notice goes, and the next step is Pay', async () => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      const id = await seed(shared, { lessons: [[-2, 'no_show']], alerts: 1, fee: 50 });
      const fees = async () => (await pool.query('SELECT * FROM fee_flags WHERE student_id = $1', [id])).rows;
      const before = await fees();
      await pressed(shared, id);
      expect(await expectGone(shared, id)).toMatchObject({ nextStep: 'pay', reason: { code: 'fee' }, hasOutstandingFee: true });
      expect(before).toHaveLength(1);
      expect(await fees()).toEqual(before);
    });
  });

  it.each<[string, Facts, { date: string; reason: string } | null]>([
    ['a cancelled lesson 4 days ago', { lessons: [[-4, 'cancelled']] }, { date: '2027-03-11', reason: 'cancelled' }],
    ['no lesson for 20 days', { lessons: [[-20, 'completed']] }, { date: '2027-03-11', reason: 'lesson_gap' }],
    ['no lesson for 55 days: quiet by then', { lessons: [[-55, 'completed']], enrolled: -90 }, null],
    ['a new student without a lesson', { enrolled: -20 }, { date: '2027-03-11', reason: 'no_lessons' }],
    ['a cancelled lesson 12 days ago, the last one 2 days ago: the gap comes later', { lessons: [[-12, 'cancelled'], [-2, 'completed']] }, { date: '2027-03-15', reason: 'lesson_gap' }],
    ['a permit that expires in 2 days', { lessons: [[-4, 'cancelled']], permit: 2 }, { date: '2027-03-06', reason: 'permit_expired' }],
  ])('%s: one press', async (_what, facts, back) => {
    if (!TEST_DATABASE_URL) return;
    clock(NOON);
    const id = await seed(shared, facts);
    expect((await read(shared, id)).nextStep).toBe('call');
    expect(await pressed(shared, id)).toEqual({ onList: false, back });
    await expectGone(shared, id);
    expect(await firstDayBack(shared, id)).toBe(back?.date ?? null);
  }, 30_000);

  describe('an expired permit', () => {
    it.each([0, 2])('stays, and says for 7 days that they were contacted; %i no-show alerts go', async (alerts) => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      const id = await seed(shared, { permit: -10, alerts, lessons: alerts ? [[-1, 'no_show']] : [] });
      expect(await read(shared, id)).toMatchObject({ reason: { code: 'permit_expired' }, contactedOn: null });
      expect(await pressed(shared, id)).toEqual({ onList: true, back: null });
      expect((await stored(id)).alerts.open).toBe(0);
      for (const [day, contactedOn] of [['2027-03-03', TODAY], ['2027-03-04', TODAY], ['2027-03-10', TODAY], ['2027-03-11', null]]) {
        noonOf(day!);
        expect(await read(shared, id), day!).toMatchObject({ nextStep: 'call', reason: { code: 'permit_expired' }, contactedOn, noShowAlert: null });
      }
    });

    it('is said on the lists too, and not to an instructor', async () => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      // A lesson still to be marked makes them the instructor's student (§28).
      const id = await seed(shared, { permit: -10, lessons: [[-1, 'scheduled']] });
      await pressed(shared, id);
      const row = async (role: Role) =>
        (await as(shared, role, request(app).get(`${API}/students/overview?limit=100`))).body.data.find((r: { id: string }) => r.id === id);
      expect((await row('staff')).contactedOn).toBe(TODAY);
      expect(await row('instructor')).not.toHaveProperty('contactedOn');
    });
  });

  describe('all or nothing', () => {
    it('the alerts can’t be closed: the contact isn’t saved either', async () => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      const id = await seed(shared, { lessons: [[-1, 'no_show']], alerts: 2 });
      const before = await stored(id);
      const name = `contacted_test_${stamp}`;
      await pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused by the test'; END $$`);
      await pool.query(`CREATE TRIGGER ${name} BEFORE UPDATE ON notifications FOR EACH ROW WHEN (NEW.related_entity_id = '${id}') EXECUTE FUNCTION ${name}()`);
      try {
        const res = await press(shared, id);
        expect(res.status).toBe(500);
        expect(res.body.success).toBe(false);
        expect(await stored(id)).toEqual(before);
        expect(before).toMatchObject({ contacted: null, alerts: { open: 2 } });
      } finally {
        await pool.query(`DROP TRIGGER ${name} ON notifications`);
        await pool.query(`DROP FUNCTION ${name}()`);
      }
      // And then it works.
      await pressed(shared, id);
      await expectGone(shared, id);
    });

    it('only this student’s: a classmate and another school keep theirs, and so do other kinds of notifications', async () => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      const other = await makeSchool('other');
      const [id, classmate] = [await seed(shared, { lessons: [[-1, 'no_show']], alerts: 1 }), await seed(shared, { lessons: [[-1, 'no_show']], alerts: 1 })];
      const theirs = await seed(other, { lessons: [[-1, 'no_show']], alerts: 1 });
      // Another school's alert that names this student: not ours to close.
      await addAlert(other, id);
      await insert('notifications', { tenant_id: shared.tid, user_id: shared.user.owner, type: 'general', title: 'x', message: 'x', related_entity_type: 'student', related_entity_id: id });
      const untouched = [await stored(classmate), await stored(theirs)];
      await pressed(shared, id);
      expect((await stored(id)).alerts).toEqual({ open: 2, all: 3 });
      expect([await stored(classmate), await stored(theirs)]).toEqual(untouched);

      const refused = await press(shared, theirs);
      expect([refused.status, refused.body]).toEqual([404, { success: false, error: 'Student not found' }]);
      expect((await press(shared, crypto.randomUUID())).status).toBe(404);
      expect((await press(shared, 'not-an-id')).status).toBe(400);
      expect(await stored(theirs)).toEqual(untouched[1]);
    });

    it.each([['owner', 200], ['admin', 200], ['staff', 200], ['viewer', 403], ['instructor', 403]] as const)('%s: %i', async (role, status) => {
      if (!TEST_DATABASE_URL) return;
      clock(NOON);
      const id = await seed(shared, { lessons: [[-1, 'no_show']], alerts: 1 });
      const before = await stored(id);
      expect((await press(shared, id, role)).status).toBe(status);
      if (status === 403) expect(await stored(id)).toEqual(before);
      else expect(await stored(id)).toMatchObject({ by: shared.user[role], alerts: { open: 0 } });
    });
  });

  it.each([
    ['11:59 PM on March 3', '2027-03-04T07:59:00Z', '2027-03-03', '2027-03-11'],
    ['12:01 AM on March 4', '2027-03-04T08:01:00Z', '2027-03-04', '2027-03-12'],
    // The clocks go forward on March 14, so March 17 begins 6 days and 23 hours later.
    ['11:59 PM on March 9', '2027-03-10T07:59:00Z', '2027-03-09', '2027-03-18'],
  ])('around midnight in Los Angeles, with the server in UTC: %s', async (_when, instant, day, back) => {
    if (!TEST_DATABASE_URL) return;
    clock(instant);
    const id = await seed(shared, { enrolled: -20 });
    const permit = await seed(shared, { permit: -1 });
    expect(await pressed(shared, id)).toEqual({ onList: false, back: { date: back, reason: 'no_lessons' } });
    await pressed(shared, permit);
    expect((await read(shared, permit)).contactedOn).toBe(day);
    // A minute before that day begins, and a minute after (7:00 or 8:00 UTC).
    const begins = new Date(`${back}T0${back > '2027-03-14' ? 7 : 8}:00:00Z`).getTime();
    clock(new Date(begins - 60_000).toISOString());
    expect((await read(shared, id)).nextStep).toBe('book');
    expect((await read(shared, permit)).contactedOn).toBe(day);
    clock(new Date(begins + 60_000).toISOString());
    expect((await read(shared, id)).nextStep).toBe('call');
    expect((await read(shared, permit)).contactedOn).toBeNull();
  });
});
