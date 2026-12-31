import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §128: several lessons of one
 * student booked at once, with one payment. A time that was just taken is left
 * out; anything else that goes wrong saves nothing at all. The bodies are
 * SmartBookingForm's own.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';

const outside = vi.hoisted(() => ({ invite: vi.fn(), google: vi.fn(), googleRemove: vi.fn(), googleStudent: vi.fn() }));
vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: outside.invite } }));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<typeof import('../services/googleCalendarSyncService')>()),
  syncLessonToGoogle: outside.google,
  removeLessonEventFromInstructorCalendar: outside.googleRemove,
  queueStudentCalendarResync: outside.googleStudent,
}));

/** Mondays to Fridays of one week. */
const [MON, TUE, WED, THU] = ['2027-05-03', '2027-05-04', '2027-05-05', '2027-05-06'];
const ROLES = ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const;
type Role = (typeof ROLES)[number];
type Time = { date: string; startTime: string; endTime: string; instructorId: string; pickupAddress: string | null };

describe.runIf(TEST_DATABASE_URL)('real-Postgres: booking several lessons with one payment', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let ledger: typeof import('../services/Ledger').ledger;
  let school: BookingSchool;
  let other: BookingSchool;
  let made: BookingSchool[] = [];
  let dana = '';
  const users = {} as Record<Role, string>;

  const newSchool = async (settings: Parameters<typeof createBookingSchool>[1] = {}) => {
    const s = await createBookingSchool(pool, { buffer: 0, maxPerDay: 50, ...settings });
    made.push(s);
    await pool.query('UPDATE tenant_settings SET default_lesson_cost = 150, de_discount_amount = 25 WHERE tenant_id = $1', [s.tenantId]);
    for (const role of ROLES) {
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`, [users[role], s.tenantId, role]);
    }
    return s;
  };
  const empty = async (tenantId: string) => {
    const client = await pool.connect();
    try {
      // Write-offs are append-only: a trigger refuses to delete one.
      await client.query("SET session_replication_role = 'replica'");
      for (const table of ['balance_write_offs', 'notification_queue', 'payments', 'lessons']) {
        await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
      }
      await client.query('RESET session_replication_role');
    } finally {
      client.release();
    }
  };

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    ({ ledger } = await import('../services/Ledger'));
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
    for (const role of ROLES) {
      users[role] = (await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Fake User') RETURNING id`,
        [`${role}-${crypto.randomUUID()}@example.com`, `$2b$10$${'x'.repeat(53)}`])).rows[0].id;
    }
    [school, other] = [await newSchool(), await newSchool()];
    made = [];
    dana = await school.instructor();
  });
  beforeEach(() => {
    for (const fn of Object.values(outside)) fn.mockReset().mockResolvedValue(undefined);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await empty(school.tenantId);
    for (const s of made.splice(0)) {
      await empty(s.tenantId);
      await s.remove();
    }
  });
  afterAll(async () => {
    for (const s of [school, other]) {
      await empty(s.tenantId);
      await s.remove();
    }
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [Object.values(users)]);
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  const as = (role: Role, s = school) =>
    `Bearer ${jwt.sign({ userId: users[role], tenantId: s.tenantId, email: `${role}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`;
  const HOME = '1 Test St, San Diego, CA, 92101';
  const at = (date: string, from = '08:00', to = '10:00', more: Partial<Time> = {}): Time =>
    ({ date, startTime: `${from}:00`, endTime: `${to}:00`, instructorId: dana, pickupAddress: HOME, ...more });
  /** What SmartBookingForm sends for more than one lesson. */
  const several = (studentId: string, lessons: Time[], more: object = {}) => ({ studentId, duration: 120, cost: 150, lessons, ...more });
  const zelle = (amount = 300, more: object = {}) => ({ payment: { amount, paymentMethod: 'zelle', referenceNumber: null, ...more } });
  const post = (body: object, role: Role = 'staff', s = school) => request(app).post('/api/v1/lessons/several').set('Authorization', as(role, s)).send(body);
  const postOne = (body: object, s = school) => request(app).post('/api/v1/lessons').set('Authorization', as('staff', s)).send(body);

  const enrollmentOf = async (studentId: string) =>
    (await pool.query(`SELECT id FROM enrollments WHERE student_id = $1 AND program_type = 'driver_training'`, [studentId])).rows[0].id as string;
  const status = async (studentId: string, query: object, role: Role = 'staff', s = school) =>
    request(app).get(`/api/v1/enrollments/${await enrollmentOf(studentId)}/payment-status`).query(query).set('Authorization', as(role, s));
  const rows = async (table: string, s = school) => (await pool.query(`SELECT * FROM ${table} WHERE tenant_id = $1 ORDER BY created_at, id`, [s.tenantId])).rows;
  const lessonRows = async (s = school) => (await pool.query(
    `SELECT l.*, l.date::text AS day, left(l.start_time::text, 5) AS start, e.student_id FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id WHERE l.tenant_id = $1 ORDER BY l.date, l.start_time`, [s.tenantId])).rows;
  const days = async (s = school) => (await lessonRows(s)).map((l) => `${l.day} ${l.start}`);
  const trace = async (s = school) => ({
    lessons: (await rows('lessons', s)).length, payments: (await rows('payments', s)).length, mail: (await rows('notification_queue', s)).length,
    invites: outside.invite.mock.calls.length, google: outside.google.mock.calls.length,
  });
  const NOTHING = { lessons: 0, payments: 0, mail: 0, invites: 0, google: 0 };
  const watchLedger = () => ({ pay: vi.spyOn(ledger, 'recordPayment'), split: vi.spyOn(ledger, 'recordTreasurySplit'), book: vi.spyOn(ledger, 'anchorAction') });
  const paidBefore = async (studentId: string, amount: number, s = school) =>
    pool.query(`INSERT INTO payments (tenant_id, enrollment_id, amount, payment_method, payment_type, date, status) VALUES ($1, $2, $3, 'cash', 'lesson_payment', '2026-12-01', 'confirmed')`,
      [s.tenantId, await enrollmentOf(studentId), amount]);
  const lessonBefore = async (studentId: string, cost: number, date = '2027-04-01') => {
    const id = await school.lesson({ instructorId: dana, studentId, date, from: '14:00', to: '16:00' });
    await pool.query('UPDATE lessons SET cost = $2 WHERE id = $1', [id, cost]);
    return id;
  };
  const finishedDriversEd = (studentId: string) =>
    pool.query(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, completed, de_delivery_mode) VALUES ($1, $2, 'driver_education', 'completed', 30, true, 'online')`, [school.tenantId, studentId]);
  /** Somebody else has Dana at that time. */
  const taken = async (date: string, from = '08:00', to = '10:00') => school.lesson({ instructorId: dana, studentId: await school.student(), date, from, to });
  /** While `work` runs the database refuses a row of `table` for which `check` is not true. */
  const refusing = async (table: string, check: string, work: () => Promise<void>) => {
    const name = `test_refuse_${crypto.randomBytes(4).toString('hex')}`;
    await pool.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${check}) NOT VALID`);
    try { await work(); } finally { await pool.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`); }
  };

  describe('all of them are free', () => {
    it.each(['owner', 'admin', 'staff'] as const)('%s: three lessons and one payment, saved at one moment', async (role) => {
      const studentId = await school.student();
      const seen = watchLedger();
      // In any order: they are saved by date.
      const res = await post(several(studentId, [at(THU), at(MON), at(TUE, '13:00', '15:00', { pickupAddress: 'Bayview High, San Diego, CA 92102' })],
        { ...zelle(450, { referenceNumber: ' 1042 ' }), notes: 'Gate code 12' }), role);
      expect(res.status).toBe(201);
      const [saved, paid] = [await lessonRows(), await rows('payments')];
      expect(saved.map((l) => [l.day, l.start, l.lesson_number, l.pickup_address, l.notes, l.cost, l.duration, l.lesson_type, l.created_by])).toEqual([
        [MON, '08:00', 1, HOME, 'Gate code 12', '150.00', '120.00', 'behind_wheel', users[role]],
        [TUE, '13:00', 2, 'Bayview High, San Diego, CA 92102', 'Gate code 12', '150.00', '120.00', 'behind_wheel', users[role]],
        [THU, '08:00', 3, HOME, 'Gate code 12', '150.00', '120.00', 'behind_wheel', users[role]],
      ]);
      expect(paid).toMatchObject([{ amount: '450.00', payment_method: 'zelle', reference_number: '1042', status: 'confirmed', payment_type: 'lesson_payment', enrollment_id: saved[0].enrollment_id, created_by: users[role] }]);
      expect(new Set([...saved, ...paid].map((r) => +r.created_at)).size).toBe(1);
      expect(Object.keys(res.body.data).sort()).toEqual(['balance', 'keptAsCredit', 'leftOut', 'lessons', 'payment']);
      expect(res.body.data).toMatchObject({
        lessons: saved.map((l) => ({ id: l.id, studentId, lessonNumber: l.lesson_number, countsAsDriving: true })),
        leftOut: [], payment: { id: paid[0].id, amount: 450, paymentMethod: 'zelle' }, balance: { owed: 0, credit: 0 }, keptAsCredit: 0,
      });
      // As for one lesson, once for each.
      expect(outside.invite.mock.calls.map(([id]) => id).sort()).toEqual(saved.map((l) => l.id).sort());
      expect(outside.google.mock.calls.map(([id]) => id).sort()).toEqual(saved.map((l) => l.id).sort());
      expect((await rows('notification_queue')).length).toBe(3 * 5);
      expect(seen.split.mock.calls.map(([c]) => c.sourceId)).toEqual(saved.map((l) => l.id));
      expect(seen.book.mock.calls.filter(([c]) => c.action === 'BDP_BOOK')).toHaveLength(3);
      expect(seen.pay).toHaveBeenCalledTimes(1);
    });

    it('each lesson is the row that booking them one by one makes, and the money ends the same', async () => {
      const [a, b] = [await school.student(), await school.student()];
      await Promise.all([a, b].map(finishedDriversEd));
      await Promise.all([a, b].map((s) => paidBefore(s, 60)));
      const times = [at(MON), at(WED)];
      await post(several(a, times, { ...zelle(100), notes: 'Ring twice' }));
      const together = await lessonRows();
      const owed = (await status(a, { lessonCost: 0 })).body.data.owedAfter;
      await pool.query('DELETE FROM notification_queue WHERE tenant_id = $1', [school.tenantId]);
      await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [school.tenantId]);
      for (const [i, time] of times.entries()) {
        const res = await postOne({ ...time, duration: 120, notes: 'Ring twice', lessonType: 'behind_wheel', cost: 150, studentId: b, vehicleId: null, lessonNumber: i + 1, ...(i === 0 && zelle(100)) });
        expect(res.status).toBe(201);
      }
      const own = ({ id: _i, enrollment_id: _e, student_id: _s, created_at: _c, updated_at: _u, ...rest }: Record<string, unknown>) => rest;
      expect(together.map(own)).toEqual((await lessonRows()).map(own));
      expect(owed).toBe((await status(b, { lessonCost: 0 })).body.data.owedAfter);
      expect(owed).toBe(250 - 160);
    });

    it('without a payment: no payment, and what is owed', async () => {
      const res = await post(several(await school.student(), [at(MON), at(TUE)], { payment: null }));
      expect([res.status, res.body.data.payment, res.body.data.balance]).toEqual([201, null, { owed: 300, credit: 0 }]);
      expect(await rows('payments')).toEqual([]);
    });

    it('the numbers go on after the lessons that are done or booked, not after a cancelled one or an older kind', async () => {
      const studentId = await school.student();
      await lessonBefore(studentId, 0, '2027-04-01');
      for (const [date, change] of [['2027-04-02', `status = 'completed'`], ['2027-04-03', `status = 'cancelled'`], ['2027-04-04', `lesson_type = 'classroom'`]]) {
        await pool.query(`UPDATE lessons SET ${change} WHERE id = $1`, [await lessonBefore(studentId, 0, date)]);
      }
      expect((await post(several(studentId, [at(TUE), at(MON)]))).body.data.lessons.map((l: { lessonNumber: number }) => l.lessonNumber)).toEqual([3, 4]);
    });

    it('ten is the most', async () => {
      const studentId = await school.student();
      const all = Array.from({ length: 11 }, (_, i) => at(`2027-06-${String(i + 1).padStart(2, '0')}`));
      expect((await post(several(studentId, all))).status).toBe(400);
      expect(await trace()).toEqual(NOTHING);
      const res = await post(several(studentId, all.slice(0, 10), zelle(1500)));
      expect([res.status, res.body.data.balance]).toEqual([201, { owed: 0, credit: 0 }]);
      expect(await trace()).toMatchObject({ lessons: 10, payments: 1, invites: 10 });
    });

    it('over the hour change: every lesson is at the same time of the day at the school, and its reminder an hour later or earlier', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-10T18:00:00Z') });
      // The clocks go forward on Sunday, March 14, 2027.
      const res = await post(several(await school.student(), [at('2027-03-13'), at('2027-03-14'), at('2027-03-15')]));
      expect(res.status).toBe(201);
      expect(await days()).toEqual(['2027-03-13 08:00', '2027-03-14 08:00', '2027-03-15 08:00']);
      const { rows: sent } = await pool.query(
        `SELECT n.scheduled_send_time::text AS at FROM notification_queue n JOIN lessons l ON l.id = n.lesson_id WHERE n.tenant_id = $1 AND notification_type = 'reminder_1h' ORDER BY l.date`, [school.tenantId]);
      expect(sent.map((r) => r.at)).toEqual(['2027-03-13 15:00:00', '2027-03-14 14:00:00', '2027-03-15 14:00:00']);
    });

    it('with one single connection in the pool', async () => {
      const options = (appPool as unknown as { options: { max: number } }).options;
      const before = options.max;
      const idle = (appPool as unknown as { _idle: Array<{ client: import('pg').PoolClient }> })._idle;
      const lent = await Promise.all(idle.map(() => appPool.connect()));
      lent.forEach((client) => client.release(true));
      options.max = 1;
      try {
        const studentId = await school.student();
        await finishedDriversEd(studentId);
        await taken(TUE);
        const res = await post(several(studentId, [at(MON), at(TUE), at(WED)], zelle(375)));
        expect([res.status, res.body.data.lessons.length, res.body.data.balance]).toEqual([201, 2, { owed: 0, credit: 125 }]);
        expect((await post(several(await school.student(), [at(MON), at(TUE)]))).status).toBe(409);
        expect(appPool.totalCount).toBe(1);
      } finally {
        options.max = before;
      }
    });
  });

  describe('some of them are taken', () => {
    it('the others are booked, the whole payment is recorded, and the answer says what stays as credit', async () => {
      const studentId = await school.student();
      await taken(TUE);
      const seen = watchLedger();
      const res = await post(several(studentId, [at(MON), at(TUE), at(WED)], zelle(450)));
      expect(res.status).toBe(201);
      const mine = (await lessonRows()).filter((l) => l.student_id === studentId);
      // No gap in the numbers.
      expect(mine.map((l) => [l.day, l.lesson_number])).toEqual([[MON, 1], [WED, 2]]);
      expect(res.body.data).toMatchObject({
        lessons: mine.map((l) => ({ id: l.id })),
        leftOut: [{ date: TUE, startTime: '08:00:00', instructorId: dana, conflictType: 'instructor_busy' }],
        payment: { amount: 450 }, balance: { owed: 0, credit: 150 }, keptAsCredit: 150,
      });
      expect(await rows('payments')).toMatchObject([{ amount: '450.00' }]);
      expect(outside.invite.mock.calls.map(([id]) => id).sort()).toEqual(mine.map((l) => l.id).sort());
      expect([seen.split.mock.calls.length, seen.pay.mock.calls.length]).toEqual([2, 1]);
    });

    it.each<[string, number, number, object, number]>([
      ['only the first was paid', 150, 0, { owed: 0, credit: 0 }, 0],
      ['half of the second was paid too', 225, 0, { owed: 0, credit: 75 }, 75],
      ['more than both was paid', 400, 0, { owed: 0, credit: 250 }, 150],
      ['nothing was paid today, from credit', 0, 300, { owed: 0, credit: 150 }, 150],
      ['an older debt takes it', 300, -150, { owed: 0, credit: 0 }, 0],
    ])('credit because of it, when %s', async (_, amount, had, balance, keptAsCredit) => {
      const studentId = await school.student();
      if (had > 0) await paidBefore(studentId, had);
      if (had < 0) await lessonBefore(studentId, -had);
      await taken(TUE);
      const { data } = (await post(several(studentId, [at(MON), at(TUE)], amount ? zelle(amount) : {}))).body;
      expect([data.balance, data.keptAsCredit]).toEqual([balance, keptAsCredit]);
    });

    it('a program with its own total price: the lesson that is left out keeps nothing', async () => {
      const studentId = await school.student();
      await pool.query('UPDATE enrollments SET total_cost = 100 WHERE id = $1', [await enrollmentOf(studentId)]);
      await taken(TUE);
      const { data } = (await post(several(studentId, [at(MON), at(TUE)], zelle(120)))).body;
      expect([data.balance, data.keptAsCredit]).toEqual([{ owed: 0, credit: 20 }, 0]);
    });

    it('one shared car: the lesson that has no car is left out, with that as the reason', async () => {
      const s = await newSchool();
      const [i1, i2, busy, studentId] = [await s.instructor(), await s.instructor(), await s.student(), await s.student()];
      const car = await s.car();
      await s.lesson({ instructorId: i1, studentId: busy, date: MON, from: '09:00', to: '11:00', vehicleId: car });
      const res = await post(several(studentId, [at(MON, '08:00', '10:00', { instructorId: i2 }), at(MON, '11:00', '13:00', { instructorId: i2 }), at(MON, '13:00', '15:00', { instructorId: i1 })]), 'staff', s);
      expect(res.body.data.leftOut).toMatchObject([{ date: MON, startTime: '08:00:00', conflictType: 'vehicle_busy' }]);
      expect((await lessonRows(s)).filter((l) => l.student_id === studentId).map((l) => [l.start, l.vehicle_id])).toEqual([['11:00', car], ['13:00', car]]);
    });

    it('two on one day: the ones before count for the buffer, the most in a day, and the most for a student', async () => {
      const outcome = async (settings: object, times: [string, string][]) => {
        const s = await newSchool(settings);
        const instructorId = await s.instructor();
        const { data } = (await post(several(await s.student(), times.map(([from, to]) => at(MON, from, to, { instructorId }))), 'staff', s)).body;
        return [data.lessons.length, data.leftOut.map((l: { startTime: string; conflictType: string }) => [l.startTime.slice(0, 5), l.conflictType])];
      };
      expect(await outcome({ buffer: 30 }, [['08:00', '10:00'], ['10:30', '12:30']])).toEqual([2, []]);
      expect(await outcome({ buffer: 30 }, [['08:00', '10:00'], ['10:15', '12:15'], ['12:45', '14:45']])).toEqual([2, [['10:15', 'buffer_violation']]]);
      expect(await outcome({ maxPerDay: 1 }, [['08:00', '10:00'], ['13:00', '15:00']])).toEqual([1, [['13:00', 'capacity_reached']]]);
      expect(await outcome({ perStudent: 2 }, [['08:00', '10:00'], ['13:00', '15:00'], ['16:00', '18:00']])).toEqual([2, [['16:00', 'student_daily_limit']]]);
    });
  });

  describe('nothing at all is saved', () => {
    it('when all of them are taken: 409 like today, and why for each', async () => {
      await taken(MON);
      await taken(TUE);
      const before = await trace();
      const seen = watchLedger();
      const res = await post(several(await school.student(), [at(MON), at(TUE)], zelle()));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        success: false, conflictType: 'instructor_busy', conflicts: [{ type: 'instructor_busy' }, { type: 'instructor_busy' }],
        meta: { leftOut: [{ date: MON, startTime: '08:00:00', conflictType: 'instructor_busy' }, { date: TUE, conflictType: 'instructor_busy' }] },
      });
      expect(await trace()).toEqual(before);
      for (const spy of Object.values(seen)) expect(spy).not.toHaveBeenCalled();
    });

    it('when the payment fails', async () => {
      const seen = watchLedger();
      await refusing('payments', `reference_number IS DISTINCT FROM 'refuse-me'`, async () => {
        expect((await post(several(await school.student(), [at(MON), at(TUE), at(WED)], zelle(450, { referenceNumber: 'refuse-me' })))).status).toBe(500);
      });
      expect(await trace()).toEqual(NOTHING);
      for (const spy of Object.values(seen)) expect(spy).not.toHaveBeenCalled();
    });

    it('when the last lesson has an unexpected error, also with one that is taken', async () => {
      await taken(TUE);
      const before = await trace();
      await refusing('lessons', `pickup_address IS DISTINCT FROM 'refuse me'`, async () => {
        expect((await post(several(await school.student(), [at(MON), at(TUE), at(WED, '08:00', '10:00', { pickupAddress: 'refuse me' })], zelle(450)))).status).toBe(500);
      });
      expect(await trace()).toEqual(before);
    });

    it('when the commit gets no answer: 503, as for one lesson', async () => {
      const connect = appPool.connect.bind(appPool) as (...args: unknown[]) => Promise<import('pg').PoolClient>;
      vi.spyOn(appPool, 'connect').mockImplementation((async (...args: unknown[]) => {
        const client = await connect(...args);
        if (args.length) return client; // pool.query's own
        const run = client.query.bind(client) as (...args: unknown[]) => unknown;
        vi.spyOn(client, 'query').mockImplementation(((...args: unknown[]) =>
          args[0] === 'COMMIT' ? Promise.reject(new Error('connection lost')) : run(...args)) as never);
        return client;
      }) as never);
      expect((await post(several(await school.student(), [at(MON), at(TUE)], zelle()))).status).toBe(503);
      vi.restoreAllMocks();
      expect(await trace()).toEqual(NOTHING);
    });

    it.each(['viewer', 'instructor'] as const)('for %s: 403', async (role) => {
      expect((await post(several(await school.student(), [at(MON), at(TUE)], zelle()), role)).status).toBe(403);
      expect(await trace()).toEqual(NOTHING);
    });

    it("for another school's student, or its instructor in only one of the lessons: 404", async () => {
      expect((await post(several(await other.student(), [at(MON), at(TUE)], zelle()))).status).toBe(404);
      expect((await post(several(await school.student(), [at(MON), at(TUE, '08:00', '10:00', { instructorId: await other.instructor() })], zelle()))).status).toBe(404);
      expect([await trace(), await trace(other)]).toEqual([NOTHING, NOTHING]);
    });

    it('for a student without a program: 400', async () => {
      const studentId = await school.student();
      await pool.query(`UPDATE enrollments SET status = 'withdrawn' WHERE student_id = $1`, [studentId]);
      expect((await post(several(studentId, [at(MON), at(TUE)]))).status).toBe(400);
      expect(await trace()).toEqual(NOTHING);
    });
  });

  it('a failure after the commit undoes nothing and repeats nothing', async () => {
    outside.invite.mockRejectedValue(new Error('no mail'));
    outside.google.mockRejectedValue(new Error('no calendar'));
    vi.spyOn(ledger, 'recordTreasurySplit').mockRejectedValue(new Error('no treasury'));
    const res = await post(several(await school.student(), [at(MON), at(TUE)], zelle()));
    expect(res.status).toBe(201);
    expect(await trace()).toMatchObject({ lessons: 2, payments: 1, invites: 2, google: 2 });
  });

  describe('at the same moment', () => {
    it('two people book overlapping sets in opposite order: nobody waits for ever, no time twice, both payments whole', async () => {
      const s = await newSchool();
      const [i1, i2] = [await s.instructor(), await s.instructor()];
      await s.car();
      await s.car();
      for (let round = 0; round < 12; round++) {
        const date = (n: number) => `2027-${String(7 + Math.floor(round / 6)).padStart(2, '0')}-${String((round % 6) * 4 + n + 1).padStart(2, '0')}`;
        const set = [at(date(0), '08:00', '10:00', { instructorId: i1 }), at(date(1), '08:00', '10:00', { instructorId: i2 }), at(date(2), '08:00', '10:00', { instructorId: i1 })];
        const students = [await s.student(), await s.student()];
        const seen = await Promise.all([
          post(several(students[0], [...set, at(date(3), '08:00', '10:00', { instructorId: i1 })], zelle(600)), 'owner', s),
          post(several(students[1], [at(date(3), '12:00', '14:00', { instructorId: i1 }), ...[...set].reverse()], zelle(601)), 'admin', s),
        ]);
        expect(seen.map((r) => r.status)).toEqual([201, 201]);
        const counts = seen.map((r) => r.body.data.lessons.length);
        expect([...counts].sort()).toEqual([1, 4]);
      }
      const { rows: twice } = await pool.query(`SELECT 1 FROM lessons a JOIN lessons b ON a.id < b.id AND a.tenant_id = b.tenant_id AND a.date = b.date AND a.instructor_id = b.instructor_id AND a.start_time < b.end_time AND b.start_time < a.end_time WHERE a.tenant_id = $1`, [s.tenantId]);
      expect(twice).toEqual([]);
      expect(await trace(s)).toMatchObject({ lessons: 12 * 5, payments: 24 });
    });

    it('several, and one of them alone: never both', async () => {
      for (let round = 0; round < 10; round++) {
        const date = `2027-06-${String(round + 1).padStart(2, '0')}`;
        const [a, b] = [await school.student(), await school.student()];
        const [one, many] = await Promise.all([
          postOne({ ...at(date), duration: 120, lessonType: 'behind_wheel', cost: 150, studentId: b, vehicleId: null, lessonNumber: 1 }),
          post(several(a, [at(date), at(date, '12:00', '14:00')])),
        ]);
        expect(many.status).toBe(201);
        expect((one.status === 201 ? 1 : 0) + many.body.data.lessons.length).toBe(2);
        expect(await school.live(date)).toHaveLength(2);
      }
    });

    it('the same request sent twice: each lesson once, one payment', async () => {
      const body = several(await school.student(), [at(MON), at(TUE)], zelle());
      expect((await Promise.all([post(body), post(body)])).map((r) => r.status).sort()).toEqual([201, 409]);
      expect((await post(body)).status).toBe(409);
      expect(await trace()).toMatchObject({ lessons: 2, payments: 1, invites: 2 });
    });

    it('sent again with one that is free by now, or with another one: what is booked already is not paid for twice', async () => {
      const studentId = await school.student();
      const inTheWay = await taken(TUE);
      const body = several(studentId, [at(MON), at(TUE)], zelle());
      expect((await post(body)).status).toBe(201);
      await pool.query(`UPDATE lessons SET status = 'cancelled' WHERE id = $1`, [inTheWay]);
      for (const again of [body, several(studentId, [at(MON), at(WED)], zelle())]) {
        const res = await post(again);
        expect([res.status, res.body.code]).toEqual([409, 'ALREADY_BOOKED']);
      }
      expect((await days()).length).toBe(2);
      expect(await rows('payments')).toHaveLength(1);
    });
  });

  describe('what may be sent', () => {
    const two = [at(MON), at(TUE)];
    it.each<[string, (id: string) => object]>([
      ['one lesson', (id) => several(id, [at(MON)])],
      ['none', (id) => several(id, [])],
      ['no list', (id) => several(id, 'both' as never)],
      ['a lesson that is no object', (id) => several(id, [at(MON), null as never])],
      ['the same time twice', (id) => several(id, [at(MON), at(MON)])],
      ['the same time with two instructors', (id) => several(id, [at(MON), at(MON, '08:00', '10:00', { instructorId: crypto.randomUUID() })])],
      ['lessons that overlap', (id) => several(id, [at(MON, '09:00', '11:00'), at(MON)])],
      ['a day that is none', (id) => several(id, [at('2027-02-30'), at(MON)])],
      ['a time that is none', (id) => several(id, [at(MON, '25:00', '27:00'), at(TUE)])],
      ['an end before the start', (id) => several(id, [at(MON, '10:00', '08:00'), at(TUE)])],
      ['another length than was said', (id) => several(id, [at(MON, '08:00', '09:00'), at(TUE)])],
      ['no instructor', (id) => several(id, [at(MON), { ...at(TUE), instructorId: null as never }])],
      ['an instructor that is no id', (id) => several(id, [at(MON), at(TUE, '08:00', '10:00', { instructorId: 'dana' })])],
      ['a pickup that is no text', (id) => several(id, [at(MON), { ...at(TUE), pickupAddress: 5 as never }])],
      ['no student', () => several(null as never, two)],
      ['no price', (id) => several(id, two, { cost: undefined })],
      ['a price below 0', (id) => several(id, two, { cost: -1 })],
      ['a price as text', (id) => several(id, two, { cost: '150' })],
      ['no length', (id) => several(id, two, { duration: null })],
      ['a note that is no text', (id) => several(id, two, { notes: { a: 1 } })],
      ['an amount of 0', (id) => several(id, two, zelle(0))],
      ['a payment with a date', (id) => several(id, two, zelle(300, { date: MON }))],
      ...['status', 'vehicleId', 'lessonNumber', 'tenantId', 'instructorId', 'lessonType', 'enrollmentId'].map((field): [string, (id: string) => object] => [`"${field}" for all`, (id) => several(id, two, { [field]: 'x' })]),
      ...['cost', 'notes', 'vehicleId', 'lessonNumber', 'duration', 'studentId'].map((field): [string, (id: string) => object] => [`"${field}" of one lesson`, (id) => several(id, [at(MON), { ...at(TUE), [field]: 'x' } as Time])]),
    ])('%s: refused, nothing saved', async (_, body) => {
      const res = await post(body(await school.student()));
      expect([res.status, res.body.success]).toEqual([400, false]);
      expect(await trace()).toEqual(NOTHING);
    });

    it('end to start on one day is no overlap', async () => {
      expect((await post(several(await school.student(), [at(MON), at(MON, '10:00', '12:00')]))).body.data.lessons).toHaveLength(2);
    });
  });

  describe('the numbers of the form', () => {
    const numbers = async (studentId: string, count: number | undefined, cost = 150) => (await status(studentId, { lessonCost: cost, count })).body.data;

    it('without a count the answer has the fields it had', async () => {
      const studentId = await school.student();
      const before = { covered: false, hasPaymentArrangement: false, price: 150, discount: 0, credit: 0, owedAfter: 150, dueForLesson: 150, creditAbove: 150 };
      expect(await numbers(studentId, undefined)).toEqual(before);
      expect(await numbers(studentId, 1)).toEqual({ ...before, count: 1, dueForFirst: 150 });
      expect(await numbers(studentId, 3)).toEqual({ ...before, count: 3, owedAfter: 450, dueForLesson: 450, creditAbove: 450, dueForFirst: 150 });
    });

    it.each(['0', '11', '1.5', '-1', 'two', '', '1e1'])('a count of %j is refused', async (count) => {
      expect((await status(await school.student(), { lessonCost: 150, count })).status).toBe(400);
    });

    /** What the form shows is what booking that many leaves owed. */
    const asBooked = async (studentId: string, count: number, cost = 150) => {
      const said = await numbers(studentId, count, cost);
      const { data } = (await post(several(studentId, [at(MON), at(TUE), at(WED)].slice(0, count), { cost, ...(said.dueForLesson > 0 && zelle(said.dueForLesson)) }))).body;
      expect(data.balance.owed).toBe(Math.round((said.owedAfter - said.dueForLesson) * 100) / 100);
      return said;
    };

    it('the discount comes off each lesson', async () => {
      const studentId = await school.student();
      await finishedDriversEd(studentId);
      expect(await asBooked(studentId, 3)).toMatchObject({ price: 125, discount: 25, owedAfter: 375, dueForLesson: 375, dueForFirst: 125 });
      expect((await rows('lessons')).map((l) => [l.cost, l.de_discount_applied])).toEqual(Array(3).fill(['125.00', '25.00']));
    });

    it('some credit: the first is paid from it, or partly', async () => {
      const [a, b] = [await school.student(), await school.student()];
      await paidBefore(a, 60);
      await paidBefore(b, 200);
      expect(await numbers(a, 2)).toMatchObject({ credit: 60, owedAfter: 240, dueForLesson: 240, dueForFirst: 90 });
      expect(await asBooked(b, 2)).toMatchObject({ credit: 200, owedAfter: 100, dueForLesson: 100, dueForFirst: 0 });
      const c = await school.student();
      await paidBefore(c, 300);
      expect(await numbers(c, 2)).toMatchObject({ covered: true, owedAfter: 0, dueForLesson: 0, dueForFirst: 0 });
      expect(await numbers(c, 3)).toMatchObject({ owedAfter: 150, dueForLesson: 150, dueForFirst: 0 });
    });

    it('older debt: these lessons, the first, or all of it', async () => {
      const studentId = await school.student();
      await lessonBefore(studentId, 80);
      expect(await asBooked(studentId, 2)).toMatchObject({ owedAfter: 380, dueForLesson: 300, dueForFirst: 150 });
    });

    it('with "First lesson" paid, some credit and older debt: the balance is the one that is really there', async () => {
      const [a, b] = [await school.student(), await school.student()];
      await paidBefore(a, 60);
      await lessonBefore(b, 80);
      for (const [studentId, owed] of [[a, 150], [b, 230]] as const) {
        const { dueForFirst } = await numbers(studentId, 2);
        const { data } = (await post(several(studentId, studentId === a ? [at(MON), at(TUE)] : [at(WED), at(THU)], zelle(dueForFirst)))).body;
        expect(data.balance).toEqual({ owed, credit: 0 });
        expect((await status(studentId, { lessonCost: 0 })).body.data.owedAfter).toBe(owed);
      }
    });

    it('a program with its own total price does not go up', async () => {
      const studentId = await school.student();
      await pool.query('UPDATE enrollments SET total_cost = 900 WHERE id = $1', [await enrollmentOf(studentId)]);
      await paidBefore(studentId, 700);
      expect(await asBooked(studentId, 2)).toMatchObject({ price: 150, owedAfter: 200, dueForLesson: 200, dueForFirst: 150 });
    });

    it('cents add up', async () => {
      expect(await asBooked(await school.student(), 3, 33.35)).toMatchObject({ price: 33.35, owedAfter: 100.05, dueForLesson: 100.05 });
    });
  });

  describe('how many lessons of the chosen length are left to book', () => {
    const ask = (id: string, query: object = {}, role: Role = 'staff', s = school) => request(app).get(`/api/v1/students/${id}`).query(query).set('Authorization', as(role, s));
    /** Under 18, with 6 hours required, and one lesson of 2 hours booked. */
    const minor = async () => {
      const id = await school.student();
      await pool.query(`UPDATE students SET date_of_birth = '2012-01-01' WHERE id = $1`, [id]);
      await pool.query(`UPDATE enrollments SET hours_required = 6, track_override = 'hours' WHERE student_id = $1`, [id]);
      await lessonBefore(id, 150);
      return id;
    };

    it.each([[60, 4], [90, 3], [120, 2], [75, 4], [300, 1]])('of %i minutes: %i', async (lessonMinutes, left) => {
      const id = await minor();
      const plain = await ask(id);
      const res = await ask(id, { lessonMinutes });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data.progress).toEqual({ ...plain.body.data.progress, lessonsToBookOfLength: left });
      expect(plain.body.data.progress).not.toHaveProperty('lessonsToBookOfLength');
      expect({ ...res.body.data, progress: 0 }).toEqual({ ...plain.body.data, progress: 0 });
    });

    it('an adult has no such number, and a wrong length is refused', async () => {
      const id = await school.student();
      await pool.query(`UPDATE enrollments SET track_override = 'lessons' WHERE student_id = $1`, [id]);
      expect((await ask(id, { lessonMinutes: 120 })).body.data.progress).not.toHaveProperty('lessonsToBookOfLength');
      for (const lessonMinutes of ['0', '-60', '1.5', 'x', '', '1441']) expect((await ask(id, { lessonMinutes })).status, lessonMinutes).toBe(400);
      expect((await ask(id, { lessonMinutes: 120 }, 'staff', other)).status).toBe(404);
    });
  });

  describe('the search with times that are picked', () => {
    const search = async (s: BookingSchool, studentId: string, more: object = {}) => {
      const res = await request(app).post('/api/v1/availability/find-slots-ranked').set('Authorization', as('staff', s))
        .send({ studentId, pickupZip: '92101', duration: 120, startDate: MON, endDate: TUE, ...more });
      expect(res.status).toBe(200);
      return res.body.data as { date: string; startTimeLocal: string; endTimeLocal: string; instructorId: string }[];
    };
    const said = (slots: Awaited<ReturnType<typeof search>>, date = MON) => slots.filter((t) => t.date === date).map((t) => t.startTimeLocal).sort();
    const pickOf = (t: { date: string; startTimeLocal: string; endTimeLocal: string; instructorId: string }) =>
      ({ date: t.date, startTime: `${t.startTimeLocal}:00`, endTime: `${t.endTimeLocal}:00`, instructorId: t.instructorId, pickupAddress: null });

    it('no picks, and an empty list, change nothing', async () => {
      const s = await newSchool({ buffer: 30 });
      await s.instructor();
      const studentId = await s.student();
      expect(await search(s, studentId, { picked: [] })).toEqual(await search(s, studentId));
      expect(await search(s, studentId, { picked: null })).toEqual(await search(s, studentId));
    });

    it('one lesson a day for a student: only the picked time is left on that day, with everybody who is free then', async () => {
      const s = await newSchool({ buffer: 30, perStudent: 1 });
      const [i1, i2] = [await s.instructor(), await s.instructor()];
      const studentId = await s.student();
      const all = await search(s, studentId);
      const pick = all.find((t) => t.date === MON && t.startTimeLocal === '08:30' && t.instructorId === i1)!;
      const left = await search(s, studentId, { picked: [pickOf(pick)] });
      expect(left.filter((t) => t.date === MON).map((t) => [t.startTimeLocal, t.instructorId]).sort()).toEqual([['08:30', i1], ['08:30', i2]].sort());
      expect(left.filter((t) => t.date === TUE)).toEqual(all.filter((t) => t.date === TUE));
    });

    it("the buffer and the instructor's most in a day; another instructor is not affected", async () => {
      const s = await newSchool({ buffer: 30 });
      // Two hour blocks that don't start alike: times of one stand closer than the buffer to the other's.
      const i1 = await s.instructor([{ from: '08:00', to: '12:30' }, { from: '12:45', to: '17:15' }]);
      const studentId = await s.student();
      expect(said(await search(s, studentId))).toEqual(['08:00', '10:30', '12:45', '15:15']);
      const pick = { date: MON, startTime: '10:30:00', endTime: '12:30:00', instructorId: i1, pickupAddress: null };
      expect(said(await search(s, studentId, { picked: [pick] }))).toEqual(['08:00', '10:30', '15:15']);

      const full = await newSchool({ buffer: 0, maxPerDay: 2 });
      const [f1, f2, mia] = [await full.instructor([{ from: '08:00', to: '12:00' }, { from: '13:00', to: '17:00' }]), await full.instructor([{ from: '08:00', to: '12:00' }]), await full.student()];
      const picked = [{ ...pick, startTime: '08:00:00', endTime: '10:00:00', instructorId: f1 }, { ...pick, startTime: '10:00:00', endTime: '12:00:00', instructorId: f1 }];
      const left = await search(full, mia, { picked });
      expect(left.filter((t) => t.date === MON).map((t) => [t.startTimeLocal, t.instructorId === f1 ? 1 : 2]).sort()).toEqual([['08:00', 1], ['08:00', 2], ['10:00', 1], ['10:00', 2]]);
      expect(f2).not.toBe(f1);
    });

    it('a time that would take the last place in the day of one that is picked is not offered', async () => {
      const s = await newSchool({ buffer: 0 });
      // One lesson at most on a day with one in the evening.
      const i1 = await s.instructor([{ from: '08:00', to: '10:00', max: 5 }, { from: '18:00', to: '20:00', max: 1 }]);
      const studentId = await s.student();
      expect(said(await search(s, studentId))).toEqual(['08:00', '18:00']);
      expect(said(await search(s, studentId, { picked: [{ date: MON, startTime: '18:00:00', endTime: '20:00:00', instructorId: i1, pickupAddress: null }] }))).toEqual(['18:00']);
    });

    it('whatever is picked one after another, the server books all of it', async () => {
      const s = await newSchool({ buffer: 30, maxPerDay: 3, perStudent: 3 });
      const instructors = [await s.instructor([{ from: '08:00', to: '12:00', max: 2 }, { from: '12:15', to: '20:00' }]), await s.instructor([{ from: '09:00', to: '18:00' }])];
      const busy = await s.student();
      const car = await s.car();
      await s.lesson({ instructorId: instructors[0], studentId: busy, date: MON, from: '12:15', to: '14:15', vehicleId: car });
      for (let round = 0; round < 8; round++) {
        const studentId = await s.student();
        const picked: ReturnType<typeof pickOf>[] = [];
        for (let n = 0; n < 5; n++) {
          const free = (await search(s, studentId, { picked })).filter((t) => !picked.some((p) => p.date === t.date && p.startTime === `${t.startTimeLocal}:00`));
          if (free.length === 0) break;
          picked.push(pickOf(free[(round * 7 + n * 3) % free.length]));
        }
        expect(picked.length).toBeGreaterThan(1);
        const res = await post(several(studentId, picked), 'staff', s);
        expect([res.status, res.body.data?.leftOut]).toEqual([201, []]);
        await pool.query('DELETE FROM lessons WHERE tenant_id = $1 AND id = ANY($2)', [s.tenantId, res.body.data.lessons.map((l: { id: string }) => l.id)]);
      }
    });

    it('where the instructor comes from is the pickup of the lesson that is picked before', async () => {
      const s = await newSchool({ buffer: 0 });
      const instructorId = await s.instructor([{ from: '08:00', to: '12:00' }]);
      const picked = [{ date: MON, startTime: '08:00:00', endTime: '10:00:00', instructorId, pickupAddress: '5 Far St, Fresno, CA 93701' }];
      const slots = (await search(s, await s.student(), { picked })) as unknown as { date: string; startTimeLocal: string; instructorZip: string; comingFrom: string }[];
      const of = (start: string) => slots.filter((t) => t.date === MON && t.startTimeLocal === start).map((t) => [t.instructorZip, t.comingFrom]);
      expect([of('08:00'), of('10:00')]).toEqual([[['92101', 'home']], [['93701', 'lesson']]]);
    });

    it.each<[string, unknown]>([
      ['no list', 'all'], ['eleven', Array(11).fill(0).map((_, i) => ({ date: `2027-05-${10 + i}`, startTime: '08:00:00', endTime: '10:00:00', instructorId: crypto.randomUUID() }))],
      ['no day', [{ startTime: '08:00:00', endTime: '10:00:00', instructorId: crypto.randomUUID() }]],
      ['another field', [{ date: MON, startTime: '08:00:00', endTime: '10:00:00', instructorId: crypto.randomUUID(), tenantId: 'x' }]],
      ['an instructor that is no id', [{ date: MON, startTime: '08:00:00', endTime: '10:00:00', instructorId: "' OR 1=1" }]],
    ])('picks that are %s: refused', async (_, picked) => {
      const res = await request(app).post('/api/v1/availability/find-slots-ranked').set('Authorization', as('staff'))
        .send({ studentId: await school.student(), pickupZip: '92101', duration: 120, startDate: MON, endDate: TUE, picked });
      expect(res.status).toBe(400);
    });
  });
});
