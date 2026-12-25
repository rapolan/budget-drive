import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { inspect } from 'util';

/**
 * Real-Postgres proof for GET /lessons/search (docs/ARCHITECTURE.md §105):
 * who and what it finds, in which order, and that nothing of another school
 * and nothing typed in the search box gets out. Fake schools and names only.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
/** 1:15 PM in Los Angeles on Thursday, January 14, 2027. */
const NOW = '2027-01-14T21:15:00Z';
const TODAY = '2027-01-14';

const parseDbUrl = (url: string) => {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
};

type Status = 'scheduled' | 'completed' | 'cancelled' | 'no_show';
interface School {
  id: string;
  users: Record<string, string>;
  students: Map<string, { id: string; enrollmentId: string }>;
  instructors: Map<string, string>;
}

describe.skipIf(!TEST_DATABASE_URL)('real-Postgres: GET /lessons/search', () => {
  let pool: Pool;
  let app: Express;
  const schools: School[] = [];
  const allUsers: string[] = [];

  const one = async (sql: string, params: unknown[]): Promise<string> => (await pool.query(sql, params)).rows[0].id;

  async function makeSchool(timezone = 'America/Los_Angeles'): Promise<School> {
    const slug = `search-${crypto.randomUUID()}`;
    const id = await one(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Search School', $1, 'search@example.com', 'active', 'basic') RETURNING id`,
      [slug]
    );
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number) VALUES ($1, 'Search School', $2, 'E0000')`,
      [id, timezone]
    );
    const school: School = { id, users: {}, students: new Map(), instructors: new Map() };
    schools.push(school);
    return school;
  }

  async function instructor(school: School, name: string, status = 'active'): Promise<string> {
    const known = school.instructors.get(name);
    if (known) return known;
    const id = await one(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status) VALUES ($1, $2, $3, '555-0100', '2026-01-01', $4) RETURNING id`,
      [school.id, name, `${crypto.randomUUID()}@example.com`, status]
    );
    school.instructors.set(name, id);
    return id;
  }

  async function student(school: School, name: string, archivedAt: string | null = null) {
    const known = school.students.get(name);
    if (known) return known;
    const id = await one(
      `INSERT INTO students (tenant_id, full_name, email, phone, archived_at) VALUES ($1, $2, $3, '555-0101', $4) RETURNING id`,
      [school.id, name, `${crypto.randomUUID()}@example.com`, archivedAt]
    );
    const enrollmentId = await one(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required) VALUES ($1, $2, 'driver_training', 6) RETURNING id`,
      [school.id, id]
    );
    school.students.set(name, { id, enrollmentId });
    return { id, enrollmentId };
  }

  async function lesson(
    school: School,
    date: string,
    who: string,
    { teacher = 'Dana Kim', time = '09:00', status = 'scheduled' as Status, createdBy = null as string | null } = {}
  ): Promise<string> {
    const { enrollmentId } = await student(school, who);
    const instructorId = await instructor(school, teacher);
    return one(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status, pickup_address, created_by)
       VALUES ($1, $2, $3, 'behind_wheel', $4, $5, ($5::time + interval '1 hour'), 60, 100, $6, '512 Third Ave, Chula Vista, CA 91910', $7) RETURNING id`,
      [school.id, enrollmentId, instructorId, date, time, status, createdBy]
    );
  }

  async function token(school: School, role = 'owner'): Promise<string> {
    if (!school.users[role]) {
      const id = await one(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${crypto.randomUUID()}@example.com`,
        '$2b$10$' + 'x'.repeat(53),
        `Search ${role}`,
      ]);
      await pool.query(
        `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
        [id, school.id, role, role === 'instructor' ? await instructor(school, 'Dana Kim') : null]
      );
      school.users[role] = id;
      allUsers.push(id);
    }
    return jwt.sign({ userId: school.users[role], tenantId: school.id, email: 'x@example.com', role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
  }

  const clockAt = (instant: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });

  const get = async (school: School, path: string, query: object = {}, role = 'owner') =>
    request(app).get(`/api/v1${path}`).query(query).set('Authorization', `Bearer ${await token(school, role)}`);

  /** A search that must work. */
  async function search(school: School, query: object = {}, role = 'owner') {
    const res = await get(school, '/lessons/search', query, role);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as {
      success: boolean;
      data: Record<string, any>[];
      pagination: { page: number; limit: number; total: number; totalPages: number };
      counts: { comingUp: number; past: number };
    };
  }
  const names = async (school: School, query: object = {}) => (await search(school, query)).data.map((l) => l.studentName);

  beforeAll(async () => {
    process.env.JWT_SECRET = JWT_SECRET;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    app = (await import('../app')).default;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    const ids = schools.map((s) => s.id);
    for (const table of ['lessons', 'enrollments', 'students', 'user_tenant_memberships', 'instructors', 'tenant_settings']) {
      await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [ids]);
    }
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [ids]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [allUsers]);
    await pool.end();
  });

  describe('another school', () => {
    let mine: School;
    let theirs: School;
    beforeAll(async () => {
      mine = await makeSchool();
      theirs = await makeSchool();
      await lesson(mine, '2027-01-20', 'Mia Stone');
      await lesson(theirs, '2027-01-20', 'Mia Rival', { teacher: 'Marcus Rival' });
      await lesson(theirs, '2027-01-05', 'Mia Rival', { teacher: 'Marcus Rival', status: 'completed' });
    });

    it('is never found by name, and never counted', async () => {
      clockAt(NOW);
      const found = await search(mine, { q: 'mia' });
      expect(found.data.map((l) => l.studentName)).toEqual(['Mia Stone']);
      expect(found.pagination.total).toBe(1);
      expect(found.counts).toEqual({ comingUp: 1, past: 0 });
      for (const q of ['rival', 'marcus']) {
        expect(await search(mine, { q })).toMatchObject({ data: [], pagination: { total: 0 }, counts: { comingUp: 0, past: 0 } });
      }
    });

    it('its instructor id finds nothing', async () => {
      const found = await search(mine, { instructorId: theirs.instructors.get('Marcus Rival') });
      expect(found).toMatchObject({ data: [], pagination: { total: 0, totalPages: 0 }, counts: { comingUp: 0, past: 0 } });
    });

    it('a lesson row that points at its people shows none of them', async () => {
      // Broken data that no screen can make: this school's lesson, their instructor and enrollment.
      const broken = await one(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
         VALUES ($1, $2, $3, 'behind_wheel', '2027-01-21', '09:00', '10:00', 60, 100, 'scheduled') RETURNING id`,
        [mine.id, theirs.students.get('Mia Rival')!.enrollmentId, theirs.instructors.get('Marcus Rival')]
      );
      const found = await search(mine);
      expect(JSON.stringify(found)).not.toMatch(/Rival/);
      expect(found.pagination.total).toBe(found.data.length);
      await pool.query('DELETE FROM lessons WHERE id = $1', [broken]);
    });
  });

  describe('who may search', () => {
    let school: School;
    beforeAll(async () => {
      school = await makeSchool();
      await lesson(school, '2027-01-20', 'Ava Mitchell');
    });

    it.each(['owner', 'admin', 'staff', 'viewer'])('%s may', async (role) => {
      expect((await search(school, {}, role)).data).toHaveLength(1);
    });

    it('an instructor is refused, and so is anyone signed out', async () => {
      const res = await get(school, '/lessons/search', {}, 'instructor');
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('Ava');
      expect((await request(app).get('/api/v1/lessons/search')).status).toBe(401);
    });
  });

  describe('a wrong parameter is a 400 that says which', () => {
    let school: School;
    beforeAll(async () => {
      school = await makeSchool();
    });

    it.each([
      ['q=' + 'a'.repeat(101), 'q'],
      ['q=a&q=b', 'q'],
      ['q[x]=a', 'q'],
      ['q=a%00b', 'q'],
      ['from=2027-02-30', 'from'],
      ['from=01/14/2027', 'from'],
      ['from=2027-01-14T00:00:00Z', 'from'],
      ['from=', 'from'],
      ['to=soon', 'to'],
      ['to=2027-01-01&to=2027-01-02', 'to'],
      ['from=2027-01-15&to=2027-01-14', 'from'],
      ['status=no-show', 'status'],
      ['status=all', 'status'],
      ['status=scheduled&status=completed', 'status'],
      ['instructorId=all', 'instructorId'],
      ['instructorId=', 'instructorId'],
      ['page=0', 'page'],
      ['page=-1', 'page'],
      ['page=1.5', 'page'],
      ['page=two', 'page'],
      ['page=99999999999999999999', 'page'],
      ['page=1&page=2', 'page'],
      ['limit=0', 'limit'],
      ['limit=101', 'limit'],
      ['limit=1e1', 'limit'],
      ['limit=', 'limit'],
    ])('%s', async (query, field) => {
      const res = await request(app)
        .get(`/api/v1/lessons/search?${query}`)
        .set('Authorization', `Bearer ${await token(school)}`);
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toMatch(new RegExp(`\\b${field}\\b`));
    });

    it('the limits themselves are fine, and blank is no search', async () => {
      await lesson(school, '2027-01-20', 'Ava Mitchell');
      expect((await search(school, { q: 'z'.repeat(100) })).data).toEqual([]);
      expect((await search(school, { q: '   ' })).data).toHaveLength(1);
      expect((await search(school, { q: '' })).data).toHaveLength(1);
      expect((await search(school, { limit: 100 })).pagination).toEqual({ page: 1, limit: 100, total: 1, totalPages: 1 });
      expect((await search(school)).pagination.limit).toBe(50);
      expect(await search(school, { page: 7 })).toMatchObject({ data: [], pagination: { page: 7, total: 1, totalPages: 1 } });
      expect((await search(school, { from: TODAY, to: '2027-01-20' })).data).toHaveLength(1);
    });
  });

  describe('the words', () => {
    let school: School;
    beforeAll(async () => {
      school = await makeSchool();
      await lesson(school, '2027-01-20', 'Mia Stone', { teacher: 'Marcus Webb' });
      await lesson(school, '2027-01-21', 'Mia Stone', { teacher: 'Dana Kim' });
      await lesson(school, '2027-01-22', 'Joy Webber', { teacher: 'Dana Kim' });
      await lesson(school, '2027-01-23', "Shane O'Neil", { teacher: 'Dana Kim' });
      await lesson(school, '2027-01-24', '100% Percent', { teacher: 'Dana Kim' });
      await lesson(school, '2027-01-25', 'Under_Score', { teacher: 'Dana Kim' });
      await lesson(school, '2027-01-26', 'Back\\Slash', { teacher: 'Dana Kim' });
    });

    it('must each be in the name of the student or the instructor, in any case and order', async () => {
      const found = await search(school, { q: 'mia webb' });
      expect(found.data.map((l) => [l.studentName, l.instructorName])).toEqual([['Mia Stone', 'Marcus Webb']]);
      expect(await names(school, { q: '  WEBB   mIa ' })).toEqual(['Mia Stone']);
      expect(await names(school, { q: 'webb' })).toEqual(['Mia Stone', 'Joy Webber']);
      expect(await names(school, { q: 'mia joy' })).toEqual([]);
    });

    it.each([
      ['%', ['100% Percent']],
      ['_', ['Under_Score']],
      ['\\', ['Back\\Slash']],
      ['100%', ['100% Percent']],
      ['m%a', []],
      ['M_a', []],
      ['k\\s', ['Back\\Slash']],
    ])('%s is a plain character', async (q, expected) => {
      expect(await names(school, { q })).toEqual(expected);
    });

    it('a quote mark is a plain character, and no SQL', async () => {
      expect(await names(school, { q: "o'neil" })).toEqual(["Shane O'Neil"]);
      expect(await names(school, { q: "'; DROP TABLE lessons; --" })).toEqual([]);
      expect(await names(school, { q: "' OR '1'='1" })).toEqual([]);
      expect((await search(school)).pagination.total).toBe(7);
    });

    it('are never logged, also when the search fails', async () => {
      // Everything the server logs goes through the console (utils/logger.ts).
      const written: string[] = [];
      const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
        vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void written.push(...args.map((a) => inspect(a, { depth: 6 }))))
      );
      const statuses = [];
      const level = process.env.LOG_LEVEL;
      process.env.LOG_LEVEL = 'debug';
      try {
        for (const more of [{}, { page: '0' }, { q: 'zebrafinch'.repeat(11) }, { status: 'zebrafinch' }]) {
          statuses.push((await get(school, '/lessons/search', { q: 'zebrafinch', ...more })).status);
        }
        const real = Pool.prototype.query;
        spies.push(
          vi.spyOn(Pool.prototype, 'query').mockImplementation(function (this: Pool, ...args: unknown[]) {
            if (/FROM lessons/.test(String(args[0]))) return Promise.reject(new Error('connection lost'));
            return (real as (...a: unknown[]) => unknown).apply(this, args);
          } as never) as never
        );
        statuses.push((await get(school, '/lessons/search', { q: 'zebrafinch' })).status);
      } finally {
        spies.forEach((s) => s.mockRestore());
        process.env.LOG_LEVEL = level;
      }
      expect(statuses).toEqual([200, 400, 400, 400, 500]);
      expect(written.join('\n')).toMatch(/lessons\/search/);
      expect(written.join('\n')).not.toMatch(/zebrafinch/i);
    });
  });

  describe('dates, status and instructor', () => {
    let school: School;
    beforeAll(async () => {
      school = await makeSchool();
      await lesson(school, '2027-03-13', 'Before Range');
      await lesson(school, '2027-03-14', 'First Day', { status: 'completed' });
      await lesson(school, '2027-03-15', 'Middle Day', { teacher: 'Luis Ortega', status: 'no_show' });
      await lesson(school, '2027-03-16', 'Last Day', { status: 'cancelled' });
      await lesson(school, '2027-03-17', 'After Range');
    });

    it('both ends are included, and either may be left out', async () => {
      clockAt(NOW);
      expect(await names(school, { from: '2027-03-14', to: '2027-03-16' })).toEqual(['First Day', 'Middle Day', 'Last Day']);
      expect(await names(school, { from: '2027-03-16' })).toEqual(['Last Day', 'After Range']);
      expect(await names(school, { to: '2027-03-14' })).toEqual(['Before Range', 'First Day']);
      expect(await names(school, { from: '2027-03-15', to: '2027-03-15' })).toEqual(['Middle Day']);
    });

    it('filters by status and by instructor, together with everything else', async () => {
      clockAt(NOW);
      expect(await names(school, { status: 'scheduled' })).toEqual(['Before Range', 'After Range']);
      expect(await names(school, { status: 'completed' })).toEqual(['First Day']);
      expect(await names(school, { status: 'cancelled' })).toEqual(['Last Day']);
      expect(await names(school, { status: 'no_show' })).toEqual(['Middle Day']);
      expect(await names(school, { instructorId: school.instructors.get('Luis Ortega') })).toEqual(['Middle Day']);
      const all = await search(school, { q: 'day', from: '2027-03-14', to: '2027-03-15', status: 'completed', instructorId: school.instructors.get('Dana Kim'), page: 1, limit: 1 });
      expect(all.data.map((l) => l.studentName)).toEqual(['First Day']);
      expect(all.counts).toEqual({ comingUp: 1, past: 0 });
    });
  });

  describe('the order', () => {
    it('is today and later, soonest first, then before today, newest first', async () => {
      clockAt(NOW);
      const school = await makeSchool();
      await lesson(school, '2027-01-12', 'Older Late', { time: '15:00' });
      await lesson(school, '2027-01-15', 'Tomorrow');
      await lesson(school, TODAY, 'Today Late', { time: '16:00' });
      await lesson(school, '2027-01-13', 'Yesterday Early', { time: '08:00' });
      await lesson(school, '2027-02-01', 'Next Month');
      await lesson(school, TODAY, 'Today Early', { time: '08:00', status: 'completed' });
      await lesson(school, '2027-01-13', 'Yesterday Late', { time: '15:00' });
      const found = await search(school);
      expect(found.data.map((l) => l.studentName)).toEqual([
        'Today Early', 'Today Late', 'Tomorrow', 'Next Month', 'Yesterday Late', 'Yesterday Early', 'Older Late',
      ]);
      expect(found.counts).toEqual({ comingUp: 4, past: 3 });
      // The counts are for the whole search, on any page.
      expect((await search(school, { limit: 2, page: 4 })).counts).toEqual({ comingUp: 4, past: 3 });
    });

    it('misses and repeats nothing between pages when many lessons share a time', async () => {
      clockAt(NOW);
      const school = await makeSchool();
      const ids: string[] = [];
      for (let i = 0; i < 30; i += 1) {
        ids.push(await lesson(school, '2027-01-20', `Same Time ${i}`));
        ids.push(await lesson(school, '2027-01-05', `Same Time ${i}`));
      }
      const pages = [];
      for (const page of [1, 2, 3, 4]) pages.push(await search(school, { page, limit: 17 }));
      const got = pages.flatMap((p) => p.data.map((l) => l.id as string));
      expect(got).toHaveLength(60);
      expect(new Set(got)).toEqual(new Set(ids));
      expect(pages[0].pagination).toEqual({ page: 1, limit: 17, total: 60, totalPages: 4 });
    });

    it("turns at the school's midnight, not the server's", async () => {
      const school = await makeSchool();
      await lesson(school, '2027-01-14', 'The Fourteenth');
      await lesson(school, '2027-01-15', 'The Fifteenth');
      // 11:59 PM on the 14th in Los Angeles; the server's UTC day is the 15th.
      clockAt('2027-01-15T07:59:00Z');
      expect(await search(school)).toMatchObject({ counts: { comingUp: 2, past: 0 }, data: [{ studentName: 'The Fourteenth' }, { studentName: 'The Fifteenth' }] });
      clockAt('2027-01-15T08:01:00Z');
      expect(await search(school)).toMatchObject({ counts: { comingUp: 1, past: 1 }, data: [{ studentName: 'The Fifteenth' }, { studentName: 'The Fourteenth' }] });
    });
  });

  describe('what a lesson carries', () => {
    let school: School;
    beforeAll(async () => {
      school = await makeSchool();
      await token(school);
      await student(school, 'Archie Gone', '2027-01-02');
      await instructor(school, 'Ines Left', 'inactive');
      await lesson(school, '2027-01-20', 'Archie Gone', { createdBy: school.users.owner });
      await lesson(school, '2027-01-19', 'Ava Mitchell', { teacher: 'Ines Left' });
    });

    it('includes archived students and inactive instructors', async () => {
      clockAt(NOW);
      const found = await search(school);
      expect(found.data.map((l) => [l.studentName, l.instructorName])).toEqual([['Ava Mitchell', 'Ines Left'], ['Archie Gone', 'Dana Kim']]);
      expect(await names(school, { q: 'ines' })).toEqual(['Ava Mitchell']);
    });

    it('is exactly what GET /lessons gives, plus the instructor name, with the date as text', async () => {
      const [found] = (await search(school, { q: 'archie' })).data;
      const old = (await get(school, '/lessons')).body.data.find((l: { id: string }) => l.id === found.id);
      const { instructorName, ...rest } = found;
      expect(instructorName).toBe('Dana Kim');
      expect(found.date).toBe('2027-01-20');
      expect(found.createdByName).toBe('Search owner');
      expect({ ...rest, date: old.date }).toEqual(old);
    });
  });

  // Home, Students, Instructors and the student form depend on it.
  it('GET /lessons is unchanged: newest first, paged, its own answer', async () => {
    const school = await makeSchool();
    await lesson(school, '2027-01-20', 'Ava Mitchell');
    await lesson(school, '2027-01-05', 'Zoe Adams', { status: 'completed' });
    await lesson(school, '2027-01-20', 'Leo Grant', { time: '11:00' });
    const res = await get(school, '/lessons', { page: 1, limit: 2, q: 'zoe', status: 'nonsense' });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['data', 'pagination', 'success']);
    expect(res.body.data.map((l: { studentName: string }) => l.studentName)).toEqual(['Leo Grant', 'Ava Mitchell']);
    expect(res.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(res.body.data[0]).not.toHaveProperty('instructorName');
    expect(res.body.data[0].date).toBe('2027-01-20T00:00:00.000Z');
  });
});
