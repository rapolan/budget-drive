import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof that two bookings sent at the same moment can never both
 * get the same instructor, student or car (docs/ARCHITECTURE.md §106).
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const ROUNDS = 20;

const outside = vi.hoisted(() => ({ invite: vi.fn(), google: vi.fn(), googleRemove: vi.fn(), googleStudent: vi.fn() }));
vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: outside.invite } }));
vi.mock('../services/googleCalendarSyncService', () => ({
  syncLessonToGoogle: outside.google,
  removeLessonEventFromInstructorCalendar: outside.googleRemove,
  queueStudentCalendarResync: outside.googleStudent,
}));

const day = (n: number) => new Date(Date.UTC(2027, 5, 1 + n)).toISOString().slice(0, 10);

describe.runIf(TEST_DATABASE_URL)('real-Postgres: bookings at the same moment', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let lessons: typeof import('../services/lessonService');
  const schools: BookingSchool[] = [];
  const school = async (settings?: Parameters<typeof createBookingSchool>[1]) => {
    const made = await createBookingSchool(pool, settings);
    schools.push(made);
    return made;
  };

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url));
    vi.resetModules();
    lessons = await import('../services/lessonService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url });
  });

  beforeEach(() => {
    for (const fn of Object.values(outside)) fn.mockReset().mockResolvedValue(undefined);
  });

  afterAll(async () => {
    for (const s of schools) await s.remove();
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  const book = (s: BookingSchool, b: { instructorId: string; studentId: string; vehicleId?: string | null; date: string; from?: string; to?: string; more?: object }) =>
    // The booking form's own payload.
    lessons.createLesson(s.tenantId, {
      studentId: b.studentId, instructorId: b.instructorId, vehicleId: b.vehicleId ?? null, date: b.date,
      startTime: `${b.from ?? '10:00'}:00`, endTime: `${b.to ?? '12:00'}:00`, duration: 120, lessonType: 'behind_wheel',
      cost: 0, pickupAddress: null, notes: undefined, lessonNumber: null, ...b.more,
    });
  const move = (s: BookingSchool, lessonId: string, data: object) => lessons.updateLesson(lessonId, s.tenantId, data as never);

  /** Runs both at once; one must win and the other must get the usual 409. */
  async function oneWins(first: () => Promise<unknown>, second: () => Promise<unknown>) {
    const results = await Promise.allSettled([first(), second()]);
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => r.reason);
    expect(lost.map((e) => [e.statusCode, e.conflicts?.length > 0, /^Scheduling conflict: /.test(e.message)])).toEqual([[409, true, true]]);
    return lost[0];
  }

  /** Every pair of lessons that hold the same instructor, student or car at the same time. */
  const clashes = (rows: Awaited<ReturnType<BookingSchool['live']>>) =>
    rows.flatMap((a, i) => rows.slice(i + 1).filter((b) =>
      a.start < b.end && b.start < a.end &&
      (a.instructor_id === b.instructor_id || a.student_id === b.student_id || (a.vehicle_id !== null && a.vehicle_id === b.vehicle_id))));

  it('the same booking sent twice: one lesson, one 409', async () => {
    const s = await school();
    const [instructorId, studentId, vehicleId] = [await s.instructor(), await s.student(), await s.car()];
    for (let n = 0; n < ROUNDS; n++) {
      const same = () => book(s, { instructorId, studentId, vehicleId, date: day(n) });
      await oneWins(same, same);
      expect(await s.live(day(n))).toHaveLength(1);
    }
  });

  it('one instructor, two students', async () => {
    const s = await school();
    const [instructorId, a, b, carA, carB] = [await s.instructor(), await s.student(), await s.student(), await s.car(), await s.car()];
    for (let n = 0; n < ROUNDS; n++) {
      const lost = await oneWins(
        () => book(s, { instructorId, studentId: a, vehicleId: carA, date: day(n) }),
        () => book(s, { instructorId, studentId: b, vehicleId: carB, date: day(n), from: '11:00', to: '13:00' })
      );
      expect(lost.conflicts[0].type).toBe('instructor_busy');
      expect(await s.live(day(n))).toHaveLength(1);
    }
  });

  it('one student, two instructors', async () => {
    const s = await school();
    const [studentId, a, b, carA, carB] = [await s.student(), await s.instructor(), await s.instructor(), await s.car(), await s.car()];
    for (let n = 0; n < ROUNDS; n++) {
      const lost = await oneWins(
        () => book(s, { instructorId: a, studentId, vehicleId: carA, date: day(n) }),
        () => book(s, { instructorId: b, studentId, vehicleId: carB, date: day(n) })
      );
      expect(lost.conflicts[0].type).toBe('student_busy');
      expect(await s.live(day(n))).toHaveLength(1);
    }
  });

  it.each([['picked', true], ['left to the server, with one car', false]])('one car, %s', async (_name, picked) => {
    const s = await school();
    const [car, i1, i2, s1, s2] = [await s.car(), await s.instructor(), await s.instructor(), await s.student(), await s.student()];
    const vehicleId = picked ? car : null;
    for (let n = 0; n < ROUNDS; n++) {
      const lost = await oneWins(
        () => book(s, { instructorId: i1, studentId: s1, vehicleId, date: day(n) }),
        () => book(s, { instructorId: i2, studentId: s2, vehicleId, date: day(n) })
      );
      expect(lost.conflicts[0].type).toBe('vehicle_busy');
      expect(await s.live(day(n))).toHaveLength(1);
    }
  });

  it('a reschedule against a new booking', async () => {
    const s = await school();
    const [instructorId, a, b, carA, carB] = [await s.instructor(), await s.student(), await s.student(), await s.car(), await s.car()];
    for (let n = 0; n < ROUNDS; n++) {
      const lesson = await s.lesson({ instructorId, studentId: a, vehicleId: carA, date: day(n), from: '07:00', to: '09:00' });
      await oneWins(
        // The booking form's reschedule payload.
        () => move(s, lesson, { instructorId, vehicleId: carA, date: day(n), startTime: '14:00:00', endTime: '16:00:00', duration: 120, pickupAddress: null }),
        () => book(s, { instructorId, studentId: b, vehicleId: carB, date: day(n), from: '14:00', to: '16:00' })
      );
      expect(clashes(await s.live(day(n)))).toEqual([]);
    }
  });

  it('two edits of one lesson are checked against each other, not against how it was before', async () => {
    const s = await school();
    const [i1, i2, a, b] = [await s.instructor(), await s.instructor(), await s.student(), await s.student()];
    for (let n = 0; n < ROUNDS; n++) {
      const lesson = await s.lesson({ instructorId: i1, studentId: a, date: day(n), from: '07:00', to: '09:00' });
      await s.lesson({ instructorId: i2, studentId: b, date: day(n), from: '14:00', to: '16:00' });
      // Each is fine alone; together they would land on i2's other lesson.
      await oneWins(
        () => move(s, lesson, { startTime: '14:00:00', endTime: '16:00:00' }),
        () => move(s, lesson, { instructorId: i2 })
      );
      expect(clashes(await s.live(day(n)))).toEqual([]);
    }
  });

  it('nothing shared: both are booked, also when the server picks the cars', async () => {
    const s = await school();
    const [i1, i2, s1, s2, carA, carB] = [await s.instructor(), await s.instructor(), await s.student(), await s.student(), await s.car(), await s.car()];
    for (let n = 0; n < ROUNDS; n++) {
      const pick = n % 2 === 0;
      await Promise.all([
        book(s, { instructorId: i1, studentId: s1, vehicleId: pick ? carA : null, date: day(n) }),
        book(s, { instructorId: i2, studentId: s2, vehicleId: pick ? carB : null, date: day(n) }),
      ]);
      const rows = await s.live(day(n));
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.vehicle_id))).toEqual(new Set([carA, carB]));
    }
  });

  it('30 at once, sharing instructors, students and cars crosswise: no deadlock, no lost connection', async () => {
    const s = await school();
    const some = async (n: number, make: () => Promise<string>) => { const out: string[] = []; while (out.length < n) out.push(await make()); return out; };
    const [instructors, students, cars] = [await some(5, s.instructor), await some(6, s.student), await some(4, s.car)];
    for (let round = 0; round < 3; round++) {
      const results = await Promise.allSettled(Array.from({ length: 30 }, (_, n) =>
        book(s, {
          instructorId: instructors[n % 5], studentId: students[(n * 5 + round) % 6], vehicleId: n % 3 === 2 ? null : cars[(n * 3) % 4],
          date: day(round), from: n % 2 ? '10:00' : '15:00', to: n % 2 ? '12:00' : '17:00',
        })));
      const refused = results.filter((r) => r.status === 'rejected');
      expect(refused.map((r) => r.reason.statusCode ?? r.reason.message).filter((c) => c !== 409)).toEqual([]);
      const rows = await s.live(day(round));
      expect(rows).toHaveLength(30 - refused.length);
      expect(rows.length).toBeGreaterThan(2);
      expect(clashes(rows)).toEqual([]);
      expect([appPool.waitingCount, appPool.totalCount - appPool.idleCount]).toEqual([0, 0]);
    }
  });

  it('30 at once for one time: one lesson, 29 refusals', async () => {
    const s = await school();
    const instructorId = await s.instructor();
    const students = await Promise.all(Array.from({ length: 30 }, () => s.student()));
    const results = await Promise.allSettled(students.map((studentId) => book(s, { instructorId, studentId, date: day(0) })));
    const codes = results.map((r) => (r.status === 'fulfilled' ? 201 : r.reason.statusCode ?? r.reason.message)).sort();
    expect(codes).toEqual([201, ...Array(29).fill(409)]);
    expect(await s.live(day(0))).toHaveLength(1);
    expect([appPool.waitingCount, appPool.totalCount - appPool.idleCount]).toEqual([0, 0]);
  });

  it('a refused booking sends nothing; a saved one is visible to everyone before anything is sent', async () => {
    const s = await school();
    const [instructorId, studentId] = [await s.instructor(), await s.student()];
    const seen: number[] = [];
    // Another connection sees a lesson only once it is committed.
    const look = async (lessonId: string) => { seen.push((await pool.query('SELECT 1 FROM lessons WHERE id = $1', [lessonId])).rows.length); };
    outside.invite.mockImplementation(look);
    outside.google.mockImplementation(look);
    for (let n = 0; n < ROUNDS; n++) {
      const same = () => book(s, { instructorId, studentId, date: day(n) });
      await oneWins(same, same);
      const [saved] = await s.live(day(n));
      expect(outside.invite.mock.calls.map((c) => c[0])).toEqual([saved.id]);
      expect(outside.google.mock.calls.map((c) => c[0])).toEqual([saved.id]);
      const queued = await pool.query('SELECT DISTINCT lesson_id FROM notification_queue WHERE tenant_id = $1', [s.tenantId]);
      expect(queued.rows).toHaveLength(n + 1);
      outside.invite.mockClear();
      outside.google.mockClear();
    }
    await vi.waitFor(() => expect(seen).toEqual(Array(ROUNDS * 2).fill(1)));

    const second = await s.lesson({ instructorId, studentId, date: day(0), from: '15:00', to: '17:00' });
    await expect(move(s, second, { startTime: '10:00:00', endTime: '12:00:00' })).rejects.toMatchObject({ statusCode: 409 });
    expect([outside.google, outside.googleRemove, outside.googleStudent].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it('a failure at the very last step leaves no lesson, no change, no lock, and sends nothing', async () => {
    const s = await school();
    const [instructorId, studentId] = [await s.instructor(), await s.student()];
    const other = await s.lesson({ instructorId, studentId, date: day(1), from: '10:00', to: '12:00' });
    const enrollment = async () => (await pool.query('SELECT * FROM enrollments WHERE tenant_id = $1', [s.tenantId])).rows;
    const before = await enrollment();

    // Runs at commit, after the row was written.
    await pool.query(`CREATE OR REPLACE FUNCTION bdp_test_fail_booking() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fake failure at commit'; END $$`);
    await pool.query(`CREATE CONSTRAINT TRIGGER bdp_test_fail_booking AFTER INSERT OR UPDATE ON lessons DEFERRABLE INITIALLY DEFERRED
                      FOR EACH ROW WHEN (NEW.notes = 'fail at commit') EXECUTE FUNCTION bdp_test_fail_booking()`);
    try {
      await expect(book(s, { instructorId, studentId, date: day(0), more: { notes: 'fail at commit' } })).rejects.toThrow('fake failure at commit');
      await expect(move(s, other, { startTime: '15:00:00', endTime: '17:00:00', notes: 'fail at commit' })).rejects.toThrow('fake failure at commit');
    } finally {
      await pool.query('DROP TRIGGER bdp_test_fail_booking ON lessons');
      await pool.query('DROP FUNCTION bdp_test_fail_booking()');
    }

    expect(await s.live(day(0))).toEqual([]);
    expect((await s.live(day(1))).map((l) => l.start)).toEqual(['10:00']);
    expect(await enrollment()).toEqual(before);
    expect((await pool.query('SELECT 1 FROM notification_queue WHERE tenant_id = $1', [s.tenantId])).rows).toEqual([]);
    expect(Object.values(outside).map((f) => f.mock.calls.length)).toEqual([0, 0, 0, 0]);
    expect(appPool.totalCount - appPool.idleCount).toBe(0);
    // A lock left behind would make these wait for ever.
    await book(s, { instructorId, studentId, date: day(0) });
    await move(s, other, { startTime: '15:00:00', endTime: '17:00:00' });
  });

  it('while a booking holds its locks, the same day waits, and another school or another day does not', async () => {
    const { withBookingLocks } = await import('../services/bookingLocks');
    const [a, b] = [await school(), await school()];
    const [ia, sa, ib, sb] = [await a.instructor(), await a.student(), await b.instructor(), await b.student()];
    let letGo = () => {};
    let held = () => {};
    const holding = new Promise<void>((resolve) => { held = resolve; });
    const hold = withBookingLocks(a.tenantId, { date: day(0), instructorId: ia, studentId: sa, vehicleIds: [] }, async () => {
      held();
      await new Promise<void>((resolve) => { letGo = resolve; });
    });
    await holding;
    let finished = false;
    const waiting = book(a, { instructorId: ia, studentId: sa, date: day(0) }).then(() => { finished = true; });
    try {
      await book(b, { instructorId: ib, studentId: sb, date: day(0) });
      await book(a, { instructorId: ia, studentId: sa, date: day(1) });
      expect(finished).toBe(false);
    } finally {
      letGo();
    }
    await Promise.all([hold, waiting]);
    expect(await a.live(day(0))).toHaveLength(1);
  });

  it("another school's bookings are neither seen nor usable", async () => {
    const [a, b] = [await school(), await school()];
    const [ia, sa, carA, ib, sb] = [await a.instructor(), await a.student(), await a.car(), await b.instructor(), await b.student()];
    for (let n = 0; n < ROUNDS; n++) {
      await Promise.all([book(a, { instructorId: ia, studentId: sa, date: day(n) }), book(b, { instructorId: ib, studentId: sb, date: day(n) })]);
    }
    await expect(book(b, { instructorId: ia, studentId: sb, date: day(30) })).rejects.toMatchObject({ statusCode: 404 });
    await expect(book(b, { instructorId: ib, studentId: sa, date: day(30) })).rejects.toMatchObject({ statusCode: 404 });
    await expect(book(b, { instructorId: ib, studentId: sb, vehicleId: carA, date: day(30) })).rejects.toMatchObject({ statusCode: 404 });
    const [lessonOfA] = await a.live(day(0));
    await expect(move(b, lessonOfA.id, { startTime: '18:00:00' })).rejects.toMatchObject({ statusCode: 404 });
  });
});
