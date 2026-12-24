import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { Request, Response } from 'express';
import { Pool } from 'pg';
import type { TimeSlot } from '../types';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';

/**
 * Real-Postgres proof that a time is offered only if the booking check would
 * take it, whatever zone the server runs in (docs/ARCHITECTURE.md §106).
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';
const MONDAY = '2027-05-03';

describe.runIf(TEST_DATABASE_URL)('real-Postgres: only times that can be booked are offered', () => {
  const realTz = process.env.TZ;
  let pool: Pool;
  let appPool: Pool;
  let scheduling: typeof import('../services/schedulingService');
  let controller: typeof import('../controllers/availabilityController');
  let toUtc: typeof import('../utils/tenantTime').zonedWallClockToUtc;
  const schools: BookingSchool[] = [];
  const school = async (settings?: Parameters<typeof createBookingSchool>[1]) => {
    const made = await createBookingSchool(pool, settings);
    schools.push(made);
    return made;
  };

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    scheduling = await import('../services/schedulingService');
    controller = await import('../controllers/availabilityController');
    toUtc = (await import('../utils/tenantTime')).zonedWallClockToUtc;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  });

  afterAll(async () => {
    for (const s of schools) await s.remove();
    await pool.end();
    await appPool.end();
  });

  const clockAt = (instant: Date) => vi.useFakeTimers({ toFake: ['Date'], now: instant });

  /** POST /availability/find-slots with a real body. */
  async function findSlots(s: BookingSchool, body: Record<string, unknown>): Promise<{ status: number; slots: TimeSlot[] }> {
    return new Promise((resolve, reject) => {
      const res = { json: (sent: { data: TimeSlot[] }) => resolve({ status: 200, slots: sent.data }) };
      (controller.findAvailableSlots as any)({ body, tenantId: s.tenantId } as unknown as Request, res as unknown as Response, (err: any) =>
        err?.statusCode ? resolve({ status: err.statusCode, slots: [] }) : reject(err));
    });
  }
  /** What the Lessons calendar sends (frontend/src/hooks/useOpenTimes.ts). */
  const calendar = async (s: BookingSchool, first: string, last: string, more: object = {}) =>
    (await findSlots(s, { startDate: `${first}T00:00:00Z`, endDate: `${last}T23:59:59Z`, duration: 60, ...more })).slots;
  const starts = (slots: TimeSlot[]) => slots.map((x) => x.startTimeLocal);

  describe.each(['UTC', 'America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'])('server in %s', (zone) => {
    it('never a time that has started, by the clock at the school', async () => {
      const s = await school({ buffer: 0 });
      const [instructorId, studentId] = [await s.instructor([{ from: '08:00', to: '13:00' }]), await s.student()];
      process.env.TZ = zone;
      for (const [time, left] of [['09:59', ['10:00', '11:00', '12:00']], ['10:00', ['11:00', '12:00']], ['23:30', []]] as const) {
        clockAt(toUtc(MONDAY, time, LA));
        expect([time, starts(await calendar(s, MONDAY, MONDAY))]).toEqual([time, left]);
        const ranked = await scheduling.findRankedAvailableSlots({
          tenantId: s.tenantId, studentId, pickupZip: '92101', duration: 60, startDate: MONDAY, endDate: MONDAY, instructorId,
        });
        expect(starts(ranked.slots)).toEqual(left);
        expect(ranked.failedInstructors).toEqual([]);
      }
      // Yesterday is over; tomorrow is whole.
      clockAt(toUtc(MONDAY, '23:30', LA));
      expect(await calendar(s, '2027-05-02', '2027-05-02')).toEqual([]);
      expect(await calendar(s, '2027-05-04', '2027-05-04')).toHaveLength(5);
    });

    it('approved time off: whole days, part of a day, and two parts of one day', async () => {
      const s = await school({ buffer: 0 });
      const instructorId = await s.instructor([{ from: '08:00', to: '13:00' }]);
      await s.timeOff({ instructorId, first: '2027-05-04', last: '2027-05-05' });
      await s.timeOff({ instructorId, first: '2027-05-06', last: '2027-05-06', from: '08:30', to: '09:30' });
      await s.timeOff({ instructorId, first: '2027-05-06', last: '2027-05-06', from: '11:00', to: '12:00' });
      await s.timeOff({ instructorId, first: '2027-05-07', last: '2027-05-07', approved: false });
      process.env.TZ = zone;
      const slots = await calendar(s, MONDAY, '2027-05-07');
      const on = (date: string) => starts(slots.filter((x) => x.date === date));
      const whole = ['08:00', '09:00', '10:00', '11:00', '12:00'];
      expect([MONDAY, '2027-05-04', '2027-05-05', '2027-05-06', '2027-05-07'].map(on)).toEqual([whole, [], [], ['10:00', '12:00'], whole]);
    });

    it('only the dates asked for, at either end', async () => {
      const s = await school();
      await s.instructor();
      const abroad = await school({ timezone: 'Asia/Tokyo' });
      await abroad.instructor();
      process.env.TZ = zone;
      const days = (slots: TimeSlot[]) => [...new Set(slots.map((x) => x.date))];
      for (const where of [s, abroad]) {
        expect(days(await calendar(where, MONDAY, '2027-05-05'))).toEqual([MONDAY, '2027-05-04', '2027-05-05']);
        expect(days((await findSlots(where, { startDate: MONDAY, endDate: MONDAY, duration: 60 })).slots)).toEqual([MONDAY]);
      }
      // The right weekday too.
      const mondays = await school();
      await mondays.instructor([{ day: 1, from: '08:00', to: '13:00' }]);
      expect(days(await calendar(mondays, MONDAY, '2027-05-16'))).toEqual([MONDAY, '2027-05-10']);
    });
  });

  it('refuses something that is not a date with a 400', async () => {
    const s = await school();
    expect((await findSlots(s, { startDate: 'soon', endDate: MONDAY, duration: 60 })).status).toBe(400);
    expect((await findSlots(s, { startDate: MONDAY, endDate: '2027-02-31', duration: 60 })).status).toBe(400);
  });

  it.each([
    // Fixed times 08:00, 09:45 and 11:30; the instructor teaches 09:30-10:40.
    ['the school wants 45 minutes', { buffer: 45, backToBack: false }, ['11:30']],
    ['back-to-back is allowed', { buffer: 45, backToBack: true }, ['08:00', '11:30']],
  ])('the buffer: %s', async (_name, settings, expected) => {
    const s = await school(settings);
    const [instructorId, a, b] = [await s.instructor([{ from: '08:00', to: '13:00' }]), await s.student(), await s.student()];
    await s.lesson({ instructorId, studentId: a, date: MONDAY, from: '09:30', to: '10:40' });
    expect(starts(await calendar(s, MONDAY, MONDAY, { studentId: b }))).toEqual(expected);
  });

  it("the buffer is the instructor's: the student's lesson with someone else only blocks its own time", async () => {
    const s = await school({ buffer: 30 });
    const [i1, i2, studentId] = [await s.instructor([{ from: '08:00', to: '12:00' }]), await s.instructor(), await s.student()];
    await s.lesson({ instructorId: i2, studentId, date: MONDAY, from: '09:00', to: '09:30' });
    expect(starts(await calendar(s, MONDAY, MONDAY, { instructorId: i1, studentId }))).toEqual(['08:00', '09:30', '11:00']);
  });

  it('an instructor at the daily maximum offers nothing; a cancelled lesson or the one being moved does not count', async () => {
    const s = await school({ buffer: 0, maxPerDay: 5 });
    const [instructorId, a, b, c] = [await s.instructor([{ from: '08:00', to: '13:00', max: 2 }]), await s.student(), await s.student(), await s.student()];
    await s.lesson({ instructorId, studentId: a, date: MONDAY, from: '15:00', to: '16:00' });
    await s.lesson({ instructorId, studentId: b, date: MONDAY, from: '17:00', to: '18:00', status: 'cancelled' });
    expect(starts(await calendar(s, MONDAY, MONDAY))).toEqual(['08:00', '09:00']);
    const second = await s.lesson({ instructorId, studentId: b, date: MONDAY, from: '17:00', to: '18:00' });
    expect(await calendar(s, MONDAY, '2027-05-04', { studentId: c })).toHaveLength(2); // Tuesday's
    expect(starts(await calendar(s, MONDAY, MONDAY, { excludeLessonId: second }))).toEqual(['08:00', '09:00']);
  });

  it("two overlapping blocks of hours: the maximum is the booking check's", async () => {
    const s = await school({ buffer: 0, maxPerDay: 5 });
    const [instructorId, a] = [await s.instructor([{ from: '08:00', to: '12:00', max: 4 }, { from: '10:00', to: '12:00', max: 1 }]), await s.student()];
    await s.lesson({ instructorId, studentId: a, date: MONDAY, from: '18:00', to: '19:00' });
    expect(starts(await calendar(s, MONDAY, MONDAY))).toEqual(['08:00', '09:00']);
  });

  // Both daylight-saving weeks, on servers either side of the date line.
  describe.each([['spring forward', '2027-03-08', '2027-03-14'], ['fall back', '2027-11-01', '2027-11-07']])('a busy week, %s', (_week, monday, sunday) => {
    it.each(['UTC', 'Asia/Tokyo', 'Pacific/Pago_Pago', 'America/New_York'])('server in %s: offered is exactly what the booking check takes', async (zone) => {
      const BUFFER = 15;
      const s = await school({ buffer: BUFFER, maxPerDay: 6, perStudent: 1 });
      // Midnight to 6 AM too, across the hour that is skipped or repeated.
      const hours = [{ from: '00:00', to: '06:00' }, { from: '08:00', to: '18:00', max: 5 }, { from: '19:00', to: '22:00' }];
      const instructors = [await s.instructor(hours), await s.instructor(hours), await s.instructor(hours)];
      const students = [await s.student(), await s.student(), await s.student()];
      const dates = Array.from({ length: 7 }, (_, n) => new Date(Date.parse(monday) + n * 86400000).toISOString().slice(0, 10));
      expect(dates[6]).toBe(sunday);
      for (const [d, date] of dates.entries()) {
        for (const [i, instructorId] of instructors.entries()) {
          for (let n = 0; n <= (d + i * 2) % 6; n++) {
            const from = 60 + n * 200 + d * 25 + i * 35;
            const text = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
            await s.lesson({ instructorId, studentId: students[(n + d) % 3], date, from: text(from), to: text(from + 50), status: n % 4 === 3 ? 'no_show' : 'scheduled' });
          }
        }
      }
      await s.timeOff({ instructorId: instructors[0], first: dates[1], last: dates[2] });
      await s.timeOff({ instructorId: instructors[1], first: dates[5], last: dates[6], from: '12:00', to: '15:00' });
      await s.timeOff({ instructorId: instructors[1], first: dates[6], last: dates[6], from: '01:00', to: '02:00' });
      const newcomer = await s.student();

      process.env.TZ = zone;
      clockAt(toUtc(dates[0], '12:20', LA));
      const offered = new Set((await calendar(s, dates[0], dates[6], { studentId: newcomer })).map((x) => `${x.instructorId} ${x.date} ${x.startTimeLocal}`));

      const taken = new Set<string>();
      for (const date of dates) {
        for (const instructorId of instructors) {
          for (const [from, to, max] of [[0, 360, 6], [480, 1080, 5], [1140, 1320, 6]]) {
            for (let n = 0, at = from; n < max && at + 60 <= to; n++, at += 60 + BUFFER) {
              const text = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
              const start = toUtc(date, text(at), LA);
              const { valid } = await scheduling.validateLessonBooking(s.tenantId, instructorId, newcomer, null, start, toUtc(date, text(at + 60), LA));
              if (valid && start.getTime() > Date.now()) taken.add(`${instructorId} ${date} ${text(at)}`);
            }
          }
        }
      }
      expect([...offered].sort()).toEqual([...taken].sort());
      expect(offered.size).toBeGreaterThan(40);
    });
  });
});
