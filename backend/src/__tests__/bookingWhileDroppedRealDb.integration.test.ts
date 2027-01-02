import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof that no lesson is booked on a program that stops at the
 * same moment (docs/ARCHITECTURE.md §106). The program is stopped in an open
 * transaction, as a drop does; the booking has to wait for it and be refused.
 */
vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../services/googleCalendarSyncService', () => ({
  syncLessonToGoogle: vi.fn().mockResolvedValue(undefined),
  removeLessonEventFromInstructorCalendar: vi.fn().mockResolvedValue(undefined),
  queueStudentCalendarResync: vi.fn().mockResolvedValue(undefined),
}));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.runIf(TEST_DATABASE_URL)('real-Postgres: a booking while the program is being stopped', () => {
  // Its own: the record of a drop can't be deleted afterwards.
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let lessons: typeof import('../services/lessonService');
  let closeOut: typeof import('../services/closeOutService');
  let school: BookingSchool;

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url));
    vi.resetModules();
    lessons = await import('../services/lessonService');
    closeOut = await import('../services/closeOutService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url });
    school = await createBookingSchool(pool);
  });

  afterAll(async () => {
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  const one = (studentId: string, instructorId: string, date: string) =>
    lessons.createLesson(school.tenantId, {
      studentId, instructorId, vehicleId: null, date, startTime: '10:00:00', endTime: '12:00:00', duration: 120,
      lessonType: 'behind_wheel', cost: 0, pickupAddress: null, notes: undefined, lessonNumber: null,
    });
  const several = (studentId: string, instructorId: string, date: string) =>
    lessons.createSeveralLessons(school.tenantId, {
      studentId, duration: 120, cost: 0, notes: undefined,
      lessons: [{ date, startTime: '10:00', endTime: '12:00', instructorId, vehicleId: null }],
    } as never);

  it.each([['one lesson', one], ['several lessons', several]])('%s: refused, and nothing is saved', async (_name, book) => {
    const [studentId, instructorId] = [await school.student(), await school.instructor()];
    const date = '2027-06-01';
    const stopping = await pool.connect();
    try {
      await stopping.query('BEGIN');
      await stopping.query(`UPDATE enrollments SET status = 'withdrawn' WHERE student_id = $1 AND tenant_id = $2`, [studentId, school.tenantId]);
      const { pid } = (await stopping.query('SELECT pg_backend_pid() AS pid')).rows[0];

      let settled = false;
      const booking = book(studentId, instructorId, date).then(() => 'saved', (error) => error).finally(() => { settled = true; });
      // Go on once the booking waits for the stopped program (or was, wrongly, saved).
      await vi.waitUntil(async () => settled
        || (await pool.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rows.length > 0,
      { timeout: 5000 });
      await stopping.query('COMMIT');

      expect(await booking).toMatchObject({ statusCode: 400, message: 'The program of this student changed in the meantime. Look at it again.' });
    } finally {
      stopping.release();
    }
    expect((await school.live(date)).filter((l) => l.student_id === studentId)).toEqual([]);
  });

  it('a real drop and a booking at the same moment never leave a dropped student with a lesson', async () => {
    const instructorId = await school.instructor();
    const userId = (await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Fake Office') RETURNING id`,
      [`drop-${Date.now()}-${process.pid}@example.com`, 'x'.repeat(60)]
    )).rows[0].id;
    for (let n = 0; n < 10; n++) {
      const studentId = await school.student();
      const date = `2027-07-${String(n + 1).padStart(2, '0')}`;
      const [dropped] = await Promise.allSettled([
        closeOut.closeOutStudent(school.tenantId, studentId, userId, {
          reasonCode: 'moved_away', expectedOutstanding: 0, expectedFutureLessonIds: [],
        } as never),
        one(studentId, instructorId, date),
      ]);
      const booked = (await school.live(date)).length;
      // Either the drop came first and there is no lesson, or the drop saw a
      // lesson it hadn't shown and asked to look again.
      if (dropped.status === 'fulfilled') expect(booked).toBe(0);
      else expect([dropped.reason.statusCode, booked]).toEqual([409, 1]);
    }
  });
});
