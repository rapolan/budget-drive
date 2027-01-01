import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';

/**
 * Real-Postgres proof for GET /students/numbers and GET /lessons/numbers
 * (docs/ARCHITECTURE.md §132): what each number counts, on the school's own
 * days, for the whole school and for nobody else's. Fake schools and names only.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';

const parseDbUrl = (url: string) => {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
};

type Status = 'scheduled' | 'completed' | 'cancelled' | 'no_show';
interface School {
  id: string;
  users: Record<string, string>;
  instructors: Map<string, string>;
}
interface Program {
  type?: 'driver_training' | 'driver_education';
  status?: 'active' | 'completed' | 'withdrawn' | 'suspended' | 'inactive';
  /** A UTC instant. */
  completedAt?: string | null;
  completed?: boolean;
}

describe.skipIf(!TEST_DATABASE_URL)('real-Postgres: the numbers on Students and Lessons', () => {
  let pool: Pool;
  let app: Express;
  const schools: School[] = [];
  const allUsers: string[] = [];

  const one = async (sql: string, params: unknown[]): Promise<string> => (await pool.query(sql, params)).rows[0].id;

  async function makeSchool(timezone = 'America/Los_Angeles'): Promise<School> {
    const id = await one(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Numbers School', $1, 'numbers@example.com', 'active', 'basic') RETURNING id`,
      [`numbers-${crypto.randomUUID()}`]
    );
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number) VALUES ($1, 'Numbers School', $2, 'E0000')`,
      [id, timezone]
    );
    const school: School = { id, users: {}, instructors: new Map() };
    schools.push(school);
    return school;
  }

  async function instructor(school: School, name = 'Dana Kim'): Promise<string> {
    const known = school.instructors.get(name);
    if (known) return known;
    const id = await one(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status) VALUES ($1, $2, $3, '555-0100', '2026-01-01', 'active') RETURNING id`,
      [school.id, name, `${crypto.randomUUID()}@example.com`]
    );
    school.instructors.set(name, id);
    return id;
  }

  /** `created`: a UTC instant. */
  async function student(school: School, created: string, programs: Program[] = [{}], archivedAt: string | null = null) {
    const id = await one(
      `INSERT INTO students (tenant_id, full_name, email, phone, created_at, archived_at) VALUES ($1, 'Test Student', $2, '555-0101', $3::timestamptz AT TIME ZONE 'UTC', $4) RETURNING id`,
      [school.id, `${crypto.randomUUID()}@example.com`, created, archivedAt]
    );
    const enrollments: string[] = [];
    for (const { type = 'driver_training', status = 'active', completedAt = null, completed = status === 'completed' } of programs) {
      enrollments.push(
        await one(
          // updated_at is a day of its own: no number may look at it.
          `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, status, completed, completed_at, updated_at)
           VALUES ($1, $2, $3, 6, $4, $5, $6::timestamptz AT TIME ZONE 'UTC', '2027-03-10T18:00:00') RETURNING id`,
          [school.id, id, type, status, completed, completedAt]
        )
      );
    }
    return { id, enrollments };
  }

  const LONG_AGO = '2025-01-01T18:00:00Z';

  async function lesson(
    school: School,
    date: string,
    { on, teacher, status = 'scheduled' as Status, from = '09:00', to = '11:00', type = 'behind_wheel' }: { on?: string; teacher?: string; status?: Status; from?: string; to?: string; type?: string } = {}
  ) {
    const enrollmentId = on ?? (await student(school, LONG_AGO)).enrollments[0];
    return one(
      // duration is wrong on purpose: the hours come from start and end.
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 7, 100, $8) RETURNING id`,
      [school.id, enrollmentId, await instructor(school, teacher), type, date, from, to, status]
    );
  }

  async function token(school: School, role: string): Promise<string> {
    if (!school.users[role]) {
      const id = await one(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${crypto.randomUUID()}@example.com`,
        '$2b$10$' + 'x'.repeat(53),
        `Numbers ${role}`,
      ]);
      await pool.query(
        `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
        [id, school.id, role, role === 'instructor' ? await instructor(school) : null]
      );
      school.users[role] = id;
      allUsers.push(id);
    }
    return jwt.sign({ userId: school.users[role], tenantId: school.id, email: 'x@example.com', role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
  }

  const at = (instant: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
  const get = async (school: School, path: string, query: object = {}, role = 'owner') =>
    request(app).get(`/api/v1${path}`).query(query).set('Authorization', `Bearer ${await token(school, role)}`);
  async function numbers(school: School, path: '/students/numbers' | '/lessons/numbers', query: object = {}) {
    const res = await get(school, path, query);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.success).toBe(true);
    return res.body.data as Record<string, number>;
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = JWT_SECRET;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    app = (await import('../app')).default;
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    const ids = schools.map((s) => s.id);
    // Test teardown only: the audit log refuses deletes, so triggers are off
    // for THIS transaction only.
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    await client.query('DELETE FROM audit_log WHERE tenant_id = ANY($1::uuid[])', [ids]);
    await client.query('COMMIT');
    client.release();
    for (const table of ['lessons', 'enrollments', 'students', 'user_tenant_memberships', 'instructors', 'tenant_settings']) {
      await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [ids]);
    }
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [ids]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [allUsers]);
    await pool.end();
  });

  describe('Students: new this month', () => {
    const added = async (school: School) => {
      const { newThisMonth, newLastMonth } = await numbers(school, '/students/numbers');
      return [newThisMonth, newLastMonth];
    };

    it('counts from the first of the month to today, and last month up to the same day', async () => {
      const s = await makeSchool();
      // School days in Los Angeles (UTC-8): 8:00 UTC is midnight.
      for (const created of [
        '2026-11-01T18:00:00Z', // before last month
        '2026-12-01T08:00:00Z', // the first minute of December
        '2026-12-15T07:59:59Z', // December 14, 11:59 PM
        '2026-12-15T08:00:00Z', // December 15: past the same day
        '2027-01-01T07:59:59Z', // December 31, 11:59 PM
        '2027-01-01T08:00:00Z', // January 1, midnight
        '2027-01-10T18:00:00Z',
        '2027-01-15T05:00:00Z', // January 14, 9 PM: the 15th in UTC
      ])
        await student(s, created);
      at('2027-01-15T06:00:00Z'); // January 14, 10 PM
      expect(await added(s)).toEqual([3, 2]);
    });

    it('on the first day of a month, and on the last', async () => {
      const s = await makeSchool();
      await student(s, '2026-12-01T20:00:00Z');
      await student(s, '2026-12-31T20:00:00Z');
      await student(s, '2027-01-01T20:00:00Z');
      // December 31, 11 PM: already January 1 in UTC.
      at('2027-01-01T07:00:00Z');
      expect(await added(s)).toEqual([2, 0]);
      // January 1: next to December 1 only.
      at('2027-01-01T21:00:00Z');
      expect(await added(s)).toEqual([1, 1]);
      at('2027-01-31T21:00:00Z');
      expect(await added(s)).toEqual([1, 2]);
    });

    it('a shorter last month: its last day is the same day', async () => {
      const s = await makeSchool();
      await student(s, '2027-02-28T20:00:00Z');
      await student(s, '2027-03-01T20:00:00Z');
      at('2027-03-27T20:00:00Z');
      expect(await added(s)).toEqual([1, 0]);
      for (const day of ['28', '29', '30', '31']) {
        at(`2027-03-${day}T20:00:00Z`);
        expect(await added(s), day).toEqual([1, 1]);
      }
    });

    it('whatever they are now', async () => {
      const s = await makeSchool();
      at('2027-01-14T20:00:00Z');
      const created = '2027-01-05T18:00:00Z';
      await student(s, created);
      await student(s, created, []);
      await student(s, created, [{ status: 'withdrawn' }]);
      await student(s, created, [{ status: 'completed', completedAt: '2027-01-06T18:00:00Z' }]);
      await student(s, created, [{ status: 'completed', completedAt: '2027-01-06T18:00:00Z' }], '2027-01-08T18:00:00Z');
      expect(await added(s)).toEqual([5, 0]);
    });

    it("uses the school's own time zone, not Los Angeles for everybody", async () => {
      const ny = await makeSchool('America/New_York');
      await student(ny, '2027-01-01T06:00:00Z'); // 1 AM on January 1 there, still December 31 in Los Angeles
      at('2027-01-01T07:00:00Z');
      expect(await added(ny)).toEqual([1, 0]);
    });
  });

  describe('Students: lesson booked', () => {
    it('active students with a scheduled lesson still to come, once each', async () => {
      const s = await makeSchool();
      at('2027-01-15T05:00:00Z'); // January 14, 9 PM
      const booked = await student(s, LONG_AGO);
      await lesson(s, '2027-01-14', { on: booked.enrollments[0] });
      await lesson(s, '2027-01-20', { on: booked.enrollments[0] });
      await lesson(s, '2027-01-14'); // today, but over: nobody marked it yet
      await lesson(s, '2027-01-14', { from: '20:30', to: '22:30' }); // going on now
      await lesson(s, '2027-01-20', { type: 'road_test_prep' }); // every kind of lesson
      await lesson(s, '2027-01-13'); // not marked yet, not upcoming
      for (const status of ['completed', 'cancelled', 'no_show'] as const) await lesson(s, '2027-01-20', { status });
      const dropped = await student(s, LONG_AGO, [{ status: 'withdrawn' }]);
      await lesson(s, '2027-01-20', { on: dropped.enrollments[0] });
      const archived = await student(s, LONG_AGO, [{}], '2027-01-01T18:00:00Z');
      await lesson(s, '2027-01-20', { on: archived.enrollments[0] });
      const finished = await student(s, LONG_AGO, [{ status: 'completed', completedAt: '2026-12-01T18:00:00Z' }]);
      await lesson(s, '2027-01-20', { on: finished.enrollments[0] });

      expect((await numbers(s, '/students/numbers')).lessonBooked).toBe(3);
      // The same students as the overview gives a next lesson.
      const rows = (await get(s, '/students/overview', { limit: 100 })).body.data as { nextLesson: unknown }[];
      expect(rows.filter((r) => r.nextLesson)).toHaveLength(3);
    });
  });

  describe('Students: finished this month', () => {
    const finished = async (school: School) => {
      const { finishedThisMonth, finishedLastMonth } = await numbers(school, '/students/numbers');
      return [finishedThisMonth, finishedLastMonth];
    };
    const done = (completedAt: string | null, type: Program['type'] = 'driver_training'): Program => ({ type, status: 'completed', completedAt });

    it("by the recorded completion, on the school's days", async () => {
      const s = await makeSchool();
      for (const completedAt of [
        '2026-12-01T08:00:00Z', // December 1
        '2026-12-15T07:59:59Z', // December 14
        '2026-12-15T08:00:00Z', // December 15: past the same day
        '2027-01-01T07:59:59Z', // December 31, 11:59 PM
        '2027-01-01T08:00:00Z', // January 1
        '2027-01-15T05:30:00Z', // January 14, 9:30 PM
      ])
        await student(s, LONG_AGO, [done(completedAt)]);
      // An older record without a time, and one that was only changed this month.
      await student(s, LONG_AGO, [done(null)]);
      at('2027-01-15T06:00:00Z');
      expect(await finished(s)).toEqual([2, 2]);
      // Every updated_at is in March.
      at('2027-03-10T20:00:00Z');
      expect(await finished(s)).toEqual([0, 0]);
    });

    it('a student with two programs is one, and one still learning to drive has finished drivers ed', async () => {
      const s = await makeSchool();
      at('2027-01-14T20:00:00Z');
      await student(s, LONG_AGO, [done('2027-01-05T18:00:00Z'), done('2027-01-06T18:00:00Z', 'driver_education')]);
      await student(s, LONG_AGO, [{}, done('2027-01-06T18:00:00Z', 'driver_education')]);
      expect(await finished(s)).toEqual([2, 0]);
      // One in each month counts in each.
      await student(s, LONG_AGO, [done('2027-01-05T18:00:00Z'), done('2026-12-06T18:00:00Z', 'driver_education')]);
      expect(await finished(s)).toEqual([3, 1]);
    });

    it('archived: still finished. Dropped, or undone: not', async () => {
      const s = await makeSchool();
      at('2027-01-14T20:00:00Z');
      const when = '2027-01-05T18:00:00Z';
      await student(s, LONG_AGO, [done(when)], '2027-01-10T18:00:00Z');
      expect(await finished(s)).toEqual([1, 0]);

      await student(s, LONG_AGO, [{ status: 'withdrawn' }]);
      // Finished drivers ed and then left driving: their status is Dropped, also in the archive.
      await student(s, LONG_AGO, [{ status: 'withdrawn' }, done(when, 'driver_education')]);
      await student(s, LONG_AGO, [{ status: 'withdrawn' }, done(when, 'driver_education')], '2027-01-10T18:00:00Z');
      // An old record both withdrawn and completed (§109).
      await student(s, LONG_AGO, [{ status: 'withdrawn', completed: true, completedAt: when }]);
      // Not completed, whatever time is left on it.
      await student(s, LONG_AGO, [{ status: 'active', completed: false, completedAt: when }]);
      expect(await finished(s)).toEqual([1, 0]);

      // Left once, came back and finished.
      await student(s, LONG_AGO, [{ status: 'withdrawn' }, { ...done(when) }, { status: 'active', type: 'driver_education' }]);
      expect(await finished(s)).toEqual([2, 0]);
    });

    it('completing and undoing in the app', async () => {
      const s = await makeSchool();
      const { id, enrollments } = await student(s, LONG_AGO);
      await pool.query(`UPDATE students SET date_of_birth = '1990-01-01' WHERE id = $1`, [id]);
      const auth = `Bearer ${await token(s, 'owner')}`;
      const send = (what: string, body: object) => request(app).post(`/api/v1/enrollments/${enrollments[0]}/${what}`).set('Authorization', auth).send(body);
      expect((await send('complete', {})).status).toBe(200);
      expect((await finished(s))[0]).toBe(1);
      expect((await send('reopen', { reason: 'By mistake' })).status).toBe(200);
      expect((await finished(s))[0]).toBe(0);
    });
  });

  describe('Lessons', () => {
    it('today, and the week from Sunday to Saturday: everything but cancelled ones', async () => {
      const s = await makeSchool();
      at('2027-01-15T05:00:00Z'); // Thursday January 14, 9 PM; Friday in UTC
      for (const status of ['scheduled', 'completed', 'no_show', 'cancelled'] as const) await lesson(s, '2027-01-14', { status });
      await lesson(s, '2027-01-09'); // Saturday before
      await lesson(s, '2027-01-10'); // Sunday
      await lesson(s, '2027-01-15');
      await lesson(s, '2027-01-16'); // Saturday
      await lesson(s, '2027-01-17'); // Sunday after
      expect(await numbers(s, '/lessons/numbers')).toEqual({ today: 3, thisWeek: 6, doneThisMonth: 1, doneMinutesThisMonth: 120 });
    });

    it('from Saturday to Sunday another week begins, at midnight at the school', async () => {
      const s = await makeSchool();
      await lesson(s, '2027-01-16');
      await lesson(s, '2027-01-17');
      await lesson(s, '2027-01-18');
      const counts = async () => {
        const { today, thisWeek } = await numbers(s, '/lessons/numbers');
        return [today, thisWeek];
      };
      at('2027-01-17T07:59:00Z'); // Saturday, 11:59 PM; Sunday in UTC
      expect(await counts()).toEqual([1, 1]);
      at('2027-01-17T08:00:00Z');
      expect(await counts()).toEqual([1, 2]);
    });

    it('done this month: completed lessons of every kind, first day to last, with the hours from start and end', async () => {
      const s = await makeSchool();
      await lesson(s, '2026-12-31', { status: 'completed' });
      await lesson(s, '2027-01-01', { status: 'completed', from: '09:00', to: '10:30' });
      await lesson(s, '2027-01-31', { status: 'completed', from: '08:15', to: '09:00', type: 'classroom' });
      await lesson(s, '2027-02-01', { status: 'completed' });
      for (const status of ['scheduled', 'no_show', 'cancelled'] as const) await lesson(s, '2027-01-12', { status });
      const done = async () => {
        const { doneThisMonth, doneMinutesThisMonth } = await numbers(s, '/lessons/numbers');
        return [doneThisMonth, doneMinutesThisMonth];
      };
      at('2027-02-01T07:00:00Z'); // January 31, 11 PM
      expect(await done()).toEqual([2, 135]);
      at('2027-02-01T08:00:00Z');
      expect(await done()).toEqual([1, 120]);
    });

    it('one instructor, another one, and one of another school', async () => {
      const [s, other] = [await makeSchool(), await makeSchool()];
      at('2027-01-14T20:00:00Z');
      await lesson(s, '2027-01-14', { teacher: 'Dana Kim', status: 'completed' });
      await lesson(s, '2027-01-15', { teacher: 'Dana Kim' });
      await lesson(s, '2027-01-14', { teacher: 'Luis Ortega' });
      await lesson(other, '2027-01-14', { teacher: 'Rival Teacher', status: 'completed' });
      const NONE = { today: 0, thisWeek: 0, doneThisMonth: 0, doneMinutesThisMonth: 0 };
      const of = (instructorId: string) => numbers(s, '/lessons/numbers', { instructorId });
      expect(await numbers(s, '/lessons/numbers')).toMatchObject({ today: 2, thisWeek: 3 });
      expect(await of(s.instructors.get('Dana Kim')!)).toEqual({ today: 1, thisWeek: 2, doneThisMonth: 1, doneMinutesThisMonth: 120 });
      expect(await of(s.instructors.get('Luis Ortega')!)).toEqual({ ...NONE, today: 1, thisWeek: 1 });
      // As /lessons/search answers: nothing found, and not a word about whose it is.
      const theirs = other.instructors.get('Rival Teacher')!;
      expect(await of(theirs)).toEqual(NONE);
      expect((await get(s, '/lessons/search', { instructorId: theirs })).body.pagination.total).toBe(0);
      for (const bad of ['not-a-uuid', "' OR 1=1 --", ['a', 'b']]) {
        const [mine, neighbour] = [await get(s, '/lessons/numbers', { instructorId: bad }), await get(s, '/lessons/search', { instructorId: bad })];
        expect([mine.status, mine.body.error]).toEqual([400, neighbour.body.error]);
        expect(neighbour.status).toBe(400);
      }
    });
  });

  describe('who asks', () => {
    it('the whole school, more than a page of 50, and nothing of another school', async () => {
      const [mine, theirs] = [await makeSchool(), await makeSchool()];
      at('2027-01-14T18:00:00Z'); // 10 AM: today's lesson is going on
      for (const [school, many] of [[mine, 63], [theirs, 2]] as const) {
        for (let i = 0; i < many; i++) {
          const { enrollments } = await student(school, '2027-01-05T18:00:00Z', [{}, { type: 'driver_education', status: 'completed', completedAt: '2027-01-06T18:00:00Z' }]);
          await lesson(school, '2027-01-14', { on: enrollments[0] });
          await lesson(school, '2027-01-12', { on: enrollments[0], status: 'completed' });
        }
      }
      expect(await numbers(mine, '/students/numbers')).toEqual({ newThisMonth: 63, newLastMonth: 0, lessonBooked: 63, finishedThisMonth: 63, finishedLastMonth: 0 });
      expect(await numbers(mine, '/lessons/numbers')).toEqual({ today: 63, thisWeek: 126, doneThisMonth: 63, doneMinutesThisMonth: 63 * 120 });
      expect(await numbers(theirs, '/students/numbers')).toMatchObject({ newThisMonth: 2, lessonBooked: 2, finishedThisMonth: 2 });
      expect(await numbers(theirs, '/lessons/numbers')).toMatchObject({ today: 2, thisWeek: 4, doneThisMonth: 2 });
    });

    it('an empty school: zeros, as numbers', async () => {
      const s = await makeSchool();
      expect(await numbers(s, '/students/numbers')).toEqual({ newThisMonth: 0, newLastMonth: 0, lessonBooked: 0, finishedThisMonth: 0, finishedLastMonth: 0 });
      expect(await numbers(s, '/lessons/numbers')).toEqual({ today: 0, thisWeek: 0, doneThisMonth: 0, doneMinutesThisMonth: 0 });
    });

    it('owner, admin and staff, who can open the pages; nobody else', async () => {
      const s = await makeSchool();
      for (const path of ['/students/numbers', '/lessons/numbers']) {
        for (const role of ['owner', 'admin', 'staff']) expect((await get(s, path, {}, role)).status, `${role} ${path}`).toBe(200);
        for (const role of ['viewer', 'instructor']) {
          const res = await get(s, path, {}, role);
          expect(res.status, `${role} ${path}`).toBe(403);
          expect(res.body.data).toBeUndefined();
        }
        // Also for their own lessons.
        expect((await get(s, path, { instructorId: s.instructors.get('Dana Kim') }, 'instructor')).status).toBe(403);
        expect((await request(app).get(`/api/v1${path}`)).status).toBe(401);
      }
    });
  });
});
