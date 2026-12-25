import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof that a cancelled or no-show lesson can't take its time
 * back when someone else has it now (docs/ARCHITECTURE.md §107).
 * Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const ROUNDS = 20;

const outside = vi.hoisted(() => ({ google: vi.fn(), googleStudent: vi.fn() }));
vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: async () => false } }));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<object>()), syncLessonToGoogle: outside.google, queueStudentCalendarResync: outside.googleStudent,
}));

const day = (n: number) => new Date(Date.UTC(2027, 5, 1 + n)).toISOString().slice(0, 10);
const FIX = { allowCorrection: true };

describe.runIf(TEST_DATABASE_URL)('real-Postgres: a corrected lesson and its time', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: import('express').Express;
  let lessons: typeof import('../services/lessonService');
  const schools: CorrectionSchool[] = [];
  const school = async (options?: Parameters<typeof createCorrectionSchool>[2]) => {
    const made = await createCorrectionSchool(pool, app, options);
    schools.push(made);
    return made;
  };

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    lessons = await import('../services/lessonService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
  });
  beforeEach(() => {
    outside.google.mockReset().mockResolvedValue(undefined);
    outside.googleStudent.mockReset().mockResolvedValue(undefined);
  });
  afterAll(async () => {
    for (const s of schools) await s.removeAll();
    await pool.end();
    await appPool.end();
  });

  const book = (s: CorrectionSchool, b: { instructorId: string; studentId: string; vehicleId?: string | null; date: string; from: string; to: string }) =>
    lessons.createLesson(s.tenantId, {
      studentId: b.studentId, instructorId: b.instructorId, vehicleId: b.vehicleId ?? null, date: b.date,
      startTime: `${b.from}:00`, endTime: `${b.to}:00`, duration: 120, lessonType: 'behind_wheel', cost: 0, pickupAddress: null, notes: undefined, lessonNumber: null,
    } as never);

  /** A lesson that gave its time up, 12:00 to 14:00, and one that took it, 12:30 to 14:30. */
  async function taken(s: CorrectionSchool, shared: 'instructor' | 'student' | 'car', status = 'no_show', date = day(0)) {
    const [i, i2, st, st2, car, car2] = [await s.instructor(), await s.instructor(), await s.student(), await s.student(), await s.car(), await s.car()];
    await pool.query(`UPDATE instructors SET full_name = 'Marcus Webb' WHERE id = $1`, [i]);
    await pool.query(`UPDATE students SET full_name = 'Ann Lee' WHERE id = $1`, [st]);
    const id = await s.lesson({ instructorId: i, studentId: st, vehicleId: car, date, from: '12:00', to: '14:00', status });
    await s.lesson({
      instructorId: shared === 'instructor' ? i : i2, studentId: shared === 'student' ? st : st2, vehicleId: shared === 'car' ? car : car2,
      date, from: '12:30', to: '14:30',
    });
    return id;
  }

  describe('to completed', () => {
    it.each([
      ['instructor', /^Marcus Webb already has another lesson from 12:30 PM to 2:30 PM that day\.$/],
      ['student', /^Ann Lee already has another lesson from 12:30 PM to 2:30 PM that day\.$/],
      ['car', /^The car \(Toyota Corolla, .+\) already has another lesson from 12:30 PM to 2:30 PM that day\.$/],
    ] as const)('the same %s has another lesson: refused in plain words, nothing changes', async (shared, words) => {
      const s = await school();
      for (const status of ['no_show', 'cancelled']) {
        const id = await taken(s, shared, status, day(status === 'no_show' ? 0 : 1));
        await s.addFee(id, 'outstanding');
        const before = await s.everything();
        for (const res of [
          await s.mark(id, 'complete', { ...FIX, ...(status === 'no_show' && { waiveFee: true }) }),
          await s.mark(id, 'complete', FIX, 'staff'),
          await s.send('put', `/lessons/${id}`, 'staff', { status: 'completed' }),
        ]) {
          expect(res.status).toBe(409);
          expect(res.body.error).toMatch(words);
        }
        expect(await s.everything()).toBe(before);
      }
      expect(outside.google).not.toHaveBeenCalled();
    });

    it('lessons that only touch, or hold no time, or are on another day or school: allowed', async () => {
      const [s, other] = [await school(), await school()];
      const [i, st, car] = [await s.instructor(), await s.student(), await s.car()];
      const at = (from: string, to: string, status = 'scheduled', date = day(0)) => s.lesson({ instructorId: i, studentId: st, vehicleId: car, date, from, to, status });
      const id = await at('12:00', '14:00', 'no_show');
      await at('10:00', '12:00');
      await at('14:00', '16:00');
      await at('12:00', '14:00', 'cancelled');
      await at('12:00', '14:00', 'no_show');
      await at('12:00', '14:00', 'scheduled', day(1));
      await other.lesson({ instructorId: other.mine, studentId: await other.student(), date: day(0), from: '12:00', to: '14:00' });
      expect((await s.mark(id, 'complete', FIX)).status).toBe(200);
      expect((await s.row(id)).status).toBe('completed');
    });

    it('a longer lesson around it, and a shorter one inside it, are both in the way', async () => {
      const s = await school();
      for (const [n, from, to] of [[0, '11:00', '15:00'], [1, '12:30', '13:00']] as const) {
        const [i, st] = [await s.instructor(), await s.student()];
        const id = await s.lesson({ instructorId: i, studentId: st, date: day(n), from: '12:00', to: '14:00', status: 'cancelled' });
        await s.lesson({ instructorId: i, studentId: await s.student(), date: day(n), from, to, status: 'completed' });
        expect((await s.mark(id, 'complete', FIX)).status).toBe(409);
      }
    });

    it('only overlap counts: not hours, time off, buffer or the daily maximum', async () => {
      const s = await school();
      await pool.query('UPDATE scheduling_settings SET default_max_students_per_day = 1, buffer_time_between_lessons = 60 WHERE tenant_id = $1', [s.tenantId]);
      await pool.query('UPDATE tenant_settings SET max_lessons_per_student_per_day = 1 WHERE tenant_id = $1', [s.tenantId]);
      const [i, st] = [await s.instructor([{ from: '08:00', to: '09:00' }]), await s.student()];
      await s.timeOff({ instructorId: i, first: '2026-03-10', last: '2026-03-10' });
      const id = await s.lesson({ instructorId: i, studentId: st, date: '2026-03-10', from: '12:00', to: '14:00', status: 'no_show' });
      await s.lesson({ instructorId: i, studentId: st, date: '2026-03-10', from: '14:15', to: '16:00', status: 'completed' });
      expect((await s.mark(id, 'complete', FIX)).status).toBe(200);
      const viaEdit = await s.lesson({ instructorId: i, studentId: st, date: '2026-03-10', from: '09:00', to: '11:00', status: 'cancelled' });
      expect((await s.send('put', `/lessons/${viaEdit}`, 'staff', { status: 'completed' })).status).toBe(200);
    });

    it('a lesson that never gave up its time is not checked', async () => {
      const s = await school();
      const id = await taken(s, 'instructor', 'scheduled');
      expect((await s.mark(id, 'complete', { allowCorrection: false })).status).toBe(200);
      expect((await s.mark(id, 'complete', FIX)).status).toBe(200);
    });

    it('between cancelled and no-show there is nothing to check', async () => {
      const s = await school();
      const id = await taken(s, 'instructor');
      expect((await s.mark(id, 'cancel', FIX)).status).toBe(200);
      expect((await s.mark(id, 'no-show', FIX)).status).toBe(200);
    });

    it('a correction and a new booking for the same time, at once: never both', async () => {
      const s = await school();
      const won = { correction: 0, booking: 0 };
      for (let n = 0; n < ROUNDS; n++) {
        const [i, st, st2] = [await s.instructor(), await s.student(), await s.student()];
        const id = await s.lesson({ instructorId: i, studentId: st, date: day(n), from: '12:00', to: '14:00', status: 'no_show' });
        const booking = () => book(s, { instructorId: i, studentId: st2, date: day(n), from: '13:00', to: '15:00' });
        const correction = () => (n % 4 < 2
          ? lessons.completeLesson(id, s.tenantId, s.users.owner, true)
          : lessons.updateLesson(id, s.tenantId, { status: n % 4 === 2 ? 'scheduled' : 'completed' } as never));
        // Sent 0 to 16 ms apart, so that each one gets there first in some rounds.
        const later = new Promise((done) => setTimeout(done, (n % 5) * 4));
        const results = await Promise.allSettled([booking(), later.then(correction)]);
        const lost = results.filter((r) => r.status === 'rejected');
        expect(lost.map((r) => r.reason.statusCode ?? r.reason.message)).toEqual([409]);
        const live = await s.live(day(n));
        expect(live).toHaveLength(1);
        won[live[0].id === id ? 'correction' : 'booking']++;
      }
      expect(won.correction + won.booking).toBe(ROUNDS);
      // No connection, and so no lock, is left behind.
      expect([appPool.waitingCount, appPool.totalCount - appPool.idleCount]).toEqual([0, 0]);
    });

    it('two lessons that gave up the same time, corrected at once: one gets it', async () => {
      const s = await school();
      for (let n = 0; n < ROUNDS; n++) {
        const i = await s.instructor();
        const pair = [];
        for (let k = 0; k < 2; k++) pair.push(await s.lesson({ instructorId: i, studentId: await s.student(), date: day(n), from: '12:00', to: '14:00', status: 'cancelled' }));
        const codes = (await Promise.all(pair.map((id) => s.mark(id, 'complete', FIX)))).map((r) => r.status);
        expect(codes.sort()).toEqual([200, 409]);
        expect(await s.live(day(n))).toHaveLength(1);
      }
    });

    it('after a refusal no lock is left: the time can be booked and corrected', async () => {
      const s = await school();
      const [i, st, st2] = [await s.instructor(), await s.student(), await s.student()];
      const id = await s.lesson({ instructorId: i, studentId: st, date: day(0), from: '12:00', to: '14:00', status: 'no_show' });
      const blocker = await s.lesson({ instructorId: i, studentId: st2, date: day(0), from: '12:00', to: '14:00' });
      expect((await s.mark(id, 'complete', FIX)).status).toBe(409);
      expect((await s.send('put', `/lessons/${id}`, 'staff', { status: 'scheduled' })).status).toBe(409);
      expect(appPool.totalCount - appPool.idleCount).toBe(0);
      await book(s, { instructorId: i, studentId: st2, date: day(0), from: '16:00', to: '18:00' });
      expect((await s.mark(blocker, 'cancel', { allowCorrection: false })).status).toBe(200);
      expect((await s.mark(id, 'complete', FIX)).status).toBe(200);
    });
  });

  describe('back to scheduled', () => {
    it.each(['instructor', 'student', 'car'] as const)('the same %s has another lesson: refused, nothing changes', async (shared) => {
      const s = await school();
      const id = await taken(s, shared);
      const before = await s.everything();
      const res = await s.send('put', `/lessons/${id}`, 'staff', { status: 'scheduled' });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/already has another lesson from 12:30 PM to 2:30 PM that day\./);
      expect(await s.everything()).toBe(before);
    });

    it('runs the whole booking check, not only overlap', async () => {
      const s = await school();
      const st = await s.student();
      const put = (id: string) => s.send('put', `/lessons/${id}`, 'staff', { status: 'scheduled' });
      const cases: Array<[string, string]> = [];

      const closed = await s.instructor([{ from: '08:00', to: '09:00' }]);
      cases.push([await s.lesson({ instructorId: closed, studentId: st, date: day(0), from: '12:00', to: '14:00', status: 'cancelled' }), 'outside_working_hours']);
      const away = await s.instructor();
      await s.timeOff({ instructorId: away, first: day(1), last: day(1) });
      cases.push([await s.lesson({ instructorId: away, studentId: st, date: day(1), from: '12:00', to: '14:00', status: 'no_show' }), 'time_off']);
      const tight = await s.instructor();
      await s.lesson({ instructorId: tight, studentId: await s.student(), date: day(2), from: '14:10', to: '16:00' });
      cases.push([await s.lesson({ instructorId: tight, studentId: st, date: day(2), from: '12:00', to: '14:00', status: 'cancelled' }), 'buffer_violation']);
      const full = await s.instructor([{ from: '06:00', to: '22:00', max: 1 }]);
      await s.lesson({ instructorId: full, studentId: await s.student(), date: day(3), from: '18:00', to: '20:00' });
      cases.push([await s.lesson({ instructorId: full, studentId: st, date: day(3), from: '12:00', to: '14:00', status: 'no_show' }), 'capacity_reached']);

      for (const [id, type] of cases) {
        const res = await put(id);
        expect([res.status, res.body.conflictType]).toEqual([409, type]);
      }
    });

    it('free: allowed, and it does not trip over itself', async () => {
      const s = await school();
      await pool.query('UPDATE scheduling_settings SET default_max_students_per_day = 1 WHERE tenant_id = $1', [s.tenantId]);
      const id = await s.lesson({ instructorId: await s.instructor(), studentId: await s.student(), date: day(0), from: '12:00', to: '14:00', status: 'cancelled' });
      expect((await s.send('put', `/lessons/${id}`, 'staff', { status: 'scheduled' })).status).toBe(200);
      expect((await s.row(id)).status).toBe('scheduled');
    });

    it('a cancel that gets in just before the edit is seen: the status is read under the lock', async () => {
      const s = await school();
      for (let n = 0; n < ROUNDS; n++) {
        const id = await taken(s, 'instructor', 'scheduled', day(n));
        // The edit reads "scheduled"; the cancel commits first.
        const holder = await pool.connect();
        try {
          await holder.query('BEGIN');
          await holder.query(`UPDATE lessons SET status = 'cancelled' WHERE id = $1`, [id]);
          const edit = lessons.updateLesson(id, s.tenantId, { status: 'scheduled' } as never).then(() => 200, (e) => e.statusCode ?? e.message);
          await new Promise((r) => setTimeout(r, 25));
          await holder.query('COMMIT');
          expect(await edit).toBe(409);
        } finally {
          holder.release();
        }
        expect((await s.row(id)).status).toBe('cancelled');
      }
    });
  });

  it('notes and other fields can be changed on any lesson, whoever has its time', async () => {
    const s = await school();
    for (const [n, status] of ['cancelled', 'no_show', 'completed', 'scheduled'].entries()) {
      const id = await taken(s, 'instructor', status, day(n));
      expect((await s.send('put', `/lessons/${id}`, 'staff', { notes: `note ${n}` })).status).toBe(200);
      // An edit that sends the status it already has.
      expect((await s.send('put', `/lessons/${id}`, 'staff', { status, lessonNumber: 3, cost: 10 })).status).toBe(200);
      expect(await s.row(id)).toMatchObject({ status, notes: `note ${n}` });
    }
  });
});
