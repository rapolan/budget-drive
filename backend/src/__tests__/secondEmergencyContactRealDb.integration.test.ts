import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { inspect } from 'util';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof that a second emergency contact is read back as it was
 * saved, through the real routes (docs/ARCHITECTURE.md §113): the ANSWER is
 * looked at, not only the table. Also who may never see it, what is logged, and
 * an email another student already has. Fake schools and names only; nothing is
 * mocked. Gated behind TEST_DATABASE_URL.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const ROLES = ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const;
type Role = (typeof ROLES)[number];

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

/** What the panel and the full record send, and what every answer must say. */
const SECOND = { emergencyContact2FirstName: 'Zebulon', emergencyContact2LastName: 'Quagmire', emergencyContact2Phone: '(555) 010-0299' };
const FIRST = { emergencyContactFirstName: 'Wilhelmina', emergencyContactLastName: 'Xanthopoulos', emergencyContactPhone: '(555) 010-0188' };
const TAKEN = 'Another student already has this email';

/** Every key at any depth. */
const keysIn = (value: unknown, found = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) value.forEach((v) => keysIn(v, found));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) keysIn(v, found.add(k));
  return found;
};

describe('real-Postgres: the second emergency contact (§113)', () => {
  let pool: Pool;
  let app: import('express').Express;
  const tenants: string[] = [];
  const users: Record<string, Record<Role, string>> = {};
  const instructors: Record<string, string> = {};
  let tid: string;

  const insert = async (table: string, values: Record<string, unknown>): Promise<string> => {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  };
  const makeSchool = async (label: string) => {
    const unique = crypto.randomUUID();
    const id = await insert('tenants', { name: `Second ${label}`, slug: `second-${label}-${unique}`, email: `${unique}@second.example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(id);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, 'America/Los_Angeles')`, [id, `Second ${label}`]);
    instructors[id] = await insert('instructors', { tenant_id: id, full_name: 'Ivy Instructor', email: `${crypto.randomUUID()}@second.example.com`, phone: '555-0199', hire_date: '2026-01-01' });
    users[id] = {} as Record<Role, string>;
    for (const role of ROLES) {
      const user = await insert('users', { email: `${role}-${crypto.randomUUID()}@second.example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: `Second ${role}` });
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`, [user, id, role, role === 'instructor' ? instructors[id] : null]);
      users[id][role] = user;
    }
    return id;
  };
  const token = (school: string, role: Role) =>
    jwt.sign({ userId: users[school][role], tenantId: school, email: `${role}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
  type Method = 'get' | 'post' | 'put' | 'patch';
  const ask = (method: Method, url: string, body?: object, role: Role = 'owner', school = tid) => {
    const req = request(app)[method](`/api/v1${url}`).set('Authorization', `Bearer ${token(school, role)}`);
    return body ? req.send(body) : req;
  };
  const save = (id: string, body: object, role: Role = 'owner') => ask('put', `/students/${id}`, body, role);
  const newEmail = () => `${crypto.randomUUID()}@second.example.com`;

  /** The full record's create (StudentModal): everything, empty text where nothing was typed. */
  const createBody = (over: object = {}) => ({
    fullName: 'Ada Adult', firstName: 'Ada', lastName: 'Adult', middleName: '', email: newEmail(), phone: '(555) 010-0001', dateOfBirth: '1990-05-05', address: '',
    addressLine1: '342 Test Ave', addressLine2: '', city: 'National City', state: 'CA', zipCode: '91950',
    pickupAddressDifferentFromHome: false, pickupAddressLine1: '', pickupAddressLine2: '', pickupCity: '', pickupState: '', pickupZipCode: '',
    ...FIRST, emergencyContact2FirstName: '', emergencyContact2LastName: '', emergencyContact2Phone: '',
    hoursRequired: 6, learnerPermitNumber: '', learnerPermitIssueDate: '', learnerPermitExpiration: '', notes: 'Prefers mornings.',
    initialEnrollment: { programType: 'driver_training' }, ...over,
  });
  const create = async (over: object = {}): Promise<string> => {
    const res = await ask('post', '/students', createBody(over));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data.id;
  };
  /**
   * The body the full record sent before §113, and an open tab still sends until
   * it is reloaded: every field of the answer it read, '' for what it didn't find.
   */
  const wholeForm = (s: Record<string, any>) => {
    const { hoursRequired: _h, initialEnrollment: _i, dateOfBirth: _d, ...fields } = createBody() as Record<string, unknown>;
    return { ...Object.fromEntries(Object.keys(fields).map((k) => [k, s[k] ?? (k === 'pickupAddressDifferentFromHome' ? false : '')])), dateOfBirth: '1990-05-05', email: s.email };
  };
  const onFile = async (id: string): Promise<Record<string, unknown>> => {
    const { updated_at: _u, updated_by: _b, ...rest } = (await pool.query('SELECT * FROM students WHERE id = $1', [id])).rows[0];
    return rest;
  };
  /** For the office's list of one instructor, which goes by assignment. */
  const assign = (id: string) => pool.query('UPDATE enrollments SET assigned_instructor_id = $1 WHERE student_id = $2', [instructors[tid], id]);
  /** What an answer says of the contact, and that the wrong names are gone from all of it. */
  const expectSecond = (what: string, body: unknown, student: Record<string, unknown> | undefined) => {
    expect(student, `${what}: ${JSON.stringify(body).slice(0, 300)}`).toMatchObject(SECOND);
    expect([...keysIn(body)].filter((k) => k.includes('_')), what).toEqual([]);
  };

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    tid = await makeSchool('main');
  }, 60_000);

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const table of ['notification_queue', 'lessons', 'enrollments', 'student_guardians', 'guardians', 'students', 'user_tenant_memberships']) await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1)`, [tenants]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1)', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [Object.values(users).flatMap((u) => Object.values(u))]);
    await pool.end();
  });

  describe('saved, then read back under the right names', () => {
    it('by the save itself, and by every route that returns a student', async () => {
      if (!TEST_DATABASE_URL) return;
      const id = await create();
      await assign(id);
      const saved = await save(id, SECOND);
      expect(saved.status).toBe(200);
      expectSecond('PUT /students/:id', saved.body, saved.body.data);

      const guardian = await insert('guardians', { tenant_id: tid, first_name: 'Gus', last_name: 'Guardian', phone: '(555) 010-0300' });
      await pool.query('INSERT INTO student_guardians (tenant_id, student_id, guardian_id, is_primary) VALUES ($1, $2, $3, true)', [tid, id, guardian]);

      for (const url of [`/students/${id}`, `/students/${id}/overview`]) {
        const res = await ask('get', url);
        expectSecond(url, res.body, res.body.data);
      }
      for (const url of ['/students?limit=100', '/students?limit=100&status=active', '/students/overview?limit=100', '/students/overview?limit=100&status=active', `/students/instructor/${instructors[tid]}`, `/guardians/${guardian}/students`]) {
        const res = await ask('get', url);
        expectSecond(url, res.body, res.body.data.find((s: { id: string }) => s.id === id));
      }
    });

    it('by a create, with and without a guardian', async () => {
      if (!TEST_DATABASE_URL) return;
      const plain = await ask('post', '/students', createBody(SECOND));
      expect(plain.status).toBe(201);
      expectSecond('POST /students', plain.body, plain.body.data);

      const { initialEnrollment, ...student } = createBody({ ...SECOND, fullName: 'Mia Minor', dateOfBirth: '2011-05-05', email: '' });
      const both = await ask('post', '/students/with-guardian', {
        student, initialEnrollment, guardians: [{ mode: 'new', firstName: 'Gia', lastName: 'Guardian', phone: '(555) 010-0301', isPrimary: true }],
      });
      expect(both.status, JSON.stringify(both.body)).toBe(201);
      expectSecond('POST /students/with-guardian', both.body, both.body.data.student);
    });

    it('by enrolling in behind the wheel, archiving and restoring', async () => {
      if (!TEST_DATABASE_URL) return;
      const id = await create({ ...SECOND, initialEnrollment: { programType: 'driver_education', deDeliveryMode: 'online', totalCost: 0 } });
      const enrolled = await ask('post', `/students/${id}/enroll-in-btw`, {});
      expect(enrolled.status, JSON.stringify(enrolled.body)).toBe(201);
      expectSecond('enroll-in-btw', enrolled.body, enrolled.body.data.student);

      await pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Moved away' WHERE student_id = $1`, [id]);
      for (const what of ['archive', 'restore']) {
        const res = await ask('post', `/students/${id}/${what}`, {});
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expectSecond(what, res.body, res.body.data);
      }
    });
  });

  describe('a save keeps what it was not about', () => {
    it("the whole form's data, sent back as it was read: the contact is still there, and nothing else moved", async () => {
      if (!TEST_DATABASE_URL) return;
      const id = await create(SECOND);
      const before = await onFile(id);
      const read = (await ask('get', `/students/${id}/overview`)).body.data;
      expect((await save(id, wholeForm(read))).status).toBe(200);
      const contact = ({ emergency_contact_2_first_name: first, emergency_contact_2_last_name: last, emergency_contact_2_phone: phone }: Record<string, unknown>) => [first, last, phone];
      expect(contact(await onFile(id))).toEqual(contact(before));
      expect(contact(before)).toEqual(Object.values(SECOND));
    });

    it('only the phone changed: only the phone changes', async () => {
      if (!TEST_DATABASE_URL) return;
      const id = await create(SECOND);
      const before = await onFile(id);
      expect((await save(id, { emergencyContact2Phone: '(555) 010-0277' })).status).toBe(200);
      expect(await onFile(id)).toEqual({ ...before, emergency_contact_2_phone: '(555) 010-0277' });
    });

    it('two people: the notes from one, the address from the full record of the other; both are kept', async () => {
      if (!TEST_DATABASE_URL) return;
      const id = await create(SECOND);
      const before = await onFile(id);
      // The full record was open before the notes were saved, and sends its own change only.
      expect((await save(id, { notes: 'Now prefers evenings.' }, 'staff')).status).toBe(200);
      expect((await save(id, { addressLine1: '9 New St', city: 'Chula Vista' }, 'owner')).status).toBe(200);
      expect(await onFile(id)).toEqual({ ...before, notes: 'Now prefers evenings.', address_line1: '9 New St', city: 'Chula Vista' });
    });

    it('emptied: gone, from the table and from the answer', async () => {
      if (!TEST_DATABASE_URL) return;
      const id = await create(SECOND);
      expect((await save(id, { emergencyContact2FirstName: null, emergencyContact2LastName: null, emergencyContact2Phone: null })).status).toBe(200);
      expect((await ask('get', `/students/${id}`)).body.data).toMatchObject({ ...FIRST, emergencyContact2FirstName: null, emergencyContact2LastName: null, emergencyContact2Phone: null });
    });
  });

  describe('an email that another student has', () => {
    it('create, create with a guardian, and update: 409 with the reason, no name, and nothing is saved', async () => {
      if (!TEST_DATABASE_URL) return;
      const email = newEmail();
      await create({ email, fullName: 'Holly Holder', firstName: 'Holly', lastName: 'Holder' });
      const other = await create();
      const before = await onFile(other);
      const count = async () => Number((await pool.query('SELECT count(*) FROM students WHERE tenant_id = $1', [tid])).rows[0].count);
      const students = await count();
      const { initialEnrollment, ...student } = createBody({ email });
      const answers = [
        await ask('post', '/students', createBody({ email })),
        await ask('post', '/students/with-guardian', { student, initialEnrollment, guardians: [{ mode: 'new', firstName: 'Gil', phone: '(555) 010-0302' }] }),
        await save(other, { email }),
        await save(other, { email, notes: 'Changed too' }),
      ];
      for (const res of answers) {
        expect([res.status, res.body.error]).toEqual([409, TAKEN]);
        expect(JSON.stringify(res.body)).not.toMatch(/Holly|Holder/);
      }
      expect(await count()).toBe(students);
      expect(await onFile(other)).toEqual(before);
    });

    it('two creates at the same moment: one student, and the other one hears why', async () => {
      if (!TEST_DATABASE_URL) return;
      const email = newEmail();
      const answers = await Promise.all([1, 2, 3].map(() => ask('post', '/students', createBody({ email }))));
      expect(answers.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      for (const res of answers.filter((r) => r.status === 409)) expect(res.body.error).toBe(TAKEN);
    });

    it('two updates to one email at the same moment: one is saved, and the other one hears why', async () => {
      if (!TEST_DATABASE_URL) return;
      const email = newEmail();
      const ids = [await create(), await create(), await create()];
      const answers = await Promise.all(ids.map((id) => save(id, { email })));
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      for (const res of answers.filter((r) => r.status === 409)) expect(res.body.error).toBe(TAKEN);
    });

    it('their own email again is fine, and so is one at another school', async () => {
      if (!TEST_DATABASE_URL) return;
      const email = newEmail();
      const id = await create({ email });
      expect((await save(id, { email })).status).toBe(200);
      const other = await makeSchool('other');
      expect((await ask('post', '/students', createBody({ email }), 'owner', other)).status).toBe(201);
    });

    it('emptied as empty text (a page opened before §113) for two students: both saved, as no email', async () => {
      if (!TEST_DATABASE_URL) return;
      for (const id of [await create({ dateOfBirth: '2011-05-05' }), await create({ dateOfBirth: '2011-06-06' })]) {
        expect((await save(id, { email: '' })).status).toBe(200);
        expect((await onFile(id)).email).toBeNull();
      }
    });
  });

  describe('who never sees it', () => {
    const SECRETS = [...Object.values(SECOND), ...Object.values(FIRST)];
    const lesson = async (studentId: string, day: string, status = 'scheduled') => {
      const enrollment = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [studentId])).rows[0].id;
      return insert('lessons', {
        tenant_id: tid, enrollment_id: enrollment, instructor_id: instructors[tid], date: day, start_time: '09:00', end_time: '11:00', duration: 2, lesson_type: 'behind_wheel', status, cost: 100,
      });
    };

    it('an instructor, on every route open to them: no name, no phone, no such field, old or new', async () => {
      if (!TEST_DATABASE_URL) return;
      const id = await create(SECOND);
      const lessons = [await lesson(id, '2026-01-05'), await lesson(id, '2026-01-06'), await lesson(id, '2026-01-07')];
      const seen: Record<string, number> = {};
      const check = (what: string, res: { status: number; body: unknown; text?: string }) => {
        seen[what] = res.status;
        const said = `${JSON.stringify(res.body)}${res.text ?? ''}`;
        for (const secret of SECRETS) expect(said, `${what} says ${secret}`).not.toContain(secret);
        expect([...keysIn(res.body)].filter((k) => /emergency/i.test(k)), what).toEqual([]);
      };

      // The pinned table of routes, so a route added later is asked too.
      const matrix = fs.readFileSync(path.join(__dirname, 'fixtures/routeRoleMatrix.txt'), 'utf8');
      const reads = [...matrix.matchAll(/^(?:\S ){4}I {2}GET \/api\/v1(\S+)$/gm)].map((m) => m[1]);
      expect(reads.length).toBeGreaterThan(15);
      for (const route of reads) {
        const url = route.replace(/:(\w+)/g, (_, name: string) => (name === 'studentId' || route.startsWith('/students/:id') ? id : instructors[tid]));
        check(`GET ${route}`, await ask('get', url, undefined, 'instructor'));
      }
      check('includeHistory', await ask('get', `/students/instructor/${instructors[tid]}?includeHistory=true`, undefined, 'instructor'));
      check('complete', await ask('post', `/lessons/${lessons[0]}/complete`, { instructorNote: 'Good turns.' }, 'instructor'));
      check('note', await ask('patch', `/lessons/${lessons[0]}/instructor-note`, { instructorNote: 'Better turns.' }, 'instructor'));
      check('no-show', await ask('post', `/lessons/${lessons[1]}/no-show`, {}, 'instructor'));
      check('PUT /students/:id', await save(id, { notes: 'x' }, 'instructor'));

      // Answered, not refused: the reads that are about this student.
      for (const route of ['/students', '/students/overview', '/students/:id', '/students/:id/overview', '/students/:id/enrollments', '/students/:id/guardians', '/students/instructor/:instructorId', '/lessons/instructor/:instructorId'])
        expect(seen[`GET ${route}`], route).toBe(200);
      expect([seen.complete, seen.note, seen['PUT /students/:id']]).toEqual([200, 200, 403]);
    });

    it('the calendar of an instructor: never the second contact', async () => {
      if (!TEST_DATABASE_URL) return;
      const id = await create(SECOND);
      const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
      await lesson(id, tomorrow);
      const { body } = await ask('post', `/calendar-feed/feed/setup/${instructors[tid]}`, {}, 'instructor');
      const feed = await request(app).get(new URL(body.feedUrl).pathname);
      expect(feed.status).toBe(200);
      expect(feed.text).toContain('Ada Adult');
      // The first contact's phone is there on purpose for an adult (§93); the second never is.
      for (const secret of Object.values(SECOND)) expect(feed.text.replace(/\r?\n /g, '')).not.toContain(secret);
    });

    it('the logs: not on a save, a create, a refusal or a failure', async () => {
      if (!TEST_DATABASE_URL) return;
      const lines: string[] = [];
      const spies = (['debug', 'info', 'log', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation((...args) => void lines.push(args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 9 }))).join(' '))));
      try {
        const id = await create(SECOND);
        const email = newEmail();
        await create({ email });
        expect((await save(id, SECOND)).status).toBe(200);
        expect((await ask('get', `/students/${id}`)).status).toBe(200);
        expect((await save(id, { ...SECOND, email })).status).toBe(409);
        expect((await ask('post', '/students', createBody({ ...SECOND, email }))).status).toBe(409);
        // Too long for the column: the database refuses it, a real failure.
        expect((await save(id, { ...SECOND, zipCode: '9'.repeat(400) })).status).toBe(500);
        expect((await ask('post', '/students', createBody({ ...SECOND, zipCode: '9'.repeat(400) }))).status).toBe(500);
        // Not allowed to be empty: Postgres then answers with the whole row.
        expect((await save(id, { pickupAddressDifferentFromHome: null })).status).toBe(500);
      } finally {
        spies.forEach((s) => s.mockRestore());
      }
      expect(lines.filter((l) => l.includes('23502'))).not.toEqual([]);
      for (const secret of Object.values(SECOND)) expect(lines.filter((l) => l.includes(secret))).toEqual([]);
    });
  });
});
