import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for the edit panels of a student's own page
 * (docs/ARCHITECTURE.md §112), with exactly the bodies those panels send
 * (frontend/src/components/students/edit): only what changed, null to empty it.
 * Two people can edit one student and both keep their change. Fake schools and
 * names only; nothing is mocked. Gated behind TEST_DATABASE_URL.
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

const FULL = {
  middle_name: 'Rose', phone: '(555) 010-0001', address: '342 Test Ave, National City',
  address_line1: '342 Test Ave', address_line2: 'Unit 4', city: 'National City', state: 'CA', zip_code: '91950',
  pickup_address_different_from_home: true, pickup_address_line1: '1 School Rd', pickup_address_line2: 'Gate B', pickup_city: 'San Diego', pickup_state: 'CA', pickup_zip_code: '92101',
  emergency_contact_first_name: 'Em', emergency_contact_last_name: 'One', emergency_contact_phone: '(555) 010-0100',
  emergency_contact_2_first_name: 'Ed', emergency_contact_2_last_name: 'Two', emergency_contact_2_phone: '(555) 010-0200',
  learner_permit_number: 'Y1234567', learner_permit_issue_date: '2026-06-01', learner_permit_expiration: '2027-06-01',
  notes: 'Prefers mornings.',
};
const MINOR = '2011-05-05';
const ADULT = '1990-05-05';

describe('real-Postgres: editing one part of a student (§112)', () => {
  let pool: Pool;
  let app: import('express').Express;
  const tenants: string[] = [];
  const users: Record<string, Record<Role, string>> = {};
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
    const id = await insert('tenants', { name: `Edit ${label}`, slug: `edit-${label}-${unique}`, email: `${unique}@edit.example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(id);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, 'America/Los_Angeles')`, [id, `Edit ${label}`]);
    const instructorId = await insert('instructors', { tenant_id: id, full_name: 'Ivy Instructor', email: `${crypto.randomUUID()}@edit.example.com`, phone: '555-0199', hire_date: '2026-01-01' });
    users[id] = {} as Record<Role, string>;
    for (const role of ROLES) {
      const user = await insert('users', { email: `${role}-${crypto.randomUUID()}@edit.example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: `Edit ${role}` });
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`, [user, id, role, role === 'instructor' ? instructorId : null]);
      users[id][role] = user;
    }
    return id;
  };
  const token = (school: string, role: Role) =>
    jwt.sign({ userId: users[school][role], tenantId: school, email: `${role}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
  const save = (id: string, body: object, role: Role = 'owner', school = tid) =>
    request(app).put(`/api/v1/students/${id}`).set('Authorization', `Bearer ${token(school, role)}`).send(body);
  const student = (over: Record<string, unknown> = {}) =>
    insert('students', { tenant_id: tid, full_name: 'Mia Rose Minor', first_name: 'Mia', last_name: 'Minor', email: `${crypto.randomUUID()}@edit.example.com`, date_of_birth: MINOR, ...FULL, ...over });
  const COLUMNS = [...Object.keys(FULL), 'full_name', 'first_name', 'last_name', 'email', 'date_of_birth'];
  /** Dates as text: no time zone in between. */
  const onFile = async (id: string): Promise<Record<string, unknown>> =>
    (await pool.query(`SELECT ${COLUMNS.map((c) => (/date|expiration/.test(c) ? `${c}::text AS ${c}` : c)).join(', ')} FROM students WHERE id = $1`, [id])).rows[0];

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
    const client = await pool.connect();
    try {
      // Certificates are never deleted (migration 015): test teardown only.
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query('DELETE FROM certificates WHERE tenant_id = ANY($1)', [tenants]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    for (const table of ['enrollments', 'students', 'user_tenant_memberships']) await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1)`, [tenants]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1)', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [Object.values(users).flatMap((u) => Object.values(u))]);
    await pool.end();
  });

  it('two people: one changes the phone while the other saves the address; both are kept, and nothing else moves', async () => {
    if (!TEST_DATABASE_URL) return;
    const id = await student();
    const before = await onFile(id);
    // The second panel was opened before the first save, and knows nothing of it.
    expect((await save(id, { phone: '(555) 010-7777' }, 'staff')).status).toBe(200);
    expect((await save(id, { addressLine1: '9 New St', zipCode: '91911' }, 'owner')).status).toBe(200);
    expect(await onFile(id)).toEqual({ ...before, phone: '(555) 010-7777', address_line1: '9 New St', zip_code: '91911' });
  });

  it.each([
    ['middleName', 'middle_name'], ['phone', 'phone'], ['email', 'email'], ['address', 'address'],
    ['addressLine1', 'address_line1'], ['addressLine2', 'address_line2'], ['city', 'city'], ['state', 'state'], ['zipCode', 'zip_code'],
    ['pickupAddressLine1', 'pickup_address_line1'], ['pickupAddressLine2', 'pickup_address_line2'], ['pickupCity', 'pickup_city'], ['pickupState', 'pickup_state'], ['pickupZipCode', 'pickup_zip_code'],
    ['emergencyContactFirstName', 'emergency_contact_first_name'], ['emergencyContactLastName', 'emergency_contact_last_name'], ['emergencyContactPhone', 'emergency_contact_phone'],
    ['emergencyContact2FirstName', 'emergency_contact_2_first_name'], ['emergencyContact2LastName', 'emergency_contact_2_last_name'], ['emergencyContact2Phone', 'emergency_contact_2_phone'],
    ['dateOfBirth', 'date_of_birth'], ['learnerPermitNumber', 'learner_permit_number'], ['learnerPermitIssueDate', 'learner_permit_issue_date'], ['learnerPermitExpiration', 'learner_permit_expiration'],
    ['notes', 'notes'],
  ])('%s: null empties it, and only it', async (field, column) => {
    if (!TEST_DATABASE_URL) return;
    const id = await student();
    const before = await onFile(id);
    expect(before[column]).not.toBeNull();
    const res = await save(id, { [field]: null });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await onFile(id)).toEqual({ ...before, [column]: null });
  });

  it('two students of one school can both have their email emptied', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const id of [await student(), await student()]) expect((await save(id, { email: null })).status).toBe(200);
  });

  it('a new name: its parts and the full name together', async () => {
    if (!TEST_DATABASE_URL) return;
    const id = await student();
    expect((await save(id, { firstName: 'Maya', middleName: null, lastName: 'Minor', fullName: 'Maya Minor' })).status).toBe(200);
    expect(await onFile(id)).toMatchObject({ first_name: 'Maya', middle_name: null, last_name: 'Minor', full_name: 'Maya Minor' });
  });

  it.each([
    ['an adult without an email', { date_of_birth: ADULT }, { email: null }, 400, 'Email is required for adult students (18+)'],
    ['a birth date that makes them an adult without an email', { email: null }, { dateOfBirth: ADULT }, 400, 'Email is required for adult students (18+)'],
    ['permit dates in the wrong order, one of them on file', {}, { learnerPermitExpiration: '2026-01-01' }, 400, 'The permit issue date must be on or before the permit expiration date'],
  ])('%s: refused with the reason, and nothing is changed', async (_what, over, body, status, reason) => {
    if (!TEST_DATABASE_URL) return;
    const id = await student(over);
    const before = await onFile(id);
    const res = await save(id, body);
    expect([res.status, res.body.error]).toEqual([status, reason]);
    expect(await onFile(id)).toEqual(before);
  });

  it('training hours alone: saved, and refused once a certificate is on file', async () => {
    if (!TEST_DATABASE_URL) return;
    const id = await student();
    const enrollment = await insert('enrollments', { tenant_id: tid, student_id: id, program_type: 'driver_training', status: 'active', hours_required: 6 });
    const hours = async () => Number((await pool.query('SELECT hours_required FROM enrollments WHERE id = $1', [enrollment])).rows[0].hours_required);
    expect((await save(id, { hoursRequired: 8 })).status).toBe(200);
    expect(await hours()).toBe(8);
    await insert('certificates', { tenant_id: tid, enrollment_id: enrollment, serial_number: `EDIT-${crypto.randomUUID().slice(0, 8)}`, form_type: 'DL 400C', issue_date: '2026-11-21', status: 'issued' });
    const res = await save(id, { hoursRequired: 10 });
    expect([res.status, res.body.error]).toEqual([409, "Training hours can't change: a certificate is already on file for this program."]);
    expect(await hours()).toBe(8);
  });

  it.each([['owner', 200], ['admin', 200], ['staff', 200], ['viewer', 403], ['instructor', 403]] as const)('%s: %i', async (role, status) => {
    if (!TEST_DATABASE_URL) return;
    const id = await student();
    expect((await save(id, { notes: 'New' }, role)).status).toBe(status);
    expect((await onFile(id)).notes).toBe(status === 200 ? 'New' : FULL.notes);
  });

  it("another school's student is not found, and not changed", async () => {
    if (!TEST_DATABASE_URL) return;
    const other = await makeSchool('other');
    const id = await student();
    expect((await save(id, { notes: 'Not yours' }, 'owner', other)).status).toBe(404);
    expect((await onFile(id)).notes).toBe(FULL.notes);
  });
});
