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
interface School { tid: string; owner: string; instructorId: string; instructorUser: string }
interface Seeded { school: School; id: string; enrollmentId: string }
interface Over { owed?: number; fee?: number; alert?: boolean; permit?: number; guardian?: boolean; elsewhere?: number; status?: string; adult?: boolean }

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
    return { tid, owner: await person('owner', null), instructorId, instructorUser: await person('instructor', instructorId) };
  }

  let born = 0;
  /** A 16-year-old with a guardian, nothing owed, in a program of 6 hours; each lesson is 2. */
  async function seed(s: School, name: string, lessons: L[], over: Over = {}): Promise<Seeded> {
    const [first, last] = name.split(' ');
    const id = await insert('students', {
      tenant_id: s.tid, full_name: name, first_name: first, last_name: last, phone: '555-0100',
      date_of_birth: over.adult ? '1990-05-05' : `${Number(localDay(0).slice(0, 4)) - 16}-01-01`,
      learner_permit_expiration: over.permit === undefined ? null : localDay(over.permit),
      created_at: new Date(Date.UTC(2026, 0, 1, 0, born++)),
    });
    if (over.guardian !== false && !over.adult) {
      const guardian = await insert('guardians', { tenant_id: s.tid, first_name: 'Gil', last_name: 'Fake', phone: '555-0101' });
      await insert('student_guardians', { tenant_id: s.tid, student_id: id, guardian_id: guardian, is_primary: true });
    }
    const enrollmentId = await insert('enrollments', {
      tenant_id: s.tid, student_id: id, program_type: 'driver_training', status: over.status ?? 'active', hours_required: 6, enrollment_date: localDay(-300), total_cost: over.owed ?? 0,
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

  const auth = (s: School, role: 'owner' | 'instructor' = 'owner') =>
    `Bearer ${jwt.sign({ userId: role === 'owner' ? s.owner : s.instructorUser, tenantId: s.tid, email: 'o@example.com', role, tv: 0, ...(role === 'instructor' && { instructorId: s.instructorId }) }, JWT_SECRET, { expiresIn: '1h' })}`;
  const get = async (s: School, url: string, role?: 'instructor') => {
    const res = await request(app).get(`/api/v1${url}`).set('Authorization', auth(s, role));
    expect(res.status, `${url}: ${res.text}`).toBe(200);
    return res.body;
  };
  const post = async (s: School, url: string, body: object = {}) => {
    const res = await request(app).post(`/api/v1${url}`).set('Authorization', auth(s)).send(body);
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
      followUp: 2, toBook: 1, toPay: 1, groups: { next: 8, track: 0, quiet: 3 },
    });
    expect(await names(s, 'group=quiet')).toEqual(['Ida Quiet', 'Jon Paused', 'Kim Adult']);
    const finish = ((await get(s, '/students/overview?limit=100')).data as Row[]).filter((r) => r.nextStep === 'finish').map((r) => r.fullName);
    expect(finish).toEqual(['Ann Finish', 'Ben Finish', 'Cat Finish', 'Dov Finish']);

    const mine = await get(s, '/students/overview?limit=100', 'instructor');
    expect((mine.data as Row[]).filter((r) => /Finish/.test(r.fullName)).map((r) => [r.group, r.nextStep])).toEqual(Array(4).fill(['next', 'finish']));
    expect(mine.counts.followUp).toBe(1);
  });
});
