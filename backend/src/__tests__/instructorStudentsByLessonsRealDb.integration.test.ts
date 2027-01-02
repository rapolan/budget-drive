import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool, type Role } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof that an instructor's students go by the lessons they
 * teach (docs/ARCHITECTURE.md §28). Students, bookings and marks are made
 * through the API, as the office and the instructor make them; nothing here
 * writes assigned_instructor_id but the one test of an old row that has it.
 * Fake data only. Gated behind TEST_DATABASE_URL.
 */
vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: vi.fn(async () => {}), triggerStudentCalendarResync: vi.fn() };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
/** Dec 30, 10:30 PM in Los Angeles: a day later already for a server in UTC. */
const LATE = new Date('2026-12-31T06:30:00Z');
const day = (offset: number, today = '2026-12-30') => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

const PHONE = '(555) 010-0001';
const GUARDIAN_PHONE = '(555) 010-0002';
const PICKUP = '77 Secret Pickup St';
const OFFICE_NOTE = 'OFFICE BOOKING NOTE';
const CONTACT_SECRETS = [PHONE, GUARDIAN_PHONE, PICKUP, '12 Fake Home St', '2027-06-01', OFFICE_NOTE, 'Laura'];
const NEVER = ['TESTPERMIT9', 'born@example.com', '2011-02-03', 'OFFICE STUDENT NOTE', '555-0177', 'balance', 'paymentSummary', 'dateOfBirth', 'learnerPermitNumber', 'emergencyContact'];

type Method = 'get' | 'post' | 'put';

describe('real-Postgres: an instructor\'s students go by their lessons (§28)', () => {
  let pool: Pool;
  let app: Express;
  let school: CorrectionSchool;
  let other: CorrectionSchool;
  /** The second instructor of the school, with a login. */
  let colleague: { instructorId: string; userId: string };

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL), { JWT_SECRET, RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.useFakeTimers({ toFake: ['Date'], now: LATE });
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    app = (await import('../app')).default;
    [school, other] = [await createCorrectionSchool(pool, app), await createCorrectionSchool(pool, app)];
    const instructorId = await school.instructor();
    const userId = (await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Fake Colleague') RETURNING id`, [`colleague-${process.pid}-${performance.now()}@lessons.example.com`, '$2b$10$' + 'x'.repeat(53)])).rows[0].id;
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, 'instructor', 'active', $3)`, [userId, school.tenantId, instructorId]);
    colleague = { instructorId, userId };
  });
  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    vi.useRealTimers();
    for (const table of ['student_guardians', 'guardians']) await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [school.tenantId]);
    for (const s of [school, other]) await s.removeAll();
    await pool.query('DELETE FROM users WHERE id = $1', [colleague.userId]);
    await pool.end();
  });
  beforeEach((context) => {
    if (!TEST_DATABASE_URL) context.skip();
    vi.setSystemTime(LATE);
  });

  const ok = async (sent: request.Test, status = 200) => {
    const res = await sent;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body;
  };
  const office = (method: Method, path: string, body?: object, role: Role = 'owner') => school.send(method, path, role, body);
  const me = (path: string) => school.send('get', path, 'instructor');
  const them = (path: string, method: Method = 'get', body?: object) => {
    const token = jwt.sign({ userId: colleague.userId, tenantId: school.tenantId, email: 'colleague@example.com', role: 'instructor', tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
    const call = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    return body ? call.send(body) : call;
  };

  let serial = 0;
  /** A minor with a guardian, a permit and an address, made as the office makes one. */
  async function student(programType = 'driver_training', from = school) {
    const name = `Student${++serial}`;
    const { data } = await ok(from.send('post', '/students', 'owner', {
      fullName: `${name} Fake`, firstName: name, lastName: 'Fake', email: `${name.toLowerCase()}-${process.pid}-born@example.com`, phone: PHONE, dateOfBirth: '2011-02-03',
      addressLine1: '12 Fake Home St', city: 'National City', state: 'CA', zipCode: '91950', learnerPermitNumber: 'TESTPERMIT9', learnerPermitExpiration: '2027-06-01',
      emergencyContactName: 'Eve', emergencyContactPhone: '555-0177', notes: 'OFFICE STUDENT NOTE', initialEnrollment: { programType },
    }), 201);
    const guardian = await ok(from.send('post', '/guardians', 'owner', { firstName: 'Laura', lastName: 'Fake', phone: GUARDIAN_PHONE }), 201);
    await ok(from.send('post', `/students/${data.id}/guardians`, 'owner', { guardianId: guardian.data.id, relationship: 'mother', isPrimary: true }), 201);
    return data.id as string;
  }
  const enrollmentOf = async (id: string) => (await ok(office('get', `/students/${id}/enrollments`))).data[0].id as string;
  const taken = new Map<string, number>();
  async function book(studentId: string, date: string, instructorId = school.mine) {
    // Each instructor's next free time of that day.
    const slot = taken.get(instructorId + date) ?? 0;
    taken.set(instructorId + date, slot + 1);
    const from = 6 + slot * 3;
    const at = (h: number) => `${String(h).padStart(2, '0')}:00:00`;
    const { data } = await ok(office('post', '/lessons', {
      studentId, instructorId, vehicleId: null, date, startTime: at(from), endTime: at(from + 2), duration: 120, lessonType: 'behind_wheel', cost: 0,
      pickupAddress: PICKUP, notes: OFFICE_NOTE, lessonNumber: null,
    }), 201);
    return data.id as string;
  }
  /** Booked by the office, marked by its instructor. */
  async function taught(studentId: string, date: string, { by = 'me' as 'me' | 'them', note = null as string | null } = {}) {
    const id = await book(studentId, date, by === 'me' ? school.mine : colleague.instructorId);
    const body = { allowCorrection: false, ...(note && { instructorNote: note }) };
    await ok(by === 'me' ? school.mark(id, 'complete', body, 'instructor') : them(`/lessons/${id}/complete`, 'post', body));
    return id;
  }

  type Row = Record<string, unknown> & { id: string };
  const roster = async (past: boolean, ask = me, instructorId = school.mine): Promise<Row[]> =>
    (await ok(ask(`/students/instructor/${instructorId}${past ? '?includeHistory=true' : ''}`))).data;
  /** On which list the student is: 'now', 'past', or neither. */
  async function listOf(id: string, ask = me, instructorId = school.mine) {
    const [now, past] = [await roster(false, ask, instructorId), await roster(true, ask, instructorId)];
    const on = [now.some((s) => s.id === id) && 'now', past.some((s) => s.id === id) && 'past'].filter(Boolean);
    expect(on.length).toBeLessThan(2);
    const page = await ask(`/students/${id}`);
    expect(page.status, `the page of a student on list ${on[0] ?? 'none'}`).toBe(on.length ? 200 : 403);
    return on[0] ?? null;
  }
  const theirs = (id: string) => listOf(id, them, colleague.instructorId);

  describe('which list', () => {
    it('one lesson booked: a student now, before any lesson was taught', async () => {
      const id = await student();
      expect(await listOf(id)).toBeNull();
      await book(id, day(3));
      expect(await listOf(id)).toBe('now');
      expect(await theirs(id)).toBeNull();
    });

    it('a booked lesson that is over and not marked yet: still a student', async () => {
      const id = await student();
      await book(id, day(-100));
      expect(await listOf(id)).toBe('now');
    });

    it.each([[1, 'now'], [90, 'now'], [91, 'past'], [365, 'past'], [366, null]])('program active, taught %i days ago: %s', async (ago, list) => {
      const id = await student();
      await taught(id, day(-ago));
      expect(await listOf(id)).toBe(list);
    });

    it.each([[1, 'past'], [90, 'past'], [91, 'past'], [365, 'past'], [366, null]])('program completed, taught %i days ago: %s', async (ago, list) => {
      const id = await student();
      await taught(id, day(-ago));
      await ok(office('post', `/enrollments/${await enrollmentOf(id)}/complete`, {}));
      expect(await listOf(id)).toBe(list);
    });

    it('completed and then reopened: a student again', async () => {
      const id = await student();
      await taught(id, day(-20));
      const enrollment = await enrollmentOf(id);
      await ok(office('post', `/enrollments/${enrollment}/complete`, {}));
      expect(await listOf(id)).toBe('past');
      await ok(office('post', `/enrollments/${enrollment}/reopen`, { reason: 'One lesson was missing' }));
      expect(await listOf(id)).toBe('now');
    });

    it('dropped: a past student', async () => {
      const id = await student();
      await taught(id, day(-5));
      await ok(office('post', `/enrollments/${await enrollmentOf(id)}/withdraw`, { reason: 'Moved away' }));
      expect(await listOf(id)).toBe('past');
    });

    it('archived: a past student, and the page still opens', async () => {
      const id = await student();
      await taught(id, day(-6));
      await ok(office('post', `/enrollments/${await enrollmentOf(id)}/withdraw`, { reason: 'Moved away' }));
      await ok(office('post', `/students/${id}/archive`, { reason: 'manual', force: true }));
      expect((await pool.query('SELECT archived_at IS NOT NULL AS archived FROM students WHERE id = $1', [id])).rows[0].archived).toBe(true);
      expect(await listOf(id)).toBe('past');
    });

    it('taught again after more than a year: gone, and back', async () => {
      const id = await student();
      await taught(id, day(-420));
      expect(await listOf(id)).toBeNull();
      await book(id, day(4));
      expect(await listOf(id)).toBe('now');
    });

    it('a substitute: one lesson is enough, for both of them', async () => {
      const id = await student();
      await taught(id, day(-30));
      await taught(id, day(-12), { by: 'them' });
      await book(id, day(5));
      expect([await listOf(id), await theirs(id)]).toEqual(['now', 'now']);
    });

    it('two instructors with one student: each by their own last lesson', async () => {
      const id = await student();
      await taught(id, day(-200));
      await taught(id, day(-8), { by: 'them' });
      expect([await listOf(id), await theirs(id)]).toEqual(['past', 'now']);
    });

    it('a lesson moved to another instructor: the student goes with it', async () => {
      const id = await student();
      const lesson = await book(id, day(7));
      expect([await listOf(id), await theirs(id)]).toEqual(['now', null]);
      await ok(office('put', `/lessons/${lesson}`, { instructorId: colleague.instructorId }));
      expect([await listOf(id), await theirs(id)]).toEqual([null, 'now']);
    });

    it('corrected to a no-show: off the list; corrected back: on it', async () => {
      const id = await student();
      const lesson = await taught(id, day(-9));
      expect(await listOf(id)).toBe('now');
      await ok(school.mark(lesson, 'no-show', { allowCorrection: true }));
      expect(await listOf(id)).toBeNull();
      await ok(school.mark(lesson, 'complete', { allowCorrection: true }));
      expect(await listOf(id)).toBe('now');
    });

    it('only a no-show, or only a cancelled lesson: on no list', async () => {
      const [missed, cancelled] = [await student(), await student()];
      await ok(school.mark(await book(missed, day(-4)), 'no-show', { allowCorrection: false }));
      await ok(school.mark(await book(cancelled, day(8)), 'cancel', { allowCorrection: false }));
      expect([await listOf(missed), await listOf(cancelled)]).toEqual([null, null]);
    });

    it('driver education only: on no list', async () => {
      expect(await listOf(await student('driver_education'))).toBeNull();
    });

    it('an old student with assigned_instructor_id and no lesson: on no list', async () => {
      const id = await student();
      await pool.query('UPDATE enrollments SET assigned_instructor_id = $2 WHERE student_id = $1', [id, school.mine]);
      expect(await listOf(id)).toBeNull();
      for (const path of ['badges', 'enrollments', 'guardians']) expect((await me(`/students/${id}/${path}`)).status, path).toBe(403);
      expect((await me(`/students/${id}/overview`)).status).toBe(404);
      // The office still finds them by it, as before.
      expect((await ok(office('get', `/students/instructor/${school.mine}`))).data.some((s: Row) => s.id === id)).toBe(true);
    });

    it('Past students: the newest last lesson first', async () => {
      const [a, b, c] = [await student(), await student(), await student()];
      await taught(b, day(-300));
      await taught(a, day(-150));
      await taught(c, day(-101));
      const order = (await roster(true)).filter((s) => [a, b, c].includes(s.id));
      expect(order.map((s) => [s.id, s.lastLessonWithYou])).toEqual([[c, day(-101)], [a, day(-150)], [b, day(-300)]]);
    });
  });

  describe('what the server sends', () => {
    const FIELDS = ['activeEnrollment', 'contactOpen', 'enrollments', 'extraLessons', 'firstName', 'fullName', 'id', 'isMinor', 'lastLessonNote', 'lastLessonWithYou', 'lastName', 'permitExpiration', 'permitStatus', 'phone', 'pickupAddress', 'primaryGuardian', 'progress'];
    const without = (text: string, words: string[]) => words.filter((word) => text.includes(word));
    const lessonOf = async (lessonId: string) => (await ok(me(`/lessons/instructor/${school.mine}`))).data.find((l: Row) => l.id === lessonId);

    it('Students: everything as before, and the day of the last lesson with them', async () => {
      const id = await student();
      await taught(id, day(-3), { note: 'Mine' });
      await taught(id, day(-2), { by: 'them', note: 'The other one\'s' });
      const row = (await roster(false)).find((s) => s.id === id)!;
      expect(Object.keys(row).sort()).toEqual(FIELDS);
      expect(row).toMatchObject({
        phone: PHONE, isMinor: true, contactOpen: true, lastLessonWithYou: day(-3), permitStatus: 'valid', permitExpiration: '2027-06-01',
        pickupAddress: { line1: '12 Fake Home St', city: 'National City', state: 'CA', zipCode: '91950' },
        primaryGuardian: { firstName: 'Laura', lastName: 'Fake', phone: GUARDIAN_PHONE },
        lastLessonNote: { date: day(-2), note: 'The other one\'s' },
      });
      expect({ ...(await ok(me(`/students/${id}`))).data, enrollments: [] }).toEqual(row);
      expect(without(JSON.stringify(row), NEVER)).toEqual([]);
      expect((await ok(me(`/students/${id}/guardians`))).data).toEqual([{ id: expect.any(String), firstName: 'Laura', lastName: 'Fake', phone: GUARDIAN_PHONE }]);
      expect((await ok(me(`/students/${id}/badges`))).data).toHaveLength(3);
    });

    it('Students with a booking, last taught long ago: contact stays', async () => {
      const id = await student();
      const old = await taught(id, day(-160));
      const next = await book(id, day(9));
      expect(await ok(me(`/students/${id}`))).toMatchObject({ data: { contactOpen: true, phone: PHONE, lastLessonWithYou: day(-160) } });
      // By lesson: the one to come has it, the old one hasn't.
      expect(await lessonOf(next)).toMatchObject({ contact: { studentPhone: PHONE }, pickupAddress: PICKUP, notes: OFFICE_NOTE });
      expect(await lessonOf(old)).toMatchObject({ contact: null, pickupAddress: null, notes: null });
    });

    it('Past, last lesson 90 days ago: with contact, and only their own last note', async () => {
      const id = await student();
      const lesson = await taught(id, day(-90), { note: 'Mine, calm at night' });
      await taught(id, day(-40), { by: 'them', note: 'COLLEAGUE NOTE' });
      await ok(office('post', `/enrollments/${await enrollmentOf(id)}/complete`, {}));
      const row = (await roster(true)).find((s) => s.id === id)!;
      expect(Object.keys(row).sort()).toEqual(FIELDS);
      expect(row).toMatchObject({
        phone: PHONE, contactOpen: true, lastLessonWithYou: day(-90), permitStatus: 'valid', primaryGuardian: { phone: GUARDIAN_PHONE },
        lastLessonNote: { date: day(-90), note: 'Mine, calm at night' },
      });
      expect({ ...(await ok(me(`/students/${id}`))).data, enrollments: [] }).toEqual(row);
      expect((await ok(me(`/students/${id}/guardians`))).data).toHaveLength(1);
      expect(await lessonOf(lesson)).toMatchObject({ contact: { studentPhone: PHONE, guardian: { phone: GUARDIAN_PHONE } }, pickupAddress: PICKUP });
      const all = JSON.stringify([row, await lessonOf(lesson)]);
      expect(without(all, [...NEVER, 'COLLEAGUE NOTE'])).toEqual([]);
    });

    it('Past, last lesson 91 days ago: no phone, guardian, address or permit in any answer', async () => {
      const id = await student();
      const older = await taught(id, day(-110), { note: 'Mine, good merge' });
      const lesson = await taught(id, day(-91));
      await ok(office('post', `/enrollments/${await enrollmentOf(id)}/complete`, {}));
      const row = (await roster(true)).find((s) => s.id === id)!;
      expect(Object.keys(row).sort()).toEqual(FIELDS);
      expect(row).toMatchObject({
        phone: null, pickupAddress: null, permitStatus: null, permitExpiration: null, primaryGuardian: null, contactOpen: false, lastLessonWithYou: day(-91),
        lastLessonNote: { date: day(-110), note: 'Mine, good merge' }, progress: { track: 'completed' },
      });
      const page = (await ok(me(`/students/${id}`))).data;
      expect({ ...page, enrollments: [] }).toEqual(row); // only the page has the programs
      expect((await me(`/students/${id}/guardians`)).status).toBe(403);
      expect((await me(`/students/${id}/overview`)).status).toBe(404);
      const [badges, enrollments] = [await ok(me(`/students/${id}/badges`)), await ok(me(`/students/${id}/enrollments`))];
      expect(badges.data).toHaveLength(3);
      expect(await lessonOf(older)).toMatchObject({ contact: null, pickupAddress: null, notes: null, instructorNote: 'Mine, good merge' });
      const all = JSON.stringify([row, page, badges, enrollments, await lessonOf(lesson), await lessonOf(older)]);
      expect(without(all, [...NEVER, ...CONTACT_SECRETS])).toEqual([]);
    });

    it('older: on no list, and every answer about the student is refused', async () => {
      const id = await student();
      const lesson = await taught(id, day(-366), { note: 'Mine' });
      for (const path of ['', '/badges', '/enrollments', '/guardians']) {
        const res = await me(`/students/${id}${path}`);
        expect(res.status, path).toBe(403);
        expect(without(JSON.stringify(res.body), CONTACT_SECRETS)).toEqual([]);
      }
      expect((await me(`/students/${id}/overview`)).status).toBe(404);
      // The lesson stays in their own history, without contact.
      expect(await lessonOf(lesson)).toMatchObject({ status: 'completed', contact: null, pickupAddress: null, notes: null });
      expect((await ok(office('get', `/students/${id}`))).data.phone).toBe(PHONE);
    });

    it('a cancelled lesson and a no-show carry no contact, in the list and in the answer to the mark', async () => {
      const id = await student();
      const [missed, off] = [await book(id, day(-1)), await book(id, day(10))];
      const marked = await ok(school.mark(missed, 'no-show', { allowCorrection: false }, 'instructor'));
      const cancelled = await ok(school.mark(off, 'cancel', { allowCorrection: false, cancelReason: 'student_requested' }, 'instructor'));
      for (const lesson of [marked.data, cancelled.data, await lessonOf(missed), await lessonOf(off)]) {
        expect(lesson).toMatchObject({ pickupAddress: null, notes: null });
        expect(without(JSON.stringify(lesson), CONTACT_SECRETS)).toEqual([]);
      }
    });

    it('marking a lesson of long ago completed: neither the lesson nor a badge brings the phone number back', async () => {
      const id = await student();
      const answer = await ok(school.mark(await book(id, day(-95)), 'complete', { allowCorrection: false }, 'instructor'));
      expect(answer.data).toMatchObject({ status: 'completed', pickupAddress: null, notes: null });
      expect(without(JSON.stringify(answer), CONTACT_SECRETS)).toEqual([]);
      const recent = await ok(school.mark(await book(id, day(-2)), 'complete', { allowCorrection: false }, 'instructor'));
      expect(recent.data).toMatchObject({ pickupAddress: PICKUP, notes: OFFICE_NOTE });
    });

    it('the last note before a lesson: any instructor\'s for a student now, only their own for a past one', async () => {
      const id = await student();
      await taught(id, day(-60), { note: 'Mine first' });
      await taught(id, day(-50), { by: 'them', note: 'COLLEAGUE NOTE' });
      const last = await taught(id, day(-41));
      const ask = async () => (await ok(me(`/lessons/student/${id}/last-completed-note?excludeLessonId=${last}`))).data;
      expect(await ask()).toEqual({ date: day(-50), instructorNote: 'COLLEAGUE NOTE' });
      await ok(office('post', `/enrollments/${await enrollmentOf(id)}/complete`, {}));
      expect(await ask()).toEqual({ date: day(-60), instructorNote: 'Mine first' });
      expect(JSON.stringify(await lessonOf(last))).not.toContain('COLLEAGUE NOTE');
    });

    it('the calendar link: contact with a lesson that is on or was taught, none with a no-show', async () => {
      const { generateICSFeed } = await import('../services/calendarFeedService');
      const id = await student();
      const lesson = await book(id, day(1));
      const event = async () => (await generateICSFeed(school.mine, school.tenantId)).replace(/\r?\n /g, '').split('BEGIN:VEVENT').find((e) => e.includes(lesson))!;
      expect(await event()).toContain(PHONE);
      await ok(school.mark(lesson, 'no-show', { allowCorrection: false }));
      expect(without(await event(), CONTACT_SECRETS)).toEqual([]);
    });
  });

  describe('who is refused', () => {
    it('another instructor\'s student, and another school\'s', async () => {
      const id = await student();
      await taught(id, day(-2));
      for (const path of ['', '/badges', '/enrollments', '/guardians']) expect((await them(`/students/${id}${path}`)).status, path).toBe(403);
      expect((await them(`/students/instructor/${school.mine}`)).status).toBe(403);
      for (const path of ['', '/badges', '/enrollments', '/guardians', '/overview']) expect((await other.send('get', `/students/${id}${path}`, 'instructor')).status, path).toBe(404);
      expect((await ok(other.send('get', `/students/instructor/${other.mine}`, 'instructor'))).data).toEqual([]);
    });

    it('access switched off: nothing', async () => {
      const id = await student();
      await taught(id, day(-2), { by: 'them' });
      expect(await theirs(id)).toBe('now');
      await pool.query(`UPDATE user_tenant_memberships SET status = 'suspended' WHERE user_id = $1`, [colleague.userId]);
      try {
        for (const path of [`/students/instructor/${colleague.instructorId}`, `/students/instructor/${colleague.instructorId}?includeHistory=true`, '/students', `/students/${id}`, `/students/${id}/badges`, `/lessons/instructor/${colleague.instructorId}`]) {
          const res = await them(path);
          expect([401, 403], path).toContain(res.status);
          expect(res.body.data).toBeUndefined();
        }
      } finally {
        await pool.query(`UPDATE user_tenant_memberships SET status = 'active' WHERE user_id = $1`, [colleague.userId]);
      }
    });

    it('an instructor login without an instructor record: empty lists, no page', async () => {
      const id = await student();
      await taught(id, day(-2), { by: 'them' });
      await pool.query('UPDATE user_tenant_memberships SET instructor_id = NULL WHERE user_id = $1', [colleague.userId]);
      try {
        expect((await ok(them('/students'))).data).toEqual([]);
        expect((await them(`/students/${id}`)).status).toBe(403);
      } finally {
        await pool.query('UPDATE user_tenant_memberships SET instructor_id = $2 WHERE user_id = $1', [colleague.userId, colleague.instructorId]);
      }
    });
  });

  describe('the school\'s own day', () => {
    it('late at night in Los Angeles counts as that day, and the limits move at its midnight', async () => {
      const [edge, contact] = [await student(), await student()];
      await taught(edge, day(-365));
      await taught(contact, day(-90));
      expect([await listOf(edge), await listOf(contact)]).toEqual(['past', 'now']);
      vi.setSystemTime(new Date('2026-12-31T07:59:00Z')); // 11:59 PM, the same day
      expect([await listOf(edge), await listOf(contact)]).toEqual(['past', 'now']);
      vi.setSystemTime(new Date('2026-12-31T08:01:00Z')); // 12:01 AM
      expect([await listOf(edge), await listOf(contact)]).toEqual([null, 'past']);
      expect((await ok(me(`/students/${contact}`))).data).toMatchObject({ contactOpen: false, phone: null });
    });

    it.each([
      ['spring, 12:30 AM', '2027-03-14T08:30:00Z', '2027-03-14'],
      ['spring, 11:30 PM', '2027-03-15T06:30:00Z', '2027-03-14'],
      ['autumn, 12:30 AM', '2026-11-01T07:30:00Z', '2026-11-01'],
      ['autumn, 11:30 PM', '2026-11-02T07:30:00Z', '2026-11-01'],
    ])('the day the clocks change (%s): 90 days are 90 days', async (_when, instant, today) => {
      vi.setSystemTime(new Date(instant));
      const [inside, outside] = [await student(), await student()];
      await taught(inside, day(-90, today));
      await taught(outside, day(-91, today));
      expect([await listOf(inside), await listOf(outside)]).toEqual(['now', 'past']);
    });
  });

  describe('300 past students', () => {
    it('are one round of queries, not one for each', async () => {
      const s = await createCorrectionSchool(pool, app);
      try {
        const grow = (n: number) => pool.query(
          `WITH st AS (INSERT INTO students (tenant_id, full_name, first_name, last_name, email, date_of_birth, phone)
                       SELECT $1, 'Many ' || g, 'Many', g::text, 'many-' || $3::text || '-' || g || '@lessons.example.com', DATE '2011-01-01', '555-0100' FROM generate_series(1, $3::int) g RETURNING id),
                en AS (INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, completed) SELECT $1, id, 'driver_training', 'completed', 6, true FROM st RETURNING id)
           INSERT INTO lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, instructor_note)
           SELECT $1, $2, en.id, DATE '2026-12-30' - 91 - (row_number() OVER ())::int % 200 - k * 7, '09:00', '11:00', 120, 'behind_wheel', 0, 'completed', 'Note' FROM en, generate_series(0, 2) k`,
          [s.tenantId, s.mine, n]
        );
        const appPool = (await import('../config/database')).default;
        const count = async () => {
          const spy = vi.spyOn(appPool, 'query');
          const started = performance.now();
          const { data } = await ok(s.send('get', `/students/instructor/${s.mine}?includeHistory=true`, 'instructor'));
          const took = Math.round(performance.now() - started);
          const queries = spy.mock.calls.length;
          spy.mockRestore();
          return { students: data.length as number, queries, took };
        };
        await grow(10);
        const few = await count();
        await grow(290);
        const many = await count();
        console.info(`Past students: ${JSON.stringify([few, many])}`);
        expect([few.students, many.students]).toEqual([10, 300]);
        expect(many.queries).toBe(few.queries);
        expect(many.took).toBeLessThan(3000);
      } finally {
        await s.removeAll();
      }
    });
  });
});
