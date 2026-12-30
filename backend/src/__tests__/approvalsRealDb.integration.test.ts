import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import { removePayments } from './fixtures/removePayments';
import crypto from 'crypto';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof of feat/approvals (docs/ARCHITECTURE.md §73), through
 * the real HTTP routes. Request bodies are what frontend/src/api/approvals.ts
 * sends: every key present, null where empty.
 *
 *   - Staff REQUEST -> nothing changes until owner/admin APPROVE; DECLINE
 *     changes nothing but the request; staff approving -> 403, nothing changes.
 *   - Owner/admin acting directly is logged as requester AND approver.
 *   - A request approved after its record changed -> 409 with both versions,
 *     then approved on re-confirmation of the current one.
 *   - Payments: voided, never deleted; a void is left out of totals and
 *     balances and kept in history; a correction is void + a new linked
 *     payment; no hard-delete path exists.
 *   - Certificates: "Staff can issue certificates" (owner-only, off by
 *     default); prepare -> approve; void + reissue keeps both records; the
 *     stored fingerprint is reproducible from the canonical record; the
 *     salt is never sent to a client; rows can't be changed or deleted.
 *   - Fee waivers: an instructor-payee fee is owner/admin only; the
 *     instructor then sees "Waived" and the date only.
 *   - Append-only audit log for every request, decision, void and
 *     certificate event.
 *
 * Fake data only. Gated behind TEST_DATABASE_URL (early return per test).
 */

vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: vi.fn(async () => {}) };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);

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

function keysIn(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysIn(v, found));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      found.add(k);
      keysIn(v, found);
    }
  }
  return found;
}

/** The request body frontend/src/api/approvals.ts sends - every key, nulls kept. */
function requestBody(
  requestType: string,
  subjectId: string,
  fields: { amount?: number | null; reasonCode?: string | null; note?: string | null; details?: Record<string, unknown> } = {}
) {
  return {
    requestType,
    subjectId,
    amount: fields.amount ?? null,
    reasonCode: fields.reasonCode ?? null,
    note: fields.note ?? null,
    details: fields.details ?? {},
  };
}

describe('real-Postgres: approvals (feat/approvals, §73)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');
  let feeFlagService: typeof import('../services/feeFlagService');
  let balanceService: typeof import('../services/balanceService');
  let canonical: typeof import('../utils/canonicalCertificate');

  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];

  async function makeTenant(label: string): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Approvals ${label} School`, `approvals-${label}-${stamp}`, `approvals-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number, cancellation_fee_payee, cancellation_fee_amount)
       VALUES ($1, $2, 'America/Los_Angeles', 'E0000', 'school', 50)`,
      [tid, `Approvals ${label} School`]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string, instructorId: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@approvals.example.com`,
        PASSWORD_HASH,
        `Approvals ${role}`,
      ])
    ).rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
      [id, tid, role, instructorId]
    );
    users.push(id);
    return id;
  }

  async function makeSchool(label: string) {
    const tid = await makeTenant(label);
    const instructorId = (
      await pool.query(
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, hourly_rate)
         VALUES ($1, 'Ivy Instructor', $2, '555-0199', '2026-01-01', 30) RETURNING id`,
        [tid, `ivy-${crypto.randomUUID()}@approvals.example.com`]
      )
    ).rows[0].id as string;
    return {
      tid,
      instructorId,
      owner: await makeUser(tid, 'owner'),
      admin: await makeUser(tid, 'admin'),
      staff: await makeUser(tid, 'staff'),
      staff2: await makeUser(tid, 'staff'),
      viewer: await makeUser(tid, 'viewer'),
      instructorUser: await makeUser(tid, 'instructor', instructorId),
    };
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;
  let s: School;
  let other: School;

  /** An adult student with one enrollment ($300) and one confirmed $120 cash payment. */
  async function makeStudentWithPayment(school: School, name: string, amount = 120) {
    const [firstName, lastName] = name.split(' ');
    const student = await studentService.createStudent(school.tid, {
      fullName: name,
      firstName,
      lastName,
      phone: '555-0100',
      email: `${firstName.toLowerCase()}-${crypto.randomUUID()}@example.com`,
      dateOfBirth: '2000-01-01',
    } as Parameters<typeof studentService.createStudent>[1]);
    const enrollmentId = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2', [student.id, school.tid]))
      .rows[0].id as string;
    await pool.query(`UPDATE enrollments SET total_cost = 300, assigned_instructor_id = $2 WHERE id = $1`, [enrollmentId, school.instructorId]);
    const paymentId = (
      await pool.query(
        `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
         VALUES ($1, $2, '2026-11-01', $3, 'cash', 'lesson_payment', 'confirmed') RETURNING id`,
        [school.tid, enrollmentId, amount]
      )
    ).rows[0].id as string;
    return { studentId: student.id as string, enrollmentId, paymentId };
  }

  async function completeEnrollment(enrollmentId: string) {
    await pool.query(
      `UPDATE enrollments SET completed = true, completed_at = '2026-11-20 18:00:00', status = 'completed' WHERE id = $1`,
      [enrollmentId]
    );
  }

  async function makeLesson(school: School, enrollmentId: string): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
         VALUES ($1, $2, $3, 'behind_wheel', '2026-11-10', '09:00:00', '11:00:00', 120, 100, 'cancelled') RETURNING id`,
        [school.tid, enrollmentId, school.instructorId]
      )
    ).rows[0].id as string;
  }

  /** Fingerprint of every tenant table, optionally leaving some out. */
  async function snapshot(tid: string, except: string[] = []): Promise<Record<string, string>> {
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
      if (except.includes(table)) continue;
      const r = await pool.query(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(row_to_json(x)::text, '|' ORDER BY row_to_json(x)::text), '')) AS h
         FROM "${table}" x WHERE tenant_id = $1`,
        [tid]
      );
      out[table] = `${r.rows[0].n}:${r.rows[0].h}`;
    }
    return out;
  }
  /** Everything but the request queue and its audit lines. */
  const records = (tid = s.tid) => snapshot(tid, ['approval_requests', 'audit_log']);

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = (method: Method, path: string, userId: string, role: string, body?: object, tid = s.tid) => {
    const t = jwt.sign({ userId, tenantId: tid, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
    const req = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${t}`);
    return body === undefined ? req : req.send(body);
  };

  const requestRow = async (id: string) => (await pool.query(`SELECT * FROM approval_requests WHERE id = $1`, [id])).rows[0];
  const auditActions = async (subjectId: string) =>
    (
      await pool.query(`SELECT action FROM audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY created_at, id`, [s.tid, subjectId])
    ).rows.map((r) => r.action as string);
  const adjustmentsOf = async (paymentId: string) =>
    (await pool.query(`SELECT * FROM payment_adjustments WHERE payment_id = $1 ORDER BY created_at`, [paymentId])).rows;
  const setStaffCanIssue = (on: boolean) =>
    pool.query(`UPDATE tenant_settings SET staff_can_issue_certificates = $2 WHERE tenant_id = $1`, [s.tid, on]);

  const savedRateLimit = process.env.RATE_LIMIT_MAX_REQUESTS;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    process.env.RATE_LIMIT_MAX_REQUESTS = '100000';
    vi.resetModules();
    app = (await import('../app')).default;
    studentService = await import('../services/studentService');
    feeFlagService = await import('../services/feeFlagService');
    balanceService = await import('../services/balanceService');
    canonical = await import('../utils/canonicalCertificate');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    s = await makeSchool('a');
    other = await makeSchool('b');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    process.env.RATE_LIMIT_MAX_REQUESTS = savedRateLimit;
    // Test teardown only: the guarded, append-only tables refuse deletes.
    // Phase 1 clears just this file's rows from them with triggers off for
    // THIS transaction only (session_replication_role, no table lock) -
    // never ALTER TABLE ... DISABLE TRIGGER, whose exclusive table locks
    // deadlocked against other real-DB files running in parallel. Phase 2
    // deletes the rest normally, cascades and guards back on.
    // balance_write_offs before payment_adjustments: the same order the
    // older close-out teardowns lock them in, so the two can't cross. Any
    // remaining deadlock (Postgres picks one victim, 40P01) just retries.
    const guarded = ['certificates', 'approval_requests', 'audit_log', 'balance_write_offs', 'payment_adjustments'];
    const inTransaction = async (work: (c: PoolClient) => Promise<void>) => {
      for (let attempt = 1; ; attempt++) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await work(client);
          await client.query('COMMIT');
          return;
        } catch (err) {
          await client.query('ROLLBACK');
          if ((err as { code?: string }).code !== '40P01' || attempt >= 5) throw err;
        } finally {
          client.release();
        }
      }
    };
    await inTransaction(async (client) => {
      await client.query("SET LOCAL session_replication_role = 'replica'");
      for (const tid of tenants) {
        for (const table of guarded) await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
      }
    });
    for (const tid of tenants) await removePayments(pool, tid);
    await inTransaction(async (client) => {
      for (const tid of tenants) {
        for (const table of ['notification_queue', 'fee_flags', 'lessons', 'students', 'instructors', 'user_tenant_memberships', 'scheduling_settings', 'tenant_settings']) {
          await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
        }
        await client.query('DELETE FROM tenants WHERE id = $1', [tid]);
      }
    });
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
  });

  // -------------------------------------------------------------------------
  describe('request -> approve / decline (payments)', () => {
    it('staff REQUEST a refund: nothing changes until an owner approves; then it happens once, both logged', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Rae Refund');
      const before = await records();

      const created = await call('post', '/approvals', s.staff, 'staff',
        requestBody('payment_refund', p.paymentId, { amount: 40, reasonCode: 'overpaid', note: null, details: { refundMethod: 'cash' } }));
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ status: 'pending', requestType: 'payment_refund', amount: 40, direct: false });
      const requestId = created.body.data.id as string;

      // Nothing but the request (and its audit line) exists.
      expect(await records()).toEqual(before);
      expect(await adjustmentsOf(p.paymentId)).toHaveLength(0);
      expect(await auditActions(requestId)).toEqual(['approval.requested']);

      // Staff see it as theirs; owner sees it waiting.
      const mine = await call('get', '/approvals?view=mine', s.staff, 'staff');
      expect(mine.body.data.map((r: { id: string }) => r.id)).toContain(requestId);
      const waiting = await call('get', '/approvals?view=waiting', s.owner, 'owner');
      expect(waiting.body.data.map((r: { id: string }) => r.id)).toContain(requestId);
      expect((await call('get', '/approvals?view=waiting', s.staff, 'staff')).body.data).toEqual([]);

      const approved = await call('post', `/approvals/${requestId}/approve`, s.owner, 'owner', { confirmSnapshotHash: null });
      expect(approved.status).toBe(200);
      const adjustments = await adjustmentsOf(p.paymentId);
      expect(adjustments).toHaveLength(1);
      expect(adjustments[0]).toMatchObject({ adjustment_type: 'refund', reason_code: 'overpaid', refund_method: 'cash', created_by: s.owner });
      expect(Number(adjustments[0].amount)).toBe(40);

      const row = await requestRow(requestId);
      expect(row).toMatchObject({ status: 'approved', requested_by: s.staff, decided_by: s.owner, reconfirmed: false, direct: false });
      expect(row.result).toEqual({ adjustmentId: adjustments[0].id });
      expect(await auditActions(requestId)).toEqual(['approval.requested', 'approval.approved']);
      expect(await auditActions(p.paymentId)).toEqual(['payment.refunded']);

      // Decided requests never change, and can't be approved twice.
      const again = await call('post', `/approvals/${requestId}/approve`, s.owner, 'owner', { confirmSnapshotHash: null });
      expect(again.status).toBe(409);
      expect(await adjustmentsOf(p.paymentId)).toHaveLength(1);
      await expect(pool.query(`UPDATE approval_requests SET note = 'edited' WHERE id = $1`, [requestId])).rejects.toThrow(/never changes/);
      await expect(pool.query(`DELETE FROM approval_requests WHERE id = $1`, [requestId])).rejects.toThrow(/append-only/);
    });

    it('DECLINE needs a reason and changes nothing but the request', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Dee Decline');
      const created = await call('post', '/approvals', s.staff, 'staff',
        requestBody('payment_void', p.paymentId, { reasonCode: 'duplicate_payment', note: 'Entered twice' }));
      expect(created.status).toBe(201);
      const requestId = created.body.data.id as string;
      const before = await records();

      const noReason = await call('post', `/approvals/${requestId}/decline`, s.admin, 'admin', { reason: '' });
      expect(noReason.status).toBe(400);
      const declined = await call('post', `/approvals/${requestId}/decline`, s.admin, 'admin', { reason: 'Not a duplicate - two lessons' });
      expect(declined.status).toBe(200);

      expect(await records()).toEqual(before);
      expect(await adjustmentsOf(p.paymentId)).toHaveLength(0);
      expect(await requestRow(requestId)).toMatchObject({ status: 'declined', decided_by: s.admin, decision_reason: 'Not a duplicate - two lessons' });
      expect(await auditActions(requestId)).toEqual(['approval.requested', 'approval.declined']);
      // The line can't be deleted: it says that there is a reason, never what somebody typed.
      const { rows: [line] } = await pool.query(`SELECT * FROM audit_log WHERE subject_id = $1 AND action = 'approval.declined'`, [requestId]);
      expect(line.new_value).toMatchObject({ decision: 'declined', decidedBy: s.admin, hasReason: true });
      expect(JSON.stringify(line)).not.toMatch(/two lessons|declineReason/);

      // The staff member sees the decision and its reason.
      const mine = (await call('get', '/approvals?view=mine', s.staff, 'staff')).body.data.find((r: { id: string }) => r.id === requestId);
      expect(mine).toMatchObject({ status: 'declined', decisionReason: 'Not a duplicate - two lessons' });
    });

    it('staff APPROVE or DECLINE -> 403 and nothing changes (requests, audit log and records included)', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Sam Staffapprove');
      const created = await call('post', '/approvals', s.staff, 'staff',
        requestBody('payment_refund', p.paymentId, { amount: 10, reasonCode: 'overpaid', details: { refundMethod: 'cash' } }));
      const requestId = created.body.data.id as string;
      const before = await snapshot(s.tid);

      for (const actor of [s.staff, s.staff2]) {
        expect((await call('post', `/approvals/${requestId}/approve`, actor, 'staff', { confirmSnapshotHash: null })).status).toBe(403);
        expect((await call('post', `/approvals/${requestId}/decline`, actor, 'staff', { reason: 'no' })).status).toBe(403);
      }
      expect(await snapshot(s.tid)).toEqual(before);
      expect((await requestRow(requestId)).status).toBe('pending');
    });

    it('instructor and viewer reach no approval route', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Vic Viewer');
      const before = await snapshot(s.tid);
      for (const [actor, role] of [[s.viewer, 'viewer'], [s.instructorUser, 'instructor']] as const) {
        expect((await call('get', '/approvals?view=waiting', actor, role)).status).toBe(403);
        expect((await call('get', '/approvals/summary', actor, role)).status).toBe(403);
        expect(
          (await call('post', '/approvals', actor, role, requestBody('payment_void', p.paymentId, { reasonCode: 'entered_in_error' }))).status
        ).toBe(403);
      }
      expect(await snapshot(s.tid)).toEqual(before);
    });

    it('one open request per record and type (409); another school cannot see or decide it (404)', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Otto Once');
      const body = requestBody('payment_void', p.paymentId, { reasonCode: 'entered_in_error' });
      const first = await call('post', '/approvals', s.staff, 'staff', body);
      expect(first.status).toBe(201);
      const second = await call('post', '/approvals', s.staff2, 'staff', body);
      expect(second.status).toBe(409);
      expect(second.body.code).toBe('REQUEST_ALREADY_PENDING');

      const requestId = first.body.data.id as string;
      const before = await snapshot(s.tid);
      expect((await call('get', `/approvals/${requestId}`, other.owner, 'owner', undefined, other.tid)).status).toBe(404);
      expect(
        (await call('post', `/approvals/${requestId}/approve`, other.owner, 'owner', { confirmSnapshotHash: null }, other.tid)).status
      ).toBe(404);
      expect((await call('get', '/approvals?view=waiting', other.owner, 'owner', undefined, other.tid)).body.data).toEqual([]);
      expect(await snapshot(s.tid)).toEqual(before);
      // A staff member can't read another staff member's request.
      expect((await call('get', `/approvals/${requestId}`, s.staff2, 'staff')).status).toBe(404);
    });

    it('owner/admin acting DIRECTLY (existing refund endpoint, RefundDialog payload): same response as before, logged as requester AND approver', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Dora Direct');
      const res = await call('post', `/payments/${p.paymentId}/adjustments`, s.admin, 'admin', {
        adjustmentType: 'refund',
        amount: 25,
        reasonCode: 'overpaid',
        refundMethod: 'zelle',
      });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe('Refund recorded successfully');
      expect(res.body.data).toMatchObject({ adjustmentType: 'refund', amount: 25, refundMethod: 'zelle' });

      const rows = (await pool.query(`SELECT * FROM approval_requests WHERE tenant_id = $1 AND subject_id = $2`, [s.tid, p.paymentId])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ direct: true, status: 'approved', requested_by: s.admin, decided_by: s.admin, request_type: 'payment_refund' });
      expect(await auditActions(rows[0].id)).toEqual(['approval.approved']);
      // Direct actions are not in anyone's request lists.
      expect((await call('get', '/approvals?view=decided', s.owner, 'owner')).body.data.map((r: { id: string }) => r.id)).not.toContain(rows[0].id);
      // The pre-§73 checks and wording still apply to a direct action.
      const tooMuch = await call('post', `/payments/${p.paymentId}/adjustments`, s.admin, 'admin', {
        adjustmentType: 'refund', amount: 500, reasonCode: 'overpaid', refundMethod: 'zelle',
      });
      expect(tooMuch.status).toBe(400);
      expect(tooMuch.body.error).toMatch(/exceeds the remaining/);
      // Staff still can't act directly.
      const staffDirect = await call('post', `/payments/${p.paymentId}/adjustments`, s.staff, 'staff', {
        adjustmentType: 'void', amount: undefined, reasonCode: 'entered_in_error',
      });
      expect(staffDirect.status).toBe(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('re-confirm when the record changed', () => {
    it('a request approved after its record changed -> 409 with both versions; approves only on re-confirming the current one', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Cora Changed');
      const created = await call('post', '/approvals', s.staff, 'staff',
        requestBody('payment_refund', p.paymentId, { amount: 30, reasonCode: 'overpaid', details: { refundMethod: 'cash' } }));
      const requestId = created.body.data.id as string;

      // The payment changes after the request: the owner refunds $20 directly.
      expect((await call('post', `/payments/${p.paymentId}/adjustments`, s.owner, 'owner', {
        adjustmentType: 'refund', amount: 20, reasonCode: 'lesson_cancelled', refundMethod: 'cash',
      })).status).toBe(201);

      const before = await records();
      const stale = await call('post', `/approvals/${requestId}/approve`, s.admin, 'admin', { confirmSnapshotHash: null });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe('RECORD_CHANGED');
      expect(stale.body.meta.requested).toMatchObject({ remaining: '120.00', totalAdjusted: '0.00' });
      expect(stale.body.meta.current).toMatchObject({ remaining: '100.00', totalAdjusted: '20.00' });
      expect(await records()).toEqual(before);
      expect((await requestRow(requestId)).status).toBe('pending');

      // A wrong hash is still refused.
      expect((await call('post', `/approvals/${requestId}/approve`, s.admin, 'admin', { confirmSnapshotHash: 'f'.repeat(64) })).status).toBe(409);

      const ok = await call('post', `/approvals/${requestId}/approve`, s.admin, 'admin', { confirmSnapshotHash: stale.body.meta.currentHash });
      expect(ok.status).toBe(200);
      expect(await requestRow(requestId)).toMatchObject({ status: 'approved', reconfirmed: true, decided_by: s.admin });
      expect((await adjustmentsOf(p.paymentId)).map((a) => Number(a.amount))).toEqual([20, 30]);
    });
  });

  // -------------------------------------------------------------------------
  describe('payments: void, never delete', () => {
    it('a voided payment is left out of totals and balances, and kept in history with who, when and why', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Val Void');
      const balance = async () => [...(await balanceService.loadEnrollmentBalances(s.tid, { studentId: p.studentId })).values()][0].summary;
      expect((await balance()).totalPaid).toBe(120);

      const created = await call('post', '/approvals', s.staff, 'staff',
        requestBody('payment_void', p.paymentId, { reasonCode: 'wrong_student', note: 'Belongs to her brother' }));
      expect((await balance()).totalPaid).toBe(120); // nothing yet
      expect((await call('post', `/approvals/${created.body.data.id}/approve`, s.owner, 'owner', { confirmSnapshotHash: null })).status).toBe(200);

      expect((await balance()).totalPaid).toBe(0);
      expect((await balance()).outstandingBalance).toBe(300);
      // Kept: the payment row, and the void with who, when and why.
      expect((await pool.query(`SELECT status FROM payments WHERE id = $1`, [p.paymentId])).rows[0].status).toBe('confirmed');
      const [voidRow] = await adjustmentsOf(p.paymentId);
      expect(voidRow).toMatchObject({ adjustment_type: 'void', reason_code: 'wrong_student', note: 'Belongs to her brother', created_by: s.owner });
      expect(voidRow.created_at).toBeTruthy();
      const history = await call('get', `/payments/student/${p.studentId}`, s.staff, 'staff');
      expect(history.status).toBe(200);
      const listed = history.body.data.find((x: { id: string }) => x.id === p.paymentId);
      expect(listed).toBeDefined();
      expect(listed.netPaid).toBe(0);
      expect(listed.displayStatus).toMatch(/void/i);
    });

    it('no hard-delete path remains: DELETE /payments/:id is 409 for everyone, and no non-test code deletes a payment', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Del Never');
      for (const [actor, role] of [[s.owner, 'owner'], [s.admin, 'admin']] as const) {
        const res = await call('delete', `/payments/${p.paymentId}`, actor, role);
        expect(res.status).toBe(409);
      }
      expect((await pool.query(`SELECT count(*)::int AS n FROM payments WHERE id = $1`, [p.paymentId])).rows[0].n).toBe(1);

      const offenders: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir)) {
          const full = join(dir, entry);
          if (statSync(full).isDirectory()) {
            if (entry !== '__tests__') walk(full);
          } else if (/\.ts$/.test(entry) && /DELETE\s+FROM\s+payments\b/i.test(readFileSync(full, 'utf8'))) {
            offenders.push(full);
          }
        }
      };
      walk(join(__dirname, '..'));
      expect(offenders).toEqual([]);
    });

    it('a correction (staff request, owner approves) voids the original and records a NEW linked payment - never an edit', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Cal Correct');
      const balance = async () => [...(await balanceService.loadEnrollmentBalances(s.tid, { studentId: p.studentId })).values()][0].summary;
      const original = (await pool.query(`SELECT * FROM payments WHERE id = $1`, [p.paymentId])).rows[0];

      const created = await call('post', '/approvals', s.staff, 'staff',
        requestBody('payment_correction', p.paymentId, {
          note: 'Typed 120, family paid 150 by Zelle',
          details: { amount: 150, date: '2026-11-02', paymentMethod: 'zelle', referenceNumber: 'ZL-77' },
        }));
      expect(created.status).toBe(201);
      expect((await balance()).totalPaid).toBe(120);

      const approved = await call('post', `/approvals/${created.body.data.id}/approve`, s.owner, 'owner', { confirmSnapshotHash: null });
      expect(approved.status).toBe(200);
      const correctedId = approved.body.data.result.correctedPayment.id as string;

      // The original row is untouched apart from its void.
      expect((await pool.query(`SELECT * FROM payments WHERE id = $1`, [p.paymentId])).rows[0]).toEqual(original);
      expect((await adjustmentsOf(p.paymentId))[0]).toMatchObject({ adjustment_type: 'void', reason_code: 'entered_in_error' });
      const corrected = (await pool.query(`SELECT * FROM payments WHERE id = $1`, [correctedId])).rows[0];
      expect(corrected).toMatchObject({ corrects_payment_id: p.paymentId, enrollment_id: p.enrollmentId, payment_method: 'zelle', reference_number: 'ZL-77', status: 'confirmed' });
      expect(Number(corrected.amount)).toBe(150);
      expect((await balance()).totalPaid).toBe(150);
      expect(await auditActions(p.paymentId)).toEqual(['payment.corrected']);

      // A payment that already has a refund or void can't be "corrected" (direct either).
      const again = await call('post', `/payments/${p.paymentId}/correct`, s.owner, 'owner', {
        amount: 140, date: '2026-11-02', paymentMethod: 'zelle', referenceNumber: null, note: 'again',
      });
      expect(again.status).toBe(409);
    });

    it('write-off and credit refund requests change nothing until approved', async () => {
      if (!TEST_DATABASE_URL) return;
      // A dropped student owing money: $300 course, $120 paid.
      const owing = await makeStudentWithPayment(s, 'Wes Writeoff');
      await pool.query(`UPDATE enrollments SET status = 'withdrawn' WHERE id = $1`, [owing.enrollmentId]);
      const wo = await call('post', '/approvals', s.staff, 'staff', requestBody('write_off', owing.studentId, { reasonCode: 'uncollectable', note: null }));
      expect(wo.status).toBe(201);
      expect(wo.body.data.amount).toBe(180);
      const writeOffs = async () =>
        (await pool.query(`SELECT count(*)::int AS n FROM balance_write_offs WHERE tenant_id = $1 AND enrollment_id = $2`, [s.tid, owing.enrollmentId])).rows[0].n;
      expect(await writeOffs()).toBe(0);
      expect((await call('post', `/approvals/${wo.body.data.id}/approve`, s.admin, 'admin', { confirmSnapshotHash: null })).status).toBe(200);
      expect(await writeOffs()).toBe(1);
      const after = [...(await balanceService.loadEnrollmentBalances(s.tid, { studentId: owing.studentId })).values()][0].summary;
      expect(after.outstandingBalance).toBe(0);
      expect(after.writtenOff).toBe(180);

      // A student holding credit: $300 course, $350 paid.
      const credit = await makeStudentWithPayment(s, 'Cy Credit', 350);
      const cr = await call('post', '/approvals', s.staff, 'staff', requestBody('credit_refund', credit.studentId, {
        reasonCode: 'overpaid',
        note: null,
        details: { refunds: [{ paymentId: credit.paymentId, amount: 50, refundMethod: 'cash' }] },
      }));
      expect(cr.status).toBe(201);
      expect(await adjustmentsOf(credit.paymentId)).toHaveLength(0);
      expect((await call('post', `/approvals/${cr.body.data.id}/approve`, s.owner, 'owner', { confirmSnapshotHash: null })).status).toBe(200);
      expect((await adjustmentsOf(credit.paymentId)).map((a) => Number(a.amount))).toEqual([50]);
    });
  });

  // -------------------------------------------------------------------------
  describe('fee waivers', () => {
    it('staff may request a school-payee waiver; an instructor-payee fee is owner/admin only, and the instructor sees "Waived" + date only', async () => {
      if (!TEST_DATABASE_URL) return;
      const p = await makeStudentWithPayment(s, 'Fay Fee');
      const lessonId = await makeLesson(s, p.enrollmentId);
      const schoolFlag = (await feeFlagService.createFeeFlag(s.tid, p.studentId, p.enrollmentId, lessonId, 50, 'Late cancellation'))!.id;
      // Its own lesson: a lesson never gets a second fee (§107).
      const instructorFlag = (await feeFlagService.createFeeFlag(s.tid, p.studentId, p.enrollmentId, await makeLesson(s, p.enrollmentId), 50, 'No-show'))!.id;
      await pool.query(`UPDATE fee_flags SET payee = 'school' WHERE id = $1`, [schoolFlag]);
      await pool.query(`UPDATE fee_flags SET payee = 'instructor' WHERE id = $1`, [instructorFlag]);

      const before = await snapshot(s.tid);
      const denied = await call('post', '/approvals', s.staff, 'staff', requestBody('fee_waiver', instructorFlag, { note: 'Family emergency' }));
      expect(denied.status).toBe(403);
      expect((await call('post', `/fee-flags/${instructorFlag}/waive`, s.staff, 'staff', { reason: 'Family emergency' })).status).toBe(403);
      expect(await snapshot(s.tid)).toEqual(before);

      const asked = await call('post', '/approvals', s.staff, 'staff', requestBody('fee_waiver', schoolFlag, { note: 'First offence' }));
      expect(asked.status).toBe(201);
      expect((await pool.query(`SELECT status FROM fee_flags WHERE id = $1`, [schoolFlag])).rows[0].status).toBe('outstanding');
      expect((await call('post', `/approvals/${asked.body.data.id}/approve`, s.admin, 'admin', { confirmSnapshotHash: null })).status).toBe(200);
      expect((await pool.query(`SELECT status, waived_by FROM fee_flags WHERE id = $1`, [schoolFlag])).rows[0]).toMatchObject({ status: 'waived', waived_by: s.admin });

      const waived = await call('post', `/fee-flags/${instructorFlag}/waive`, s.owner, 'owner', { reason: 'Instructor agreed' });
      expect(waived.status).toBe(200);
      const seen = await call('get', `/instructors/${s.instructorId}/fee-flags`, s.instructorUser, 'instructor');
      const flag = seen.body.data.find((f: { id: string }) => f.id === instructorFlag);
      expect(flag).toMatchObject({ status: 'waived' });
      expect(flag.waivedOn).toMatch(/^\d{4}-\d{2}-\d{2}/);
      const keys = keysIn(flag);
      for (const hidden of ['waivedReason', 'waivedBy', 'waivedByName', 'reasonText']) expect(keys.has(hidden)).toBe(false);
      expect(JSON.stringify(seen.body)).not.toContain('Instructor agreed');
    });
  });

  // -------------------------------------------------------------------------
  describe('certificates: prepare -> approve, the school setting, void + reissue', () => {
    it('setting OFF (default): staff cannot issue (403) but can prepare; owner/admin approve and issue; same person may prepare and approve', async () => {
      if (!TEST_DATABASE_URL) return;
      await setStaffCanIssue(false);
      const p = await makeStudentWithPayment(s, 'Ike Issue');
      await completeEnrollment(p.enrollmentId);
      const before = await records();

      const direct = await call('post', `/enrollments/${p.enrollmentId}/certificate`, s.staff, 'staff', {
        serialNumber: `OFF-${stamp}`, issueDate: '2026-11-21', issuedByInstructorId: s.instructorId,
      });
      expect(direct.status).toBe(403);
      expect(await records()).toEqual(before);

      const prepared = await call('post', '/approvals', s.staff, 'staff', requestBody('certificate_issue', p.enrollmentId, {
        details: { serialNumber: `PREP-${stamp}`, issueDate: '2026-11-21', issuedByInstructorId: s.instructorId, mode: 'record' },
      }));
      expect(prepared.status).toBe(201);
      expect(prepared.body.data.snapshot).toMatchObject({ completed: true, dobOnFile: true, issuedCertificateId: null });
      expect(await records()).toEqual(before);
      // Staff can't approve their own (or anyone's) with the setting off.
      expect((await call('post', `/approvals/${prepared.body.data.id}/approve`, s.staff2, 'staff', { confirmSnapshotHash: null })).status).toBe(403);

      const ok = await call('post', `/approvals/${prepared.body.data.id}/approve`, s.admin, 'admin', { confirmSnapshotHash: null });
      expect(ok.status).toBe(200);
      const cert = (await pool.query(`SELECT * FROM certificates WHERE enrollment_id = $1`, [p.enrollmentId])).rows[0];
      expect(cert).toMatchObject({ status: 'issued', serial_number: `PREP-${stamp}`, prepared_by: s.staff, approved_by: s.admin, approval_request_id: prepared.body.data.id });
      expect(await auditActions(cert.id)).toEqual(['certificate.issued']);
      expect(keysIn(ok.body).has('salt')).toBe(false);

      // Owner issuing directly: prepared and approved by the same person, recorded plainly.
      const q = await makeStudentWithPayment(s, 'Oz Owner');
      await completeEnrollment(q.enrollmentId);
      const own = await call('post', `/enrollments/${q.enrollmentId}/certificate`, s.owner, 'owner', {
        serialNumber: `OWN-${stamp}`, issueDate: '2026-11-21', issuedByInstructorId: s.instructorId,
      });
      expect(own.status).toBe(201);
      expect(own.body.message).toBe('Certificate recorded');
      const ownCert = (await pool.query(`SELECT * FROM certificates WHERE enrollment_id = $1`, [q.enrollmentId])).rows[0];
      expect(ownCert).toMatchObject({ prepared_by: s.owner, approved_by: s.owner });
      const audit = (await pool.query(`SELECT new_value FROM audit_log WHERE subject_id = $1 AND action = 'certificate.issued'`, [ownCert.id])).rows[0];
      expect(audit.new_value).toMatchObject({ samePerson: true });
    });

    it('only the OWNER changes "Staff can issue certificates" (logged); ON -> staff issue directly (logged) and decide prepared ones', async () => {
      if (!TEST_DATABASE_URL) return;
      await setStaffCanIssue(false);
      const before = await snapshot(s.tid);
      for (const [actor, role] of [[s.admin, 'admin'], [s.staff, 'staff'], [s.viewer, 'viewer'], [s.instructorUser, 'instructor']] as const) {
        expect((await call('put', '/tenant/settings', actor, role, { staffCanIssueCertificates: true })).status).toBe(403);
      }
      expect(await snapshot(s.tid)).toEqual(before);

      const on = await call('put', '/tenant/settings', s.owner, 'owner', { staffCanIssueCertificates: true });
      expect(on.status).toBe(200);
      expect(on.body.data.staffCanIssueCertificates).toBe(true);
      const settingAudit = (await pool.query(
        `SELECT actor_user_id, old_value, new_value FROM audit_log WHERE tenant_id = $1 AND action = 'setting.staff_can_issue_certificates' ORDER BY created_at DESC LIMIT 1`,
        [s.tid]
      )).rows[0];
      expect(settingAudit).toMatchObject({ actor_user_id: s.owner, old_value: { staffCanIssueCertificates: false }, new_value: { staffCanIssueCertificates: true } });
      expect((await call('get', '/tenant/settings', s.staff, 'staff')).body.data.staffCanIssueCertificates).toBe(true);

      const p = await makeStudentWithPayment(s, 'Stu Staffissue');
      await completeEnrollment(p.enrollmentId);
      const issued = await call('post', `/enrollments/${p.enrollmentId}/certificate`, s.staff, 'staff', {
        serialNumber: `STAFF-${stamp}`, issueDate: '2026-11-21', issuedByInstructorId: s.instructorId,
      });
      expect(issued.status).toBe(201);
      const cert = (await pool.query(`SELECT * FROM certificates WHERE enrollment_id = $1`, [p.enrollmentId])).rows[0];
      expect(cert).toMatchObject({ prepared_by: s.staff, approved_by: s.staff });
      expect(await auditActions(cert.id)).toEqual(['certificate.issued']);
      const direct = (await pool.query(`SELECT * FROM approval_requests WHERE tenant_id = $1 AND subject_id = $2`, [s.tid, p.enrollmentId])).rows[0];
      expect(direct).toMatchObject({ direct: true, requested_by: s.staff, decided_by: s.staff, request_type: 'certificate_issue' });

      // Staff decide a certificate prepared by another staff member...
      const q = await makeStudentWithPayment(s, 'Pru Prepared');
      await completeEnrollment(q.enrollmentId);
      const prepared = await call('post', '/approvals', s.staff2, 'staff', requestBody('certificate_issue', q.enrollmentId, {
        details: { serialNumber: `S2-${stamp}`, issueDate: '2026-11-21', issuedByInstructorId: null, mode: 'record' },
      }));
      const waiting = await call('get', '/approvals?view=waiting', s.staff, 'staff');
      expect(waiting.body.data.map((r: { id: string }) => r.id)).toEqual([prepared.body.data.id]);
      expect((await call('post', `/approvals/${prepared.body.data.id}/approve`, s.staff, 'staff', { confirmSnapshotHash: null })).status).toBe(200);
      // ...but still never money requests, and never a certificate void.
      const m = await makeStudentWithPayment(s, 'Mo Money');
      const money = await call('post', '/approvals', s.staff2, 'staff', requestBody('payment_void', m.paymentId, { reasonCode: 'entered_in_error' }));
      expect((await call('post', `/approvals/${money.body.data.id}/approve`, s.staff, 'staff', { confirmSnapshotHash: null })).status).toBe(403);
      expect((await call('post', `/certificates/${cert.id}/void-issued`, s.staff, 'staff', { reason: 'Typo', reissue: null })).status).toBe(403);

      const off = await call('put', '/tenant/settings', s.owner, 'owner', { staffCanIssueCertificates: false });
      expect(off.status).toBe(200);
      expect((await call('put', '/tenant/settings', s.owner, 'owner', { staffCanIssueCertificates: 'yes' })).status).toBe(400);
    });

    it('void + reissue keeps BOTH records (serial and reason kept); the fingerprint is reproducible from the canonical record; rows never change', async () => {
      if (!TEST_DATABASE_URL) return;
      await setStaffCanIssue(false);
      const p = await makeStudentWithPayment(s, 'Rex Reissue');
      await completeEnrollment(p.enrollmentId);
      const issued = await call('post', `/enrollments/${p.enrollmentId}/certificate`, s.admin, 'admin', {
        serialNumber: `ORIG-${stamp}`, issueDate: '2026-11-21', issuedByInstructorId: s.instructorId,
      });
      const originalId = issued.body.data.id as string;
      const originalRow = (await pool.query(`SELECT * FROM certificates WHERE id = $1`, [originalId])).rows[0];
      expect(originalRow.salt).toMatch(/^[0-9a-f]{64}$/);
      expect(originalRow.fingerprint).toMatch(/^[0-9a-f]{64}$/);

      // The stored fingerprint = SHA-256(salt + the facts in the audit line),
      // with every date resolved in tenant time - the same bytes under TZ=UTC
      // and TZ=America/Los_Angeles (CI runs both).
      const factsOf = async (id: string) =>
        (await pool.query(`SELECT new_value->'facts' AS facts FROM audit_log WHERE subject_id = $1 AND action = 'certificate.issued'`, [id])).rows[0].facts;
      const facts = await factsOf(originalId);
      expect(canonical.factsFingerprint(originalRow.salt, facts)).toBe(originalRow.fingerprint);
      expect(Object.fromEntries(facts)).toMatchObject({ issueDate: '2026-11-21', completionDate: '2026-11-20', serialNumber: `ORIG-${stamp}` });

      // Staff ask to void and reissue; nothing changes until the owner approves.
      const asked = await call('post', '/approvals', s.staff, 'staff', requestBody('certificate_void', originalId, {
        note: 'Wrong issue date printed',
        details: { reissue: { serialNumber: `NEW-${stamp}`, issueDate: '2026-11-22', issuedByInstructorId: s.instructorId } },
      }));
      expect(asked.status).toBe(201);
      expect((await pool.query(`SELECT status FROM certificates WHERE id = $1`, [originalId])).rows[0].status).toBe('issued');
      const approved = await call('post', `/approvals/${asked.body.data.id}/approve`, s.owner, 'owner', { confirmSnapshotHash: null });
      expect(approved.status).toBe(200);
      expect(keysIn(approved.body).has('salt')).toBe(false);

      const rows = (await pool.query(`SELECT * FROM certificates WHERE enrollment_id = $1 ORDER BY created_at`, [p.enrollmentId])).rows;
      expect(rows).toHaveLength(2);
      const [voided, replacement] = rows;
      expect(voided).toMatchObject({
        id: originalId, status: 'void', serial_number: `ORIG-${stamp}`, void_reason: 'Wrong issue date printed', voided_by: s.owner,
        salt: originalRow.salt, fingerprint: originalRow.fingerprint,
      });
      expect(voided.voided_at).toBeTruthy();
      expect(replacement).toMatchObject({
        status: 'issued', serial_number: `NEW-${stamp}`, reissue_of_certificate_id: originalId, prepared_by: s.staff, approved_by: s.owner,
      });
      expect(replacement.salt).not.toBe(originalRow.salt);
      const again = await factsOf(replacement.id);
      expect(canonical.factsFingerprint(replacement.salt, again)).toBe(replacement.fingerprint);
      expect(Object.fromEntries(again).reissueOfCertificateId).toBe(originalId);
      expect(canonical.factsFingerprint(originalRow.salt, await factsOf(originalId))).toBe(originalRow.fingerprint);
      expect(await auditActions(originalId)).toEqual(['certificate.issued', 'certificate.voided']);
      expect(await auditActions(replacement.id)).toEqual(['certificate.issued']);

      // The log shows both, linked; the salt is never sent.
      const log = await call('get', '/certificates/log', s.staff, 'staff');
      const logged = log.body.data.filter((c: { enrollmentId: string }) => c.enrollmentId === p.enrollmentId);
      expect(logged).toHaveLength(2);
      expect(logged.find((c: { id: string }) => c.id === originalId)).toMatchObject({ status: 'void', reissuedAsSerialNumber: `NEW-${stamp}` });
      expect(logged.find((c: { id: string }) => c.id === replacement.id)).toMatchObject({ status: 'issued', reissueOfSerialNumber: `ORIG-${stamp}` });
      for (const path of ['/certificates/log', `/certificates/for-enrollments?enrollmentIds=${p.enrollmentId}`]) {
        expect(keysIn((await call('get', path, s.owner, 'owner')).body).has('salt'), path).toBe(false);
      }

      // The database refuses edits and deletes; a void can't be undone.
      await expect(pool.query(`UPDATE certificates SET serial_number = 'EDITED' WHERE id = $1`, [replacement.id])).rejects.toThrow(/never changes/);
      await expect(pool.query(`UPDATE certificates SET status = 'issued', voided_at = NULL WHERE id = $1`, [originalId])).rejects.toThrow();
      await expect(pool.query(`DELETE FROM certificates WHERE id = $1`, [originalId])).rejects.toThrow(/DELETE is not allowed/);
      // A second void of a void is refused.
      expect((await call('post', `/certificates/${originalId}/void-issued`, s.owner, 'owner', { reason: 'again', reissue: null })).status).toBe(409);
    });
  });
});
