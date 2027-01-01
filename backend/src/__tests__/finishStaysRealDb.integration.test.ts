import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { removePayments, withoutTriggers } from './fixtures/removePayments';

/**
 * Real-Postgres proof of "Finish stays until the program is marked complete"
 * (docs/ARCHITECTURE.md §108), through the routes the pages use: what takes
 * its place, what brings it back, and that the numbers equal the lists. Fake
 * schools and names only. The single situations are in
 * fixtures/nextStepCases.json.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TZ = 'America/Los_Angeles';

type L = [day: number, status: 'scheduled' | 'completed' | 'cancelled' | 'no_show'];
type Role = 'owner' | 'admin' | 'staff' | 'viewer' | 'instructor';
const EVERYONE: Role[] = ['owner', 'admin', 'staff', 'viewer', 'instructor'];
interface School { tid: string; owner: string; instructorId: string; people: Record<Role, string> }
interface Seeded { school: School; id: string; enrollmentId: string }
interface Over { owed?: number; fee?: number; alert?: boolean; permit?: number; guardian?: boolean; elsewhere?: number; status?: string; adult?: boolean; born?: string | null; hours?: number; de?: 'classroom' | 'online'; deDays?: number; deOnly?: boolean }

/** Six hours, the last of them on that day. */
const done = (last: number): L[] => [[last - 4, 'completed'], [last - 2, 'completed'], [last, 'completed']];

describe.runIf(TEST_DATABASE_URL)('real-Postgres: Finish stays until the program is marked complete', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let school: School;
  const tenants: string[] = [];
  const users: string[] = [];

  const localDay = (days: number) => {
    const d = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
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
    const tid = await insert('tenants', { name: `Finish ${mark}`, slug: `finish-${mark}`, email: `${mark}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, standard_lesson_length_minutes) VALUES ($1, 'Finish', $2, 120)`, [tid, TZ]);
    const instructorId = await insert('instructors', { tenant_id: tid, full_name: 'Ivy Instructor', email: `i-${mark}@example.com`, phone: '555-0199', hire_date: '2026-01-01', hourly_rate: 30 });
    const person = async (role: string, instructor: string | null) => {
      const id = await insert('users', { email: `${role}-${mark}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: 'Fake Person' });
      users.push(id);
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`, [id, tid, role, instructor]);
      return id;
    };
    const people = {} as Record<Role, string>;
    for (const role of EVERYONE) people[role] = await person(role, role === 'instructor' ? instructorId : null);
    return { tid, owner: people.owner, instructorId, people };
  }

  let born = 0;
  /** A 16-year-old with a guardian, nothing owed, in a program of 6 hours; each lesson is 2. */
  async function seed(s: School, name: string, lessons: L[], over: Over = {}): Promise<Seeded> {
    const [first, last] = name.split(' ');
    const id = await insert('students', {
      tenant_id: s.tid, full_name: name, first_name: first, last_name: last, phone: '555-0100',
      date_of_birth: over.born !== undefined ? over.born : over.adult ? '1990-05-05' : `${Number(localDay(0).slice(0, 4)) - 16}-01-01`,
      learner_permit_expiration: over.permit === undefined ? null : localDay(over.permit),
      created_at: new Date(Date.UTC(2026, 0, 1, 0, born++)),
    });
    if (over.guardian !== false && !over.adult) {
      const guardian = await insert('guardians', { tenant_id: s.tid, first_name: 'Gil', last_name: 'Fake', phone: '555-0101' });
      await insert('student_guardians', { tenant_id: s.tid, student_id: id, guardian_id: guardian, is_primary: true });
    }
    const enrollmentId = await insert('enrollments', {
      tenant_id: s.tid, student_id: id, program_type: 'driver_training', status: over.status ?? 'active', hours_required: over.hours ?? 6, enrollment_date: localDay(-300), total_cost: over.owed ?? 0,
    });
    if (over.elsewhere) {
      await insert('other_school_hours', {
        tenant_id: s.tid, enrollment_id: enrollmentId, school_name: 'Harbor Driving School', minutes: over.elsewhere * 60, proof_date: '2026-01-01', proof_kind: 'letter', added_by: s.owner,
      });
    }
    let lesson: string | null = null;
    for (const [day, status] of lessons) {
      lesson = await insert('lessons', {
        tenant_id: s.tid, instructor_id: s.instructorId, enrollment_id: enrollmentId, date: localDay(day), start_time: '09:00', end_time: '11:00', duration: 120, lesson_type: 'behind_wheel', cost: 0, status,
      });
    }
    if (over.fee) await insert('fee_flags', { tenant_id: s.tid, student_id: id, lesson_id: lesson, enrollment_id: enrollmentId, amount: over.fee, reason: 'No-show', payee: 'school' });
    if (over.alert) {
      await insert('notifications', {
        tenant_id: s.tid, user_id: s.owner, type: 'follow_up_due', title: 'No-show follow-up needed', message: 'Missed a scheduled lesson', related_entity_type: 'student', related_entity_id: id,
      });
    }
    return { school: s, id, enrollmentId };
  }

  const auth = (s: School, role: Role = 'owner') =>
    `Bearer ${jwt.sign({ userId: s.people[role], tenantId: s.tid, email: 'o@example.com', role, tv: 0, ...(role === 'instructor' && { instructorId: s.instructorId }) }, JWT_SECRET, { expiresIn: '1h' })}`;
  const get = async (s: School, url: string, role?: Role) => {
    const res = await request(app).get(`/api/v1${url}`).set('Authorization', auth(s, role));
    expect(res.status, `${url}: ${res.text}`).toBe(200);
    return res.body;
  };
  const post = async (s: School, url: string, body: object = {}, role?: Role) => {
    const res = await request(app).post(`/api/v1${url}`).set('Authorization', auth(s, role)).send(body);
    expect(res.status, `${url}: ${res.text}`).toBeLessThan(300);
    return res.body;
  };

  interface Row { id: string; fullName: string; nextStep: string | null; group: string | null; reason: { code: string } | null; noShowAlert: { notificationId: string } | null; lifecycleStatus: string }
  /** The list and the student's own page say the same. */
  const step = async ({ school: s, id }: Seeded) => {
    const own = (await get(s, `/students/${id}/overview`)).data as Row;
    const listed = ((await get(s, '/students/overview?limit=100')).data as Row[]).find((r) => r.id === id);
    if (listed) expect({ step: listed.nextStep, group: listed.group, reason: listed.reason }).toEqual({ step: own.nextStep, group: own.group, reason: own.reason });
    return own.nextStep;
  };
  const names = async (s: School, query: string) => ((await get(s, `/students/overview?limit=100&sort=name&${query}`)).data as Row[]).map((r) => r.fullName).sort();

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    school = await makeSchool();
  }, 60_000);

  afterAll(async () => {
    for (const tid of tenants) await removePayments(pool, tid);
    const client = await pool.connect();
    await client.query('BEGIN');
    // Append-only everywhere else.
    await withoutTriggers(client, async () => {
      for (const table of ['certificates', 'audit_log', 'approval_requests', 'other_school_hours']) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    });
    await client.query('COMMIT');
    client.release();
    for (const table of ['notifications', 'notification_queue', 'fee_flags', 'lessons', 'student_guardians', 'guardians', 'enrollments', 'students'])
      await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await pool.end();
    await appPool.end();
  }, 60_000);

  it('200 days later: Finish, until it is marked complete; then under Completed only; reopened: Finish again', async () => {
    const s = await seed(school, 'Fay Finished', done(-200), { permit: -30 });
    expect(await step(s)).toBe('finish');

    await post(school, `/enrollments/${s.enrollmentId}/complete`);
    expect(await names(school, 'status=active')).not.toContain('Fay Finished');
    expect(await names(school, 'status=completed')).toContain('Fay Finished');
    expect(await step(s)).toBeNull();

    await post(school, `/enrollments/${s.enrollmentId}/reopen`, { reason: 'Marked complete by mistake' });
    expect(await names(school, 'status=completed')).not.toContain('Fay Finished');
    expect(await step(s)).toBe('finish');
  });

  it('a no-show follow-up: Call; dismissed: Finish', async () => {
    const s = await seed(school, 'Dan Dismissed', [...done(-70), [-65, 'no_show']], { alert: true });
    expect(await step(s)).toBe('call');
    const { noShowAlert } = (await get(school, `/students/${s.id}/overview`)).data as Row;
    await post(school, `/dashboard/alerts/${noShowAlert!.notificationId}/dismiss`);
    expect(await step(s)).toBe('finish');
  });

  it('"Mark as contacted" clears it too, and promises no later call, whatever the permit says', async () => {
    const s = await seed(school, 'Cora Contacted', [...done(-10), [-3, 'no_show']], { alert: true, permit: 2 });
    expect(await step(s)).toBe('call');
    expect((await post(school, `/students/${s.id}/contacted`)).data).toEqual({ onList: false, back: null });
    expect(await step(s)).toBe('finish');
    const expired = await seed(school, 'Cole Contacted', [...done(-10), [-3, 'no_show']], { alert: true, permit: -2 });
    expect((await post(school, `/students/${expired.id}/contacted`)).data).toEqual({ onList: false, back: null });
    expect(await step(expired)).toBe('finish');
  });

  it('money owed: Pay; paid: Finish. The same for a fee', async () => {
    const owes = await seed(school, 'Owen Owes', done(-90), { owed: 150 });
    expect(await step(owes)).toBe('pay');
    await post(school, '/payments', { studentId: owes.id, amount: 150, paymentMethod: 'cash', paymentType: 'lesson_payment', date: localDay(0), notes: null });
    expect(await step(owes)).toBe('finish');

    const fee = await seed(school, 'Fia Fee', [...done(-90), [-80, 'no_show']], { fee: 50 });
    expect(await step(fee)).toBe('pay');
    const [flag] = (await pool.query('SELECT id FROM fee_flags WHERE student_id = $1', [fee.id])).rows;
    await post(school, `/fee-flags/${flag.id}/record-payment`, { method: 'cash', paidOn: localDay(0) });
    expect(await step(fee)).toBe('finish');
  });

  it('one more lesson is booked: no Finish; it is cancelled: Finish again, and no call about it', async () => {
    const s = await seed(school, 'Bea Booked', [...done(-61), [2, 'scheduled']]);
    expect(await step(s)).toBeNull();
    await pool.query(`UPDATE lessons SET status = 'cancelled', date = $2 WHERE enrollment_id = $1 AND status = 'scheduled'`, [s.enrollmentId, localDay(0)]);
    expect(await step(s)).toBe('finish');
  });

  it('the numbers at the top, the filters and the groups are the lists, and an instructor hears of no call either', async () => {
    const s = await makeSchool();
    await seed(s, 'Ann Finish', done(-14));
    await seed(s, 'Ben Finish', done(-61), { permit: -5 });
    await seed(s, 'Cat Finish', [...done(-20), [-3, 'cancelled']]);
    await seed(s, 'Dov Finish', [[-80, 'completed']], { elsewhere: 4 });
    await seed(s, 'Eli Pay', done(-80), { owed: 150 });
    await seed(s, 'Flo Call', [...done(-80), [-75, 'no_show']], { alert: true });
    await seed(s, 'Gus Add', done(-80), { guardian: false });
    await seed(s, 'Hal Short', [[-14, 'completed']]);
    await seed(s, 'Ida Quiet', [[-61, 'completed']]);
    await seed(s, 'Jon Paused', done(-2), { status: 'suspended' });
    await seed(s, 'Kim Adult', done(-61), { adult: true });

    const { counts } = await get(s, '/students/overview');
    const call = await names(s, 'step=call');
    const book = await names(s, 'step=book');
    const pay = await names(s, 'step=pay');
    expect({ call, book, pay }).toEqual({ call: ['Flo Call', 'Hal Short'], book: ['Hal Short'], pay: ['Eli Pay'] });
    expect(counts).toEqual({
      lifecycle: { active: 11, dropped: 0, completed: 0, archived: 0 },
      followUp: 2, toBook: 1, toPay: 1, toFinish: 4, toMark: 0, groups: { finish: 4, next: 4, track: 0, quiet: 3 },
    });
    for (const query of ['step=finish', 'group=finish']) expect(await names(s, query)).toEqual(['Ann Finish', 'Ben Finish', 'Cat Finish', 'Dov Finish']);
    expect(await names(s, 'group=quiet')).toEqual(['Ida Quiet', 'Jon Paused', 'Kim Adult']);
    const finish = ((await get(s, '/students/overview?limit=100')).data as Row[]).filter((r) => r.nextStep === 'finish').map((r) => r.fullName);
    expect(finish).toEqual(['Ann Finish', 'Ben Finish', 'Cat Finish', 'Dov Finish']);

    const mine = await get(s, '/students/overview?limit=100', 'instructor');
    expect((mine.data as Row[]).filter((r) => /Finish/.test(r.fullName)).map((r) => [r.group, r.nextStep])).toEqual(Array(4).fill(['next', 'finish']));
    expect(mine.counts.followUp).toBe(1);
  });

  describe('who is told, and what (§108)', () => {
    it('owner, admin and staff hear who is ready; a viewer and an instructor get no group, no number, no filter and no Finish', async () => {
      const s = await makeSchool();
      const fay = await seed(s, 'Fay Finish', done(-2));
      for (const role of EVERYONE) {
        const office = role !== 'viewer' && role !== 'instructor';
        const { counts, data } = await get(s, '/students/overview', role);
        expect([role, counts.toFinish, counts.groups.finish, counts.groups.next, data[0].group]).toEqual([role, office ? 1 : null, office ? 1 : 0, office ? 0 : 1, office ? 'finish' : 'next']);
        const own = (await get(s, `/students/${fay.id}/overview`, role)).data;
        expect([own.group, 'finishing' in own]).toEqual([office ? 'finish' : 'next', office]);
        for (const query of ['step=finish', 'group=finish']) {
          const res = await request(app).get(`/api/v1/students/overview?${query}`).set('Authorization', auth(s, role));
          expect([role, query, res.status]).toEqual([role, query, office ? 200 : 403]);
        }
      }
      for (const role of ['viewer', 'instructor'] as const) {
        const res = await request(app).post(`/api/v1/enrollments/${fay.enrollmentId}/complete`).set('Authorization', auth(s, role)).send({});
        expect([role, res.status]).toEqual([role, 403]);
      }
      expect(await step(fay)).toBe('finish');
    });

    it('on top also when there are more pages, and only of this school', async () => {
      const [s, other] = [await makeSchool(), await makeSchool()];
      for (let i = 0; i < 5; i++) await seed(s, `Flo${i} Call`, [...done(-80), [-75, 'no_show']], { alert: true });
      await seed(s, 'Zoe Finish', done(-1));
      await seed(s, 'Abe Finish', done(-90));
      await seed(other, 'Not Yours', done(-1));
      const page = await get(s, '/students/overview?limit=2');
      expect((page.data as Row[]).map((r) => [r.fullName, r.group])).toEqual([['Abe Finish', 'finish'], ['Zoe Finish', 'finish']]);
      expect([page.counts.toFinish, page.counts.groups.finish, (await get(s, '/students/overview?step=finish&limit=1')).pagination.total]).toEqual([2, 2, 2]);
      expect((await get(other, '/students/overview')).counts.toFinish).toBe(1);
    });
  });

  describe('marking the last lesson tells the office who is ready (§108)', () => {
    /** Two of three lessons done, the third is today's. */
    const lastOne = (day = 0): L[] => [[-4, 'completed'], [-2, 'completed'], [day, 'scheduled']];
    const openLesson = async (e: string) => (await pool.query(`SELECT id FROM lessons WHERE enrollment_id = $1 AND status = 'scheduled' ORDER BY date LIMIT 1`, [e])).rows[0].id as string;
    const markLast = async (one: Seeded, role?: Role) => post(one.school, `/lessons/${await openLesson(one.enrollmentId)}/complete`, {}, role);

    it.each(['owner', 'admin', 'staff'] as const)('%s: who it is and their own hours, and nothing else', async (role) => {
      const s = await seed(school, 'Isla Brown', lastOne());
      const body = await markLast(s, role);
      expect(body.ready).toEqual([{ studentId: s.id, firstName: 'Isla', fullName: 'Isla Brown', enrollmentId: s.enrollmentId, hoursRequired: 6 }]);
      expect(await step(s)).toBe('finish');
    });

    it('the instructor of the lesson hears nothing of it', async () => {
      const s = await seed(school, 'Ina Instructor', lastOne());
      expect(await markLast(s, 'instructor')).not.toHaveProperty('ready');
      expect(await step(s)).toBe('finish');
    });

    it('a school that asks for another number of hours, and a number with a half', async () => {
      const four = await seed(school, 'Four Hours', [[-2, 'completed'], [0, 'scheduled']], { hours: 4 });
      expect((await markLast(four)).ready).toMatchObject([{ hoursRequired: 4 }]);
      const more = await seed(school, 'Seven Half', lastOne(), { hours: 7.5 });
      expect(await markLast(more)).not.toHaveProperty('ready');
      const half = await seed(school, 'Five Half', lastOne(), { hours: 5.5 });
      expect((await markLast(half)).ready).toMatchObject([{ hoursRequired: 5.5 }]);
    });

    it.each([
      ['money owed', { owed: 150 }, 'pay'],
      ['a fee not paid', { fee: 50 }, 'pay'],
      ['a follow-up call', { alert: true }, 'call'],
      ['no birth date', { born: null }, null],
      ['no guardian', { guardian: false }, 'add'],
      ['an adult', { adult: true }, 'book'],
    ] as [string, Over, string | null][])('%s comes first: nothing is said', async (_what, over, first) => {
      const s = await seed(school, 'First Thing', [...(over.alert ? [[-3, 'no_show'] as L] : []), ...lastOne()], over);
      expect(await markLast(s)).not.toHaveProperty('ready');
      const now = await step(s);
      expect(now).not.toBe('finish');
      if (first) expect(now).toBe(first);
    });

    it('another lesson still booked: not yet, and when that one is marked', async () => {
      const s = await seed(school, 'Bo Booked', [...lastOne(-1), [0, 'scheduled']]);
      expect(await markLast(s)).not.toHaveProperty('ready');
      expect((await markLast(s)).ready).toHaveLength(1);
    });

    it('undone, cancelled or gone: nobody is ready any more', async () => {
      const s = await makeSchool();
      const one = await seed(s, 'Una Undone', lastOne());
      const lesson = await openLesson(one.enrollmentId);
      await markLast(one);
      expect((await get(s, '/students/overview')).counts.toFinish).toBe(1);
      const undone = await post(s, `/lessons/${lesson}/no-show`, { allowCorrection: true });
      expect(undone).not.toHaveProperty('ready');
      expect((await get(s, '/students/overview')).counts).toMatchObject({ toFinish: 0, groups: { finish: 0 } });
      // Put right again: the no-show's follow-up and its fee come first now.
      expect(await post(s, `/lessons/${lesson}/complete`, { allowCorrection: true })).not.toHaveProperty('ready');
      const two = await seed(s, 'Cal Cancelled', lastOne());
      const cancelled = await openLesson(two.enrollmentId);
      await markLast(two);
      expect(await step(two)).toBe('finish');
      await post(s, `/lessons/${cancelled}/cancel`, { allowCorrection: true });
      expect(await step(two)).not.toBe('finish');
      // The app deletes no lesson; were one gone, the rule says the same.
      const three = await seed(s, 'Dee Deleted', lastOne());
      const gone = await openLesson(three.enrollmentId);
      await markLast(three);
      expect(await step(three)).toBe('finish');
      await pool.query('DELETE FROM lessons WHERE id = $1', [gone]);
      expect(await step(three)).not.toBe('finish');
    });

    it('a whole day: both who are ready, once each, and not the third', async () => {
      const s = await makeSchool();
      const ann = await seed(s, 'Ann Ready', [[-4, 'completed'], [-1, 'scheduled'], [-1, 'scheduled']]);
      const ben = await seed(s, 'Ben Ready', lastOne(-1));
      await seed(s, 'Cat Short', [[-1, 'scheduled']]);
      const body = await post(s, `/dashboard/review-queue/${localDay(-1)}/complete-all`, {}, 'staff');
      expect(body.data).toHaveLength(4);
      expect(body.ready.map((r: { studentId: string }) => r.studentId).sort()).toEqual([ann.id, ben.id].sort());
      expect(body.ready).toHaveLength(2);
    });

    it('it can\'t be worked out: the lesson is saved, and nothing is said', async () => {
      const service = await import('../services/studentOverviewService');
      const s = await seed(school, 'Sam Saved', lastOne());
      const broken = vi.spyOn(service.stepReads, 'students').mockRejectedValue(new Error('no database'));
      const body = await markLast(s);
      broken.mockRestore();
      expect(body).toMatchObject({ success: true, data: { status: 'completed' } });
      expect(body).not.toHaveProperty('ready');
      expect(await step(s)).toBe('finish');
    });
  });

  describe('what finishing leads to, for the question before it (§108)', () => {
    const class4 = async (one: Seeded, mode: 'classroom' | 'online' = 'online', over: object = {}) =>
      insert('enrollments', { tenant_id: one.school.tid, student_id: one.id, program_type: 'driver_education', de_delivery_mode: mode, status: 'active', hours_required: 0, enrollment_date: localDay(-100), total_cost: 0, ...over });
    const leadsTo = async ({ school: s, id }: Seeded) => (await get(s, `/students/${id}/overview`)).data.finishing;

    it('Completed, and the certificate for a minor; then that is what happens', async () => {
      const s = await seed(school, 'Mia Minor', done(-2));
      expect(await leadsTo(s)).toEqual([{ enrollmentId: s.enrollmentId, lifecycle: 'completed', otherOpen: null, certificateNext: true }]);
      await post(school, `/enrollments/${s.enrollmentId}/complete`);
      expect((await get(school, '/certificates/worklist')).data.map((c: { enrollmentId: string }) => c.enrollmentId)).toContain(s.enrollmentId);
      const now = (await get(school, `/students/${s.id}/overview`)).data;
      expect([now.lifecycleStatus, now.finishing]).toEqual(['completed', []]);
    });

    it('no certificate for an adult, for too few hours, and in a school that has none', async () => {
      expect(await leadsTo(await seed(school, 'Al Adult', done(-2), { adult: true }))).toMatchObject([{ certificateNext: false }]);
      expect(await leadsTo(await seed(school, 'Sue Short', [[-2, 'completed']]))).toMatchObject([{ certificateNext: false }]);
      const none = await makeSchool();
      await pool.query('UPDATE tenant_settings SET enable_certificates = false WHERE tenant_id = $1', [none.tid]);
      expect(await leadsTo(await seed(none, 'Nia None', done(-2)))).toMatchObject([{ lifecycle: 'completed', certificateNext: false }]);
    });

    it('another program: still open, left earlier, or finished', async () => {
      const both = await seed(school, 'Bea Both', done(-2));
      const de = await class4(both);
      expect(await leadsTo(both)).toEqual([
        { enrollmentId: both.enrollmentId, lifecycle: 'active', otherOpen: 'driver_education', certificateNext: true },
        { enrollmentId: de, lifecycle: 'active', otherOpen: 'driver_training', certificateNext: true },
      ]);
      const left = await seed(school, 'Lou Left', done(-2));
      await class4(left, 'online', { status: 'withdrawn' });
      expect(await leadsTo(left)).toMatchObject([{ lifecycle: 'dropped', otherOpen: null }]);
      await post(school, `/enrollments/${left.enrollmentId}/complete`);
      expect((await get(school, `/students/${left.id}/overview`)).data.lifecycleStatus).toBe('dropped');
      const finished = await seed(school, 'Fin Ished', done(-2));
      await class4(finished, 'online', { status: 'completed', completed: true });
      expect(await leadsTo(finished)).toMatchObject([{ lifecycle: 'completed', otherOpen: null }]);
    });

    it('finished already, somewhere else: said so, nothing twice', async () => {
      const s = await seed(school, 'Two Tabs', done(-2));
      const both = await Promise.all([1, 2].map(() => post(school, `/enrollments/${s.enrollmentId}/complete`)));
      expect(both.filter((b) => b.alreadyComplete)).toHaveLength(1);
      expect((await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND subject_id = $2 AND action = 'enrollment.completed'`, [school.tid, s.enrollmentId])).rows[0].n).toBe(1);
    });
  });
});
