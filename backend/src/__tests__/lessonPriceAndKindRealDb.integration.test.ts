import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §119: a moved lesson keeps its
 * price and what the student owes, and a lesson's kind can't be chosen or
 * changed. The bodies are SmartBookingForm's and LessonDetailsPanel's own.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const REFUSED = 'Lessons are behind the wheel. Drivers ed is booked in Classroom.';

vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: vi.fn(async () => undefined) } }));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<typeof import('../services/googleCalendarSyncService')>()),
  syncLessonToGoogle: vi.fn(async () => undefined),
  removeLessonEventFromInstructorCalendar: vi.fn(async () => undefined),
  queueStudentCalendarResync: vi.fn(async () => undefined),
}));

const DAY = '2027-05-03';
const OLD_KINDS = ['classroom', 'road_test_prep'];

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the price and the kind of a lesson', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let enrollments: typeof import('../services/enrollmentService');
  let school: BookingSchool;
  let staff: string;
  let [dana, ben] = ['', ''];

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    enrollments = await import('../services/enrollmentService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    school = await createBookingSchool(pool, { buffer: 0, maxPerDay: 50 });
    await pool.query('UPDATE tenant_settings SET default_lesson_cost = 150, de_discount_amount = 25 WHERE tenant_id = $1', [school.tenantId]);
    [dana, ben] = [await school.instructor(), await school.instructor()];
    const email = `staff-${crypto.randomUUID()}@example.com`;
    staff = (await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Fake Staff') RETURNING id`, [email, `$2b$10$${'x'.repeat(53)}`])).rows[0].id;
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'staff', 'active')`, [staff, school.tenantId]);
  });
  afterEach(() => pool.query('DELETE FROM lessons WHERE tenant_id = $1', [school.tenantId]));
  afterAll(async () => {
    await school.remove();
    await pool.query('DELETE FROM users WHERE id = $1', [staff]);
    await pool.end();
    await appPool.end();
  });

  const send = (method: 'post' | 'put', path: string, body: object) =>
    request(app)[method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${jwt.sign({ userId: staff, tenantId: school.tenantId, email: 'staff@example.com', role: 'staff', tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`)
      .send(body);

  /** A time of SmartBookingForm. */
  const at = (hour: number, more: { instructorId?: string; date?: string; hours?: number } = {}) => ({
    instructorId: more.instructorId ?? dana, date: more.date ?? DAY,
    startTime: `${String(hour).padStart(2, '0')}:00:00`, endTime: `${String(hour + (more.hours ?? 1)).padStart(2, '0')}:00:00`, duration: (more.hours ?? 1) * 60,
  });
  const newLesson = (studentId: string, more: object = {}) => ({
    ...at(8), lessonType: 'behind_wheel', cost: 150, pickupAddress: '1 Test St, San Diego, CA, 92101', studentId, vehicleId: null, lessonNumber: 1, ...more,
  });
  /** What the form sends to move a lesson: no kind, and no price unless somebody changed it. */
  const move = (id: string, time: object, more: object = {}) =>
    send('put', `/lessons/${id}`, { ...time, pickupAddress: '1 Test St, San Diego, CA, 92101', ...more });
  /** What the details panel sends. */
  const panel = (more: object = {}) => ({ cost: 70, pickupAddress: null, vehicleId: null, notes: 'Bring glasses', lessonNumber: 3, ...more });

  const stored = async (id: string) => (await pool.query('SELECT * FROM lessons WHERE id = $1', [id])).rows[0];
  const count = async () => Number((await pool.query('SELECT count(*) FROM lessons WHERE tenant_id = $1', [school.tenantId])).rows[0].count);
  const booked = async (more: object = {}, studentId?: string) => {
    const res = await send('post', '/lessons', newLesson(studentId ?? (await school.student()), more));
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  /** One saved before this rule: only the database can still make it. */
  const older = async (lessonType: string) => {
    const id = await school.lesson({ instructorId: dana, studentId: await school.student(), date: '2027-05-04', from: '08:00', to: '09:00' });
    await pool.query('UPDATE lessons SET lesson_type = $2, cost = 70 WHERE id = $1', [id, lessonType]);
    return id;
  };
  const balance = async (studentId: string) => {
    const active = await enrollments.getActiveDriverTrainingEnrollment(studentId, school.tenantId);
    return (await enrollments.getEnrollmentByIdWithProgress(active!.id, school.tenantId, { dateOfBirth: null } as never))!.paymentSummary;
  };

  it('a $70 lesson in a $150 school is still $70 after two moves, with another day, length, instructor and pickup', async () => {
    const studentId = await school.student();
    const id = await booked({ cost: 70 }, studentId);
    const owed = await balance(studentId);
    expect(owed).toMatchObject({ outstandingBalance: 70 });
    expect((await move(id, at(10, { date: '2027-05-05' }))).status).toBe(200);
    expect(await stored(id)).toMatchObject({ cost: '70.00', start_time: '10:00:00' });
    expect((await move(id, at(12, { instructorId: ben, hours: 2 }), { pickupAddress: '9 School Rd, San Diego, CA 92102' })).status).toBe(200);
    expect(await stored(id)).toMatchObject({ cost: '70.00', start_time: '12:00:00', duration: '120.00', instructor_id: ben, pickup_address: '9 School Rd, San Diego, CA 92102', de_discount_applied: null });
    expect(await balance(studentId)).toEqual(owed);
  });

  it('the drivers ed discount is not taken off again and not put back', async () => {
    const studentId = await school.student();
    await pool.query(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, completed, de_delivery_mode) VALUES ($1, $2, 'driver_education', 'completed', 30, true, 'online')`, [school.tenantId, studentId]);
    const id = await booked({ cost: 95 }, studentId);
    expect(await stored(id)).toMatchObject({ cost: '70.00', de_discount_applied: '25.00' });
    const owed = await balance(studentId);
    for (const hour of [10, 12]) {
      expect((await move(id, at(hour))).status).toBe(200);
      expect(await stored(id)).toMatchObject({ cost: '70.00', de_discount_applied: '25.00' });
    }
    expect(await balance(studentId)).toEqual(owed);
  });

  it.each([[80, '80.00'], [0, '0.00']])('a price of %d typed while moving is saved', async (cost, saved) => {
    const id = await booked({ cost: 70 });
    expect((await move(id, at(10), { cost })).status).toBe(200);
    expect((await stored(id)).cost).toBe(saved);
  });

  describe('a new lesson', () => {
    it.each([['no kind', undefined], ['null', null], ['behind_wheel', 'behind_wheel']])('%s: behind the wheel', async (_, lessonType) => {
      expect((await stored(await booked({ lessonType }))).lesson_type).toBe('behind_wheel');
    });

    it.each([...OLD_KINDS, 'road_test', 'observation', 'Behind_Wheel', '', 7])('%j is refused in plain words, and nothing is saved', async (lessonType) => {
      const studentId = await school.student();
      const before = await count();
      const res = await send('post', '/lessons', newLesson(studentId, { lessonType }));
      expect([res.status, res.body.success, res.body.error]).toEqual([400, false, REFUSED]);
      expect(await count()).toBe(before);
    });
  });

  describe('a saved lesson', () => {
    it.each(OLD_KINDS)('%s stays that when its details are saved, when it is moved and when the same kind is repeated', async (kind) => {
      const id = await older(kind);
      expect((await send('put', `/lessons/${id}`, panel())).status).toBe(200);
      expect(await stored(id)).toMatchObject({ lesson_type: kind, notes: 'Bring glasses', cost: '70.00' });
      expect((await move(id, at(14))).status).toBe(200);
      expect(await stored(id)).toMatchObject({ lesson_type: kind, start_time: '14:00:00', cost: '70.00' });
      // A window that was open before the update still sends it.
      expect((await send('put', `/lessons/${id}`, panel({ lessonType: kind, notes: 'Twice' }))).status).toBe(200);
      expect(await stored(id)).toMatchObject({ lesson_type: kind, notes: 'Twice' });
    });

    it.each([
      ['behind_wheel', 'classroom'], ['behind_wheel', 'road_test_prep'], ['behind_wheel', 'road_test'], ['behind_wheel', 'observation'], ['behind_wheel', ''],
      ['classroom', 'behind_wheel'], ['classroom', 'road_test_prep'], ['road_test_prep', 'behind_wheel'],
    ])('%s can not become %j: refused, and nothing at all is saved', async (kind, lessonType) => {
      const id = await older(kind);
      const before = await stored(id);
      for (const body of [panel({ lessonType, cost: 99 }), { ...at(16), cost: 99, lessonType }]) {
        const res = await send('put', `/lessons/${id}`, body);
        expect([res.status, res.body.success, res.body.error]).toEqual([400, false, REFUSED]);
        expect(await stored(id)).toEqual(before);
      }
    });

    it('null is no kind: the rest is saved', async () => {
      const id = await older('classroom');
      expect((await send('put', `/lessons/${id}`, panel({ lessonType: null }))).status).toBe(200);
      expect(await stored(id)).toMatchObject({ lesson_type: 'classroom', notes: 'Bring glasses' });
    });
  });
});
