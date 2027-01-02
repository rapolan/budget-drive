import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §127: the payment is taken while a
 * lesson is booked. Both are saved or neither is, and the form's numbers come
 * from the same functions as every other balance. The bodies are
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

/** What booking a lesson answered before §127, recorded from the code of then. */
// isExtra came with the extra lessons (§135); everything else is as before the payment.
const KEYS_BEFORE = 'bsvRecordHash cancelReason closeOutId codaRowId completionVerified cost countsAsDriving createdAt createdBy date deDiscountApplied duration endTime enrollmentId id instructorId instructorNote instructorNoteUpdatedAt instructorRating isExtra lessonNumber lessonType notes pickupAddress reviewedAt reviewedBy skillsPracticed startTime status studentId studentPerformance tenantId updatedAt updatedBy vehicleId'.split(' ');

const DAY = '2027-05-03';
const ROLES = ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const;
type Role = (typeof ROLES)[number];

describe.runIf(TEST_DATABASE_URL)('real-Postgres: booking a lesson with its payment', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let ledger: typeof import('../services/Ledger').ledger;
  let school: BookingSchool;
  let other: BookingSchool;
  let dana = '';
  const users = {} as Record<Role, string>;

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url));
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    ({ ledger } = await import('../services/Ledger'));
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
    school = await createBookingSchool(pool, { buffer: 0, maxPerDay: 50 });
    other = await createBookingSchool(pool, { buffer: 0 });
    await pool.query('UPDATE tenant_settings SET default_lesson_cost = 150, de_discount_amount = 25 WHERE tenant_id = $1', [school.tenantId]);
    dana = await school.instructor();
    for (const role of ROLES) {
      users[role] = (await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Fake User') RETURNING id`,
        [`${role}-${crypto.randomUUID()}@example.com`, `$2b$10$${'x'.repeat(53)}`])).rows[0].id;
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`, [users[role], school.tenantId, role]);
    }
  });
  beforeEach(() => {
    for (const fn of Object.values(outside)) fn.mockReset().mockResolvedValue(undefined);
  });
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
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await empty(school.tenantId);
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

  const as = (role: Role) =>
    `Bearer ${jwt.sign({ userId: users[role], tenantId: school.tenantId, email: `${role}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`;
  const post = (body: object, role: Role = 'staff') => request(app).post('/api/v1/lessons').set('Authorization', as(role)).send(body);
  /** What SmartBookingForm sends, "Book without payment". */
  const lesson = (studentId: string, more: object = {}) => ({
    instructorId: dana, date: DAY, startTime: '08:00:00', endTime: '10:00:00', duration: 120, lessonType: 'behind_wheel', cost: 150,
    pickupAddress: '1 Test St, San Diego, CA, 92101', studentId, vehicleId: null, lessonNumber: 1, ...more,
  });
  const zelle = (amount: unknown = 150, more: object = {}) => ({ payment: { amount, paymentMethod: 'zelle', ...more } });

  const enrollmentOf = async (studentId: string) =>
    (await pool.query(`SELECT id FROM enrollments WHERE student_id = $1 AND program_type = 'driver_training'`, [studentId])).rows[0].id as string;
  const status = async (studentId: string, cost: unknown = 150, role: Role = 'staff') =>
    (await request(app).get(`/api/v1/enrollments/${await enrollmentOf(studentId)}/payment-status`).query({ lessonCost: cost as string }).set('Authorization', as(role)));
  const numbers = async (studentId: string, cost?: number) => (await status(studentId, cost)).body.data;
  const rows = async (table: string, tenantId = school.tenantId) => (await pool.query(`SELECT * FROM ${table} WHERE tenant_id = $1 ORDER BY created_at, id`, [tenantId])).rows;
  /** Everything a booking leaves behind, counted. */
  const trace = async () => ({
    lessons: (await rows('lessons')).length, payments: (await rows('payments')).length,
    mail: (await rows('notification_queue')).length,
    invites: outside.invite.mock.calls.length, google: outside.google.mock.calls.length,
  });
  const NOTHING = { lessons: 0, payments: 0, mail: 0, invites: 0, google: 0 };
  const paidBefore = async (studentId: string, amount: number) =>
    pool.query(`INSERT INTO payments (tenant_id, enrollment_id, amount, payment_method, payment_type, date, status) VALUES ($1, $2, $3, 'cash', 'lesson_payment', '2026-12-01', 'confirmed')`,
      [school.tenantId, await enrollmentOf(studentId), amount]);
  const lessonBefore = async (studentId: string, cost: number, from = '14:00', to = '16:00') => {
    const id = await school.lesson({ instructorId: dana, studentId, date: DAY, from, to });
    await pool.query('UPDATE lessons SET cost = $2 WHERE id = $1', [id, cost]);
    return id;
  };
  const finishedDriversEd = (studentId: string) =>
    pool.query(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, completed, de_delivery_mode) VALUES ($1, $2, 'driver_education', 'completed', 30, true, 'online')`, [school.tenantId, studentId]);
  const watchLedger = () => ({ pay: vi.spyOn(ledger, 'recordPayment'), split: vi.spyOn(ledger, 'recordTreasurySplit'), book: vi.spyOn(ledger, 'anchorAction') });

  describe('both are saved', () => {
    it.each(['owner', 'admin', 'staff'] as const)('%s: one lesson, one confirmed payment on the same program, and the balance', async (role) => {
      const studentId = await school.student();
      const seen = watchLedger();
      const res = await post(lesson(studentId, zelle(150, { referenceNumber: '  1042 ' })), role);
      expect(res.status).toBe(201);
      const [[booked], [paid]] = [await rows('lessons'), await rows('payments')];
      expect(await trace()).toMatchObject({ lessons: 1, payments: 1, invites: 1, google: 1 });
      expect(paid).toMatchObject({
        enrollment_id: booked.enrollment_id, amount: '150.00', payment_method: 'zelle', payment_type: 'lesson_payment', status: 'confirmed',
        reference_number: '1042', notes: null, bsv_transaction_id: null, created_by: users[role], updated_by: users[role],
      });
      // One transaction: both rows carry its moment.
      expect(paid.created_at).toEqual(booked.created_at);
      expect(res.body.data).toMatchObject({ id: booked.id, cost: '150.00', payment: { id: paid.id, amount: 150, paymentMethod: 'zelle' }, balance: { owed: 0, credit: 0 } });
      expect(seen.pay).toHaveBeenCalledExactlyOnceWith({ tenantId: school.tenantId, paymentId: paid.id, amountCents: 15000, method: 'zelle' });
    });

    it('part of it: the rest is owed. More than all of it: the rest is credit', async () => {
      expect((await post(lesson(await school.student(), zelle(100.5)))).body.data).toMatchObject({ payment: { amount: 100.5 }, balance: { owed: 49.5, credit: 0 } });
      expect((await post(lesson(await school.student(), { ...zelle(200), startTime: '11:00:00', endTime: '13:00:00' }))).body.data.balance).toEqual({ owed: 0, credit: 50 });
    });

    it.each(['cash', 'credit', 'zelle', 'venmo', 'check', 'paypal'])('%s is saved as that', async (paymentMethod) => {
      const res = await post(lesson(await school.student(), { payment: { amount: 0.01, paymentMethod, referenceNumber: null } }));
      expect([res.status, res.body.data.payment.paymentMethod]).toEqual([201, paymentMethod]);
      expect(await rows('payments')).toMatchObject([{ amount: '0.01', payment_method: paymentMethod, reference_number: null }]);
    });

    it("the school's own today, late in the evening", async () => {
      // 9:30pm on January 19 in Los Angeles; January 20 for the server.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T05:30:00Z') });
      expect((await post(lesson(await school.student(), zelle()))).status).toBe(201);
      expect((await pool.query(`SELECT to_char(date, 'YYYY-MM-DD') AS date FROM payments WHERE tenant_id = $1`, [school.tenantId])).rows).toEqual([{ date: '2027-01-19' }]);
    });

    it('with one single connection in the pool: nothing asks for a second one while the locks are held', async () => {
      const options = (appPool as unknown as { options: { max: number } }).options;
      const before = options.max;
      // Every connection the app holds idle is closed first, or it would be lent out.
      const idle = (appPool as unknown as { _idle: Array<{ client: import('pg').PoolClient }> })._idle;
      const lent = await Promise.all(idle.map(() => appPool.connect()));
      lent.forEach((client) => client.release(true));
      options.max = 1;
      try {
        const [a, b] = [await school.student(), await school.student()];
        await finishedDriversEd(a);
        const res = await post(lesson(a, zelle(125)));
        expect([res.status, res.body.data.balance]).toEqual([201, { owed: 0, credit: 0 }]);
        const refused = await post(lesson(b, zelle()));
        expect(refused.status).toBe(409);
        expect(appPool.totalCount).toBe(1);
        expect(await trace()).toMatchObject({ lessons: 1, payments: 1 });
      } finally {
        options.max = before;
      }
    });
  });

  describe('or neither is', () => {
    /** Runs `work` while the database refuses a payment that has `reference`. */
    const refusingPayments = async (reference: string, work: () => Promise<void>) => {
      const name = `test_refuse_${crypto.randomBytes(4).toString('hex')}`;
      await pool.query(`ALTER TABLE payments ADD CONSTRAINT ${name} CHECK (reference_number IS DISTINCT FROM '${reference}') NOT VALID`);
      try { await work(); } finally { await pool.query(`ALTER TABLE payments DROP CONSTRAINT ${name}`); }
    };

    it('the payment fails: no lesson, and no trace in the ledger, the mail or the calendar', async () => {
      const seen = watchLedger();
      await refusingPayments('refuse-me', async () => {
        const res = await post(lesson(await school.student(), zelle(150, { referenceNumber: 'refuse-me' })));
        expect([res.status, res.body.success]).toEqual([500, false]);
      });
      expect(await trace()).toEqual(NOTHING);
      for (const spy of Object.values(seen)) expect(spy).not.toHaveBeenCalled();
    });

    it('the payment was made but the save as a whole fails: the ledger never heard of it', async () => {
      const seen = watchLedger();
      const connect = appPool.connect.bind(appPool) as (...args: unknown[]) => Promise<import('pg').PoolClient>;
      vi.spyOn(appPool, 'connect').mockImplementation((async (...args: unknown[]) => {
        const client = await connect(...args);
        if (args.length) return client; // pool.query's own
        const run = client.query.bind(client) as (...args: unknown[]) => unknown;
        vi.spyOn(client, 'query').mockImplementation(((...args: unknown[]) =>
          args[0] === 'COMMIT' ? Promise.reject(new Error('connection lost')) : run(...args)) as never);
        return client;
      }) as never);
      const res = await post(lesson(await school.student(), zelle()));
      // Nobody can know whether a COMMIT without an answer was saved: not an ordinary failure.
      expect(res.status).toBe(503);
      const called = Object.values(seen).map((spy) => spy.mock.calls);
      vi.restoreAllMocks();
      expect(await trace()).toEqual(NOTHING);
      for (const calls of called) expect(calls).toEqual([]);
    });

    it('the time is taken: no payment', async () => {
      const [first, second] = [await school.student(), await school.student()];
      expect((await post(lesson(first))).status).toBe(201);
      const before = await trace();
      const seen = watchLedger();
      const res = await post(lesson(second, zelle()));
      expect([res.status, res.body.conflicts.length > 0]).toEqual([409, true]);
      expect(await trace()).toEqual(before);
      expect(seen.pay).not.toHaveBeenCalled();
    });

    it('no car is free: no payment', async () => {
      const s = await createBookingSchool(pool, { buffer: 0 });
      try {
        const [i1, i2, a, b] = [await s.instructor(), await s.instructor(), await s.student(), await s.student()];
        const car = await s.car();
        await s.lesson({ instructorId: i1, studentId: a, date: DAY, from: '08:00', to: '10:00', vehicleId: car });
        const lessons = await import('../services/lessonService');
        await expect(lessons.createLesson(s.tenantId, lesson(b, { ...zelle(), instructorId: i2 }), users.staff)).rejects.toMatchObject({ statusCode: 409 });
        expect([(await rows('lessons', s.tenantId)).length, (await rows('payments', s.tenantId)).length]).toEqual([1, 0]);
      } finally {
        await s.remove();
      }
    });

    it.each(['viewer', 'instructor'] as const)('%s may not: 403, nothing saved', async (role) => {
      const studentId = await school.student();
      expect((await post(lesson(studentId, zelle()), role)).status).toBe(403);
      expect((await post(lesson(studentId), role)).status).toBe(403);
      expect(await trace()).toEqual(NOTHING);
    });

    it("another school's student, or their numbers: 404, nothing saved in either school", async () => {
      const theirs = await other.student();
      expect((await post(lesson(theirs, zelle()))).status).toBe(404);
      expect((await status(theirs)).status).toBe(404);
      expect(await trace()).toEqual(NOTHING);
      expect(await rows('payments', other.tenantId)).toEqual([]);
    });
  });

  describe('at the same moment', () => {
    it('two people, the same time, each with a payment: one lesson, one payment, of the same student', async () => {
      for (let round = 0; round < 10; round++) {
        const date = `2027-06-${String(round + 1).padStart(2, '0')}`;
        const students = [await school.student(), await school.student()];
        const seen = await Promise.all(students.map((s, i) => post(lesson(s, { ...zelle(100 + i), date }), i ? 'admin' : 'owner')));
        expect(seen.map((r) => r.status).sort()).toEqual([201, 409]);
        const { rows: saved } = await pool.query(
          `SELECT e.student_id, p.amount FROM lessons l JOIN payments p ON p.enrollment_id = l.enrollment_id JOIN enrollments e ON e.id = l.enrollment_id WHERE l.date = $1 AND l.tenant_id = $2`,
          [date, school.tenantId]);
        const winner = seen.findIndex((r) => r.status === 201);
        expect(saved).toEqual([{ student_id: students[winner], amount: `${100 + winner}.00` }]);
        expect((await rows('payments')).length).toBe(round + 1);
      }
    });

    it('the same request sent twice: one lesson, one payment', async () => {
      const body = lesson(await school.student(), zelle());
      expect((await Promise.all([post(body), post(body)])).map((r) => r.status).sort()).toEqual([201, 409]);
      expect((await post(body)).status).toBe(409);
      expect(await trace()).toMatchObject({ lessons: 1, payments: 1 });
    });
  });

  describe('what may be sent as a payment', () => {
    it.each<[string, unknown]>([
      ['no amount', { paymentMethod: 'cash' }], ['null', { amount: null, paymentMethod: 'cash' }], ['0', { amount: 0, paymentMethod: 'cash' }],
      ['less than 0', { amount: -5, paymentMethod: 'cash' }], ['text', { amount: '150', paymentMethod: 'cash' }], ['three decimals', { amount: 10.005, paymentMethod: 'cash' }],
      ['more than the column holds', { amount: 10_000_000_000, paymentMethod: 'cash' }], ['a list', { amount: [150], paymentMethod: 'cash' }],
      ['no method', { amount: 150 }], ['no method (null)', { amount: 150, paymentMethod: null }], ['an old method', { amount: 150, paymentMethod: 'stripe_card' }], ['a method in capitals', { amount: 150, paymentMethod: 'Cash' }],
      ['a number as the reference', { amount: 150, paymentMethod: 'check', referenceNumber: 1042 }], ['a reference that is too long', { amount: 150, paymentMethod: 'check', referenceNumber: 'x'.repeat(101) }],
      ['a reference the database can not hold', { amount: 150, paymentMethod: 'check', referenceNumber: 'a\u0000b' }],
      ['a list instead of a payment', [{ amount: 150, paymentMethod: 'cash' }]], ['text instead of a payment', 'cash'], ['an empty one', {}], ['true', true],
      ...['status', 'date', 'paymentType', 'enrollmentId', 'studentId', 'tenantId', 'lessonId', 'notes', 'createdBy', 'bsvTransactionId'].map((field): [string, unknown] =>
        [`"${field}"`, { amount: 150, paymentMethod: 'cash', [field]: 'x' }]),
    ])('%s: refused, nothing saved', async (_, payment) => {
      const res = await post(lesson(await school.student(), { payment }));
      expect([res.status, res.body.success]).toEqual([400, false]);
      expect(await trace()).toEqual(NOTHING);
    });

    it('amounts that floating point can not hold exactly are still money', async () => {
      for (const [i, amount] of [0.29, 1.15, 4.35, 1005.7, 9999999999.99].entries()) {
        const res = await post(lesson(await school.student(), { ...zelle(amount), date: `2027-07-0${i + 1}` }));
        expect([amount, res.status, res.body.data?.payment.amount]).toEqual([amount, 201, amount]);
      }
    });
  });

  it('without a payment everything is as it was: the answer, the rows, and what is told to others', async () => {
    const seen = watchLedger();
    const plain = await post(lesson(await school.student()));
    const asNull = await post(lesson(await school.student(), { payment: null, startTime: '11:00:00', endTime: '13:00:00' }));
    for (const res of [plain, asNull]) {
      expect(res.status).toBe(201);
      expect(Object.keys(res.body).sort()).toEqual(['data', 'message', 'success']);
      expect(Object.keys(res.body.data).sort()).toEqual(KEYS_BEFORE);
    }
    expect((await rows('lessons'))[0]).toMatchObject({ cost: '150.00', de_discount_applied: null, status: 'scheduled', start_time: '08:00:00', end_time: '10:00:00', lesson_number: 1, created_by: users.staff });
    expect(await rows('payments')).toEqual([]);
    expect(seen.pay).not.toHaveBeenCalled();
    expect(seen.split).toHaveBeenCalledTimes(2);
  });

  describe('the numbers of the form', () => {
    it.each(['owner', 'admin', 'staff', 'viewer'] as const)('%s gets them, an instructor does not', async (role) => {
      const studentId = await school.student();
      expect((await status(studentId, 150, role)).body.data).toEqual({
        covered: false, hasPaymentArrangement: false, price: 150, discount: 0, credit: 0, owedAfter: 150, dueForLesson: 150, creditAbove: 150,
      });
      expect((await status(studentId, 150, 'instructor')).status).toBe(403);
    });

    it('the discount: asked, booked and owed are the same price, and paying it is enough', async () => {
      const studentId = await school.student();
      await finishedDriversEd(studentId);
      expect(await numbers(studentId)).toMatchObject({ price: 125, discount: 25, owedAfter: 125, dueForLesson: 125, covered: false });
      expect(await numbers(studentId, 20)).toMatchObject({ price: 0, discount: 20, owedAfter: 0, dueForLesson: 0 });
      const res = await post(lesson(studentId, zelle(125)));
      expect(res.body.data).toMatchObject({ cost: '125.00', deDiscountApplied: '25.00', balance: { owed: 0, credit: 0 } });
    });

    it('$125 of credit covers a $150 lesson that costs $125 (it was compared with $150)', async () => {
      const studentId = await school.student();
      await finishedDriversEd(studentId);
      await lessonBefore(studentId, 100);
      await paidBefore(studentId, 225);
      expect(await numbers(studentId)).toMatchObject({ covered: true, credit: 125, owedAfter: 0, dueForLesson: 0 });
    });

    it('no discount for driver education that is not finished, or was done elsewhere', async () => {
      const studentId = await school.student();
      await pool.query('UPDATE enrollments SET external_de_completed = true WHERE student_id = $1', [studentId]);
      await pool.query(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, completed, de_delivery_mode) VALUES ($1, $2, 'driver_education', 'active', 30, false, 'online')`, [school.tenantId, studentId]);
      expect(await numbers(studentId)).toMatchObject({ price: 150, discount: 0 });
    });

    it('some credit: only the rest is due', async () => {
      const studentId = await school.student();
      await lessonBefore(studentId, 100);
      await paidBefore(studentId, 150);
      expect(await numbers(studentId)).toMatchObject({ price: 150, credit: 50, owedAfter: 100, dueForLesson: 100, covered: false });
      expect((await post(lesson(studentId, zelle(100)))).body.data.balance).toEqual({ owed: 0, credit: 0 });
    });

    it('paid before the very first lesson: that is credit', async () => {
      const studentId = await school.student();
      await paidBefore(studentId, 60);
      expect(await numbers(studentId)).toMatchObject({ credit: 60, owedAfter: 90, dueForLesson: 90 });
    });

    it('older debt: this lesson, and all of it', async () => {
      const studentId = await school.student();
      await lessonBefore(studentId, 150);
      expect(await numbers(studentId)).toMatchObject({ price: 150, credit: 0, owedAfter: 300, dueForLesson: 150 });
      expect((await post(lesson(studentId, zelle(300)))).body.data.balance).toEqual({ owed: 0, credit: 0 });
    });

    it('cancelled and no-show lessons are not owed for', async () => {
      const studentId = await school.student();
      for (const [state, from, to] of [['cancelled', '14:00', '15:00'], ['no_show', '16:00', '17:00']]) {
        await pool.query('UPDATE lessons SET status = $2 WHERE id = $1', [await lessonBefore(studentId, 90, from, to), state]);
      }
      expect(await numbers(studentId)).toMatchObject({ owedAfter: 150, dueForLesson: 150 });
    });

    it('a program with its own total price does not go up', async () => {
      const studentId = await school.student();
      await pool.query('UPDATE enrollments SET total_cost = 900 WHERE id = $1', [await enrollmentOf(studentId)]);
      await paidBefore(studentId, 800);
      expect(await numbers(studentId)).toMatchObject({ price: 150, credit: 0, owedAfter: 100, dueForLesson: 100 });
      await paidBefore(studentId, 100);
      expect(await numbers(studentId)).toMatchObject({ owedAfter: 0, dueForLesson: 0 });
      expect((await post(lesson(studentId, zelle(20)))).body.data.balance).toEqual({ owed: 0, credit: 20 });
    });

    it('a write-off counts as it does everywhere', async () => {
      const studentId = await school.student();
      await lessonBefore(studentId, 200);
      await pool.query(`INSERT INTO balance_write_offs (tenant_id, enrollment_id, entry_type, amount, reason_code) VALUES ($1, $2, 'write_off', 80, 'goodwill')`, [school.tenantId, await enrollmentOf(studentId)]);
      expect(await numbers(studentId)).toMatchObject({ credit: 0, owedAfter: 270, dueForLesson: 150, creditAbove: 350 });
      expect((await post(lesson(studentId, zelle(150)))).body.data.balance).toEqual({ owed: 120, credit: 0 });
    });

    it('after a write-off, only what is paid above creditAbove becomes credit', async () => {
      const studentId = await school.student();
      await lessonBefore(studentId, 200);
      await pool.query(`INSERT INTO balance_write_offs (tenant_id, enrollment_id, entry_type, amount, reason_code) VALUES ($1, $2, 'write_off', 80, 'goodwill')`, [school.tenantId, await enrollmentOf(studentId)]);
      expect((await post(lesson(studentId, zelle(360)))).body.data.balance).toEqual({ owed: 0, credit: 10 });
    });

    it('a payment arrangement: covered, with the real numbers for "Take a payment"', async () => {
      const studentId = await school.student();
      await pool.query('UPDATE enrollments SET payment_arrangement_set_at = now() WHERE id = $1', [await enrollmentOf(studentId)]);
      expect(await numbers(studentId)).toEqual({ covered: true, hasPaymentArrangement: true, price: 150, discount: 0, credit: 0, owedAfter: 150, dueForLesson: 150, creditAbove: 150 });
    });

    it('owedAfter is what the student really owes once the lesson is booked without a payment', async () => {
      const studentId = await school.student();
      await finishedDriversEd(studentId);
      await lessonBefore(studentId, 110.1);
      await paidBefore(studentId, 30.2);
      const { owedAfter } = await numbers(studentId, 99.99);
      expect((await post(lesson(studentId, { cost: 99.99 }))).status).toBe(201);
      expect(owedAfter).toBe(154.89);
      expect((await numbers(studentId, 0)).owedAfter).toBe(owedAfter);
    });

    it.each(['NaN', 'abc', -1, 'Infinity', '1e999'])('a price of %j is refused', async (cost) => {
      const res = await status(await school.student(), cost);
      expect(res.status).toBe(400);
    });

    it('a $0 lesson costs and owes nothing', async () => {
      expect(await numbers(await school.student(), 0)).toMatchObject({ price: 0, discount: 0, owedAfter: 0, dueForLesson: 0 });
    });
  });
});
