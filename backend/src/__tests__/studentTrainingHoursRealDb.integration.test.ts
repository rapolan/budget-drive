import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for fix/112-followups (docs/ARCHITECTURE.md §87):
 * Edit Student -> Training Hours is saved. Before the fix, PUT
 * /students/:id ignored hoursRequired completely (studentService only used
 * it on create), so the box showed the new number and nothing changed.
 *
 * "Training hours" is enrollments.hours_required on the student's ACTIVE
 * behind-the-wheel (driver_training) enrollment - the same column create
 * writes, and the one progress, the instructor worksheet's "under required"
 * warning and the certificate's hours read. The body below is the exact
 * shape StudentModal sends on edit (frontend/src/components/students/
 * StudentModal.tsx: the whole form, '' for empty text, email null).
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Migrations
 * must already be applied (`npm run migrate`). Fake names/emails only.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';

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

/** What StudentModal sends on Save Changes for a student made by createStudent below. */
function editPayload(overrides: Record<string, unknown> = {}) {
  return {
    fullName: 'Hours Student',
    firstName: 'Hours',
    lastName: 'Student',
    middleName: '',
    email: null,
    phone: '5550100',
    dateOfBirth: '',
    address: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    zipCode: '',
    pickupAddressDifferentFromHome: false,
    pickupAddressLine1: '',
    pickupAddressLine2: '',
    pickupCity: '',
    pickupState: '',
    pickupZipCode: '',
    emergencyContactFirstName: '',
    emergencyContactLastName: '',
    emergencyContactPhone: '',
    emergencyContact2FirstName: '',
    emergencyContact2LastName: '',
    emergencyContact2Phone: '',
    learnerPermitNumber: '',
    learnerPermitIssueDate: '',
    learnerPermitExpiration: '',
    notes: '',
    ...overrides,
  };
}

describe('real-Postgres: Edit Student saves Training Hours (fix/112-followups)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');
  const schools: { tenantId: string; ownerId: string }[] = [];
  const stamp = Date.now();

  const tokenFor = (school: { tenantId: string; ownerId: string }) =>
    jwt.sign(
      { userId: school.ownerId, tenantId: school.tenantId, email: `owner-${school.tenantId}@example.com`, role: 'owner', tv: 0 },
      JWT_SECRET,
      { expiresIn: '1h' }
    );

  async function makeStudent(tenantId: string) {
    const student = await studentService.createStudent(tenantId, {
      fullName: 'Hours Student',
      firstName: 'Hours',
      lastName: 'Student',
      phone: '5550100',
    });
    const enrollment = await pool.query(
      `SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2 AND program_type = 'driver_training'`,
      [student.id, tenantId]
    );
    return { studentId: student.id, enrollmentId: enrollment.rows[0].id as string };
  }

  async function hoursOf(enrollmentId: string) {
    const r = await pool.query('SELECT hours_required FROM enrollments WHERE id = $1', [enrollmentId]);
    return Number(r.rows[0].hours_required);
  }

  async function notesOf(studentId: string) {
    return (await pool.query('SELECT notes FROM students WHERE id = $1', [studentId])).rows[0].notes;
  }

  async function addCertificate(tenantId: string, enrollmentId: string) {
    await pool.query(
      `INSERT INTO certificates (tenant_id, enrollment_id, serial_number, form_type, issue_date, status)
       VALUES ($1, $2, $3, 'DL 400C', '2026-11-21', 'issued')`,
      [tenantId, enrollmentId, `HRS-${stamp}-${Math.random().toString(36).slice(2, 8)}`]
    );
  }

  // Certificates are never deleted (migration 015's trigger) - test teardown
  // only, triggers off for this one transaction.
  async function cleanSchool(tenantId: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query('DELETE FROM certificates WHERE tenant_id = $1', [tenantId]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    await pool.query('DELETE FROM students WHERE tenant_id = $1', [tenantId]);
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    studentService = await import('../services/studentService');
    const { createTenantWithOwner } = await import('../services/tenantSignupService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });

    for (const name of ['a', 'b']) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const created = await createTenantWithOwner(
          {
            tenantName: `Training Hours School ${name} ${stamp}`,
            tenantSlugBase: `training-hours-${name}-${stamp}`,
            tenantEmail: `office-${name}-${stamp}@training-hours.example.com`,
            ownerEmail: `owner-${name}-${stamp}@training-hours.example.com`,
            ownerFullName: 'Training Hours Owner',
            ownerPasswordHash: '$2b$10$' + 'x'.repeat(53),
            planTier: 'basic',
          },
          client
        );
        await client.query('COMMIT');
        schools.push({ tenantId: created.tenantId, ownerId: created.userId });
        // A school in use, past the setup wizard.
        await pool.query('UPDATE tenant_settings SET onboarding_completed_at = NOW() WHERE tenant_id = $1', [created.tenantId]);
      } finally {
        client.release();
      }
    }
  });

  afterEach(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const s of schools) await cleanSchool(s.tenantId);
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const { tenantId, ownerId } of schools) {
      await cleanSchool(tenantId);
      for (const table of ['scheduling_settings', 'user_tenant_memberships', 'tenant_settings']) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
      }
      await pool.query('DELETE FROM users WHERE id = $1', [ownerId]);
      await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    }
    await pool.end();
  });

  it('saves a changed Training Hours on the active behind-the-wheel enrollment, with the rest of the edit', async () => {
    if (!TEST_DATABASE_URL) return;
    const [school] = schools;
    const { studentId, enrollmentId } = await makeStudent(school.tenantId);
    expect(await hoursOf(enrollmentId)).toBe(6);

    const res = await request(app)
      .put(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ hoursRequired: 7.5, notes: 'Needs extra freeway practice' }));

    expect(res.status).toBe(200);
    expect(await hoursOf(enrollmentId)).toBe(7.5);
    expect(await notesOf(studentId)).toBe('Needs extra freeway practice');

    const read = await request(app)
      .get(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`);
    expect(read.body.data.progress.hoursRequired).toBe(7.5);
    // What Edit Student's box opens with, on every track (adults too).
    expect(read.body.data.activeEnrollment.hoursRequired).toBe(7.5);
    const list = await request(app)
      .get('/api/v1/students?page=1&limit=50')
      .set('Authorization', `Bearer ${tokenFor(school)}`);
    const rows = Array.isArray(list.body.data) ? list.body.data : list.body.data.students;
    expect(rows.find((r: { id: string }) => r.id === studentId).activeEnrollment.hoursRequired).toBe(7.5);
  });

  it('an edit that leaves the box alone (no hoursRequired sent) leaves the hours alone', async () => {
    if (!TEST_DATABASE_URL) return;
    const [school] = schools;
    const { studentId, enrollmentId } = await makeStudent(school.tenantId);

    const res = await request(app)
      .put(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ notes: 'Only the notes changed' }));

    expect(res.status).toBe(200);
    expect(await hoursOf(enrollmentId)).toBe(6);
    expect(await notesOf(studentId)).toBe('Only the notes changed');
  });

  it('a certificate on file: a different number is refused (409) and nothing is saved', async () => {
    if (!TEST_DATABASE_URL) return;
    const [school] = schools;
    const { studentId, enrollmentId } = await makeStudent(school.tenantId);
    await addCertificate(school.tenantId, enrollmentId);

    const res = await request(app)
      .put(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ hoursRequired: 10, notes: 'Should not be saved' }));

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/certificate/i);
    expect(await hoursOf(enrollmentId)).toBe(6);
    expect(await notesOf(studentId)).toBeNull();
  });

  it('a certificate on file: sending the same number is fine', async () => {
    if (!TEST_DATABASE_URL) return;
    const [school] = schools;
    const { studentId, enrollmentId } = await makeStudent(school.tenantId);
    await addCertificate(school.tenantId, enrollmentId);

    const res = await request(app)
      .put(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ hoursRequired: 6, notes: 'Same hours' }));

    expect(res.status).toBe(200);
    expect(await hoursOf(enrollmentId)).toBe(6);
    expect(await notesOf(studentId)).toBe('Same hours');
  });

  it('no active behind-the-wheel enrollment: a changed number is refused (409) and nothing is saved', async () => {
    if (!TEST_DATABASE_URL) return;
    const [school] = schools;
    const { studentId, enrollmentId } = await makeStudent(school.tenantId);
    await pool.query(`UPDATE enrollments SET status = 'withdrawn' WHERE id = $1`, [enrollmentId]);

    const res = await request(app)
      .put(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ hoursRequired: 10, notes: 'Should not be saved' }));

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no active behind-the-wheel/i);
    expect(await hoursOf(enrollmentId)).toBe(6);
    expect(await notesOf(studentId)).toBeNull();
  });

  it('no active program: an edit that sends the hours already shown (a page loaded before this fix) saves, hours untouched', async () => {
    if (!TEST_DATABASE_URL) return;
    const [school] = schools;
    const { studentId, enrollmentId } = await makeStudent(school.tenantId);
    await pool.query(
      `UPDATE enrollments SET status = 'completed', completed = true, completed_at = NOW(), hours_required = 8 WHERE id = $1`,
      [enrollmentId]
    );

    const res = await request(app)
      .put(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ hoursRequired: 8, notes: 'Finished student, phone changed' }));

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await hoursOf(enrollmentId)).toBe(8);
    expect(await notesOf(studentId)).toBe('Finished student, phone changed');
  });

  it("no behind-the-wheel program at all: the school's default (what the box shows) saves as unchanged", async () => {
    if (!TEST_DATABASE_URL) return;
    const [school] = schools;
    const student = await studentService.createStudent(
      school.tenantId,
      { fullName: 'Hours Student', firstName: 'Hours', lastName: 'Student', phone: '5550100' },
      undefined,
      { programType: 'driver_education', deDeliveryMode: 'online' }
    );
    const btw = await pool.query(
      `SELECT 1 FROM enrollments WHERE student_id = $1 AND program_type = 'driver_training'`,
      [student.id]
    );
    expect(btw.rows).toHaveLength(0); // really DE-only

    const res = await request(app)
      .put(`/api/v1/students/${student.id}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ hoursRequired: 6, notes: 'DE-only, untouched hours' }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await notesOf(student.id)).toBe('DE-only, untouched hours');

    const changed = await request(app)
      .put(`/api/v1/students/${student.id}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ hoursRequired: 9 }));
    expect(changed.status).toBe(409);
  });

  it('only the active enrollment changes; an earlier completed one keeps its hours', async () => {
    if (!TEST_DATABASE_URL) return;
    const [school] = schools;
    const { studentId, enrollmentId: active } = await makeStudent(school.tenantId);
    const old = (await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, license_type, status, completed, completed_at)
       VALUES ($1, $2, 'driver_training', 6, 'car', 'completed', true, NOW() - INTERVAL '1 year') RETURNING id`,
      [school.tenantId, studentId]
    )).rows[0].id as string;

    const res = await request(app)
      .put(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(school)}`)
      .send(editPayload({ hoursRequired: 8 }));

    expect(res.status).toBe(200);
    expect(await hoursOf(active)).toBe(8);
    expect(await hoursOf(old)).toBe(6);
  });

  it("another school's student: 404 and their hours are untouched (tenant isolation)", async () => {
    if (!TEST_DATABASE_URL) return;
    const [schoolA, schoolB] = schools;
    const { studentId, enrollmentId } = await makeStudent(schoolB.tenantId);

    const res = await request(app)
      .put(`/api/v1/students/${studentId}`)
      .set('Authorization', `Bearer ${tokenFor(schoolA)}`)
      .send(editPayload({ hoursRequired: 12 }));

    expect(res.status).toBe(404);
    expect(await hoursOf(enrollmentId)).toBe(6);
  });
});
