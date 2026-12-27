import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { readFileSync } from 'fs';
import path from 'path';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §121: only behind-the-wheel
 * lessons count toward the driving hours, and every place says the same. Older
 * lessons of another kind are written straight to the database: nothing else
 * can still make one (§119). Fake schools and names only.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TZ = 'America/Los_Angeles';

vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: vi.fn(async () => undefined) } }));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<typeof import('../services/googleCalendarSyncService')>()),
  syncLessonToGoogle: vi.fn(async () => undefined),
  removeLessonEventFromInstructorCalendar: vi.fn(async () => undefined),
  queueStudentCalendarResync: vi.fn(async () => undefined),
}));

type Kind = 'behind_wheel' | 'classroom' | 'road_test_prep';
type Status = 'scheduled' | 'completed' | 'cancelled' | 'no_show';
type L = [kind: Kind, minutes: number, status?: Status, cost?: number];
const OLDER: Kind[] = ['classroom', 'road_test_prep'];
const DRIVES: L[] = [['behind_wheel', 120], ['behind_wheel', 120]];

interface School { tid: string; owner: string; instructorId: string }
interface Seeded { school: School; studentId: string; enrollmentId: string; lessonIds: string[] }

describe.runIf(TEST_DATABASE_URL)('real-Postgres: only driving counts as driving', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let school: School;
  let other: School;
  const tenants: string[] = [];
  const users: string[] = [];

  const localDay = (days: number) => {
    const d = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const birth = (age: number) => {
    const today = localDay(-30);
    return `${Number(today.slice(0, 4)) - age}${today.slice(4).replace('02-29', '02-28')}`;
  };

  async function insert(table: string, values: Record<string, unknown>): Promise<string> {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  }

  async function makeSchool(): Promise<School> {
    const mark = crypto.randomUUID();
    const tid = await insert('tenants', { name: `Driving ${mark}`, slug: `driving-${mark}`, email: `${mark}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, standard_lesson_length_minutes) VALUES ($1, 'Driving', $2, 120)`, [tid, TZ]);
    const instructorId = await insert('instructors', { tenant_id: tid, full_name: 'Ivy Instructor', email: `i-${mark}@example.com`, phone: '555-0199', hire_date: '2026-01-01', hourly_rate: 30 });
    const owner = await insert('users', { email: `o-${mark}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: 'Fake Owner' });
    users.push(owner);
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'owner', 'active')`, [owner, tid]);
    return { tid, owner, instructorId };
  }

  /** Completed lessons are on the last days, booked ones on the next. Free, unless a cost is given: then Pay would come before Book. */
  async function seed(lessons: L[], over: { age?: number; enrollment?: Record<string, unknown>; at?: School } = {}): Promise<Seeded> {
    const at = over.at ?? school;
    const studentId = await insert('students', { tenant_id: at.tid, full_name: 'Fay Fake', first_name: 'Fay', last_name: 'Fake', date_of_birth: birth(over.age ?? 16) });
    const guardianId = await insert('guardians', { tenant_id: at.tid, first_name: 'Gil', last_name: 'Fake', phone: '555-0101' });
    await insert('student_guardians', { tenant_id: at.tid, student_id: studentId, guardian_id: guardianId, is_primary: true });
    const enrollmentId = await insert('enrollments', { tenant_id: at.tid, student_id: studentId, program_type: 'driver_training', status: 'active', hours_required: 6, enrollment_date: localDay(-40), ...over.enrollment });
    const lessonIds: string[] = [];
    for (const [i, [kind, minutes, status = 'completed', cost = 0]] of lessons.entries()) {
      lessonIds.push(await insert('lessons', {
        tenant_id: at.tid, instructor_id: at.instructorId, enrollment_id: enrollmentId, date: localDay(status === 'scheduled' ? i + 1 : i - lessons.length),
        start_time: '09:00', end_time: `${9 + Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`, duration: minutes, lesson_type: kind, cost, status,
      }));
    }
    return { school: at, studentId, enrollmentId, lessonIds };
  }

  const auth = (s: School) => `Bearer ${jwt.sign({ userId: s.owner, tenantId: s.tid, email: 'o@example.com', role: 'owner', tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`;
  const get = async (s: School, url: string) => {
    const res = await request(app).get(`/api/v1${url}`).set('Authorization', auth(s));
    expect(res.status, `${url}: ${res.text}`).toBe(200);
    return res;
  };

  const listRow = async (s: Seeded) => (await get(s.school, '/students/overview?limit=100')).body.data.find((r: { id: string }) => r.id === s.studentId);
  const page = async (s: Seeded) => (await get(s.school, `/students/${s.studentId}/overview`)).body.data;
  const worksheet = async (s: Seeded) =>
    (await get(s.school, `/certificate-stock/students/${s.studentId}/btw`)).body.data.enrollments.find((e: { enrollmentId: string }) => e.enrollmentId === s.enrollmentId);
  const panel = async (s: Seeded) => (await get(s.school, `/enrollments/${s.enrollmentId}`)).body.data;
  const transcript = async (s: Seeded) => (await get(s.school, `/enrollments/${s.enrollmentId}/withdrawal-transcript`)).text;
  const checklist = async (s: Seeded) => {
    const { getCertificateChecklist } = await import('../services/certificateService');
    return getCertificateChecklist(pool, s.school.tid, s.enrollmentId);
  };
  const calendarNote = async (s: Seeded) => {
    const { getLessonForCalendarEvent, buildLessonEventContent } = await import('../services/calendarFeedService');
    return buildLessonEventContent((await getLessonForCalendarEvent(s.lessonIds[0], s.school.tid))!, TZ).description;
  };

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    [school, other] = [await makeSchool(), await makeSchool()];
  });

  afterAll(async () => {
    // Test teardown only: certificates and the audit log refuse deletes, so
    // triggers are off for THIS transaction only.
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    for (const table of ['certificates', 'audit_log', 'approval_requests']) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await client.query('COMMIT');
    client.release();
    for (const table of ['notification_queue', 'fee_flags', 'lessons', 'student_guardians', 'guardians', 'enrollments', 'students'])
      await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await pool.end();
    await appPool.end();
  });

  describe.each(OLDER)('4 driving hours and a 2-hour %s', (kind) => {
    it('completed: 4 of 6 hours, 1 lesson to go, not finished, under the hours, and the next step is Book', async () => {
      const s = await seed([...DRIVES, [kind, 120]]);
      const row = await listRow(s);
      expect(row.progress).toMatchObject({ hoursCompleted: 4, hoursScheduled: 0, hoursRequired: 6, lessonsCompleted: 2, lessonsToDo: 1, percentComplete: 67, displayLabel: '4 / 6 hrs' });
      expect([row.nextStep, row.reason.code]).toEqual(['book', 'no_lesson_booked']);
      expect(await worksheet(s)).toMatchObject({ hoursCompleted: '4.00', hoursRequired: '6.00', underRequired: true, lessonsCompleted: 2 });
    });

    it('only scheduled: the same, and it is not the lesson that was missing', async () => {
      const s = await seed([...DRIVES, [kind, 120, 'scheduled']]);
      const row = await listRow(s);
      expect(row.progress).toMatchObject({ hoursCompleted: 4, hoursScheduled: 0, lessonsCompleted: 2, lessonsToBook: 1, percentComplete: 67 });
      expect(row).toMatchObject({ nextStep: 'book', scheduledLessons: 1, scheduledDrivingLessons: 0, nextLesson: { id: s.lessonIds[2] } });
      expect(await worksheet(s)).toMatchObject({ hoursCompleted: '4.00', underRequired: true, lessonsCompleted: 2 });
      expect(await checklist(s)).toMatchObject({ lessonsStillScheduled: 0 });
    });
  });

  it('a booked drive is the missing one: nothing to book, and it is counted as scheduled', async () => {
    const s = await seed([...DRIVES, ['classroom', 120], ['behind_wheel', 120, 'scheduled']]);
    const row = await listRow(s);
    expect(row.progress).toMatchObject({ hoursCompleted: 4, hoursScheduled: 2, lessonsCompleted: 2 });
    expect(row).toMatchObject({ nextStep: null, group: 'track', scheduledLessons: 1, scheduledDrivingLessons: 1 });
    expect(await checklist(s)).toMatchObject({ lessonsStillScheduled: 1 });
  });

  it('6 driving hours and a classroom lesson: 6 of 6, not 8, and Finish', async () => {
    const s = await seed([...DRIVES, ['behind_wheel', 120], ['classroom', 120]]);
    const row = await listRow(s);
    expect(row.progress).toMatchObject({ hoursCompleted: 6, lessonsCompleted: 3, lessonsToDo: 0, percentComplete: 100 });
    expect(row.nextStep).toBe('finish');
    expect(await worksheet(s)).toMatchObject({ hoursCompleted: '6.00', underRequired: false, lessonsCompleted: 3 });
  });

  it('6 driving hours, a classroom lesson still on the calendar: nothing to book, and not Finish yet, as before', async () => {
    const s = await seed([...DRIVES, ['behind_wheel', 120], ['classroom', 120, 'scheduled']]);
    expect(await listRow(s)).toMatchObject({ nextStep: null, group: 'track' });
  });

  it('an adult: older lessons of another kind are neither done nor booked', async () => {
    const s = await seed([...DRIVES, ['classroom', 120], ['road_test_prep', 60, 'scheduled'], ['behind_wheel', 120, 'no_show']], { age: 30 });
    const row = await listRow(s);
    expect(row.progress).toMatchObject({ track: 'lessons', lessonsCompleted: 2, lessonsBooked: 3, lessonsRequired: 3, lessonsPercent: 67, displayLabel: '2 of 3 lessons (67%)' });
    const none = await seed([['classroom', 120]], { age: 30 });
    expect((await listRow(none)).progress).toMatchObject({ lessonsCompleted: 0, lessonsBooked: 0, displayLabel: 'No lessons booked' });
  });

  it('every place says the same about the same student', async () => {
    const s = await seed([...DRIVES, ['classroom', 120]]);
    const progress = { hoursCompleted: 4, hoursScheduled: 0, hoursRequired: 6, hoursToDo: 2, hoursToBook: 2, lessonsCompleted: 2, lessonsToDo: 1, lessonsToBook: 1, percentComplete: 67 };
    const [row, own, record, lesson, program] = await Promise.all([
      listRow(s), page(s), get(s.school, `/students/${s.studentId}`), panel(s), get(s.school, `/students/${s.studentId}/enrollments`),
    ]);
    // The list, the student's page, the record (also the booking form's), the lesson panel, the page's program.
    for (const place of [row, own, record.body.data, lesson, program.body.data[0]]) expect(place.progress).toMatchObject(progress);
    expect([row.nextStep, own.nextStep]).toEqual(['book', 'book']);
    expect(await worksheet(s)).toMatchObject({ hoursCompleted: '4.00', lessonsCompleted: 2, underRequired: true });
    expect(await checklist(s)).toMatchObject({ hoursCompleted: '4.00', lessonsCompleted: 2 });
    expect(await calendarNote(s)).toContain('4 of 6 hours done');
    expect(await transcript(s)).toContain('Total completed hours: 4.00');
  });

  it('the transcript keeps the older lessons in its list, with their kind; a drive says nothing new', async () => {
    const text = await transcript(await seed([['behind_wheel', 120], ['classroom', 90], ['road_test_prep', 60]]));
    const lines = text.split('\n').filter((line) => / min {2}/.test(line));
    expect(lines.map((line) => line.split(' min  ')[1])).toEqual([
      'completed  Ivy Instructor',
      'completed  Ivy Instructor  Classroom, not counted as driving',
      'completed  Ivy Instructor  Road test prep, not counted as driving',
    ]);
    expect(text).toContain('Total completed hours: 2.00');
  });

  it('each lesson says whether it counts', async () => {
    const s = await seed([['behind_wheel', 120], ['classroom', 120], ['road_test_prep', 120]]);
    const day = { from: localDay(-10), to: localDay(10) };
    const lists = await Promise.all([
      get(s.school, `/lessons/student/${s.studentId}`), get(s.school, `/lessons/date-range?startDate=${day.from}&endDate=${day.to}`), get(s.school, `/lessons/search?from=${day.from}&to=${day.to}&page=1&limit=100`),
      get(s.school, '/lessons?limit=100'), get(s.school, `/lessons/instructor/${s.school.instructorId}`),
    ]);
    for (const { body } of lists) {
      const counts = new Map(body.data.map((l: { id: string; countsAsDriving: boolean }) => [l.id, l.countsAsDriving]));
      expect(s.lessonIds.map((id) => counts.get(id))).toEqual([true, false, false]);
    }
    expect((await get(s.school, `/lessons/${s.lessonIds[1]}`)).body.data.countsAsDriving).toBe(false);
  });

  it('1, 1.5 and 2 hours; cancelled and missed lessons don\'t count; one corrected back is taken off again', async () => {
    const s = await seed([['behind_wheel', 60], ['behind_wheel', 90], ['behind_wheel', 120], ['classroom', 90], ['behind_wheel', 120, 'cancelled'], ['behind_wheel', 120, 'no_show']]);
    expect((await listRow(s)).progress).toMatchObject({ hoursCompleted: 4.5, lessonsCompleted: 3 });
    expect(await worksheet(s)).toMatchObject({ hoursCompleted: '4.50', underRequired: true, lessonsCompleted: 3 });
    const res = await request(app).post(`/api/v1/lessons/${s.lessonIds[2]}/no-show`).set('Authorization', auth(s.school)).send({ allowCorrection: true });
    expect(res.status, res.text).toBe(200);
    expect((await listRow(s)).progress).toMatchObject({ hoursCompleted: 2.5, lessonsCompleted: 2 });
    expect(await worksheet(s)).toMatchObject({ hoursCompleted: '2.50', lessonsCompleted: 2 });
  });

  it('money and the instructor\'s hours: an older lesson is still charged and still worked', async () => {
    const own = await makeSchool();
    const s = await seed([['behind_wheel', 120, 'completed', 70], ['classroom', 120, 'completed', 85], ['road_test_prep', 60, 'scheduled', 50]], { at: own });
    expect((await panel(s)).paymentSummary).toMatchObject({ outstandingBalance: 205, totalPaid: 0 });
    expect((await listRow(s)).balance).toMatchObject({ owed: 205 });
    const { getInstructorEarnings, getInstructorOwnEarnings } = await import('../services/instructorService');
    expect(await getInstructorOwnEarnings(own.instructorId, own.tid)).toEqual({ totalLessons: 2, totalHours: 4, hourlyRate: 30 });
    expect(await getInstructorEarnings(own.instructorId, own.tid)).toMatchObject({ totalLessons: 2, grossEarnings: 155 });
  });

  describe('already completed', () => {
    const done = { status: 'completed', completed: true, completed_at: '2026-11-01 18:00:00', completion_hash: 'c'.repeat(64) };
    const stored = async (s: Seeded) => (await pool.query(
      `SELECT to_jsonb(e) AS e, to_jsonb(st) AS s, (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM certificates c WHERE c.enrollment_id = e.id) AS c,
              (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM lessons l WHERE l.enrollment_id = e.id) AS l
         FROM enrollments e JOIN students st ON st.id = e.student_id WHERE e.id = $1`, [s.enrollmentId])).rows[0];
    const certified = async (s: Seeded) => {
      const id = await insert('certificates', { tenant_id: s.school.tid, enrollment_id: s.enrollmentId, serial_number: crypto.randomUUID().slice(0, 8), form_type: 'DL_400D', issue_date: '2026-11-02', status: 'issued', issued_by_instructor_id: s.school.instructorId });
      return id;
    };

    it('a student stays completed, and nothing about them is written', async () => {
      const s = await seed([...DRIVES, ['classroom', 120]], { enrollment: done });
      const before = await stored(s);
      const row = (await get(s.school, '/students/overview?status=completed&limit=100')).body.data.find((r: { id: string }) => r.id === s.studentId);
      expect(row.progress).toMatchObject({ track: 'completed', percentComplete: 100, displayLabel: 'Completed' });
      // The worksheet warns now, and that is all: nothing is refused.
      expect(await worksheet(s)).toMatchObject({ completed: true, hoursCompleted: '4.00', underRequired: true });
      expect(await stored(s)).toEqual(before);
    });

    it('an issued certificate keeps its hours', async () => {
      const s = await seed([...DRIVES, ['classroom', 120]], { enrollment: done });
      const id = await certified(s);
      const before = await stored(s);
      const { loadCanonicalCertificate } = await import('../services/certificateService');
      expect((await loadCanonicalCertificate(pool, s.school.tid, id)).input).toMatchObject({ hoursCompleted: '6.00', status: 'issued' });
      expect(await worksheet(s)).toMatchObject({ hasIssuedCertificate: true });
      expect(await stored(s)).toEqual(before);
    });

    it('a student who is short can still be completed, as before: hours never blocked it', async () => {
      const s = await seed([...DRIVES, ['classroom', 120]]);
      const res = await request(app).post(`/api/v1/enrollments/${s.enrollmentId}/complete`).set('Authorization', auth(s.school)).send({});
      expect(res.status, res.text).toBe(200);
      const issued = await request(app).post(`/api/v1/enrollments/${s.enrollmentId}/certificate`).set('Authorization', auth(s.school))
        .send({ serialNumber: crypto.randomUUID().slice(0, 8), issueDate: localDay(0), issuedByInstructorId: s.school.instructorId });
      expect(issued.status, issued.text).toBe(201);
    });

    it('the office\'s query in ARCHITECTURE §121 lists who is short, without names', async () => {
      const doc = readFileSync(path.resolve(__dirname, '../../../docs/ARCHITECTURE.md'), 'utf8');
      const sql = /### A list for the office[\s\S]*?```sql\n([\s\S]*?)```/.exec(doc)![1];
      const own = await makeSchool();
      const older = await seed([...DRIVES, ['classroom', 120]], { enrollment: done, at: own });
      await certified(older);
      const waiting = await seed([...DRIVES], { enrollment: done, at: own });
      await seed([...DRIVES, ['behind_wheel', 120]], { enrollment: done, at: own }); // enough
      await seed([...DRIVES, ['classroom', 120]], { at: own }); // not completed
      await seed([['classroom', 120]], { enrollment: { ...done, program_type: 'driver_education', de_delivery_mode: 'online' }, at: own });
      const { rows } = await pool.query(sql);
      const name = (await pool.query('SELECT name FROM tenants WHERE id = $1', [own.tid])).rows[0].name;
      const row = (s: Seeded, counted: string, certificate: string | null) => ({
        school: name, student_id: s.studentId, hours_counted_before: counted, hours_counted_now: '4.00', hours_required: '6.00', completed_date: '2026-11-01', certificate_status: certificate,
      });
      expect(rows.filter((r) => r.school === name)).toEqual([row(older, '6.00', 'issued'), row(waiting, '4.00', null)]);
    });
  });

  it('driver education is counted as before', async () => {
    const s = await seed([], { enrollment: { program_type: 'driver_education', de_delivery_mode: 'online', hours_required: 30, manual_completed_hours: 12.5 } });
    expect(await checklist(s)).toMatchObject({ programType: 'driver_education', hoursCompleted: '12.50', hoursRequired: '30.00', lessonsCompleted: 0 });
    expect((await listRow(s)).deEnrollment).toMatchObject({ deDeliveryMode: 'online' });
  });

  it('another school\'s lessons are never counted, also not on the same program', async () => {
    const s = await seed([...DRIVES]);
    await insert('lessons', { tenant_id: other.tid, instructor_id: other.instructorId, enrollment_id: s.enrollmentId, date: localDay(-1), start_time: '09:00', end_time: '11:00', duration: 120, lesson_type: 'behind_wheel', cost: 0, status: 'completed' });
    expect((await listRow(s)).progress).toMatchObject({ hoursCompleted: 4, lessonsCompleted: 2 });
    expect(await worksheet(s)).toMatchObject({ hoursCompleted: '4.00', lessonsCompleted: 2 });
    expect(await calendarNote(s)).toContain('4 of 6 hours done');
    expect(await transcript(s)).toContain('Total completed hours: 4.00');
  });
});
