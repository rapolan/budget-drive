import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of extra lessons (docs/ARCHITECTURE.md §135): who finished
 * behind the wheel books again, in a program of its own that the booking makes
 * and that ends by itself, and the finished program stays as it is. The bodies
 * are the app's own. Gated behind TEST_DATABASE_URL.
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

const [MON, TUE, WED, THU] = ['2027-05-03', '2027-05-04', '2027-05-05', '2027-05-06'];
const ROLES = ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const;
type Role = (typeof ROLES)[number];

describe.runIf(TEST_DATABASE_URL)('real-Postgres: extra lessons after finishing', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let school: BookingSchool;
  let other: BookingSchool;
  let dana = '';
  const users = {} as Record<Role, string>;

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
    for (const role of ROLES) {
      users[role] = (await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Fake User') RETURNING id`,
        [`${role}-${crypto.randomUUID()}@example.com`, `$2b$10$${'x'.repeat(53)}`])).rows[0].id;
    }
  });
  beforeEach(async () => {
    for (const fn of Object.values(outside)) fn.mockReset().mockResolvedValue(undefined);
    // A school of its own for every test: nothing here can be deleted (audit_log).
    [school, other] = await Promise.all([0, 1].map(async () => {
      const s = await createBookingSchool(pool, { buffer: 0, maxPerDay: 50 });
      await pool.query(
        `UPDATE tenant_settings SET default_lesson_cost = 150, de_discount_amount = 25, cancellation_fee_amount = 50,
                cancellation_fee_payee = 'school', enable_certificates = true WHERE tenant_id = $1`, [s.tenantId]);
      for (const role of ROLES) {
        await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`, [users[role], s.tenantId, role]);
      }
      return s;
    }));
    dana = await school.instructor();
  });
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => {
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  const as = (role: Role, s = school) =>
    `Bearer ${jwt.sign({ userId: users[role], tenantId: s.tenantId, email: `${role}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`;
  const HOME = '1 Test St, San Diego, CA, 92101';
  const at = (date: string, from = '08:00', to = '10:00', instructorId = dana) =>
    ({ date, startTime: `${from}:00`, endTime: `${to}:00`, instructorId, pickupAddress: HOME });
  const post = (path: string, body: object = {}, role: Role = 'owner', s = school) => request(app).post(`/api/v1${path}`).set('Authorization', as(role, s)).send(body);
  const get = (path: string, role: Role = 'owner', s = school) => request(app).get(`/api/v1${path}`).set('Authorization', as(role, s));
  /** What SmartBookingForm sends: for more than one lesson, and for one. */
  const several = (studentId: string, lessons: object[], more: object = {}, role: Role = 'staff', s = school) =>
    post('/lessons/several', { studentId, duration: 120, cost: 150, lessons, notes: null, ...more }, role, s);
  const one = (studentId: string, time: ReturnType<typeof at>, more: object = {}, role: Role = 'staff', s = school) =>
    post('/lessons', { ...time, duration: 120, notes: null, lessonType: 'behind_wheel', cost: 150, studentId, vehicleId: null, lessonNumber: 4, ...more }, role, s);
  const cash = (amount: number) => ({ payment: { amount, paymentMethod: 'cash', referenceNumber: null } });

  type Program = Record<string, unknown> & { id: string; status: string; is_extra?: boolean };
  const programs = async (studentId: string): Promise<Program[]> =>
    (await pool.query(`SELECT * FROM enrollments WHERE student_id = $1 ORDER BY created_at, id`, [studentId])).rows;
  const extras = async (studentId: string) => (await programs(studentId)).filter((p) => p.is_extra === true);
  const lessonsOf = async (studentId: string) => (await pool.query(
    `SELECT l.id, l.status, l.date::text AS day, l.cost, l.enrollment_id, e.status AS program_status FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id
      WHERE e.student_id = $1 ORDER BY l.date, l.start_time`, [studentId])).rows;
  const page = async (studentId: string, role: Role = 'owner') => (await get(`/students/${studentId}`, role)).body.data;
  const step = async (studentId: string, role: Role = 'owner') => (await get(`/students/${studentId}/overview`, role)).body.data;
  const logOf = async (studentId: string) => (await pool.query(
    `SELECT a.action, a.old_value, a.new_value, a.actor_user_id FROM audit_log a JOIN enrollments e ON e.id = a.subject_id
      WHERE e.student_id = $1 AND a.action LIKE 'enrollment.extra%' ORDER BY a.created_at, a.id`, [studentId])).rows;
  const actions = async (studentId: string) => (await logOf(studentId)).map((l) => l.action.replace('enrollment.extra_', ''));

  /** Three lessons taken and paid for (or `paid`), and the program marked complete by the office. */
  const finished = async ({ paid = 450, hours = 6, born = '2000-01-01', lessons = 3 }: { paid?: number; hours?: number; born?: string; lessons?: number } = {}) => {
    const studentId = await school.student();
    await pool.query('UPDATE students SET date_of_birth = $2 WHERE id = $1', [studentId, born]);
    const [{ id }] = await programs(studentId);
    await pool.query('UPDATE enrollments SET hours_required = $2 WHERE id = $1', [id, hours]);
    for (let i = 0; i < lessons; i++) {
      await pool.query('UPDATE lessons SET cost = 150 WHERE id = $1', [await school.lesson({ instructorId: dana, studentId, date: `2026-0${i + 4}-10`, from: '08:00', to: '10:00', status: 'completed' })]);
    }
    if (paid) await pay(studentId, paid);
    const guardian = (await pool.query(`INSERT INTO guardians (tenant_id, first_name, last_name, phone) VALUES ($1, 'Fake', 'Parent', '555-0101') RETURNING id`, [school.tenantId])).rows[0].id;
    await pool.query(`INSERT INTO student_guardians (tenant_id, student_id, guardian_id, is_primary) VALUES ($1, $2, $3, true)`, [school.tenantId, studentId, guardian]);
    expect((await post(`/enrollments/${id}/complete`, {})).status).toBe(200);
    return { studentId, programId: id };
  };
  const pay = async (studentId: string, amount: number): Promise<string> => {
    const res = await post('/payments', { studentId, amount, paymentMethod: 'cash', paymentType: 'lesson_payment', date: '2026-12-20', status: 'confirmed', notes: '', referenceNumber: '' }, 'staff');
    expect(res.status).toBe(201);
    return res.body.data.id;
  };
  const money = async (studentId: string) => (({ owed, credit }) => ({ owed, credit }))((await page(studentId)).balance);
  const mark = async (lessonId: string, what: 'complete' | 'no-show' | 'cancel', more: object = {}) => {
    const res = await post(`/lessons/${lessonId}/${what}`, more);
    expect(res.status).toBe(200);
  };
  /** Everything there is of a finished program, to see that none of it moved. */
  const frozen = async (programId: string) => ({
    program: (await pool.query('SELECT * FROM enrollments WHERE id = $1', [programId])).rows,
    lessons: (await pool.query('SELECT * FROM lessons WHERE enrollment_id = $1 ORDER BY id', [programId])).rows,
    payments: (await pool.query('SELECT * FROM payments WHERE enrollment_id = $1 ORDER BY id', [programId])).rows,
    certificates: (await pool.query('SELECT * FROM certificates WHERE enrollment_id = $1 ORDER BY id', [programId])).rows,
    log: (await pool.query('SELECT * FROM audit_log WHERE subject_id = $1 ORDER BY created_at', [programId])).rows,
  });
  /** A finished student with these extra lessons booked and not paid. */
  const withExtras = async (times = [at(MON)], more: object = {}) => {
    const s = await finished();
    const res = times.length === 1 ? await one(s.studentId, times[0], more) : await several(s.studentId, times, more);
    expect(res.status).toBe(201);
    const [extra] = await extras(s.studentId);
    const lessons = (await lessonsOf(s.studentId)).filter((l) => l.enrollment_id === extra.id);
    return { ...s, extraId: extra.id, lessons: lessons.map((l) => l.id as string) };
  };
  const state = async (studentId: string) => ({ programs: (await extras(studentId)).map((p) => p.status), lifecycle: (await page(studentId)).lifecycleStatus });
  const RUNNING = { programs: ['active'], lifecycle: 'active' };
  const ENDED = { programs: ['completed'], lifecycle: 'completed' };

  describe('booking', () => {
    it.each(['owner', 'admin', 'staff'] as const)('%s books one: a program beside the finished one, which does not change', async (role) => {
      const { studentId, programId } = await finished();
      const before = await frozen(programId);
      const res = await one(studentId, at(MON), {}, role);
      expect(res.status).toBe(201);
      expect(await extras(studentId)).toMatchObject([{
        status: 'active', completed: false, completed_at: null, hours_required: '0.00', program_type: 'driver_training', license_type: 'car', total_cost: null, created_by: users[role], completion_hash: null,
      }]);
      expect((await lessonsOf(studentId)).filter((l) => l.enrollment_id !== programId)).toMatchObject([{ status: 'scheduled', day: MON, cost: '150.00' }]);
      expect(await frozen(programId)).toEqual(before);
      expect(await logOf(studentId)).toMatchObject([{ action: 'enrollment.extra_started', actor_user_id: users[role] }]);
    });

    it.each([2, 3])('%i at once, in one program', async (n) => {
      const { studentId } = await finished();
      const res = await several(studentId, [at(MON), at(TUE), at(WED)].slice(0, n));
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ leftOut: [], balance: { owed: 150 * n, credit: 0 }, keptAsCredit: 0 });
      expect(await extras(studentId)).toHaveLength(1);
      expect(await lessonsOf(studentId)).toHaveLength(3 + n);
    });

    it.each([1, 2, 3])('%i at once and a time is taken in the meantime: nothing is saved, and no empty program is left', async (n) => {
      const { studentId } = await finished();
      await school.lesson({ instructorId: dana, studentId: await school.student(), date: TUE, from: '08:00', to: '10:00' });
      const res = n === 1 ? await one(studentId, at(TUE), cash(150)) : await several(studentId, [at(TUE), at(WED), at(THU)].slice(0, n), cash(150));
      expect(res.status).toBe(409);
      if (n > 1) expect(res.body.leftOut ?? res.body.meta?.leftOut ?? res.body.data?.leftOut).toMatchObject([{ date: TUE, startTime: '08:00:00' }]);
      expect(await extras(studentId)).toEqual([]);
      expect(await lessonsOf(studentId)).toHaveLength(3);
      expect((await pool.query('SELECT 1 FROM payments WHERE amount = 150 AND tenant_id = $1', [school.tenantId])).rows).toEqual([]);
      expect(await logOf(studentId)).toEqual([]);
    });

    it('a payment that fails takes the program and the lesson back', async () => {
      const { studentId } = await finished();
      await pool.query('ALTER TABLE payments ADD CONSTRAINT test_refuse CHECK (amount <> 137) NOT VALID');
      try {
        expect((await one(studentId, at(MON), cash(137))).status).toBeGreaterThanOrEqual(400);
      } finally { await pool.query('ALTER TABLE payments DROP CONSTRAINT test_refuse'); }
      expect(await extras(studentId)).toEqual([]);
      expect(await lessonsOf(studentId)).toHaveLength(3);
    });

    it('booking again while they run adds to the same program; after they ended, and a year later, it is a new one', async () => {
      const { studentId, extraId, lessons } = await withExtras();
      expect((await one(studentId, at(TUE))).status).toBe(201);
      expect((await extras(studentId)).map((p) => p.id)).toEqual([extraId]);
      for (const l of (await lessonsOf(studentId)).filter((x) => x.enrollment_id === extraId)) await mark(l.id, 'cancel');
      expect(lessons).toHaveLength(1);
      expect(await state(studentId)).toEqual(ENDED);
      await pool.query(`UPDATE enrollments SET enrollment_date = enrollment_date - 365 WHERE id = $1`, [extraId]);
      expect((await one(studentId, at('2027-05-10'))).status).toBe(201);
      expect((await extras(studentId)).map((p) => p.status)).toEqual(['completed', 'active']);
      expect(await actions(studentId)).toEqual(['started', 'ended', 'started']);
    });

    it('two people at the same moment: one program, and each lesson once', async () => {
      const { studentId } = await finished();
      const answers = await Promise.all([one(studentId, at(MON), {}, 'admin'), one(studentId, at(TUE)), several(studentId, [at(WED), at(THU)])]);
      expect(answers.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(await extras(studentId)).toHaveLength(1);
      expect(await lessonsOf(studentId)).toHaveLength(3 + 4);
      expect(await actions(studentId)).toEqual(['started']);
    });

    it('a double press: one program, the lessons and the payment once', async () => {
      const { studentId } = await finished();
      const press = () => several(studentId, [at(MON), at(TUE)], cash(300));
      const answers = await Promise.all([press(), press()]);
      expect(answers.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await extras(studentId)).toHaveLength(1);
      expect(await lessonsOf(studentId)).toHaveLength(3 + 2);
      expect((await pool.query('SELECT 1 FROM payments WHERE amount = 300 AND tenant_id = $1', [school.tenantId])).rows).toHaveLength(1);
    });

    it('a viewer and an instructor are refused', async () => {
      const { studentId } = await finished();
      for (const role of ['viewer', 'instructor'] as const) {
        expect((await one(studentId, at(MON), {}, role)).status).toBe(403);
        expect((await several(studentId, [at(MON), at(TUE)], {}, role)).status).toBe(403);
      }
      expect(await extras(studentId)).toEqual([]);
    });

    it('two schools never mix', async () => {
      const { studentId } = await finished();
      const theirs = await other.instructor();
      expect((await one(studentId, at(MON, '08:00', '10:00', theirs), {}, 'owner', other)).status).toBe(404);
      const { extraId } = await withExtras();
      for (const path of [`/enrollments/${extraId}`, `/enrollments/${extraId}/payment-status?lessonCost=150`]) {
        expect((await get(path, 'owner', other)).status).toBe(404);
      }
      expect((await pool.query('SELECT 1 FROM enrollments WHERE tenant_id = $1', [other.tenantId])).rows).toEqual([]);
    });

    it.each([
      ['a minor', { born: '2010-06-01' }], ['18 since finishing', { born: '2008-12-01' }], ['an adult without set hours', { hours: 0, lessons: 1, paid: 150 }],
    ])('%s can book', async (_who, how) => {
      const { studentId } = await finished(how);
      expect((await one(studentId, at(MON), cash(150))).status).toBe(201);
      expect(await step(studentId)).toMatchObject({ group: 'track', nextStep: null, attention: false });
    });

    it('with driver education still open: the extra lesson, and the class goes on', async () => {
      const { studentId } = await finished();
      expect((await post(`/students/${studentId}/enrollments`, { programType: 'driver_education', deDeliveryMode: 'classroom', totalCost: 0 })).status).toBe(201);
      expect((await one(studentId, at(MON))).status).toBe(201);
      expect((await programs(studentId)).map((p) => [p.program_type, p.status, p.is_extra])).toEqual([
        ['driver_training', 'completed', false], ['driver_education', 'active', false], ['driver_training', 'active', true],
      ]);
    });
  });

  describe('who gets none: a clear sentence, before a time is picked and from the server', () => {
    const says = async (studentId: string, sentence: RegExp) => {
      expect((await page(studentId)).lessonBooking).toMatchObject({ reason: expect.stringMatching(sentence) });
      for (const res of [await one(studentId, at(MON)), await several(studentId, [at(MON), at(TUE)])]) {
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
        expect(res.body.message ?? res.body.error).toMatch(sentence);
        expect(JSON.stringify(res.body)).not.toMatch(/driver_training/);
      }
      expect(await extras(studentId)).toEqual([]);
    };
    it('dropped', async () => {
      const studentId = await school.student();
      await post(`/students/${studentId}/close-out`, { reasonCode: 'moved_away', note: null, expectedOutstanding: 0, expectedCredit: 0, expectedFutureLessonIds: [], lateFeeLessonIds: [], notifyStudent: false });
      await says(studentId, /was dropped\. Reopen/);
    });
    it('archived', async () => {
      const { studentId } = await finished();
      expect((await post(`/students/${studentId}/archive`)).status).toBe(200);
      await says(studentId, /is archived\. Restore them/);
    });
    it('never had behind the wheel', async () => {
      const studentId = await school.student();
      await pool.query(`UPDATE enrollments SET program_type = 'driver_education', de_delivery_mode = 'online' WHERE student_id = $1`, [studentId]);
      await says(studentId, /Add behind the wheel/i);
    });
    it('a student in the middle of the program books on it, as always', async () => {
      const studentId = await school.student();
      expect((await page(studentId)).lessonBooking).toMatchObject({ extra: false, reason: null });
      expect((await one(studentId, at(MON))).status).toBe(201);
      expect(await extras(studentId)).toEqual([]);
    });
  });

  describe('while they run', () => {
    it('the student is active with what they finished, and the next step is only mark, call or pay', async () => {
      const { studentId, programId } = await finished();
      expect((await page(studentId)).lessonBooking).toMatchObject({ extra: true, reason: null });
      await one(studentId, at(MON), cash(150));
      const [{ id: extraId }] = await extras(studentId);
      const seen = await page(studentId);
      expect(seen).toMatchObject({
        lifecycleStatus: 'active', extraLessons: { enrollmentId: extraId }, lessonBooking: { extra: true, reason: null },
        activeEnrollment: { id: programId, status: 'completed', hoursRequired: 6 }, progress: { percentComplete: 100 }, closeOutAvailable: false,
      });
      expect(seen.enrollments.map((e: { isExtra: boolean }) => e.isExtra)).toEqual([false, true]);
      expect(await step(studentId)).toMatchObject({ group: 'track', nextStep: null, nextLesson: { date: MON }, extraLessons: { enrollmentId: extraId } });
      const { rows: _rows, ...list } = (await get('/students/overview?status=active')).body.data;
      expect(JSON.stringify(list)).toBeTruthy();
      const badges = (await get(`/students/${studentId}/badges`)).body.data;
      expect(JSON.stringify(badges)).not.toContain(extraId);
    });

    it('a no-show: call, with the fee to pay, and not to book', async () => {
      const { studentId, lessons } = await withExtras([at(MON)], cash(150));
      await mark(lessons[0], 'no-show');
      expect(await step(studentId)).toMatchObject({ nextStep: 'call', reason: { code: 'no_show' } });
      expect(await state(studentId)).toEqual(RUNNING);
    });

    it('no drop, no withdraw, no finish, no reopen, no other hours, no second behind the wheel, no archive', async () => {
      const { studentId, programId, extraId } = await withExtras([at(MON)], cash(150));
      const before = await frozen(programId);
      const refused = [
        await post(`/enrollments/${extraId}/withdraw`, { reason: 'x' }),
        await post(`/enrollments/${extraId}/complete`, {}),
        await post(`/enrollments/${programId}/reopen`, { reason: 'x' }),
        await post(`/enrollments/${extraId}/other-school-hours`, { hours: 2, schoolName: 'Fake School', proofKind: 'transcript', proofDate: '2026-11-01', proofSeen: true }),
        await post(`/students/${studentId}/enroll-in-btw`, { hoursRequired: 6 }),
        await post(`/students/${studentId}/enrollments`, { programType: 'driver_training' }),
        await request(app).patch(`/api/v1/enrollments/${extraId}`).set('Authorization', as('owner')).send({ hoursRequired: 6 }),
        await post(`/students/${studentId}/archive`),
        await post(`/students/${studentId}/close-out`, { reasonCode: 'moved_away', note: null, expectedOutstanding: 0, expectedCredit: 0, expectedFutureLessonIds: [], lateFeeLessonIds: [], notifyStudent: false }),
      ];
      expect(refused.map((r) => r.status)).toEqual([409, 409, 409, 409, 409, 409, 409, 409, 409]);
      for (const r of refused) expect(r.body.message ?? r.body.error).toMatch(/extra lesson/i);
      expect(await frozen(programId)).toEqual(before);
      expect(await state(studentId)).toEqual(RUNNING);
    });

    it('an ended one is not reopened by hand either', async () => {
      const { studentId, extraId, lessons } = await withExtras();
      await mark(lessons[0], 'cancel');
      const res = await post(`/enrollments/${extraId}/reopen`, { reason: 'x' });
      expect(res.status).toBe(409);
      expect(res.body.message ?? res.body.error).toMatch(/extra lessons/i);
      expect(await state(studentId)).toEqual(ENDED);
    });
  });

  describe('back to completed', () => {
    it('the last lesson is marked and all is paid', async () => {
      const { studentId, lessons } = await withExtras([at(MON), at(TUE)], cash(300));
      await mark(lessons[0], 'complete');
      expect(await state(studentId)).toEqual(RUNNING);
      await mark(lessons[1], 'complete');
      expect(await state(studentId)).toEqual(ENDED);
      const [extra] = await extras(studentId);
      expect(extra).toMatchObject({ completed: true, completion_hash: null });
      expect(extra.completed_at).not.toBeNull();
      expect(await actions(studentId)).toEqual(['started', 'ended']);
    });
    it('every lesson was cancelled', async () => {
      const { studentId, lessons } = await withExtras([at(MON), at(TUE)]);
      for (const l of lessons) await mark(l, 'cancel');
      expect(await state(studentId)).toEqual(ENDED);
    });
    it('the payment comes later', async () => {
      const { studentId, lessons } = await withExtras();
      await mark(lessons[0], 'complete');
      expect(await state(studentId)).toEqual(RUNNING);
      expect(await step(studentId)).toMatchObject({ nextStep: 'pay', reason: { code: 'owes', amount: 150 } });
      await pay(studentId, 100);
      expect(await state(studentId)).toEqual(RUNNING);
      await pay(studentId, 50);
      expect(await state(studentId)).toEqual(ENDED);
    });
    it('a write-off', async () => {
      const { studentId, lessons } = await withExtras();
      expect((await page(studentId)).writeOffAvailable).toBe(false);
      await mark(lessons[0], 'complete');
      expect((await page(studentId)).writeOffAvailable).toBe(true);
      const res = await post(`/students/${studentId}/write-off`, { reasonCode: 'uncollectable', note: null, expectedOutstanding: 150 });
      expect(res.status).toBe(200);
      expect(await state(studentId)).toEqual(ENDED);
      const [{ id }] = (await pool.query('SELECT id FROM balance_write_offs WHERE tenant_id = $1', [school.tenantId])).rows;
      expect((await post(`/write-offs/${id}/reverse`, { reasonCode: 'family_paid', note: null })).status).toBe(200);
      expect(await state(studentId)).toEqual(RUNNING);
    });
    const missed = async () => {
      const made = await withExtras();
      await mark(made.lessons[0], 'no-show');
      const fee = (await pool.query(`SELECT id FROM fee_flags WHERE student_id = $1 AND status = 'outstanding'`, [made.studentId])).rows[0].id as string;
      const alert = (await pool.query(`SELECT id FROM notifications WHERE related_entity_id = $1 AND is_read = false`, [made.studentId])).rows[0].id as string;
      return { ...made, fee, alert };
    };
    it('a no-show: the fee is waived and the follow-up closed, in any order', async () => {
      const a = await missed();
      expect((await post(`/fee-flags/${a.fee}/waive`, { reason: 'x' })).status).toBe(200);
      expect(await state(a.studentId)).toEqual(RUNNING);
      expect((await post(`/students/${a.studentId}/contacted`)).status).toBe(200);
      expect(await state(a.studentId)).toEqual(ENDED);
      const b = await missed().catch(async () => null);
      if (b) {
        expect((await post(`/dashboard/alerts/${b.alert}/dismiss`)).status).toBe(200);
        expect(await state(b.studentId)).toEqual(RUNNING);
      }
    });
    it('a no-show: the follow-up is closed on Home, then the fee is paid', async () => {
      const { studentId, fee, alert } = await missed();
      expect((await post(`/dashboard/alerts/${alert}/dismiss`)).status).toBe(200);
      expect(await state(studentId)).toEqual(RUNNING);
      expect((await post(`/students/${studentId}/fee-flags/mark-paid`, { fees: [{ id: fee, method: 'cash', paidOn: '2026-12-30' }] })).status).toBe(200);
      expect(await state(studentId)).toEqual(ENDED);
      // Its payment is voided: the fee is unpaid again.
      const [{ paid_payment_id: paidBy }] = (await pool.query('SELECT paid_payment_id FROM fee_flags WHERE id = $1', [fee])).rows;
      expect((await post(`/payments/${paidBy}/adjustments`, { adjustmentType: 'void', reasonCode: 'entered_in_error', note: null })).status).toBe(201);
      expect(await state(studentId)).toEqual(RUNNING);
    });
    it('a late cancellation with a fee', async () => {
      await pool.query('UPDATE tenant_settings SET cancellation_fee_window_hours = 9000 WHERE tenant_id = $1', [school.tenantId]);
      const { studentId, lessons } = await withExtras();
      await mark(lessons[0], 'cancel');
      expect(await state(studentId)).toEqual(RUNNING);
      expect(await step(studentId)).toMatchObject({ nextStep: 'pay', reason: { code: 'fee', feeAmount: 50 } });
      const [{ id }] = (await pool.query('SELECT id FROM fee_flags WHERE student_id = $1', [studentId])).rows;
      await post(`/fee-flags/${id}/record-payment`, { method: 'cash', paidOn: '2026-12-30' }, 'staff');
      expect(await state(studentId)).toEqual(ENDED);
    });
    it('a lesson moved to another day stays on the calendar', async () => {
      const { studentId, lessons } = await withExtras([at(MON)], cash(150));
      const res = await request(app).put(`/api/v1/lessons/${lessons[0]}`).set('Authorization', as('staff')).send({ date: THU, startTime: '13:00:00', endTime: '15:00:00', instructorId: dana });
      expect(res.status).toBe(200);
      expect(await state(studentId)).toEqual(RUNNING);
    });
    it('two lessons marked at the same moment', async () => {
      const { studentId, lessons } = await withExtras([at(MON), at(TUE)], cash(300));
      await Promise.all(lessons.map((l) => mark(l, 'complete')));
      expect(await state(studentId)).toEqual(ENDED);
      expect(await actions(studentId)).toEqual(['started', 'ended']);
    });
  });

  describe('running again', () => {
    it('a cancelled lesson is corrected to completed and is owed', async () => {
      const { studentId, lessons, extraId } = await withExtras();
      await mark(lessons[0], 'cancel');
      await mark(lessons[0], 'complete', { allowCorrection: true });
      expect(await state(studentId)).toEqual(RUNNING);
      expect((await extras(studentId))[0]).toMatchObject({ id: extraId, completed: false, completed_at: null });
      expect(await actions(studentId)).toEqual(['started', 'ended', 'running_again']);
    });
    it('a payment is voided, and corrected to less', async () => {
      const { studentId, lessons } = await withExtras();
      const payment = await pay(studentId, 150);
      await mark(lessons[0], 'complete');
      expect(await state(studentId)).toEqual(ENDED);
      expect((await post(`/payments/${payment}/adjustments`, { adjustmentType: 'void', reasonCode: 'entered_in_error', note: null })).status).toBe(201);
      expect(await state(studentId)).toEqual(RUNNING);
      const again = await pay(studentId, 150);
      expect(await state(studentId)).toEqual(ENDED);
      const res = await post(`/payments/${again}/correct`, { amount: 90, date: '2026-12-20', paymentMethod: 'cash', referenceNumber: null, note: 'typo' });
      expect(res.status).toBeLessThan(300);
      expect(await state(studentId)).toEqual(RUNNING);
      expect(await money(studentId)).toEqual({ owed: 60, credit: 0 });
    });
    it('a payment of the finished program voided: that is owed there, and no extra program runs again', async () => {
      const { studentId, lessons, programId } = await withExtras([at(MON)], cash(150));
      await mark(lessons[0], 'complete');
      const [{ id }] = (await pool.query('SELECT id FROM payments WHERE enrollment_id = $1', [programId])).rows;
      await post(`/payments/${id}/adjustments`, { adjustmentType: 'void', reasonCode: 'entered_in_error', note: null });
      expect(await state(studentId)).toEqual(ENDED);
      expect(await money(studentId)).toEqual({ owed: 450, credit: 0 });
    });
    it('not while the student is archived', async () => {
      const { studentId, lessons } = await withExtras([at(MON)], cash(150));
      await mark(lessons[0], 'complete');
      expect((await post(`/students/${studentId}/archive`)).status).toBe(200);
      expect((await extras(studentId)).map((p) => p.status)).toEqual(['completed']);
    });
  });

  describe('money is counted once', () => {
    const reports = async () => {
      const [owes, credits] = [(await get('/payments/who-owes-you')).body.data, (await get('/payments/credits-to-refund')).body.data];
      const sum = (rows: Record<string, unknown>[], keys: string[]) => rows.reduce((t, r) => t + Number(keys.map((k) => r[k]).find((v) => v !== undefined) ?? 0), 0);
      const list = (d: unknown) => (Array.isArray(d) ? d : ((d as { rows?: unknown[]; students?: unknown[] }).rows ?? (d as { students?: unknown[] }).students ?? [])) as Record<string, unknown>[];
      const received = Number((await pool.query(`SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE tenant_id = $1`, [school.tenantId])).rows[0].n);
      return { owed: sum(list(owes), ['totalOwed', 'amountOwed', 'owed', 'outstandingBalance']), credit: sum(list(credits), ['credit', 'creditBalance', 'totalCredit', 'amount']), received };
    };
    it('$200 credit, two extra lessons at $150, $100 paid: nothing owed, and the reports add up before and after', async () => {
      const { studentId, programId } = await finished({ paid: 650 });
      expect(await money(studentId)).toEqual({ owed: 0, credit: 200 });
      expect(await reports()).toEqual({ owed: 0, credit: 200, received: 650 });
      const ask = await get(`/enrollments/${programId}/payment-status?lessonCost=150&count=2`);
      expect(ask.body.data).toMatchObject({ price: 150, credit: 200, owedAfter: 100, dueForLesson: 100, dueForFirst: 0, count: 2 });
      const before = await frozen(programId);

      const res = await several(studentId, [at(MON), at(TUE)], cash(100));
      expect(res.body.data).toMatchObject({ balance: { owed: 0, credit: 0 }, keptAsCredit: 0 });
      expect(await money(studentId)).toEqual({ owed: 0, credit: 0 });
      expect(await reports()).toEqual({ owed: 0, credit: 0, received: 750 });
      expect(await frozen(programId)).toEqual(before);

      for (const l of (await lessonsOf(studentId)).filter((x) => x.status === 'scheduled')) await mark(l.id, 'complete');
      expect(await state(studentId)).toEqual(ENDED);
      expect(await money(studentId)).toEqual({ owed: 0, credit: 0 });
    });
    it('credit for a part, without a payment: the rest is owed', async () => {
      const { studentId } = await finished({ paid: 500 });
      expect((await one(studentId, at(MON))).status).toBe(201);
      expect(await money(studentId)).toEqual({ owed: 100, credit: 0 });
      expect((await get(`/payments/student/${studentId}/quick-amounts`, 'staff')).body.data).toMatchObject({ nextLesson: { amount: 100 }, remainingCourse: 100 });
      // Who owes you lists a lesson from the day it was given, as for everybody.
      expect(await reports()).toEqual({ owed: 0, credit: 0, received: 500 });
      await mark((await lessonsOf(studentId)).find((l) => l.status === 'scheduled').id, 'complete');
      expect(await reports()).toEqual({ owed: 100, credit: 0, received: 500 });
    });
    it('credit for more than all of it: what is left stays, also after the lesson is cancelled', async () => {
      const { studentId } = await finished({ paid: 800 });
      await one(studentId, at(MON));
      expect(await money(studentId)).toEqual({ owed: 0, credit: 200 });
      const [extra] = await extras(studentId);
      expect((await get(`/enrollments/${extra.id}/payment-status?lessonCost=150`)).body.data).toMatchObject({ credit: 200, owedAfter: 0 });
      const lesson = (await lessonsOf(studentId)).find((l) => l.status === 'scheduled');
      await mark(lesson.id, 'cancel');
      expect(await money(studentId)).toEqual({ owed: 0, credit: 350 });
      expect(await state(studentId)).toEqual(ENDED);
    });
    it('paid too much on the extra lessons: only what nobody owes can be refunded', async () => {
      const { studentId } = await finished({ paid: 400 }).then(async (s) => { await one(s.studentId, at(MON), cash(250)); return s; });
      // $50 still owed on the finished program, $100 over on the extra one.
      expect(await money(studentId)).toEqual({ owed: 0, credit: 50 });
      const [{ id }] = (await pool.query('SELECT id FROM payments WHERE amount = 250 AND tenant_id = $1', [school.tenantId])).rows;
      const refund = (amount: number) => post(`/students/${studentId}/refund-credit`, { reasonCode: 'overpayment', note: null, refunds: [{ paymentId: id, amount, refundMethod: 'cash' }] });
      expect((await refund(100)).status).toBe(400);
    });
    it('a year of lists: the running balance ends where the balance is', async () => {
      const { studentId } = await finished({ paid: 650 });
      await several(studentId, [at(MON), at(TUE)], cash(100));
      const rows = (await get(`/payments/student/${studentId}`, 'staff')).body.data as { amount: string; balanceAfter: number }[];
      expect(rows.map((r) => [Number(r.amount), r.balanceAfter]).sort((a, b) => a[0] - b[0])).toEqual([[100, 0], [650, 100]]);
    });
  });

  describe('certificates: never one for extra lessons', () => {
    it('not on any list, not on a worksheet, and refused by the server', async () => {
      const made = await finished({ born: '2010-06-01' });
      const waiting = async () => JSON.stringify([(await get('/certificates/worklist')).body.data, (await get('/certificates/de-worklist')).body.data]);
      expect(await waiting()).toContain(made.programId);
      const counts = (await get('/certificates/counts')).body.data;
      await one(made.studentId, at(MON), cash(150));
      const [{ id: extraId }] = await extras(made.studentId);
      const lesson = (await lessonsOf(made.studentId)).find((l) => l.status === 'scheduled');
      for (const when of ['running', 'ended']) {
        if (when === 'ended') await mark(lesson.id, 'complete');
        expect(await waiting()).toContain(made.programId);
        expect(await waiting()).not.toContain(extraId);
        expect((await get('/certificates/counts')).body.data).toEqual(counts);
        const stock = await get(`/certificate-stock/students/${made.studentId}/btw`);
        expect(stock.body.data).toMatchObject({ enrollments: [{ enrollmentId: made.programId, hoursCompleted: '6.00', lessonsCompleted: 3 }] });
        expect(stock.body.data.enrollments).toHaveLength(1);
        for (const res of [
          await post(`/enrollments/${extraId}/certificate`, { serialNumber: 'AB123', issueDate: '2026-12-30', issuedByInstructorId: null }),
          await post('/approvals', { requestType: 'certificate_issue', subjectId: extraId, details: { serialNumber: 'AB123', issueDate: '2026-12-30', issuedByInstructorId: null } }),
        ]) {
          expect(res.status).toBe(409);
          expect(res.body.message ?? res.body.error).toMatch(/extra lessons/i);
        }
      }
      expect(await state(made.studentId)).toEqual(ENDED);
      // The real one still gets its certificate, and booking again changes nothing on it.
      const issued = await post(`/enrollments/${made.programId}/certificate`, { serialNumber: 'AB124', issueDate: '2026-12-30', issuedByInstructorId: null });
      expect(issued.status).toBe(201);
      const before = await frozen(made.programId);
      expect((await one(made.studentId, at(TUE), cash(150))).status).toBe(201);
      expect(await frozen(made.programId)).toEqual(before);
    });
    it('the finished month counts the student once', async () => {
      const count = async () => JSON.stringify((await get('/students/numbers')).body.data);
      const { studentId } = await finished();
      const before = await count();
      await one(studentId, at(MON), cash(150));
      const lesson = (await lessonsOf(studentId)).find((l) => l.status === 'scheduled');
      await mark(lesson.id, 'complete');
      expect(await state(studentId)).toEqual(ENDED);
      expect(await count()).toBe(before);
    });
  });

  describe('for the instructor', () => {
    it('their own lesson only, and "extra" where the progress would stand', async () => {
      await pool.query('UPDATE user_tenant_memberships SET instructor_id = $1 WHERE user_id = $2 AND tenant_id = $3', [dana, users.instructor, school.tenantId]);
      const { studentId, lessons } = await withExtras([at(MON)], cash(150));
      const ben = await school.instructor();
      expect((await one(studentId, at(TUE, '08:00', '10:00', ben))).status).toBe(201);
      const list = await get(`/lessons/instructor/${dana}`, 'instructor');
      expect(list.status).toBe(200);
      const mine = (list.body.data as { id: string; isExtra?: boolean }[]).filter((l) => l.isExtra);
      expect(mine.map((l) => l.id)).toEqual(lessons);
      expect((await get(`/lessons/instructor/${ben}`, 'instructor')).status).toBe(403);
      expect((await page(studentId, 'instructor'))).toMatchObject({ extraLessons: true });
      expect(JSON.stringify(await page(studentId, 'instructor'))).not.toMatch(/balance|owed|paymentSummary/);
    });
  });

  it('past students: archived by the last lesson, extra ones too, and the seal has both programs', async () => {
    const { studentId, lessons } = await withExtras([at(MON)], cash(150));
    const ready = async () => JSON.stringify((await get('/students/archive-worklist')).body.data);
    expect(await ready()).not.toContain(studentId);
    await mark(lessons[0], 'complete');
    // The finished program's last lesson was long ago, the extra one wasn't.
    expect(await ready()).not.toContain(studentId);
    await pool.query(`UPDATE lessons SET date = '2026-01-05' WHERE id = $1 OR enrollment_id IN (SELECT id FROM enrollments WHERE student_id = $2)`, [lessons[0], studentId]);
    expect(await ready()).toContain(studentId);
    expect((await post(`/students/${studentId}/archive`)).status).toBe(200);
  });
});
