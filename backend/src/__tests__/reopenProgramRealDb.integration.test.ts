import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool, type PoolClient } from 'pg';
import request from 'supertest';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §11 "Reopening a program"
 * (fix/reopen-withdrawn-program), through the API with the bodies the screens
 * send. In a database of its own: a drop and an audit line can't be deleted.
 * Fake data only.
 */
vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../services/googleCalendarSyncService', () => ({
  syncLessonToGoogle: vi.fn().mockResolvedValue(undefined),
  removeLessonEventFromInstructorCalendar: vi.fn().mockResolvedValue(undefined),
  queueStudentCalendarResync: vi.fn().mockResolvedValue(undefined),
}));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const ROUNDS = 15;
const REASON = 'The student came back, call 555-0142';
const ALREADY_ACTIVE = 'This program is already active.';
const SAME_KIND = 'This student already has an active program of this kind.';
const CHANGED = 'This program changed in the meantime. Look at it again.';

type Role = 'owner' | 'admin' | 'staff' | 'instructor' | 'viewer';
interface Seeded { studentId: string; enrollmentId: string }
// Rows and answers as they come.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

describe.runIf(TEST_DATABASE_URL)('real-Postgres: reopening a program', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let school: BookingSchool;
  let other: BookingSchool;
  let instructorId: string;
  const people = new Map<string, Record<Role, string>>();

  async function insert(table: string, values: Record<string, unknown>): Promise<string> {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  }

  async function makeSchool(): Promise<BookingSchool> {
    const made = await createBookingSchool(pool);
    const users = {} as Record<Role, string>;
    for (const role of ['owner', 'admin', 'staff', 'instructor', 'viewer'] as Role[]) {
      users[role] = await insert('users', { email: `${role}-${crypto.randomUUID()}@example.com`, password_hash: 'x'.repeat(60), full_name: `Fake ${role}` });
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`, [users[role], made.tenantId, role]);
    }
    people.set(made.tenantId, users);
    return made;
  }

  /** An adult, who needs no guardian, with one active program. */
  async function seed(program: Record<string, unknown> = {}): Promise<Seeded> {
    const studentId = await insert('students', { tenant_id: school.tenantId, full_name: 'Mia Fake', first_name: 'Mia', last_name: 'Fake', date_of_birth: '1990-03-15', phone: '555-0142' });
    return { studentId, enrollmentId: await addProgram(studentId, program) };
  }
  const addProgram = (studentId: string, program: Record<string, unknown> = {}) =>
    insert('enrollments', { tenant_id: school.tenantId, student_id: studentId, program_type: 'driver_training', hours_required: 6, status: 'active', track_override: 'hours', ...program });
  const ONLINE = { program_type: 'driver_education', hours_required: 30, total_cost: 150, de_delivery_mode: 'online', track_override: null };
  /** Driver education in class, all four days attended. */
  async function inClass(): Promise<Seeded> {
    const s = await seed({ ...ONLINE, de_delivery_mode: 'classroom' });
    const cohortId = await insert('de_cohorts', { tenant_id: school.tenantId, name: 'Heron class', teacher_instructor_id: instructorId, capacity: 10 });
    await insert('de_cohort_enrollments', { tenant_id: school.tenantId, cohort_id: cohortId, enrollment_id: s.enrollmentId });
    for (const day of [1, 2, 3, 4]) {
      const session = await insert('de_cohort_sessions', { tenant_id: school.tenantId, cohort_id: cohortId, curriculum_day: day, session_date: `2026-01-0${day + 4}` });
      await insert('de_attendance', { tenant_id: school.tenantId, enrollment_id: s.enrollmentId, session_id: session, present: true });
    }
    return s;
  }

  const call = (method: 'post' | 'get', url: string, body?: object, role: Role = 'owner', at = school) => {
    const req = request(app)[method](`/api/v1${url}`).set('Authorization',
      `Bearer ${jwt.sign({ userId: people.get(at.tenantId)![role], tenantId: at.tenantId, email: 'o@example.com', role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`);
    return body === undefined ? req : req.send(body);
  };
  const ok = (res: request.Response): Any => {
    expect(res.status, res.text).toBeLessThan(300);
    return res.body.data;
  };

  // ---- The bodies as frontend/src/api sends them --------------------------
  const reopen = (s: Seeded, role: Role = 'owner', body: object = { reason: REASON }, at = school) => call('post', `/enrollments/${s.enrollmentId}/reopen`, body, role, at);
  const withdraw = (s: Seeded) => call('post', `/enrollments/${s.enrollmentId}/withdraw`, { reason: 'Moved away' });
  const complete = (s: Seeded) => call('post', `/enrollments/${s.enrollmentId}/complete`, {});
  const archive = (s: Seeded) => call('post', `/students/${s.studentId}/archive`);
  const drop = async (s: Seeded) => {
    const seen = ok(await call('get', `/students/${s.studentId}/close-out`));
    return call('post', `/students/${s.studentId}/close-out`, {
      reasonCode: 'moved_away', note: null, expectedOutstanding: seen.totalOwed, expectedCredit: seen.totalCredit,
      expectedFutureLessonIds: seen.futureLessons.map((l: Any) => l.id), lateFeeLessonIds: [], notifyStudent: false,
    });
  };
  const book = (s: Seeded, date: string) => call('post', '/lessons', {
    date, startTime: '10:00', endTime: '12:00', duration: 120, instructorId, notes: null, pickupAddress: null,
    lessonType: 'behind_wheel', cost: 80, studentId: s.studentId, vehicleId: null, lessonNumber: null,
  });
  const newTraining = (s: Seeded) => call('post', `/students/${s.studentId}/enrollments`, { programType: 'driver_training' });
  const newOnline = (s: Seeded) => call('post', `/students/${s.studentId}/enrollments`, { programType: 'driver_education', deDeliveryMode: 'online', totalCost: 150 });

  // ---- What is stored -----------------------------------------------------
  const program = async (s: Seeded): Promise<Any> => (await pool.query('SELECT * FROM enrollments WHERE id = $1', [s.enrollmentId])).rows[0];
  const reopenedLines = async (s: Seeded): Promise<Any[]> =>
    (await pool.query(`SELECT * FROM audit_log WHERE subject_id = $1 AND action = 'enrollment.reopened' ORDER BY created_at`, [s.enrollmentId])).rows;
  const activeOfKind = async (s: Seeded, kind: string): Promise<number> =>
    (await pool.query(`SELECT count(*)::int AS n FROM enrollments WHERE student_id = $1 AND program_type = $2 AND status = 'active'`, [s.studentId, kind])).rows[0].n;
  const tables = async (names: string[]) => JSON.stringify(await Promise.all(names.map(async (table) =>
    (await pool.query(`SELECT row_to_json(t)::text AS r FROM ${table} t WHERE tenant_id = $1 ORDER BY 1`, [school.tenantId])).rows)));
  /** What reopening must never touch. */
  const besides = () => tables(['lessons', 'payments', 'payment_adjustments', 'balance_write_offs', 'fee_flags', 'certificates', 'de_attendance', 'other_school_hours', 'student_close_outs', 'students', 'notification_queue']);
  const everything = async () => (await besides()) + (await tables(['enrollments', 'audit_log']));
  async function refusedAndUntouched(act: () => PromiseLike<request.Response>, status: number, message?: string) {
    const before = await everything();
    const res = await act();
    expect(res.status, res.text).toBe(status);
    if (message) expect(res.body.error).toBe(message);
    expect(await everything()).toBe(before);
  }
  const student = async (s: Seeded) => ok(await call('get', `/students/${s.studentId}`));

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
    [school, other] = [await makeSchool(), await makeSchool()];
    instructorId = await school.instructor();
    ok(await call('post', '/certificate-stock/batches', { formType: 'DL_400B', firstSerial: 'RW0000001', lastSerial: 'RW0000100', receivedOn: '2026-11-03', issuedBeforeBdp: null }));
  });

  afterAll(async () => {
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  /** One lesson driven, one paid, one still to come; dropped or withdrawn, and what is owed then written off. */
  async function left(leave: (s: Seeded) => PromiseLike<request.Response>, date: string): Promise<Seeded> {
    const s = await seed();
    await insert('lessons', {
      tenant_id: school.tenantId, instructor_id: instructorId, date: '2026-11-02', start_time: '10:00', end_time: '12:00', duration: 120,
      lesson_type: 'behind_wheel', cost: 80, enrollment_id: s.enrollmentId, status: 'completed',
    });
    ok(await call('post', '/payments', { studentId: s.studentId, amount: 30, paymentMethod: 'cash', paymentType: 'lesson_payment', date: '2026-11-02', status: 'confirmed', notes: '', referenceNumber: '' }));
    const lesson = ok(await book(s, date));
    ok(await leave(s));
    if (leave === withdraw) ok(await call('post', `/lessons/${lesson.id}/cancel`, { allowCorrection: false, cancelReason: 'student_requested' }));
    const { balance } = await student(s);
    expect(balance.owed).toBe(50);
    ok(await call('post', `/students/${s.studentId}/write-off`, { reasonCode: 'uncollectable', note: null, expectedOutstanding: 50 }));
    return s;
  }

  describe('a withdrawn program', () => {
    it.each([
      ['Withdraw', withdraw, '2028-03-01', false],
      ['Drop student', drop, '2028-03-02', true],
    ] as const)('after %s: active, its history kept, one line in the logbook, nothing else changed', async (_how, leave, date, dropped) => {
      const s = await left(leave, date);
      const before = await program(s);
      expect(before).toMatchObject({ status: 'withdrawn' });
      expect(before.close_out_id !== null).toBe(dropped);
      const [around, owed] = [await besides(), (await student(s)).balance];

      const answer = ok(await reopen(s, 'admin'));
      expect(answer).toMatchObject({ id: s.enrollmentId, status: 'active', completed: false, certificateExists: false });

      const after = await program(s);
      const { reopened_at, updated_at, ...rest } = after;
      expect(rest).toEqual({
        ...Object.fromEntries(Object.entries(before).filter(([k]) => !['reopened_at', 'updated_at'].includes(k))),
        status: 'active', reopened_by: people.get(school.tenantId)!.admin, reopened_reason: REASON,
      });
      expect([reopened_at, updated_at, after.withdrawn_at].every(Boolean)).toBe(true);
      expect(await besides()).toBe(around);
      expect((await student(s)).balance).toEqual(owed);

      const lines = await reopenedLines(s);
      expect(lines).toMatchObject([{
        tenant_id: school.tenantId, actor_user_id: people.get(school.tenantId)!.admin, subject_type: 'enrollment',
        old_value: { status: 'withdrawn' }, new_value: { status: 'active' },
      }]);
      expect(Object.keys(lines[0].old_value)).toEqual(['status']);
      expect(JSON.stringify(lines)).not.toMatch(/555-0142|came back|Mia/);
    });

    it('is shown as active everywhere, and as dropped nowhere, also once it is completed', async () => {
      const s = await seed();
      ok(await drop(s));
      expect(await student(s)).toMatchObject({ lifecycleStatus: 'dropped', closeOut: { reasonCode: 'moved_away' } });
      ok(await reopen(s));

      expect(await student(s)).toMatchObject({ lifecycleStatus: 'active', closeOut: null, closeOutAvailable: true, activeEnrollment: { id: s.enrollmentId, status: 'active' } });
      const overview = async () => ok(await call('get', '/students/overview?status=active&limit=100'));
      expect(JSON.stringify(await overview())).toContain(s.studentId);
      expect(JSON.stringify(ok(await call('get', '/students/archive-worklist')))).not.toContain(s.studentId);
      expect((await call('get', `/enrollments/${s.enrollmentId}/withdrawal-transcript`)).text).toMatch(/^Status: active$/m);
      expect(ok(await call('get', `/students/${s.studentId}/badges`))).toBeDefined();
      // The way back is still its history: never deletable as if it were new.
      expect((await request(app).delete(`/api/v1/students/${s.studentId}`).set('Authorization',
        `Bearer ${jwt.sign({ userId: people.get(school.tenantId)!.owner, tenantId: school.tenantId, email: 'o@example.com', role: 'owner', tv: 0 }, JWT_SECRET)}`)).status).toBe(409);

      ok(await complete(s));
      expect(await student(s)).toMatchObject({ lifecycleStatus: 'completed', closeOut: null });
      expect(ok(await call('get', `/students/${s.studentId}/close-out`)).unavailableReason)
        .toBe('This student has no active enrollment to drop. A student who finished can be archived instead.');
    });

    it('can be dropped again: a second drop record next to the first', async () => {
      const s = await seed();
      ok(await drop(s));
      const first = (await program(s)).close_out_id;
      ok(await reopen(s));
      ok(await drop(s));
      const second = await program(s);
      expect(second.status).toBe('withdrawn');
      expect(second.close_out_id).not.toBe(first);
      expect((await pool.query('SELECT 1 FROM student_close_outs WHERE student_id = $1', [s.studentId])).rows).toHaveLength(2);
    });

    it('in class with 4 of 4 days: back on the certificate list, and the certificate is issued', async () => {
      const s = await inClass();
      const listed = async () => ok(await call('get', '/certificates/de-worklist')).some((e: Any) => e.enrollmentId === s.enrollmentId);
      ok(await withdraw(s));
      expect(await listed()).toBe(false);
      ok(await reopen(s));
      expect(await listed()).toBe(true);
      ok(await call('post', `/enrollments/${s.enrollmentId}/complete-and-issue-de-certificate`, { serialNumber: 'RW0000001', issueDate: '2026-11-21', issuedByInstructorId: instructorId }));
      expect(await program(s)).toMatchObject({ status: 'completed', completed: true });
      expect((await pool.query('SELECT status FROM certificates WHERE enrollment_id = $1', [s.enrollmentId])).rows).toEqual([{ status: 'issued' }]);
    });

    it('behind the wheel: a lesson can be booked again, and the hours count as before', async () => {
      const s = await left(drop, '2028-04-03');
      expect((await book(s, '2028-04-04')).status).toBe(400);
      ok(await reopen(s));
      const hours = async () => (await student(s)).progress;
      expect(await hours()).toMatchObject({ hoursToDo: 4, hoursToBook: 4 });
      ok(await book(s, '2028-04-04'));
      expect(await hours()).toMatchObject({ hoursToDo: 4, hoursToBook: 2 });
    });

    it('the worksheet summary says which training was withdrawn', async () => {
      const s = await seed();
      const withdrawn = async () => ok(await call('get', `/certificate-stock/students/${s.studentId}/btw`)).enrollments.map((e: Any) => e.withdrawn);
      ok(await withdraw(s));
      expect(await withdrawn()).toEqual([true]);
      ok(await reopen(s));
      expect(await withdrawn()).toEqual([false]);
    });
  });

  describe('refused, and nothing changes', () => {
    it.each([
      ['active', ALREADY_ACTIVE],
      ['inactive', "This program can't be reopened."],
      ['suspended', "This program can't be reopened."],
    ])('%s', async (status, message) => {
      const s = await seed({ status });
      await refusedAndUntouched(() => reopen(s), 409, message);
    });

    it.each([['driver training', {}, newTraining], ['driver education', ONLINE, newOnline]] as const)('another active %s program', async (_kind, kind, add) => {
      const s = await seed(kind);
      ok(await withdraw(s));
      ok(await add(s));
      await refusedAndUntouched(() => reopen(s), 409, SAME_KIND);
    });

    it('an active program of the other kind is no reason to refuse', async () => {
      const s = await seed(ONLINE);
      ok(await withdraw(s));
      await addProgram(s.studentId);
      ok(await reopen(s));
      expect([await activeOfKind(s, 'driver_education'), await activeOfKind(s, 'driver_training')]).toEqual([1, 1]);
    });

    it('an archived student, until they are restored', async () => {
      const s = await seed();
      ok(await withdraw(s));
      ok(await archive(s));
      await refusedAndUntouched(() => reopen(s), 409, 'This student is archived. Restore them first.');
      ok(await call('post', `/students/${s.studentId}/restore`));
      ok(await reopen(s));
    });

    it.each([[{}], [{ reason: '' }], [{ reason: '   ' }], [{ reason: null }]])('no reason: %j', async (body) => {
      const s = await seed();
      ok(await withdraw(s));
      await refusedAndUntouched(() => reopen(s, 'owner', body), 400);
    });

    it.each(['staff', 'instructor', 'viewer'] as Role[])('%s', async (role) => {
      const s = await seed();
      ok(await withdraw(s));
      await refusedAndUntouched(() => reopen(s, role), 403);
    });

    it('another school: 404', async () => {
      const s = await seed();
      ok(await withdraw(s));
      await refusedAndUntouched(() => reopen(s, 'owner', { reason: REASON }, other), 404);
    });
  });

  describe('a completed program', () => {
    it('reopens as before, with its certificate and the notice; the line has the date that was cleared', async () => {
      const s = await seed();
      ok(await complete(s));
      ok(await call('post', `/enrollments/${s.enrollmentId}/certificate`, { serialNumber: `OLD-${s.enrollmentId.slice(0, 8)}`, issueDate: '2026-11-21' }));
      const [before, around] = [await program(s), await besides()];
      const sealed = (await pool.query(`SELECT new_value FROM audit_log WHERE subject_id = $1 AND action = 'enrollment.completed'`, [s.enrollmentId])).rows[0].new_value;

      expect(ok(await reopen(s))).toMatchObject({ status: 'active', completed: false, completedAt: null, completedBy: null, certificateExists: true });
      expect(await program(s)).toMatchObject({ status: 'active', completed: false, completed_at: null, completed_by: null, completion_hash: before.completion_hash, withdrawn_at: null });
      expect(await besides()).toBe(around);
      expect(await reopenedLines(s)).toMatchObject([{ old_value: { status: 'completed', completedAt: sealed.facts.completedAt }, new_value: { status: 'active' } }]);
    });

    it('of an archived student: as before', async () => {
      const s = await seed({ total_cost: 0 });
      ok(await complete(s));
      ok(await archive(s));
      ok(await reopen(s));
    });

    it.each([['driver training', {}, newTraining], ['driver education', ONLINE, newOnline]] as const)('never next to another active %s program', async (_kind, kind, add) => {
      const s = await seed(kind);
      ok(await complete(s));
      ok(await add(s));
      await refusedAndUntouched(() => reopen(s), 409, SAME_KIND);
    });
  });

  describe('at the same moment', () => {
    /** `change` is made but not saved yet when `act` starts; it is saved once `act` waits for it. */
    async function whileChanging(change: (c: PoolClient) => Promise<unknown>, act: () => PromiseLike<request.Response>) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await change(client);
        const { pid } = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0];
        const answer = Promise.resolve(act());
        await vi.waitUntil(async () =>
          (await pool.query('SELECT 1 FROM pg_stat_activity a WHERE $1::int = ANY(pg_blocking_pids(a.pid))', [pid])).rows.length > 0, { timeout: 5000 });
        await client.query('COMMIT');
        return await answer;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    const both = (i: number, a: () => PromiseLike<request.Response>, b: () => PromiseLike<request.Response>) =>
      i % 2 ? Promise.all([b(), a()]).then(([y, x]) => [x, y]) : Promise.all([a(), b()]);

    it.each([['withdrawn', withdraw], ['completed', complete]])(`two reopens of a %s program, ${ROUNDS} rounds: one wins, one line`, async (_status, end) => {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await seed();
        ok(await end(s));
        const [a, b] = await both(i, () => reopen(s), () => reopen(s, 'admin'));
        expect([a.status, b.status].sort(), `${a.text} ${b.text}`).toEqual([200, 409]);
        expect((a.status === 409 ? a : b).body.error).toBe(ALREADY_ACTIVE);
        expect(await reopenedLines(s)).toHaveLength(1);
      }
    });

    it(`two withdrawn driver education programs of one student, ${ROUNDS} rounds: only one is reopened`, async () => {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await seed({ ...ONLINE, status: 'withdrawn' });
        const second = { ...s, enrollmentId: await addProgram(s.studentId, { ...ONLINE, status: 'withdrawn' }) };
        const [a, b] = await both(i, () => reopen(s), () => reopen(second));
        expect([a.status, b.status].sort(), `${a.text} ${b.text}`).toEqual([200, 409]);
        expect(await activeOfKind(s, 'driver_education')).toBe(1);
      }
    });

    it(`reopen and withdraw, ${ROUNDS} rounds: each answer says what happened`, async () => {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await seed();
        ok(await withdraw(s));
        const [r, w] = await both(i, () => reopen(s), () => withdraw(s));
        expect(r.status, r.text).toBe(200);
        expect([200, 409], w.text).toContain(w.status);
        expect((await program(s)).status).toBe(w.status === 200 ? 'withdrawn' : 'active');
      }
    });

    it(`reopen and drop, ${ROUNDS} rounds: no deadlock`, async () => {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await seed();
        ok(await withdraw(s));
        const [r, d] = await both(i, () => reopen(s), () => drop(s));
        expect(r.status, r.text).toBe(200);
        expect([201, 200, 409], d.text).toContain(d.status);
        expect(await reopenedLines(s)).toHaveLength(1);
      }
    });

    it.each([['Add a program', newTraining], ['Enroll in BTW', (s: Seeded) => call('post', `/students/${s.studentId}/enroll-in-btw`, { permit: { number: 'Y0000001' } })]])(
      `reopen and a new driver training program (%s), ${ROUNDS} rounds: never two active, never a deadlock`, async (_how, add) => {
        for (let i = 0; i < ROUNDS; i++) {
          const s = await seed();
          ok(await withdraw(s));
          const [r, n] = await both(i, () => reopen(s), () => add(s));
          expect([r.status === 200, n.status === 201].filter(Boolean), `${r.text} ${n.text}`).toHaveLength(1);
          expect([r.status, n.status].every((code) => code < 500), `${r.text} ${n.text}`).toBe(true);
          if (r.status !== 200) expect(r.body.error).toBe(SAME_KIND);
          expect(await activeOfKind(s, 'driver_training')).toBe(1);
          expect(await reopenedLines(s)).toHaveLength(r.status === 200 ? 1 : 0);
        }
      });

    it('a new driver training program that is being saved: reopening waits for it, and says so', async () => {
      const s = await seed();
      ok(await withdraw(s));
      const res = await whileChanging((c) => c.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, status) VALUES ($1, $2, 'driver_training', 6, 'active')`, [school.tenantId, s.studentId]
      ), () => reopen(s));
      expect([res.status, res.body.error]).toEqual([409, SAME_KIND]);
      expect(await program(s)).toMatchObject({ status: 'withdrawn', reopened_at: null });
      expect(await reopenedLines(s)).toEqual([]);
    });

    it('a new driver education program saved first: refused, not a second one', async () => {
      const s = await seed(ONLINE);
      ok(await withdraw(s));
      const res = await whileChanging(async (c) => {
        await c.query('SELECT 1 FROM students WHERE id = $1 FOR NO KEY UPDATE', [s.studentId]);
        await c.query(`INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, status) VALUES ($1, $2, 'driver_education', 30, 'active')`, [school.tenantId, s.studentId]);
      }, () => reopen(s));
      expect([res.status, res.body.error]).toEqual([409, SAME_KIND]);
      expect(await activeOfKind(s, 'driver_education')).toBe(1);
    });

    it('withdraw, when the program was completed after its first look: 409, and nothing is withdrawn', async () => {
      const s = await seed();
      const res = await whileChanging((c) => c.query(`UPDATE enrollments SET status = 'completed', completed = true, completed_at = now() WHERE id = $1`, [s.enrollmentId]), () => withdraw(s));
      expect([res.status, res.body.error]).toEqual([409, CHANGED]);
      expect(await program(s)).toMatchObject({ status: 'completed', withdrawn_at: null });
    });
  });
});
