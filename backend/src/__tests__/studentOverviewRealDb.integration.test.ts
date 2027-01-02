import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import { removePayments, withoutTriggers } from './fixtures/removePayments';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { answerText } from './fixtures/answerText';
import nextStepCases from './fixtures/nextStepCases.json';

/**
 * Real-Postgres proof for GET /students/overview (docs/ARCHITECTURE.md §108):
 * one next step per active student, the whole-school counts, the order and
 * paging. Fake schools, fake names and emails only. Nothing is mocked.
 *
 * fixtures/nextStepCases.json is the table of cases shared with the
 * frontend (frontend/src/utils/__tests__/nextStepCases.test.ts runs it
 * against computeStudentStatus), so the two copies of the follow-up rules
 * cannot drift apart. Every day in it counts from the school's today.
 *
 * Gated behind TEST_DATABASE_URL (early return per test); all migrations
 * must already be applied.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const SCHOOL_TZ = 'America/Los_Angeles';
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);
const API = '/api/v1/students';

type Case = Omit<(typeof nextStepCases)[number], 'lessons' | 'followUp' | 'extra'> & { lessons: { day: number; status: string; over?: boolean; extra?: boolean }[]; followUp?: boolean; extra?: boolean };
interface Row {
  id: string;
  fullName: string;
  nextStep: string | null;
  attention: boolean;
  reason: { code: string; date?: string; days?: number; amount?: number; feeAmount?: number } | null;
  nextLesson: { id: string; date: string; startTime: string; endTime: string; instructorName: string | null } | null;
  group: string | null;
  noShowAlert: { notificationId: string; date: string } | null;
  [field: string]: unknown;
}

function parseDbUrl(url: string) {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
}

const ROLES = ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const;
type Role = (typeof ROLES)[number];

describe('real-Postgres: GET /students/overview (§108)', () => {
  let pool: Pool;
  let app: import('express').Express;
  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];

  const localDay = (days: number, reference = new Date()) => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: SCHOOL_TZ }).format(reference);
    const d = new Date(`${today}T00:00:00Z`);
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

  async function makeSchool(label: string) {
    const tid = await insert('tenants', {
      name: `Overview ${label}`,
      slug: `overview-${label}-${stamp}`,
      email: `overview-${label}-${stamp}@example.com`,
      status: 'active',
      plan_tier: 'basic',
    });
    tenants.push(tid);
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, standard_lesson_length_minutes) VALUES ($1, $2, $3, 120)`,
      [tid, `Overview ${label}`, SCHOOL_TZ]
    );
    const instructor = async (name: string) =>
      insert('instructors', {
        tenant_id: tid,
        full_name: name,
        email: `${crypto.randomUUID()}@overview.example.com`,
        phone: '555-0199',
        hire_date: '2026-01-01',
      });
    const instructorId = await instructor('Ivy Instructor');
    const otherInstructorId = await instructor('Omar Other');
    const user: Record<string, string> = {};
    for (const role of ROLES) {
      const id = await insert('users', {
        email: `${role}-${crypto.randomUUID()}@overview.example.com`,
        password_hash: PASSWORD_HASH,
        full_name: `Overview ${role}`,
      });
      await pool.query(
        `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
        [id, tid, role, role === 'instructor' ? instructorId : null]
      );
      users.push(id);
      user[role] = id;
    }
    return { tid, instructorId, otherInstructorId, user: user as Record<Role, string> };
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;

  const token = (s: School, role: Role) =>
    jwt.sign(
      {
        userId: s.user[role],
        tenantId: s.tid,
        email: `${role}@example.com`,
        role,
        tv: 0,
        ...(role === 'instructor' ? { instructorId: s.instructorId } : {}),
      },
      JWT_SECRET,
      { expiresIn: '1h' }
    );

  const get = (s: School, path: string, role: Role = 'owner') =>
    request(app).get(`${API}${path}`).set('Authorization', `Bearer ${token(s, role)}`);

  async function overview(s: School, query = '', role: Role = 'owner') {
    const res = await get(s, `/overview${query}`, role);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as {
      success: boolean;
      data: Row[];
      pagination: { page: number; limit: number; total: number; totalPages: number };
      counts: {
        lifecycle: Record<string, number>;
        toBook: number;
        toPay: number | null;
        followUp: number;
        toFinish: number | null;
        toMark: number | null;
        groups: { finish: number; next: number; track: number; quiet: number };
      };
    };
  }

  /** Every page of a filter, joined. */
  async function everyPage(s: School, query = '', limit = 7): Promise<Row[]> {
    const rows: Row[] = [];
    for (let page = 1; ; page++) {
      const body = await overview(s, `?page=${page}&limit=${limit}${query}`);
      rows.push(...body.data);
      if (page >= body.pagination.totalPages) return rows;
    }
  }

  const birthDates = { adult: '1990-05-05', minor: `${Number(localDay(0).slice(0, 4)) - 16}-01-01` };

  /** One student of the shared table (or a variation of one). */
  async function seed(s: School, facts: Partial<Case> & { name: string; createdAt?: string; id?: string }): Promise<string> {
    const [firstName, ...rest] = facts.name.split(' ');
    const studentId = await insert('students', {
      ...(facts.id && { id: facts.id }),
      tenant_id: s.tid,
      full_name: facts.name,
      first_name: firstName,
      last_name: rest.join(' ') || null,
      phone: '555-0100',
      date_of_birth: facts.birth === undefined ? birthDates.adult : facts.birth && birthDates[facts.birth as 'adult'],
      learner_permit_expiration: facts.permitDay == null ? null : localDay(facts.permitDay),
      last_contacted_at: null,
      created_at: facts.createdAt ?? '2026-01-01T12:00:00Z',
    });
    if (facts.contactedDaysAgo != null) {
      // Counted back from the start of the school's today, as computeStudentStatus does.
      await pool.query(
        `UPDATE students SET last_contacted_at =
           ((($2::date)::timestamp AT TIME ZONE $3) - make_interval(hours => $4)) AT TIME ZONE 'UTC'
         WHERE id = $1`,
        [studentId, localDay(0), SCHOOL_TZ, Math.round(facts.contactedDaysAgo * 24)]
      );
    }
    if (facts.guardian) {
      const guardianId = await insert('guardians', { tenant_id: s.tid, first_name: 'Gail', last_name: 'Guardian', phone: '555-0101' });
      await insert('student_guardians', { tenant_id: s.tid, student_id: studentId, guardian_id: guardianId, is_primary: true });
    }
    let btwId: string | null = null;
    if (facts.btw) {
      btwId = await insert('enrollments', {
        tenant_id: s.tid,
        student_id: studentId,
        program_type: 'driver_training',
        status: facts.btw.status,
        completed: facts.btw.completed,
        enrollment_date: localDay(facts.btw.enrolledDay),
        hours_required: 6,
        total_cost: facts.owed ?? 0,
        assigned_instructor_id: s.instructorId,
      });
    }
    // The running extra lessons of who finished (§135); what is owed stands on the finished one, for the same sum.
    const extraId = facts.extra
      ? await insert('enrollments', { tenant_id: s.tid, student_id: studentId, program_type: 'driver_training', is_extra: true, hours_required: 0 })
      : null;
    if (facts.elsewhere) {
      await insert('other_school_hours', {
        tenant_id: s.tid, enrollment_id: btwId, school_name: 'Harbor Driving School', minutes: facts.elsewhere * 60, proof_date: '2026-01-01', proof_kind: 'letter', added_by: s.user.owner,
      });
    }
    let deId: string | null = null;
    if (facts.de || facts.unknown) {
      const de = facts.de ?? { status: 'completed', completed: true, mode: 'online', days: 0 };
      deId = await insert('enrollments', {
        tenant_id: s.tid,
        student_id: studentId,
        program_type: 'driver_education',
        status: de.status,
        completed: de.completed,
        hours_required: 30,
        de_delivery_mode: de.mode,
        total_cost: facts.unknown ? null : 0,
      });
      if (de.days > 0) {
        const cohort = await insert('de_cohorts', { tenant_id: s.tid, name: 'Fall class', capacity: 20 });
        for (let day = 1; day <= de.days; day++) {
          const session = await insert('de_cohort_sessions', {
            tenant_id: s.tid,
            cohort_id: cohort,
            curriculum_day: day,
            session_date: `2026-10-0${day}`,
            start_time: '09:00',
            end_time: '15:00',
          });
          await insert('de_attendance', { tenant_id: s.tid, enrollment_id: deId, session_id: session, present: true });
        }
      }
    }
    const enrollmentId = btwId ?? deId;
    let lessonId: string | null = null;
    for (const lesson of facts.lessons ?? []) {
      // Of today: over since midnight, or not before the end of the day, whatever time it is now.
      const [start, end] = lesson.day !== 0 ? [] : lesson.over ? ['00:00', '00:01'] : ['21:59', '23:59'];
      lessonId = await addLesson(s, lesson.extra ? extraId! : enrollmentId!, lesson.day, lesson.status, start, s.instructorId, end);
    }
    if (facts.credit) {
      await insert('payments', {
        tenant_id: s.tid,
        enrollment_id: enrollmentId,
        date: localDay(-1),
        amount: facts.credit,
        payment_method: 'cash',
        payment_type: 'lesson_payment',
        status: 'confirmed',
      });
    }
    if (facts.fee) {
      await insert('fee_flags', {
        tenant_id: s.tid,
        student_id: studentId,
        lesson_id: lessonId,
        enrollment_id: enrollmentId,
        amount: facts.fee,
        reason: 'late_cancellation',
        payee: 'school',
      });
    }
    if (facts.noShowAlert) await addNoShowAlert(s, studentId, facts.name);
    return studentId;
  }

  const addNoShowAlert = (s: School, studentId: string, name: string) =>
    insert('notifications', {
      tenant_id: s.tid,
      user_id: s.user.owner,
      type: 'follow_up_due',
      title: 'No-show follow-up needed',
      message: `${name} missed a scheduled lesson`,
      related_entity_type: 'student',
      related_entity_id: studentId,
    });

  const addLesson = (s: School, enrollmentId: string, day: number | string, status: string, start = '09:00', instructor = s.instructorId, end = `${String(Number(start.slice(0, 2)) + 2).padStart(2, '0')}:00`) =>
    insert('lessons', {
      tenant_id: s.tid,
      enrollment_id: enrollmentId,
      instructor_id: instructor,
      lesson_type: 'behind_wheel',
      date: typeof day === 'string' ? day : localDay(day),
      start_time: start,
      end_time: end,
      duration: 120,
      cost: 0,
      status,
    });

  const caseNamed = (name: string) => {
    const found = (nextStepCases as Case[]).find((c) => c.name === name);
    if (!found) throw new Error(`no such case: ${name}`);
    return found;
  };
  const ACTIVE_BTW = { status: 'active', completed: false, enrolledDay: -3 };
  const UPCOMING = [{ day: 2, status: 'scheduled' }];

  async function cleanTenant(tid: string) {
    await removePayments(pool, tid);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Append-only: they refuse deletes everywhere else.
      await withoutTriggers(client, async () => {
        for (const table of ['other_school_hours', 'student_close_outs']) await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
      });
      for (const table of ['fee_flags', 'payments', 'students', 'guardians', 'de_cohorts', 'instructors', 'notifications', 'user_tenant_memberships', 'tenant_settings']) {
        await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
      }
      await client.query('DELETE FROM tenants WHERE id = $1', [tid]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // The shared table's school.
  let table: School;
  const tableRows = new Map<string, Row>();
  let tableLoadError: unknown = null;
  // 120 active students with the shared table's situations, over and over.
  let big: School;
  let oldestNoShow: string;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    // Only this file's worker: many small pages from one address.
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    table = await makeSchool('table');
    for (const c of nextStepCases) await seed(table, c as Case);
    // Another school with every need there is, to prove none of it leaks.
    const other = await makeSchool('other');
    await seed(other, { ...caseNamed('call before pay with attention'), name: 'Not Yours', noShowAlert: true, fee: 40 } as Case);
    try {
      for (const row of await everyPage(table, '', 50)) tableRows.set(row.fullName, row);
    } catch (error) {
      tableLoadError = error;
    }

    big = await makeSchool('big');
    const calm = (nextStepCases as unknown as Case[]).filter((c) => c.expect.reason !== 'no_show' && !c.noShowAlert && !c.extra);
    for (let i = 0; i < 119; i++) {
      await seed(big, {
        ...(calm[i % calm.length] as Case),
        name: `Student ${String(i).padStart(3, '0')}`,
        createdAt: `2026-06-01T12:${String(i % 60).padStart(2, '0')}:00Z`,
      });
    }
    // The only no-show belongs to the student who has been there longest.
    oldestNoShow = await seed(big, {
      ...(caseNamed('no-show 3 days ago, a new lesson booked, follow-up not dismissed') as Case),
      name: 'Zed Oldest',
      createdAt: '2020-01-01T12:00:00Z',
    });
  }, 120_000);

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) await cleanTenant(tid);
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
  }, 60_000);

  describe('the shared table of cases', () => {
    it.each(nextStepCases.map((c) => [c.name, c] as const))('%s', (name, c) => {
      if (!TEST_DATABASE_URL) return;
      if (tableLoadError) throw tableLoadError;
      const row = tableRows.get(name);
      expect(row, 'the student is in the answer').toBeDefined();
      expect({
        group: row!.group,
        step: row!.nextStep,
        attention: row!.attention,
        reason: row!.reason?.code ?? null,
      }).toEqual(c.expect);
    });
  });

  it('"Follow up" has as many as Home counts, by the same table (nextStepCases.test.ts proves Home\'s side)', async () => {
    if (!TEST_DATABASE_URL) return;
    const home = nextStepCases.filter((c) => c.status === 'needs_attention' || (c.noShowAlert && c.status !== 'inactive')).map((c) => c.name);
    const { counts } = await overview(table);
    expect(counts.followUp).toBe(home.length);
    expect((await everyPage(table, '&step=call', 100)).map((r) => r.fullName).sort()).toEqual([...home].sort());
  });

  it('the reason carries its numbers, the next lesson its time and instructor, and a no-show its follow-up', async () => {
    if (!TEST_DATABASE_URL) return;
    const row = (name: string) => tableRows.get(name)!;
    expect(row('permit expired yesterday').reason).toEqual({ code: 'permit_expired', date: localDay(-1) });
    expect(row('no lesson, enrolled 8 days ago').reason).toEqual({ code: 'no_lessons', date: localDay(-8), days: 8 });
    expect(row('last lesson 14 days ago').reason).toEqual({ code: 'lesson_gap', date: localDay(-14), days: 14 });
    expect(row('no-show 3 days ago, none booked').reason).toEqual({ code: 'no_show', date: localDay(-3) });
    expect(row('last lesson 61 days ago').reason).toEqual({ code: 'quiet', date: localDay(-61), days: 61 });
    expect(row('owes and an unpaid fee, only upcoming lessons').reason).toEqual({ code: 'owes', amount: 150, feeAmount: 40 });
    expect(row('unpaid fee only').reason).toEqual({ code: 'fee', feeAmount: 40 });
    expect(row('permit valid through today').nextLesson).toEqual({
      id: expect.any(String),
      date: localDay(2),
      startTime: '09:00:00',
      endTime: '11:00:00',
      instructorName: 'Ivy Instructor',
    });
    expect(row('new student').nextLesson).toBeNull();
    expect(row('no-show 3 days ago, none booked').noShowAlert).toBeNull();
    expect(row('no-show 30 days ago, a new lesson booked, follow-up not dismissed').noShowAlert).toEqual({
      notificationId: expect.any(String),
      date: localDay(-30),
    });
  });

  it('money: "no money history" is told apart from paid, and an unknown balance is said to be unknown', async () => {
    if (!TEST_DATABASE_URL) return;
    expect(tableRows.get('new student')!.balance).toEqual({ owed: 0, credit: 0, unknown: false, hasMoneyHistory: false });
    expect(tableRows.get('credit is not owed')!.balance).toMatchObject({ credit: 270, hasMoneyHistory: true });
    expect(tableRows.get('unknown balance, a lesson taken')!.balance).toMatchObject({ unknown: true });
  });

  it('a no-show follow-up of a student with only a finished behind-the-wheel program still asks for a call', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('finished');
    await seed(s, {
      name: 'Finn Ished',
      btw: { status: 'completed', completed: true, enrolledDay: -90 },
      de: { status: 'active', completed: false, mode: 'classroom', days: 1 },
      lessons: [{ day: -80, status: 'no_show' }],
      noShowAlert: true,
    });
    const { data } = await overview(s);
    expect(data[0]).toMatchObject({ nextStep: 'call', attention: true, reason: { code: 'no_show' } });
  });

  describe('a school of 120', () => {
    it('finds the only no-show, although that student is the oldest', async () => {
      if (!TEST_DATABASE_URL) return;
      const page1 = await overview(big);
      expect(page1.pagination).toEqual({ page: 1, limit: 50, total: 120, totalPages: 3 });
      // The lessons to mark come first; of who is to call it is on the first page.
      expect((await overview(big, '?step=call')).data.map((r) => r.id)).toContain(oldestNoShow);
      expect((await overview(big, '?only=no_show')).data.map((r) => r.id)).toEqual([oldestNoShow]);
    });

    it('the counts are for the whole school and equal what each filter returns', async () => {
      if (!TEST_DATABASE_URL) return;
      const { counts, data } = await overview(big, '?limit=5');
      expect(data).toHaveLength(5);
      const all = await everyPage(big, '', 100);
      expect(counts.lifecycle).toEqual({ active: 120, dropped: 0, completed: 0, archived: 0 });
      const inGroup = (g: string) => all.filter((r) => r.group === g).length;
      expect(counts.groups).toEqual({ finish: inGroup('finish'), next: inGroup('next'), track: inGroup('track'), quiet: inGroup('quiet') });
      for (const [step, expected] of [
        ['finish', counts.toFinish],
        ['mark', counts.toMark],
        ['book', counts.toBook],
        ['pay', counts.toPay],
        ['call', counts.followUp],
      ] as const) {
        const filtered = await overview(big, `?step=${step}&limit=100`);
        expect(filtered.pagination.total, step).toBe(expected);
        expect(filtered.data, step).toHaveLength(expected!);
        expect(filtered.counts.toBook, 'the counts stay the school’s while a filter is on').toBe(counts.toBook);
      }
      // A student can need a call, a lesson and a payment all at once.
      const needing = new Set<string>();
      for (const step of ['mark', 'book', 'pay', 'call']) for (const r of await everyPage(big, `&step=${step}`, 100)) needing.add(r.id);
      expect(counts.toBook + counts.toPay! + counts.followUp).toBeGreaterThan(needing.size);
      // "To pay" is any money owed, quiet students too.
      const owing = all.filter((r) => (r.balance as { owed: number }).owed > 0 || r.hasOutstandingFee);
      expect(counts.toPay).toBe(owing.length);
      for (const group of ['finish', 'next', 'track', 'quiet'] as const) {
        const filtered = await overview(big, `?group=${group}&limit=100`);
        expect(filtered.pagination.total, group).toBe(counts.groups[group]);
        expect(filtered.data.every((r) => r.group === group)).toBe(true);
      }
    });

    it.each(['next_step', 'name', 'newest', 'oldest', 'last_lesson', 'progress'])(
      'sort=%s: pages of 7 have no gap and no repeat',
      async (sort) => {
        if (!TEST_DATABASE_URL) return;
        const whole = await everyPage(big, `&sort=${sort}`, 100);
        const paged = await everyPage(big, `&sort=${sort}`, 7);
        expect(paged.map((r) => r.id)).toEqual(whole.map((r) => r.id));
        expect(new Set(paged.map((r) => r.id)).size).toBe(120);
      }
    );

    it('a page past the end is empty, not an error', async () => {
      if (!TEST_DATABASE_URL) return;
      const body = await overview(big, '?page=99');
      expect(body.data).toEqual([]);
      expect(body.pagination.total).toBe(120);
    });
  });

  it('the order: finish; call, then pay, by the oldest reason; book, pay, add; on track by next lesson; quiet by name', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('order');
    const put = (name: string, from: string, over: Partial<Case> = {}) => seed(s, { ...(caseNamed(from) as Case), ...over, name });
    // Put in on purpose in the wrong order.
    await put('Quinn Zebra', 'last lesson 61 days ago');
    await put('Quinn Apple', 'suspended program');
    const late = await put('Tracy Late', 'permit valid through today', { lessons: [] });
    await put('Tracy Soon', 'permit valid through today');
    await put('Fay Finish', 'minor, all lessons done');
    await put('Ada Add', 'adult with no program yet');
    await put('Pat Later', 'owes, only upcoming lessons');
    await put('Bo Book', 'new student');
    await put('Pam Paynow', 'owes, a lesson today');
    await put('Pia Paylong', 'owes, a lesson taken, one booked');
    await put('Cal Recent', 'no-show 3 days ago, none booked');
    await put('Cal Longago', 'last lesson 60 days ago');
    const enrollment = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [late])).rows[0].id;
    await addLesson(s, enrollment, 2, 'scheduled', '14:00');
    const names = (await overview(s)).data.map((r) => r.fullName);
    expect(names).toEqual([
      'Fay Finish',
      'Cal Longago',
      'Cal Recent',
      'Pia Paylong',
      'Pam Paynow',
      'Bo Book',
      'Pat Later',
      'Ada Add',
      'Tracy Soon',
      'Tracy Late',
      'Quinn Apple',
      'Quinn Zebra',
    ]);
    // By last name, as the list always sorted.
    expect((await overview(s, '?sort=name&limit=3')).data.map((r) => r.fullName)).toEqual(['Ada Add', 'Quinn Apple', 'Bo Book']);
    // Longest since a lesson first; nobody without a lesson before them.
    expect((await overview(s, '?sort=last_lesson&limit=2')).data.map((r) => r.fullName)).toEqual(['Quinn Zebra', 'Cal Longago']);
    const done = (await overview(s, '?sort=progress')).data.map((r) => (r.progress as { percentComplete: number } | undefined)?.percentComplete ?? 0);
    expect(done).toEqual([...done].sort((a, b) => b - a));
    expect(done[0]).toBe(100);
  });

  it('newest and oldest are by the day the student was added', async () => {
    if (!TEST_DATABASE_URL) return;
    expect((await overview(big, '?sort=oldest&limit=1')).data[0].id).toBe(oldestNoShow);
    expect((await overview(big, '?sort=newest&limit=1')).data[0].createdAt).toBe('2026-06-01T12:59:00.000Z');
  });

  it('program: behind the wheel, driver education, and the counts follow it', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('program');
    await seed(s, { name: 'Wheel Only', btw: ACTIVE_BTW });
    await seed(s, { name: 'Class Only', de: { status: 'active', completed: false, mode: 'classroom', days: 2 } });
    await seed(s, {
      name: 'Both Programs',
      btw: ACTIVE_BTW,
      lessons: UPCOMING,
      de: { status: 'completed', completed: true, mode: 'online', days: 0 },
    });
    await seed(s, { name: 'No Program' });
    const btw = await overview(s, '?program=btw&sort=name');
    expect(btw.data.map((r) => r.fullName)).toEqual(['Wheel Only', 'Both Programs']);
    expect(btw.counts.lifecycle.active).toBe(2);
    expect(btw.counts.toBook).toBe(1);
    const de = await overview(s, '?program=de&sort=name');
    expect(de.data.map((r) => r.fullName)).toEqual(['Class Only', 'Both Programs']);
    expect(de.counts.toBook).toBe(0);
    expect(de.counts.groups).toEqual({ finish: 0, next: 0, track: 2, quiet: 0 });
  });

  describe('dropped, completed and archived', () => {
    let s: School;
    beforeAll(async () => {
      if (!TEST_DATABASE_URL) return;
      s = await makeSchool('lifecycle');
      await seed(s, { name: 'Ann Active', btw: ACTIVE_BTW });
      await seed(s, { name: 'Dee Dropped', btw: { ...ACTIVE_BTW, status: 'withdrawn' }, lessons: [{ day: -3, status: 'no_show' }], owed: 150, noShowAlert: true });
      await seed(s, { name: 'Col Completed', btw: { status: 'completed', completed: true, enrolledDay: -90 } });
      const archived = await seed(s, { name: 'Arch Ived', btw: { status: 'completed', completed: true, enrolledDay: -900 } });
      await pool.query(`UPDATE students SET archived_at = now() WHERE id = $1`, [archived]);
    });

    it.each([
      ['dropped', 'Dee Dropped'],
      ['completed', 'Col Completed'],
      ['archived', 'Arch Ived'],
    ])('status=%s: calm rows with no step and no group; the chip counts stay the active students', async (status, name) => {
      if (!TEST_DATABASE_URL) return;
      const body = await overview(s, `?status=${status}`);
      expect(body.data.map((r) => r.fullName)).toEqual([name]);
      expect(body.data[0]).toMatchObject({ nextStep: null, attention: false, reason: null, group: null, lifecycleStatus: status });
      expect(body.counts).toEqual({
        lifecycle: { active: 1, dropped: 1, completed: 1, archived: 1 },
        toBook: 1,
        toPay: 0,
        followUp: 0,
        toFinish: 0,
        toMark: 0,
        groups: { finish: 0, next: 0, track: 0, quiet: 0 },
      });
    });

    it('the no-show link from Home still finds a dropped student', async () => {
      if (!TEST_DATABASE_URL) return;
      const body = await overview(s, '?only=no_show');
      expect(body.data.map((r) => r.fullName)).toEqual(['Dee Dropped']);
      expect(body.data[0].noShowAlert).not.toBeNull();
    });
  });

  it('only=turning_18 and only=needs_guardian search every student not archived', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('links');
    const eighteen = await seed(s, { name: 'Tina Eighteen', btw: ACTIVE_BTW, guardian: true });
    await pool.query(`UPDATE enrollments SET track_override = 'hours' WHERE student_id = $1`, [eighteen]);
    const booked = await seed(s, { name: 'Tom Booked', btw: ACTIVE_BTW, lessons: [1, 2, 3].map((day) => ({ day, status: 'scheduled' })) });
    await pool.query(`UPDATE enrollments SET track_override = 'hours' WHERE student_id = $1`, [booked]);
    await seed(s, { name: 'Mia Minor', birth: 'minor', btw: { ...ACTIVE_BTW, status: 'withdrawn' } });
    await seed(s, { name: 'Max Minor', birth: 'minor', guardian: true, btw: ACTIVE_BTW });
    expect((await overview(s, '?only=turning_18')).data.map((r) => r.fullName)).toEqual(['Tina Eighteen']);
    expect((await overview(s, '?only=needs_guardian')).data.map((r) => r.fullName)).toEqual(['Mia Minor']);
  });

  it('"today" is the school’s day, also around midnight in Los Angeles', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('midnight');
    const student = await seed(s, { name: 'Nia Night', btw: ACTIVE_BTW, owed: 150, permitDay: null });
    const enrollment = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [student])).rows[0].id;
    await addLesson(s, enrollment, '2027-03-10', 'scheduled');
    await pool.query(`UPDATE students SET learner_permit_expiration = '2027-03-10' WHERE id = $1`, [student]);

    const list = async (instant: string, query = '') => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
      const { data } = await overview(s, query);
      vi.useRealTimers();
      return data;
    };
    const at = async (instant: string) => (await list(instant))[0];
    const followUp = async (instant: string) => (await list(instant, '?step=call')).map((r) => r.id);
    // Mar 9, 11:59 PM there; already Mar 10 in UTC: the lesson is tomorrow.
    expect(await at('2027-03-10T07:59:00Z')).toMatchObject({ nextStep: 'pay', attention: false });
    // Mar 10, 12:01 AM: the lesson is today.
    expect(await at('2027-03-10T08:01:00Z')).toMatchObject({ nextStep: 'pay', attention: true });
    // Mar 10, 10:59 AM: the lesson is on, and still the next one.
    expect(await at('2027-03-10T18:59:00Z')).toMatchObject({ nextStep: 'pay', nextLesson: { date: '2027-03-10' } });
    // Mar 10, 11:59 PM: still today, the permit still valid; the lesson is over and nobody marked it.
    expect(await at('2027-03-11T07:59:00Z')).toMatchObject({ nextStep: 'mark', nextLesson: null });
    expect(await followUp('2027-03-11T07:59:00Z')).toEqual([]);
    // Mar 11, 12:01 AM: the permit has expired, which is to follow up; the lesson still comes first.
    expect(await at('2027-03-11T08:01:00Z')).toMatchObject({ nextStep: 'mark', nextLesson: null });
    expect(await followUp('2027-03-11T08:01:00Z')).toEqual([student]);
  });

  it('every row has exactly the fields GET /students returns, plus the new ones', async () => {
    if (!TEST_DATABASE_URL) return;
    const list = await get(big, '?page=1&limit=1000');
    const byId = new Map<string, Row>(list.body.data.map((r: Row) => [r.id, r]));
    const rows = await everyPage(big, '', 100);
    expect(rows).toHaveLength(byId.size);
    for (const row of rows) {
      const { nextStep: _1, attention: _2, reason: _3, nextLesson: _4, group: _5, noShowAlert: _6, scheduledLessons: _7, scheduledDrivingLessons: _8, canDelete: _9, contactedOn: _10, lessonsToMark: _11, ...rest } = row;
      expect(rest).toEqual(byId.get(row.id));
    }
  });

  it('GET /students is unchanged: no new fields, newest first, the same envelope', async () => {
    if (!TEST_DATABASE_URL) return;
    const res = await get(big, '?page=1&limit=50&status=active');
    expect(Object.keys(res.body).sort()).toEqual(['data', 'pagination', 'statusCounts', 'success']);
    expect(res.body.data).toHaveLength(50);
    for (const field of ['nextStep', 'attention', 'reason', 'nextLesson', 'group', 'noShowAlert', 'scheduledLessons', 'scheduledDrivingLessons', 'contactedOn', 'lessonsToMark']) {
      expect(res.body.data[0]).not.toHaveProperty(field);
    }
    const created = res.body.data.map((r: Row) => r.createdAt as string);
    expect(created).toEqual([...created].sort().reverse());
  });

  describe('who may see what', () => {
    it.each(['owner', 'admin', 'staff', 'viewer'] as const)('%s sees the whole school, as in GET /students', async (role) => {
      if (!TEST_DATABASE_URL) return;
      const body = await overview(big, '', role);
      expect(body.pagination.total).toBe(120);
      expect(body.data[0]).toHaveProperty('balance');
      expect(body.counts.toPay).toBeGreaterThan(0);
    });

    it('an instructor sees only their own students, without money, birth date or a word about either', async () => {
      if (!TEST_DATABASE_URL) return;
      const s = await makeSchool('instructor');
      // An id that happens to say "fee" and "150" is no word about money.
      const id = crypto.randomUUID().replace(/^(.{8})-.{4}-.{4}/, '$1-fee3-4150');
      const mine = await seed(s, { id, name: 'Mine Owes', birth: 'minor', btw: ACTIVE_BTW, lessons: [{ day: 0, status: 'scheduled' }], owed: 150, fee: 40 });
      const theirs = await seed(s, { name: 'Theirs Owes', btw: ACTIVE_BTW, permitDay: -1, owed: 150 });
      await pool.query('UPDATE enrollments SET assigned_instructor_id = $1 WHERE student_id = $2', [s.otherInstructorId, theirs]);
      const body = await overview(s, '', 'instructor');
      expect(body.data.map((r) => r.id)).toEqual([mine]);
      const [{ nextStep, attention, reason, nextLesson, group, noShowAlert, scheduledLessons, scheduledDrivingLessons, ...rest }] = body.data;
      const list = await get(s, '', 'instructor');
      expect(rest).toEqual(list.body.data[0]);
      expect({ nextStep, attention, reason, group, noShowAlert }).toEqual({
        nextStep: null,
        attention: false,
        reason: null,
        group: 'track',
        noShowAlert: null,
      });
      expect(nextLesson).toMatchObject({ date: localDay(0) });
      expect(body.counts).toMatchObject({ toPay: null, toBook: 0, followUp: 0, lifecycle: { active: 1 } });
      const text = answerText(body);
      for (const word of ['balance', 'owes', 'fee', '150', 'dateOfBirth', 'no_guardian']) expect(text).not.toContain(word);
      expect((await get(s, '/overview?step=pay', 'instructor')).status).toBe(403);
    });

    it('nobody without a sign-in', async () => {
      if (!TEST_DATABASE_URL) return;
      expect((await request(app).get(`${API}/overview`)).status).toBe(401);
    });

    it('another school’s students are never in the rows or the counts', async () => {
      if (!TEST_DATABASE_URL) return;
      const other = await makeSchool('empty');
      const body = await overview(other);
      expect(body.data).toEqual([]);
      expect(body.pagination.total).toBe(0);
      expect(body.counts).toEqual({
        lifecycle: { active: 0, dropped: 0, completed: 0, archived: 0 },
        toBook: 0,
        toPay: 0,
        followUp: 0,
        toFinish: 0,
        toMark: 0,
        groups: { finish: 0, next: 0, track: 0, quiet: 0 },
      });
      if (tableLoadError) throw tableLoadError;
      expect(tableRows.size).toBe(nextStepCases.length);
      expect(tableRows.has('Not Yours')).toBe(false);
    });
  });

  describe('GET /students/:id/overview, one student for their own page (§111)', () => {
    const one = (s: School, id: string, role: Role = 'owner') => get(s, `/${id}/overview`, role);

    it('is exactly that student’s row of GET /students/overview, whatever their situation, and what finishing would lead to', async () => {
      if (!TEST_DATABASE_URL) return;
      expect(tableRows.size).toBeGreaterThan(20);
      for (const row of tableRows.values()) {
        const res = await one(table, row.id);
        expect(res.status, row.fullName).toBe(200);
        expect(Object.keys(res.body).sort()).toEqual(['data', 'success']);
        const { finishing, ...rest } = res.body.data;
        expect(rest, row.fullName).toEqual(row);
        expect(Array.isArray(finishing), row.fullName).toBe(true);
      }
    }, 60_000);

    it('a dropped, a completed and an archived student too: no step, and what became of them', async () => {
      if (!TEST_DATABASE_URL) return;
      const s = await makeSchool('one-over');
      const completed = await seed(s, { name: 'Cora Completed', btw: { status: 'completed', completed: true, enrolledDay: -90 } });
      const archived = await seed(s, { name: 'Arno Archived', btw: { status: 'completed', completed: true, enrolledDay: -900 } });
      await pool.query('UPDATE students SET archived_at = NOW() WHERE id = $1', [archived]);
      const dropped = await seed(s, { name: 'Dora Dropped', btw: { status: 'withdrawn', completed: false, enrolledDay: -90 }, noShowAlert: true, lessons: [{ day: -4, status: 'no_show' }] });
      await insert('student_close_outs', { tenant_id: s.tid, student_id: dropped, reason_code: 'moved_away', created_by: s.user.owner });
      for (const [id, lifecycleStatus] of [[completed, 'completed'], [archived, 'archived'], [dropped, 'dropped']]) {
        const { body } = await one(s, id);
        expect(body.data).toMatchObject({ id, lifecycleStatus, nextStep: null, attention: false, reason: null, group: null });
      }
      expect((await one(s, dropped)).body.data).toMatchObject({ closeOut: { reasonCode: 'moved_away' }, noShowAlert: { date: localDay(-4) } });
    });

    it('nothing of another student gets in: not a lesson, a fee or a no-show', async () => {
      if (!TEST_DATABASE_URL) return;
      const s = await makeSchool('one-alone');
      const calm = await seed(s, { name: 'Calm Cleo', btw: ACTIVE_BTW });
      await seed(s, { name: 'Busy Bo', btw: ACTIVE_BTW, lessons: [{ day: -3, status: 'no_show' }, { day: 2, status: 'scheduled' }], fee: 40, noShowAlert: true });
      expect((await one(s, calm)).body.data).toMatchObject({ nextLesson: null, noShowAlert: null, scheduledLessons: 0, hasOutstandingFee: false, reason: { code: 'no_lesson_booked' } });
    });

    it.each(['owner', 'admin', 'staff', 'viewer'] as const)('%s reads it, as in GET /students', async (role) => {
      if (!TEST_DATABASE_URL) return;
      // One with a next step that isn't finishing: who may not finish has that one under 'next' (finishStaysRealDb).
      const row = [...tableRows.values()].find((r) => r.group === 'next')!;
      const { canDelete, ...everyones } = row;
      const res = await one(table, row.id, role);
      expect(res.status).toBe(200);
      // What finishing leads to is for who may finish, who can be deleted for the owner and the admins (§126).
      const { finishing, ...rest } = res.body.data;
      expect(finishing === undefined).toBe(role === 'viewer');
      expect(rest).toEqual(role === 'owner' || role === 'admin' ? { ...everyones, canDelete } : everyones);
    });

    it('another school’s student, an unknown id and a deleted one are the same 404, and change nothing', async () => {
      if (!TEST_DATABASE_URL) return;
      const other = await makeSchool('one-other');
      const theirs = await seed(other, { name: 'Not Yours', btw: ACTIVE_BTW });
      const gone = await seed(other, { name: 'Gone Gus' });
      await pool.query('DELETE FROM students WHERE id = $1', [gone]);
      const answers = [await one(table, theirs), await one(table, crypto.randomUUID()), await one(other, gone)];
      for (const res of answers) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ success: false, error: 'Student not found' });
      }
      for (const role of ['admin', 'staff', 'viewer', 'instructor'] as const) expect((await one(table, theirs, role)).status).toBe(404);
      expect((await one(other, theirs)).status).toBe(200);
    });

    it('an instructor: their own student as the list shows them, nobody else, and not a word about money', async () => {
      if (!TEST_DATABASE_URL) return;
      const s = await makeSchool('one-instructor');
      const mine = await seed(s, { name: 'Mine Owes', birth: 'minor', btw: ACTIVE_BTW, lessons: UPCOMING, owed: 150, fee: 40 });
      const theirs = await seed(s, { name: 'Theirs Owes', btw: ACTIVE_BTW, owed: 150 });
      await pool.query('UPDATE enrollments SET assigned_instructor_id = $1 WHERE student_id = $2', [s.otherInstructorId, theirs]);
      const res = await one(s, mine, 'instructor');
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual((await overview(s, '', 'instructor')).data[0]);
      for (const word of ['balance', 'owes', 'fee', '150', 'dateOfBirth', 'no_guardian']) expect(answerText(res.body)).not.toContain(word);
      expect((await one(s, theirs, 'instructor')).status).toBe(404);
    });

    it('a word that is no id is a 400, and nobody without a sign-in', async () => {
      if (!TEST_DATABASE_URL) return;
      expect((await get(table, '/not-an-id/overview')).status).toBe(400);
      expect((await request(app).get(`${API}/${crypto.randomUUID()}/overview`)).status).toBe(401);
    });
  });

  it.each([
    'status=enrolled',
    'status=',
    'status=active&status=dropped',
    'step=add',
    'step=',
    'program=both',
    'sort=random',
    'only=everyone',
    'group=other',
    'page=0',
    'page=-1',
    'page=two',
    'page=1.5',
    'limit=0',
    'limit=101',
    'limit=many',
    'status=dropped&step=pay',
    'status=dropped&group=next',
  ])('?%s is a 400', async (query) => {
    if (!TEST_DATABASE_URL) return;
    const res = await get(table, `/overview?${query}`);
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    // Not the 400 /students/:id gives for a word that is no id.
    expect(res.body.error).not.toMatch(/UUID/);
  });
});
