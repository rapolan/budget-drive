import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';

/**
 * Real-Postgres proof of the one car rule (docs/ARCHITECTURE.md §118): a time
 * is offered exactly when booking or moving would find a car for it, and a
 * lesson that is moved never loses its car.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const ROUNDS = 12;

const outside = vi.hoisted(() => ({ invite: vi.fn(), google: vi.fn(), googleRemove: vi.fn(), googleStudent: vi.fn() }));
vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: outside.invite } }));
vi.mock('../services/googleCalendarSyncService', () => ({
  syncLessonToGoogle: outside.google,
  removeLessonEventFromInstructorCalendar: outside.googleRemove,
  queueStudentCalendarResync: outside.googleStudent,
}));

const day = (n: number) => new Date(Date.UTC(2027, 4, 3 + n)).toISOString().slice(0, 10);
const MONDAY = day(0);
const text = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

describe.runIf(TEST_DATABASE_URL)('real-Postgres: a time needs a free car', () => {
  let pool: Pool;
  let appPool: Pool;
  let lessons: typeof import('../services/lessonService');
  let scheduling: typeof import('../services/schedulingService');
  const schools: BookingSchool[] = [];
  const school = async (settings?: Parameters<typeof createBookingSchool>[1]) => {
    const made = await createBookingSchool(pool, { buffer: 0, ...settings });
    schools.push(made);
    return made;
  };

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    lessons = await import('../services/lessonService');
    scheduling = await import('../services/schedulingService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
  });
  beforeEach(() => {
    for (const fn of Object.values(outside)) fn.mockReset().mockResolvedValue(undefined);
  });
  afterAll(async () => {
    for (const s of schools) await s.remove();
    await pool.end();
    await appPool.end();
  });

  interface Time { instructorId: string; date: string; from: string; to: string }
  /** What SmartBookingForm sends for a new lesson. */
  const book = (s: BookingSchool, t: Time & { studentId: string; vehicleId?: string | null }) =>
    lessons.createLesson(s.tenantId, {
      studentId: t.studentId, instructorId: t.instructorId, vehicleId: t.vehicleId ?? null, date: t.date,
      startTime: `${t.from}:00`, endTime: `${t.to}:00`, duration: 60, lessonType: 'behind_wheel',
      cost: 0, pickupAddress: null, notes: undefined, lessonNumber: null,
    });
  /** What it sends to move one: no car. */
  const move = (s: BookingSchool, lessonId: string, t: Time, more: object = {}) =>
    lessons.updateLesson(lessonId, s.tenantId, {
      instructorId: t.instructorId, date: t.date, startTime: `${t.from}:00`, endTime: `${t.to}:00`,
      duration: 60, lessonType: 'behind_wheel', cost: 0, pickupAddress: null, notes: undefined, ...more,
    } as never);
  const stored = async (lessonId: string) =>
    (await pool.query('SELECT * FROM lessons WHERE id = $1', [lessonId])).rows[0];

  const ranked = async (s: BookingSchool, studentId: string, last = MONDAY, more: object = {}) => {
    const { slots, failedInstructors } = await scheduling.findRankedAvailableSlots({
      tenantId: s.tenantId, studentId, pickupZip: '92101', duration: 60, startDate: MONDAY, endDate: last, ...more,
    });
    expect(failedInstructors).toEqual([]);
    return slots.map((x): Time => ({ instructorId: x.instructorId, date: x.date, from: x.startTimeLocal, to: x.endTimeLocal }));
  };
  /** The calendar's search answers the same as the form's. */
  const offered = async (s: BookingSchool, studentId: string, last = MONDAY, more: object = {}) => {
    const times = await ranked(s, studentId, last, more);
    const plain = await scheduling.findAvailableSlots({ tenantId: s.tenantId, studentId, startDate: MONDAY, endDate: last, duration: 60, ...more });
    const key = (t: { instructorId: string; date: string }, from: string) => `${t.date} ${from} ${t.instructorId}`;
    expect(plain.map((x) => key(x, x.startTimeLocal)).sort()).toEqual(times.map((t) => key(t, t.from)).sort());
    return times;
  };
  const starts = (times: Time[], instructorId?: string) =>
    times.filter((t) => !instructorId || t.instructorId === instructorId).map((t) => t.from).sort();
  const conflict = (e: { statusCode?: number; conflicts?: { type: string }[] }) => [e.statusCode, e.conflicts?.[0]?.type];
  const answer = (work: Promise<unknown>) => work.then(() => 'taken', conflict);
  const NO_CAR = [409, 'vehicle_busy'];
  const MORNING = [{ from: '08:00', to: '12:00' }];

  /** Three instructors, two cars, and a week in which both are often out at once. */
  async function busySchool() {
    const s = await school({ buffer: 15 });
    const instructors = [await s.instructor([{ from: '08:00', to: '18:00' }]), await s.instructor([{ from: '08:30', to: '17:30' }]), await s.instructor([{ from: '09:10', to: '16:00' }])];
    const [cars, others, newcomer] = [[await s.car(), await s.car()], [await s.student(), await s.student()], await s.student()];
    for (let d = 0; d < 5; d++) {
      for (const n of [0, 1]) {
        await s.lesson({ instructorId: instructors[(d + n) % 3], studentId: others[n], vehicleId: cars[n], date: day(d), from: text(600 + d * 35 + n * 20), to: text(720 + d * 35 + n * 20) });
      }
    }
    return { s, instructors, cars, others, newcomer };
  }

  describe('the search and booking agree', () => {
    it('3 instructors and 2 cars: every time that is offered can be booked, one after another', async () => {
      const { s, newcomer } = await busySchool();
      const times = await offered(s, newcomer, day(4));
      const refused: unknown[] = [];
      for (const t of times) {
        try {
          const { id, vehicleId } = await book(s, { ...t, studentId: newcomer });
          expect(vehicleId).not.toBeNull();
          await pool.query('DELETE FROM lessons WHERE id = $1', [id]);
        } catch (e) {
          refused.push([t.date, t.from, ...conflict(e as never)]);
        }
      }
      expect(refused).toEqual([]);
      expect(times.length).toBeGreaterThan(40);
    });

    it('the reverse: a time that only the cars leave out is refused by booking', async () => {
      const { s, cars, newcomer } = await busySchool();
      const withCars = new Set((await offered(s, newcomer, day(4))).map((t) => JSON.stringify(t)));
      await pool.query(`UPDATE vehicles SET status = 'inactive' WHERE id = ANY($1)`, [cars]);
      const withoutCars = await offered(s, newcomer, day(4));
      await pool.query(`UPDATE vehicles SET status = 'active' WHERE id = ANY($1)`, [cars]);
      const left = withoutCars.filter((t) => !withCars.has(JSON.stringify(t)));
      expect(left.length).toBeGreaterThan(5);
      expect(withoutCars.length - left.length).toBe(withCars.size);
      for (const t of left) expect([t, await answer(book(s, { ...t, studentId: newcomer }))]).toEqual([t, NO_CAR]);
    });

    it('moving: every time that is offered is taken, and one the cars leave out is refused', async () => {
      const { s, instructors, cars, others, newcomer } = await busySchool();
      const id = await s.lesson({ instructorId: instructors[0], studentId: newcomer, vehicleId: cars[0], date: MONDAY, from: '15:00', to: '16:00' });
      const times = await offered(s, newcomer, day(2), { excludeLessonId: id });
      const open = new Set(times.map((t) => JSON.stringify(t)));
      for (const t of times) {
        await move(s, id, t);
        expect((await stored(id)).vehicle_id).not.toBeNull();
        await pool.query(`UPDATE lessons SET instructor_id = $2, vehicle_id = $3, date = $4, start_time = '15:00', end_time = '16:00' WHERE id = $1`, [id, instructors[0], cars[0], MONDAY]);
      }
      expect(times.length).toBeGreaterThan(25);
      // The third instructor has nothing at 10:25 on Monday, and both cars are out.
      const closed = { instructorId: instructors[2], date: MONDAY, from: '10:25', to: '11:25' };
      expect(open.has(JSON.stringify(closed))).toBe(false);
      expect(await answer(move(s, id, closed))).toEqual(NO_CAR);
      expect(others).toHaveLength(2);
    });
  });

  describe('which cars count', () => {
    /** Free from 8 to 12, and another instructor who teaches from 9 to 10. */
    async function two() {
      const s = await school();
      const [mine, other, busyStudent, studentId] = [await s.instructor(MORNING), await s.instructor([{ from: '18:00', to: '20:00' }]), await s.student(), await s.student()];
      const teach = (vehicleId: string | null, over: object = {}) =>
        s.lesson({ instructorId: other, studentId: busyStudent, vehicleId, date: MONDAY, from: '09:00', to: '10:00', ...over });
      const at9 = { instructorId: mine, studentId, date: MONDAY, from: '09:00', to: '10:00' };
      return { s, mine, other, studentId, teach, at9 };
    }
    const ALL = ['08:00', '09:00', '10:00', '11:00'];
    const NOT_9 = ['08:00', '10:00', '11:00'];

    it("the instructor's own car is used, and a school car doesn't stand in when it is busy", async () => {
      const { s, mine, studentId, teach, at9 } = await two();
      const [own, schoolCar] = [await s.car({ owner: mine }), await s.car()];
      expect((await book(s, { ...at9, from: '11:00', to: '12:00' })).vehicleId).toBe(own);
      // The school's car is out: that is not the own car.
      await teach(schoolCar);
      expect(starts(await offered(s, studentId), mine)).toEqual(['08:00', '09:00', '10:00']);
      await teach(own, { from: '08:30', to: '09:30' });
      expect(starts(await offered(s, studentId), mine)).toEqual(['10:00']);
      expect(await answer(book(s, at9))).toEqual(NO_CAR);
    });

    it('another instructor with an own car, and one without: each has their own answer', async () => {
      const { s, mine, studentId, teach } = await two();
      const third = await s.instructor(MORNING);
      const [own, schoolCar] = [await s.car({ owner: third }), await s.car()];
      await teach(schoolCar);
      const times = await offered(s, studentId);
      expect([starts(times, mine), starts(times, third)]).toEqual([NOT_9, ALL]);
      expect((await book(s, { instructorId: third, studentId, date: MONDAY, from: '09:00', to: '10:00' })).vehicleId).toBe(own);
    });

    it('an own car that is not in use any more: a school car', async () => {
      const { s, mine, at9 } = await two();
      await s.car({ owner: mine, status: 'maintenance' });
      const schoolCar = await s.car();
      expect((await book(s, at9)).vehicleId).toBe(schoolCar);
    });

    it.each(['no cars at all', 'only cars out of use', "only another instructor's own car"])('%s: every time as before, booked without a car', async (which) => {
      const { s, mine, other, studentId, teach, at9 } = await two();
      if (which === 'only cars out of use') for (const status of ['inactive', 'maintenance', 'retired'] as const) await teach(await s.car({ status }));
      if (which.startsWith('only another')) await teach(await s.car({ owner: other }));
      expect(starts(await offered(s, studentId), mine)).toEqual(ALL);
      expect((await book(s, at9)).vehicleId).toBeNull();
    });

    it('a car that is out of use does not make up for a busy one', async () => {
      const { s, mine, studentId, teach, at9 } = await two();
      await s.car({ status: 'inactive' });
      await teach(await s.car());
      expect(starts(await offered(s, studentId), mine)).toEqual(NOT_9);
      expect(await answer(book(s, at9))).toEqual(NO_CAR);
    });

    it('cancelled and no-show lessons hold no car; one of an instructor who has left does', async () => {
      const { s, mine, other, studentId, teach, at9 } = await two();
      const car = await s.car();
      await teach(car, { status: 'cancelled' });
      await teach(car, { status: 'no_show' });
      expect(starts(await offered(s, studentId), mine)).toEqual(ALL);
      await pool.query(`UPDATE instructors SET status = 'inactive' WHERE id = $1`, [other]);
      await teach(car, { status: 'completed' });
      expect(starts(await offered(s, studentId), mine)).toEqual(NOT_9);
      expect(await answer(book(s, at9))).toEqual(NO_CAR);
    });

    it.each([
      ['end to start on both sides', [['07:00', '09:00'], ['10:00', '11:00']], ['09:00', '11:00']],
      ['one minute into it', [['07:00', '09:01'], ['10:00', '12:00']], []],
      ['one minute before its end', [['07:00', '09:00'], ['09:59', '12:00']], []],
      ['inside it', [['08:10', '08:20'], ['09:20', '09:40']], ['10:00', '11:00']],
      ['around it', [['08:30', '10:30']], ['11:00']],
    ])('overlaps: %s', async (_name, busy, open) => {
      const { s, mine, studentId, teach } = await two();
      const car = await s.car();
      for (const [from, to] of busy) await teach(car, { from, to });
      expect(starts(await offered(s, studentId), mine)).toEqual(open);
      for (const from of ALL) {
        const said = await book(s, { instructorId: mine, studentId, date: MONDAY, from, to: text(Number(from.slice(0, 2)) * 60 + 60) }).then(
          async ({ id }) => { await pool.query('DELETE FROM lessons WHERE id = $1', [id]); return 'taken'; }, conflict);
        expect([from, said]).toEqual([from, open.includes(from) ? 'taken' : NO_CAR]);
      }
    });

    it("another school's cars and lessons are never counted", async () => {
      const [a, b] = [await two(), await two()];
      const [carA, carB] = [await a.s.car(), await b.s.car()];
      await a.teach(carA);
      expect(starts(await offered(b.s, b.studentId), b.mine)).toEqual(ALL);
      expect(starts(await offered(a.s, a.studentId), a.mine)).toEqual(NOT_9);
      expect(await answer(book(a.s, a.at9))).toEqual(NO_CAR);
      expect((await book(b.s, b.at9)).vehicleId).toBe(carB);
    });

    it('a car that is named in the search: only the times when that one is free', async () => {
      const { s, mine, teach } = await two();
      const [car, other] = [await s.car(), await s.car()];
      await teach(car);
      const find = async (vehicleId: string) =>
        (await scheduling.findAvailableSlots({ tenantId: s.tenantId, instructorId: mine, vehicleId, startDate: MONDAY, endDate: MONDAY, duration: 60 }));
      expect((await find(car)).map((x) => [x.startTimeLocal, x.vehicleId])).toEqual(NOT_9.map((at) => [at, car]));
      expect(await find(other)).toHaveLength(4);
    });

    it("booking with somebody's own car by name: refused while it is out", async () => {
      const { s, mine, teach, at9 } = await two();
      const own = await s.car({ owner: mine });
      await teach(own);
      expect(await answer(book(s, { ...at9, vehicleId: own }))).toEqual(NO_CAR);
    });
  });

  describe('moving a lesson', () => {
    async function one(cars = 2) {
      const s = await school();
      const [mine, other, third] = [await s.instructor(), await s.instructor(), await s.instructor()];
      const [studentId, b, c] = [await s.student(), await s.student(), await s.student()];
      const fleet: string[] = [];
      while (fleet.length < cars) fleet.push(await s.car());
      /** The one that is moved: 8 to 9, in the last car. */
      const lesson = (vehicleId: string | null = fleet[cars - 1] ?? null, over: object = {}) =>
        s.lesson({ instructorId: mine, studentId, vehicleId, date: MONDAY, from: '08:00', to: '09:00', ...over });
      const out = (vehicleId: string, n: 0 | 1) => s.lesson({ instructorId: [other, third][n], studentId: [b, c][n], vehicleId, date: MONDAY, from: '14:00', to: '15:00' });
      const at14 = { instructorId: mine, date: MONDAY, from: '14:00', to: '15:00' };
      return { s, mine, other, third, studentId, fleet, lesson, out, at14 };
    }

    it('keeps its car while that is free, also onto its own time, and saves the rest', async () => {
      const { s, fleet, lesson, at14 } = await one();
      const id = await lesson();
      const moved = await move(s, id, at14, { notes: 'Ring twice', cost: 75 });
      expect([moved.vehicleId, moved.startTime, moved.notes, Number(moved.cost)]).toEqual([fleet[1], '14:00:00', 'Ring twice', 75]);
      expect((await move(s, id, { ...at14, from: '14:30', to: '15:30' })).vehicleId).toBe(fleet[1]);
    });

    it('its car is out: another one', async () => {
      const { s, fleet, lesson, out, at14 } = await one();
      const id = await lesson();
      await out(fleet[1], 0);
      expect((await move(s, id, at14)).vehicleId).toBe(fleet[0]);
    });

    it('its car is out of use: another one', async () => {
      const { s, fleet, lesson, at14 } = await one();
      const id = await lesson();
      await pool.query(`UPDATE vehicles SET status = 'maintenance' WHERE id = $1`, [fleet[1]]);
      expect((await move(s, id, at14)).vehicleId).toBe(fleet[0]);
    });

    it('no car is free: refused, and nothing at all has changed', async () => {
      const { s, studentId, mine, fleet, lesson, out, at14 } = await one();
      const id = await lesson();
      await out(fleet[0], 0);
      await out(fleet[1], 1);
      const before = await stored(id);
      expect(await answer(move(s, id, at14, { notes: 'Ring twice', cost: 75 }))).toEqual(NO_CAR);
      expect(await stored(id)).toEqual(before);
      expect(Object.values(outside).map((f) => f.mock.calls.length)).toEqual([0, 0, 0, 0]);
      expect(starts(await offered(s, studentId, MONDAY, { excludeLessonId: id, instructorId: mine }))).not.toContain('14:00');
    });

    it('to an instructor with their own car: that car; busy, it is refused; and back again: a school car', async () => {
      const { s, mine, other, third, studentId, fleet, lesson, out, at14 } = await one();
      const own = await s.car({ owner: other });
      const id = await lesson();
      expect((await move(s, id, { ...at14, instructorId: other })).vehicleId).toBe(own);
      expect(fleet).toContain((await move(s, id, { ...at14, instructorId: mine })).vehicleId);
      await out(own, 1);
      expect(third).not.toBe(other);
      await move(s, id, { ...at14, from: '10:00', to: '11:00' });
      expect(await answer(move(s, id, { ...at14, instructorId: other }))).toEqual(NO_CAR);
      expect(starts(await offered(s, studentId, MONDAY, { excludeLessonId: id, instructorId: other }))).not.toContain('14:00');
    });

    it('its own car, although it is not the one the rule would pick: kept, and the search knows', async () => {
      const { s, mine, studentId, fleet, lesson, out, at14 } = await one();
      const own = await s.car({ owner: mine });
      const id = await lesson(fleet[0]);
      await out(own, 0);
      expect(starts(await offered(s, studentId, MONDAY, { excludeLessonId: id, instructorId: mine }))).toContain('14:00');
      expect((await move(s, id, at14)).vehicleId).toBe(fleet[0]);
    });

    it('a leased car is kept, and a school with only that one never drops it silently', async () => {
      const { s, mine, studentId, lesson, out, at14 } = await one(0);
      const leased = await s.car({ type: 'leased' });
      const id = await lesson(leased);
      expect((await move(s, id, { ...at14, from: '10:00', to: '11:00' })).vehicleId).toBe(leased);
      await out(leased, 0);
      expect(await answer(move(s, id, at14))).toEqual(NO_CAR);
      expect(starts(await offered(s, studentId, MONDAY, { excludeLessonId: id, instructorId: mine }))).not.toContain('14:00');
    });

    it('a lesson that had no car gets one; in a school without cars it stays without', async () => {
      const [withCars, without] = [await one(1), await one(0)];
      expect((await move(withCars.s, await withCars.lesson(null), withCars.at14)).vehicleId).toBe(withCars.fleet[0]);
      expect((await move(without.s, await without.lesson(null), without.at14)).vehicleId).toBeNull();
    });

    it('its instructor alone (no time): the new one gets a car too', async () => {
      const { s, other, lesson } = await one();
      const own = await s.car({ owner: other });
      expect((await lessons.updateLesson(await lesson(), s.tenantId, { instructorId: other } as never)).vehicleId).toBe(own);
    });

    it('its own time again without a free car: saved as it is, because nothing is taken', async () => {
      const { s, mine, fleet, lesson } = await one(1);
      const [i, st] = [await s.instructor(), await s.student()];
      const id = await lesson(null);
      await s.lesson({ instructorId: i, studentId: st, vehicleId: fleet[0], date: MONDAY, from: '08:00', to: '09:00' });
      const same = await move(s, id, { instructorId: mine, date: MONDAY, from: '08:00', to: '09:00' }, { cost: 75 });
      expect([same.vehicleId, Number(same.cost)]).toEqual([null, 75]);
    });

    it('its own time again, and its car is out of use: the car stays on it', async () => {
      const { s, mine, fleet, lesson } = await one(1);
      const id = await lesson();
      await pool.query(`UPDATE vehicles SET status = 'maintenance' WHERE id = $1`, [fleet[0]]);
      expect((await move(s, id, { instructorId: mine, date: MONDAY, from: '08:00', to: '09:00' })).vehicleId).toBe(fleet[0]);
    });

    it('nothing about the time or the instructor: the car is left alone', async () => {
      const { s, lesson } = await one(1);
      const id = await lesson(null);
      expect((await lessons.updateLesson(id, s.tenantId, { notes: 'Ring twice' })).vehicleId).toBeNull();
      expect((await lessons.updateLesson(id, s.tenantId, { studentId: await s.student() } as never)).vehicleId).toBeNull();
    });

    describe('a car that is named, as the lesson details panel does', () => {
      /** LessonDetailsPanel's own body. */
      const panel = (vehicleId: string | null) => ({ lessonType: 'behind_wheel', cost: 75, pickupAddress: null, vehicleId, notes: 'Bring glasses', lessonNumber: 3 });
      const edit = (s: BookingSchool, id: string, body: object) => lessons.updateLesson(id, s.tenantId, body as never);

      it('null takes it off, also while the lesson is moved', async () => {
        const { s, lesson, at14 } = await one();
        const id = await lesson();
        expect((await edit(s, id, panel(null))).vehicleId).toBeNull();
        const second = await lesson(undefined, { from: '10:00', to: '11:00' });
        expect((await move(s, second, at14, { vehicleId: null })).vehicleId).toBeNull();
      });

      it('a named car is used, or refused when it is busy', async () => {
        const { s, fleet, lesson, out, at14 } = await one();
        const id = await lesson();
        expect((await edit(s, id, panel(fleet[0]))).vehicleId).toBe(fleet[0]);
        await out(fleet[1], 0);
        expect(await answer(move(s, id, at14, { vehicleId: fleet[1] }))).toEqual(NO_CAR);
        expect((await stored(id)).vehicle_id).toBe(fleet[0]);
      });

      it("a note on a lesson whose own car is already in two lessons can still be saved", async () => {
        const { s, mine, other, lesson } = await one();
        const own = await s.car({ owner: mine });
        const id = await lesson(own);
        await s.lesson({ instructorId: other, studentId: await s.student(), vehicleId: own, date: MONDAY, from: '08:00', to: '09:00' });
        expect((await edit(s, id, panel(own))).notes).toBe('Bring glasses');
      });
    });
  });

  describe('two at the same moment for the last car', () => {
    async function oneWins(first: () => Promise<unknown>, second: () => Promise<unknown>) {
      const results = await Promise.allSettled([first(), second()]);
      expect(results.filter((r) => r.status === 'rejected').map((r) => conflict(r.reason))).toEqual([NO_CAR]);
    }
    const pair = async () => {
      const s = await school();
      const [i1, i2, a, b, car] = [await s.instructor(), await s.instructor(), await s.student(), await s.student(), await s.car()];
      const lesson = (n: number, instructorId: string, studentId: string, from: string) => s.lesson({ instructorId, studentId, vehicleId: car, date: day(n), from, to: text(Number(from.slice(0, 2)) * 60 + 60) });
      const at14 = (n: number, instructorId: string) => ({ instructorId, date: day(n), from: '14:00', to: '15:00' });
      const cars = async (n: number) => {
        const rows = (await s.live(day(n))).filter((r) => r.start === '14:00');
        expect(rows.map((r) => r.vehicle_id)).toEqual([car]);
      };
      return { s, i1, i2, a, b, lesson, at14, cars };
    };

    it('two bookings', async () => {
      const { s, i1, i2, a, b, at14, cars } = await pair();
      for (let n = 0; n < ROUNDS; n++) {
        await oneWins(() => book(s, { ...at14(n, i1), studentId: a }), () => book(s, { ...at14(n, i2), studentId: b }));
        await cars(n);
      }
    });

    it('a booking and a move', async () => {
      const { s, i1, i2, a, b, lesson, at14, cars } = await pair();
      for (let n = 0; n < ROUNDS; n++) {
        const id = await lesson(n, i2, b, '08:00');
        await oneWins(() => book(s, { ...at14(n, i1), studentId: a }), () => move(s, id, at14(n, i2)));
        await cars(n);
      }
    });

    it('two moves, also of a lesson that had no car', async () => {
      const { s, i1, i2, a, b, lesson, at14, cars } = await pair();
      for (let n = 0; n < ROUNDS; n++) {
        const [first, second] = [await lesson(n, i1, a, '08:00'), await lesson(n, i2, b, '10:00')];
        if (n % 2) await pool.query('UPDATE lessons SET vehicle_id = NULL WHERE id = $1', [second]);
        await oneWins(() => move(s, first, at14(n, i1)), () => move(s, second, at14(n, i2)));
        await cars(n);
      }
    });
  });

  it('a search asks the database as often for one time as for hundreds, and once for the cars', async () => {
    const { s, instructors, cars, others, newcomer } = await busySchool();
    const id = await s.lesson({ instructorId: instructors[0], studentId: others[0], vehicleId: cars[0], date: day(6), from: '08:00', to: '09:00' });
    const asked = vi.spyOn(appPool, 'query');
    try {
      const count = async (last: string, more: object = {}) => {
        asked.mockClear();
        const times = await ranked(s, newcomer, last, more);
        const sql = asked.mock.calls.map(([q]) => String(typeof q === 'string' ? q : (q as { text: string }).text));
        return { times: times.length, all: sql.length, cars: sql.filter((q) => /FROM vehicles|vehicle_id IS NOT NULL/.test(q)).length };
      };
      const [few, many] = [await count(MONDAY), await count(day(60))];
      expect(many.times).toBeGreaterThan(few.times * 10);
      expect(many.all).toBe(few.all);
      expect([few.cars, many.cars]).toEqual([2, 2]);
      expect((await count(day(60), { excludeLessonId: id })).all).toBeLessThanOrEqual(many.all + 1);
      // One instructor more: that one's own hours and lessons, not the cars again.
      await s.instructor();
      expect((await count(day(60))).cars).toBe(2);
    } finally {
      asked.mockRestore();
    }
  });
});
