import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { removePayments } from './fixtures/removePayments';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { answerText } from './fixtures/answerText';

/**
 * Real-Postgres proof for fix/permissions-rest-of-api (docs/ARCHITECTURE.md
 * §70): every route in the API names who may call it, and
 *   - an instructor reaches only the routes their own screens use (own
 *     lessons, assigned students, own profile/feed/Google), never money;
 *   - a viewer is read-only;
 *   - owner/admin/staff are unchanged.
 *
 * The refusal tests are generated from the running app's router, so a route
 * added later is covered without editing this file: every non-GET route is
 * tried as a viewer, and every route an instructor may not reach is tried as
 * an instructor. Each must be 403, and a fingerprint of every row of every
 * table with a tenant_id - in both schools - must be identical afterwards.
 * Routes this PR newly gates are sent the exact body their frontend api
 * module sends; the gate runs before any validator, so the body cannot
 * change the outcome. Fake school, fake names and emails only.
 *
 * The database is never mocked. Gated behind TEST_DATABASE_URL (early
 * return per test). To run:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/permissionsRestOfApiRealDb.integration.test.ts
 */

vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: vi.fn(async () => {}) };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);
const ROLE_GATE = 'You do not have permission to perform this action';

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

/** Every money field name a response could carry, at any depth. */
const MONEY_KEYS = new Set([
  'balance', 'paymentSummary', 'hasOutstandingFee', 'outstandingFeeAmount',
  'credit', 'creditBalance', 'owed', 'outstandingBalance', 'totalPaid', 'amountPaid',
  'totalCost', 'cost', 'price', 'amount', 'deDiscountApplied', 'hourlyRate',
  'paymentArrangementSetAt', 'paymentArrangementSetBy', 'paymentArrangementSetByName', 'paymentArrangementNote',
]);
function moneyKeysIn(value: unknown, path = '$', found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v, i) => moneyKeysIn(v, `${path}[${i}]`, found));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (MONEY_KEYS.has(k)) found.push(`${path}.${k}`);
      moneyKeysIn(v, `${path}.${k}`, found);
    }
  }
  return found;
}

/** The routes an instructor may reach (apiRoutePermissions.test.ts pins the same list). */
const INSTRUCTOR_ALLOWED = new Set([
  'POST /auth/logout', 'GET /auth/me', 'PATCH /auth/me', 'POST /auth/change-password',
  'GET /tenant/current', 'GET /tenant/settings',
  'GET /lessons/instructor/:instructorId', 'POST /lessons/:id/complete', 'POST /lessons/:id/no-show', 'POST /lessons/:id/cancel',
  'GET /students/instructor/:instructorId', 'GET /students', 'GET /students/overview', 'GET /students/:id', 'GET /students/:id/overview', 'GET /students/:id/badges', 'GET /students/:id/enrollments', 'GET /students/:id/guardians',
  'GET /instructors/me',
  'GET /calendar-feed/feed/status/:instructorId', 'POST /calendar-feed/feed/setup/:instructorId',
  'GET /google-calendar/connect/:instructorId', 'GET /google-calendar/status/:instructorId',
  'POST /google-calendar/disconnect/:instructorId', 'POST /google-calendar/resync/:instructorId',
  // Fees from their own lessons only, trimmed (§71); another instructor's -> 403
  'GET /instructors/:instructorId/fee-flags',
  // §72: "Paid to me" on their own instructor-payee flag; own earnings;
  // the after-lesson note on their own completed lesson; the last note for
  // an assigned student. Each refuses anything not theirs in the controller.
  'POST /fee-flags/:id/paid-to-me', 'GET /instructors/:id/earnings',
  'PATCH /lessons/:id/instructor-note', 'GET /lessons/:id/instructor-note/versions', 'GET /lessons/student/:studentId/last-completed-note',
  // §74: their own certificate forms, read-only (no DOB / permit)
  'GET /certificate-stock/mine',
]);

/** The non-GET routes a viewer may reach: its own account, and booking checks that change nothing. */
const VIEWER_WRITES_ALLOWED = new Set([
  'POST /auth/logout', 'PATCH /auth/me', 'POST /auth/change-password',
  'POST /availability/find-slots', 'POST /availability/find-slots-ranked',
  'POST /availability/check-conflicts', 'POST /availability/validate-booking',
]);

type Handle = { allowedRoles?: readonly string[]; public?: true; stack?: Layer[] };
type Layer = {
  route?: { path: string; methods: Record<string, boolean>; stack: { handle: Handle }[] };
  name?: string;
  regexp?: RegExp;
  handle: Handle;
};
type ApiRoute = { method: string; path: string; key: string; isPublic: boolean };

function mountPath(layer: Layer): string {
  const match = (layer.regexp?.source ?? '').match(/^\^((?:\\\/[\w.-]+)+)/);
  return match ? match[1].replace(/\\\//g, '/') : '';
}

/** Every route the running app registers, as `METHOD /path` under /api/v1. */
function apiRoutes(stack: Layer[], prefix = '', found: ApiRoute[] = []): ApiRoute[] {
  for (const layer of stack) {
    if (layer.route) {
      const isPublic = layer.route.stack.some((h) => h.handle.public === true);
      for (const method of Object.keys(layer.route.methods)) {
        const full = `${prefix}${layer.route.path}`;
        if (!full.startsWith('/api/v1/')) continue;
        const path = full.slice('/api/v1'.length);
        found.push({ method: method.toUpperCase(), path, key: `${method.toUpperCase()} ${path}`, isPublic });
      }
    } else if (layer.name === 'router' && layer.handle.stack) {
      apiRoutes(layer.handle.stack, prefix + mountPath(layer), found);
    }
  }
  return found;
}

describe('real-Postgres: permissions for the rest of the API (fix/permissions-rest-of-api)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');

  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];

  const token = (userId: string, role: string, tid: string) =>
    jwt.sign({ userId, tenantId: tid, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, {
      expiresIn: '1h',
    });

  async function makeTenant(label: string): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier)
         VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Rest ${label} School`, `rest-${label}-${stamp}`, `rest-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number)
       VALUES ($1, $2, 'America/Los_Angeles', 'E0000')`,
      [tid, `Rest ${label} School`]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string, instructorId: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@rest.example.com`,
        PASSWORD_HASH,
        `Rest ${role}`,
      ])
    ).rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
      [id, tid, role, instructorId]
    );
    users.push(id);
    return id;
  }

  async function makeInstructor(tid: string, name: string): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, hourly_rate)
         VALUES ($1, $2, $3, '555-0199', '2026-01-01', 30) RETURNING id`,
        [tid, name, `instructor-${crypto.randomUUID()}@rest.example.com`]
      )
    ).rows[0].id;
  }

  /** A student assigned to `instructorId` with a priced enrollment, a scheduled priced lesson, a payment, a guardian and a fee flag. */
  async function makeStudent(tid: string, instructorId: string, name: string) {
    const [firstName, lastName] = name.split(' ');
    const student = await studentService.createStudent(tid, {
      fullName: name,
      firstName,
      lastName,
      phone: '555-0100',
      email: `${firstName.toLowerCase()}-${crypto.randomUUID()}@example.com`,
    } as Parameters<typeof studentService.createStudent>[1]);
    const enrollmentId = (
      await pool.query('SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2', [student.id, tid])
    ).rows[0].id as string;
    await pool.query(`UPDATE enrollments SET total_cost = 300, assigned_instructor_id = $2 WHERE id = $1`, [enrollmentId, instructorId]);
    const lessonId = (
      await pool.query(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, de_discount_applied, status)
         VALUES ($1, $2, $3, 'behind_wheel', '2027-03-01', '09:00:00', '10:00:00', 1, 100, 10, 'scheduled') RETURNING id`,
        [tid, enrollmentId, instructorId]
      )
    ).rows[0].id as string;
    const paymentId = (
      await pool.query(
        `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
         VALUES ($1, $2, '2026-11-01', 120, 'cash', 'lesson_payment', 'confirmed') RETURNING id`,
        [tid, enrollmentId]
      )
    ).rows[0].id as string;
    const guardianId = (
      await pool.query(
        `INSERT INTO guardians (tenant_id, first_name, last_name, phone) VALUES ($1, 'Gail', $2, '555-0111') RETURNING id`,
        [tid, lastName]
      )
    ).rows[0].id as string;
    await pool.query(
      `INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary) VALUES ($1, $2, $3, 'mother', true)`,
      [tid, student.id, guardianId]
    );
    const feeFlagId = (
      await pool.query(
        `INSERT INTO fee_flags (tenant_id, student_id, lesson_id, enrollment_id, amount, reason, payee)
         VALUES ($1, $2, $3, $4, 40, 'late_cancellation', 'instructor') RETURNING id`,
        [tid, student.id, lessonId, enrollmentId]
      )
    ).rows[0].id as string;
    return { studentId: student.id as string, enrollmentId, lessonId, paymentId, guardianId, feeFlagId };
  }

  async function makeSchool(label: string) {
    const tid = await makeTenant(label);
    const mine = await makeInstructor(tid, 'Ivy Instructor');
    const theirs = await makeInstructor(tid, 'Ian Instructor');
    const vehicleId = (
      await pool.query(
        `INSERT INTO vehicles (tenant_id, ownership_type, make, model) VALUES ($1, 'school_owned', 'Civic', 'Sedan') RETURNING id`,
        [tid]
      )
    ).rows[0].id as string;
    return {
      tid,
      mine,
      theirs,
      vehicleId,
      owner: await makeUser(tid, 'owner'),
      staff: await makeUser(tid, 'staff'),
      viewer: await makeUser(tid, 'viewer'),
      instructorUser: await makeUser(tid, 'instructor', mine),
      assigned: await makeStudent(tid, mine, 'Amy Assigned'),
      unassigned: await makeStudent(tid, theirs, 'Uma Unassigned'),
    };
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;
  let s: School;
  let other: School;

  async function snapshot(tid: string): Promise<Record<string, string>> {
    const tables = (
      await pool.query(
        `SELECT DISTINCT c.table_name FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
         WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
         ORDER BY c.table_name`
      )
    ).rows.map((r) => r.table_name as string);
    const out: Record<string, string> = {};
    for (const table of tables) {
      const r = await pool.query(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(row_to_json(x)::text, '|' ORDER BY row_to_json(x)::text), '')) AS h
         FROM "${table}" x WHERE tenant_id = $1`,
        [tid]
      );
      out[table] = `${r.rows[0].n}:${r.rows[0].h}`;
    }
    return out;
  }
  const bothSchools = async () => ({ a: await snapshot(s.tid), b: await snapshot(other.tid) });

  async function cleanTenant(tid: string) {
    await removePayments(pool, tid);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM fee_flags WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM students WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM guardians WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM vehicles WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM instructors WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM user_tenant_memberships WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM tenant_settings WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM tenants WHERE id = $1', [tid]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const savedRateLimit = process.env.RATE_LIMIT_MAX_REQUESTS;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    // The router walks below make a few hundred requests from one address;
    // lift the general API rate limit for this file's own app instance only.
    process.env.RATE_LIMIT_MAX_REQUESTS = '100000';
    vi.resetModules();
    app = (await import('../app')).default;
    studentService = await import('../services/studentService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    s = await makeSchool('a');
    other = await makeSchool('b');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) await cleanTenant(tid);
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
    if (savedRateLimit === undefined) delete process.env.RATE_LIMIT_MAX_REQUESTS;
    else process.env.RATE_LIMIT_MAX_REQUESTS = savedRateLimit;
  });

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = (method: Method, path: string, userId: string, role: string, body?: object, tid = s.tid) => {
    const r = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token(userId, role, tid)}`);
    return body === undefined ? r : r.send(body);
  };

  /** Fill a route's :params with this school's real ids (a random one where the school has none). */
  function fillPath(path: string): string {
    const first = path.split('/')[1];
    const idFor: Record<string, string> = {
      students: s.assigned.studentId,
      lessons: s.assigned.lessonId,
      vehicles: s.vehicleId,
      instructors: s.theirs,
      guardians: s.assigned.guardianId,
      enrollments: s.assigned.enrollmentId,
      'fee-flags': s.assigned.feeFlagId,
      payments: s.assigned.paymentId,
      users: s.staff,
    };
    return path
      .replace(':id', idFor[first] ?? crypto.randomUUID())
      .replace(':studentId', s.assigned.studentId)
      .replace(':instructorId', s.theirs)
      .replace(':guardianId', s.assigned.guardianId)
      .replace(':enrollmentId', s.assigned.enrollmentId)
      .replace(':lessonId', s.assigned.lessonId)
      .replace(':cohortId', crypto.randomUUID())
      .replace(':notificationId', crypto.randomUUID())
      .replace(':date', '2027-03-01')
      .replace(':status', 'scheduled')
      .replace(':paymentMethod', 'cash');
  }

  /** The body each newly gated write's frontend api module sends. */
  function frontendBody(key: string): object {
    const bodies: Record<string, object> = {
      // VehicleModal -> vehiclesApi.create / update
      'POST /vehicles': { ownershipType: 'school_owned', ownerInstructorId: null, make: 'Corolla', model: 'Sedan', year: 2024, licensePlate: '8ABC123', vin: '', color: 'White', registrationExpiration: '', insuranceProvider: '', insurancePolicyNumber: '', insuranceExpiration: '', currentMileage: 0, notes: '' },
      'PUT /vehicles/:id': { make: 'Corolla', model: 'Hatchback', currentMileage: 1200 },
      // InstructorModal -> instructorsApi.create / update
      'POST /instructors': { fullName: 'Nina New', email: 'nina.new@example.com', phone: '555-0150', dateOfBirth: '', addressLine1: '', addressLine2: '', city: '', state: '', zipCode: '', instructorLicenseNumber: '', instructorLicenseExpiration: '', isDeTeacher: false, employmentType: 'w2_employee', hireDate: '2026-12-01', hourlyRate: 30, notes: '' },
      'PUT /instructors/:id': { phone: '555-0151', notes: 'changed' },
      // SmartBookingForm -> lessonsApi.create; LessonModal -> lessonsApi.update
      'POST /lessons': { studentId: s.assigned.studentId, instructorId: s.mine, vehicleId: null, date: '2027-03-02', startTime: '09:00', endTime: '11:00', duration: 2, lessonType: 'behind_wheel', pickupAddress: null, notes: '' },
      'PUT /lessons/:id': { startTime: '10:00', endTime: '12:00', notes: 'moved' },
      // lessonsApi.complete / noShow / cancel
      'POST /lessons/:id/complete': { allowCorrection: false },
      'POST /lessons/:id/no-show': { allowCorrection: false },
      'POST /lessons/:id/cancel': { allowCorrection: false },
      // Classroom page -> classroomApi
      'POST /classroom/cohorts': { name: 'March cohort', teacherInstructorId: null, capacity: 20, sessions: [{ curriculumDay: 1, sessionDate: '2027-03-06', startTime: '09:00', endTime: '15:00' }] },
      'PATCH /classroom/cohorts/:id': { name: 'March cohort (moved)', capacity: 18 },
      'POST /classroom/cohorts/:id/join': { enrollmentId: s.assigned.enrollmentId },
      'POST /classroom/sessions/:id/attendance': { enrollmentId: s.assigned.enrollmentId, present: true },
      // dashboardApi.dismissAlert / completeAllInDay
      'POST /dashboard/alerts/:notificationId/dismiss': {},
      'POST /dashboard/review-queue/:date/complete-all': {},
    };
    return bodies[key] ?? {};
  }

  const routes = () => apiRoutes((app as unknown as { _router: { stack: Layer[] } })._router.stack).filter((r) => !r.isPublic);

  async function tryAll(list: ApiRoute[], userId: string, role: string) {
    const wrong: string[] = [];
    for (const r of list) {
      const res = await call(r.method.toLowerCase() as Method, fillPath(r.path), userId, role, r.method === 'GET' ? undefined : frontendBody(r.key));
      if (res.status !== 403) wrong.push(`${r.key} -> ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`);
    }
    return wrong;
  }

  it('viewer is read-only: every write in the API is 403 and changes nothing in either school', async () => {
    if (!TEST_DATABASE_URL) return;
    const writes = routes().filter((r) => r.method !== 'GET' && !VIEWER_WRITES_ALLOWED.has(r.key));
    expect(writes.length).toBeGreaterThan(80);
    const before = await bothSchools();
    const wrong = await tryAll(writes, s.viewer, 'viewer');
    expect(wrong, 'viewer writes not refused with 403').toEqual([]);
    expect(await bothSchools()).toEqual(before);
  });

  it('instructor: every route their screens do not use is 403 (reads and writes) and nothing changes', async () => {
    if (!TEST_DATABASE_URL) return;
    const closed = routes().filter((r) => !INSTRUCTOR_ALLOWED.has(r.key));
    expect(closed.length).toBeGreaterThan(140);
    const before = await bothSchools();
    const wrong = await tryAll(closed, s.instructorUser, 'instructor');
    expect(wrong, 'instructor calls not refused with 403').toEqual([]);
    expect(await bothSchools()).toEqual(before);
  });

  it("instructor's own actions check 'own': another instructor's lesson, feed, Google connection and lessons list are 403, nothing changes", async () => {
    if (!TEST_DATABASE_URL) return;
    const theirLesson = s.unassigned.lessonId; // taught by the other instructor
    const before = await bothSchools();
    const attempts: [string, Method, string, object | undefined][] = [
      ['complete their lesson', 'post', `/lessons/${theirLesson}/complete`, { allowCorrection: false }],
      ['no-show their lesson', 'post', `/lessons/${theirLesson}/no-show`, { allowCorrection: false }],
      ['cancel their lesson', 'post', `/lessons/${theirLesson}/cancel`, { allowCorrection: false }],
      ['their lesson list', 'get', `/lessons/instructor/${s.theirs}`, undefined],
      ['their calendar feed status', 'get', `/calendar-feed/feed/status/${s.theirs}`, undefined],
      ['set up their calendar feed', 'post', `/calendar-feed/feed/setup/${s.theirs}`, undefined],
      ['regenerate their calendar feed', 'post', `/calendar-feed/feed/setup/${s.theirs}?regenerate=true`, undefined],
      ['connect their Google', 'get', `/google-calendar/connect/${s.theirs}`, undefined],
      ['their Google status', 'get', `/google-calendar/status/${s.theirs}`, undefined],
      ['disconnect their Google', 'post', `/google-calendar/disconnect/${s.theirs}`, undefined],
      ['resync their Google', 'post', `/google-calendar/resync/${s.theirs}`, undefined],
      ['their profile', 'get', `/instructors/${s.theirs}`, undefined],
      ['edit their profile', 'put', `/instructors/${s.theirs}`, { phone: '555-0151', notes: 'changed' }],
    ];
    const wrong: string[] = [];
    for (const [name, method, path, body] of attempts) {
      const res = await call(method, path, s.instructorUser, 'instructor', body);
      if (res.status !== 403) wrong.push(`${name} -> ${res.status}`);
    }
    // Another school's lesson: 404, never 403 (no hint it exists).
    const otherSchool = await call('post', `/lessons/${other.assigned.lessonId}/cancel`, s.instructorUser, 'instructor', { allowCorrection: false });
    expect(otherSchool.status).toBe(404);
    expect(wrong).toEqual([]);
    expect(await bothSchools()).toEqual(before);
  });

  it('instructor: own lessons list and own lesson actions work, with no money at any depth', async () => {
    if (!TEST_DATABASE_URL) return;
    const list = await call('get', `/lessons/instructor/${s.mine}`, s.instructorUser, 'instructor');
    expect(list.status).toBe(200);
    expect(list.body.data.map((l: { id: string }) => l.id)).toContain(s.assigned.lessonId);
    expect(moneyKeysIn(list.body)).toEqual([]);

    const me = await call('get', '/instructors/me', s.instructorUser, 'instructor');
    expect(me.status).toBe(200);
    expect(me.body.data.id).toBe(s.mine);

    const feed = await call('get', `/calendar-feed/feed/status/${s.mine}`, s.instructorUser, 'instructor');
    expect(feed.status).toBe(200);

    const done = await call('post', `/lessons/${s.assigned.lessonId}/complete`, s.instructorUser, 'instructor', { allowCorrection: false });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('completed');
    expect(moneyKeysIn(done.body)).toEqual([]);
    // Put it back for the other tests.
    await pool.query(`UPDATE lessons SET status = 'scheduled', reviewed_by = NULL, reviewed_at = NULL WHERE id = $1`, [s.assigned.lessonId]);
  });

  it('owner and staff: unchanged - the routes newly gated here still work, money included', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const [role, userId] of [['owner', s.owner], ['staff', s.staff]] as const) {
      for (const path of ['/instructors', `/instructors/${s.theirs}`, '/vehicles', '/lessons', `/lessons/${s.assigned.lessonId}`,
        `/lessons/student/${s.assigned.studentId}`, '/classroom/cohorts', '/dashboard/review-queue', '/dashboard/no-show-alerts',
        '/availability/settings', '/search/people?q=Amy', '/onboarding/status']) {
        expect((await call('get', path, userId, role)).status, `${role} GET ${path}`).toBe(200);
      }
      const lesson = await call('get', `/lessons/${s.assigned.lessonId}`, userId, role);
      expect(Number(lesson.body.data.cost)).toBe(100);
      // Instructor earnings: owner and admin (and the instructor's own), §72.
      const earnings = await call('get', `/instructors/${s.mine}/earnings`, userId, role);
      expect(earnings.status, `${role} earnings`).toBe(role === 'owner' ? 200 : 403);
    }
    // Staff can still change the records newly closed to instructors and viewer.
    const vehicle = await call('post', '/vehicles', s.staff, 'staff', frontendBody('POST /vehicles'));
    expect(vehicle.status).toBe(201);
    await pool.query('DELETE FROM vehicles WHERE id = $1', [vehicle.body.data.id]);
    const edited = await call('put', `/lessons/${s.assigned.lessonId}`, s.staff, 'staff', { notes: 'staff note' });
    expect(edited.status).toBe(200);
  });

  it('viewer: reads still work, money included where it had it', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const path of ['/students', `/students/${s.assigned.studentId}`, '/instructors', '/vehicles', '/lessons',
      '/classroom/cohorts', '/dashboard/review-queue', '/availability/settings', '/tenant/settings']) {
      expect((await call('get', path, s.viewer, 'viewer')).status, `viewer GET ${path}`).toBe(200);
    }
    const lesson = await call('get', `/lessons/${s.assigned.lessonId}`, s.viewer, 'viewer');
    expect(Number(lesson.body.data.cost)).toBe(100);
    const slots = await call('post', '/availability/find-slots', s.viewer, 'viewer', { startDate: '2027-03-01', endDate: '2027-03-07', duration: 120 });
    expect(slots.body.error).not.toBe(ROLE_GATE);
  });

  // ---------------- fix/permissions-pr-b (docs/ARCHITECTURE.md §71) ----------------

  it('Step 1: guardian and enrollment reads are 403 for an instructor (even their own student\'s), before any handler; nothing changes', async () => {
    if (!TEST_DATABASE_URL) return;
    const own = s.assigned;
    const before = await bothSchools();
    const wrong: string[] = [];
    for (const path of ['/guardians', '/guardians/candidates?name=Gail', '/guardians/exact-match?phone=555-0111',
      `/guardians/${own.guardianId}`, `/guardians/${own.guardianId}/students`,
      `/enrollments/${own.enrollmentId}`, `/enrollments/${own.enrollmentId}/payment-status?lessonCost=100`, `/enrollments/${own.enrollmentId}/withdrawal-transcript`]) {
      const res = await call('get', path, s.instructorUser, 'instructor');
      if (res.status !== 403 || res.body.error !== ROLE_GATE) wrong.push(`${path} -> ${res.status}`);
      if (JSON.stringify(res.body).includes('Gail')) wrong.push(`${path} leaked a guardian name`);
    }
    expect(wrong).toEqual([]);
    // The instructor's own screens still get their student's guardians and money-free enrollments (§69).
    expect((await call('get', `/students/${own.studentId}/guardians`, s.instructorUser, 'instructor')).status).toBe(200);
    expect((await call('get', `/students/${own.studentId}/enrollments`, s.instructorUser, 'instructor')).status).toBe(200);
    expect(await bothSchools()).toEqual(before);
  });

  it('Step 1: withdrawal transcript is owner/admin/staff only (viewer 403); guardian and enrollment reads unchanged for owner, staff and viewer', async () => {
    if (!TEST_DATABASE_URL) return;
    const transcript = `/enrollments/${s.assigned.enrollmentId}/withdrawal-transcript`;
    const viewerTranscript = await call('get', transcript, s.viewer, 'viewer');
    expect(viewerTranscript.status).toBe(403);
    expect(viewerTranscript.body.error).toBe(ROLE_GATE);
    for (const [role, userId] of [['owner', s.owner], ['staff', s.staff]] as const) {
      // Past the role gate (the transcript itself may still need a date of birth).
      expect((await call('get', transcript, userId, role)).body.error, `${role} transcript`).not.toBe(ROLE_GATE);
    }
    for (const [role, userId] of [['owner', s.owner], ['staff', s.staff], ['viewer', s.viewer]] as const) {
      for (const path of ['/guardians', `/guardians/${s.assigned.guardianId}`, `/guardians/${s.assigned.guardianId}/students`,
        // enrollmentsApi.getPaymentStatus always sends ?lessonCost=
        `/enrollments/${s.assigned.enrollmentId}`, `/enrollments/${s.assigned.enrollmentId}/payment-status?lessonCost=100`]) {
        expect((await call('get', path, userId, role)).status, `${role} GET ${path}`).toBe(200);
      }
      const enrollment = await call('get', `/enrollments/${s.assigned.enrollmentId}`, userId, role);
      expect(answerText(enrollment.body), `${role} still gets enrollment money`).toContain('300');
    }
    // Another school's guardian: 404, never 403.
    expect((await call('get', `/guardians/${other.assigned.guardianId}`, s.owner, 'owner')).status).toBe(404);
  });

  describe('instructor fee flags (GET /instructors/:id/fee-flags)', () => {
    // paidMethod (§72): set only on a "paid to instructor" flag, null otherwise.
    // studentPhone (§72 "Owed to you"): set only while the fee is outstanding.
    const INSTRUCTOR_FEE_KEYS = ['id', 'studentId', 'studentName', 'studentPhone', 'lessonId', 'lessonDate', 'kind', 'reason', 'amount', 'status', 'waivedOn', 'paidOn', 'paidMethod'].sort();
    let waivedFlagId: string;
    let openFlagId: string;

    beforeAll(async () => {
      if (!TEST_DATABASE_URL) return;
      // Fresh flags on the instructor's own lesson, in place of the
      // fixture's flag (payee 'instructor', so the instructor sees them -
      // §72: they never see a school-payee flag). One stays
      // outstanding; the other is waived by the owner through the real
      // endpoint (feeFlagsApi.waive sends { reason }).
      const insertFlag = async (amount: number, reason: string) =>
        (
          await pool.query(
            `INSERT INTO fee_flags (tenant_id, student_id, lesson_id, enrollment_id, amount, reason, payee)
             VALUES ($1, $2, $3, $4, $5, $6, 'instructor') RETURNING id`,
            [s.tid, s.assigned.studentId, s.assigned.lessonId, s.assigned.enrollmentId, amount, reason]
          )
        ).rows[0].id as string;
      await pool.query(`DELETE FROM fee_flags WHERE id = $1`, [s.assigned.feeFlagId]);
      openFlagId = await insertFlag(40, 'late_cancellation');
      waivedFlagId = await insertFlag(25, 'no_show');
      const waived = await call('post', `/fee-flags/${waivedFlagId}/waive`, s.owner, 'owner', { reason: 'Family emergency - private note' });
      expect(waived.status).toBe(200);
    });

    it('an instructor reads their own: student, lesson date, amount and status only - no waive reason, waived-by or other money', async () => {
      if (!TEST_DATABASE_URL) return;
      const res = await call('get', `/instructors/${s.mine}/fee-flags`, s.instructorUser, 'instructor');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      for (const flag of res.body.data) {
        expect(Object.keys(flag).sort()).toEqual(INSTRUCTOR_FEE_KEYS);
        expect(flag.studentName).toBe('Amy Assigned');
        expect(flag.lessonDate).toBe('2027-03-01');
        expect(typeof flag.amount).toBe('number');
      }
      const body = JSON.stringify(res.body);
      for (const hidden of ['waivedReason', 'waivedBy', 'paidPaymentId', 'Family emergency', 'Uma Unassigned']) expect(body).not.toContain(hidden);

      const waived = res.body.data.find((f: { id: string }) => f.id === waivedFlagId);
      expect(waived).toMatchObject({ status: 'waived', amount: 25, reason: 'no_show' });
      expect(waived.waivedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(waived.studentPhone).toBeNull();
      const open = res.body.data.find((f: { id: string }) => f.id === openFlagId);
      expect(open).toMatchObject({ status: 'outstanding', amount: 40, waivedOn: null, paidOn: null });
      expect(open.studentPhone).toEqual(expect.any(String));
    });

    it("another instructor's fee flags -> 403, with no flag in the body; nothing changes", async () => {
      if (!TEST_DATABASE_URL) return;
      const before = await bothSchools();
      const res = await call('get', `/instructors/${s.theirs}/fee-flags`, s.instructorUser, 'instructor');
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('Uma');
      expect(await bothSchools()).toEqual(before);
    });

    it('an instructor still cannot waive, mark paid or record payment on their own lesson\'s flag (403, nothing changes)', async () => {
      if (!TEST_DATABASE_URL) return;
      const before = await bothSchools();
      for (const [path, body] of [
        [`/fee-flags/${openFlagId}/waive`, { reason: 'mine' }],
        [`/fee-flags/${openFlagId}/record-payment`, {}],
        [`/students/${s.assigned.studentId}/fee-flags/mark-paid`, {}],
      ] as const) {
        expect((await call('post', path, s.instructorUser, 'instructor', body)).status, path).toBe(403);
      }
      expect(await bothSchools()).toEqual(before);
    });

    it('owner/admin and viewer read any instructor\'s flags with every field; staff 403 here but 200 per student', async () => {
      if (!TEST_DATABASE_URL) return;
      const admin = await makeUser(s.tid, 'admin');
      for (const [role, userId] of [['owner', s.owner], ['admin', admin], ['viewer', s.viewer]] as const) {
        const res = await call('get', `/instructors/${s.mine}/fee-flags`, userId, role);
        expect(res.status, role).toBe(200);
        const waived = res.body.data.find((f: { id: string }) => f.id === waivedFlagId);
        expect(waived.waivedReason, role).toBe('Family emergency - private note');
        expect(waived.waivedBy, role).toBe(s.owner);
        expect(waived.lessonDate, role).toBe('2027-03-01');
        expect((await call('get', `/instructors/${s.theirs}/fee-flags`, userId, role)).status, `${role} other instructor`).toBe(200);
      }
      const staffInstructor = await call('get', `/instructors/${s.mine}/fee-flags`, s.staff, 'staff');
      expect(staffInstructor.status).toBe(403);
      expect(staffInstructor.body.error).toBe(ROLE_GATE);
      const staffStudent = await call('get', `/students/${s.assigned.studentId}/fee-flags`, s.staff, 'staff');
      expect(staffStudent.status).toBe(200);
      expect(staffStudent.body.data.map((f: { id: string }) => f.id)).toContain(openFlagId);
      // Another school's instructor: no flags of theirs leak (tenant filter).
      const otherSchool = await call('get', `/instructors/${other.mine}/fee-flags`, s.owner, 'owner');
      expect(otherSchool.body.data ?? []).toEqual([]);
    });
  });
});
