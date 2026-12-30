import type { Express } from 'express';
import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createBookingSchool, type BookingSchool } from './bookingSchool';
import { removePayments } from './removePayments';

/** A fake school with people who can sign in, for the lesson-correction tests (docs/ARCHITECTURE.md §107). */
export type Role = 'owner' | 'admin' | 'staff' | 'instructor' | 'viewer';
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const ROLES: Role[] = ['owner', 'admin', 'staff', 'instructor', 'viewer'];
let serial = 0;

export interface Fee { id: string; reason: string; status: string; amount: string; payee: string; waived_by: string | null; waived_reason: string | null }

export interface CorrectionSchool extends BookingSchool {
  users: Record<Role, string>;
  /** The instructor the instructor user signs in as. */
  mine: string;
  /** Sends a request as that role. */
  send(method: 'post' | 'put' | 'get' | 'patch', path: string, role: Role, body?: object): request.Test;
  mark(lessonId: string, action: 'complete' | 'no-show' | 'cancel', body: object, role?: Role): request.Test;
  row(lessonId: string): Promise<{ status: string; reviewed_by: string | null; reviewed_at: Date | null; notes: string | null; start: string }>;
  fees(lessonId: string): Promise<Fee[]>;
  addFee(lessonId: string, status: string, reason?: string): Promise<string>;
  /** Everything a refused request must leave exactly as it was. */
  everything(): Promise<string>;
  count(table: 'notifications' | 'notification_queue' | 'approval_requests' | 'audit_log'): Promise<number>;
  removeAll(): Promise<void>;
}

export async function createCorrectionSchool(
  pool: Pool,
  app: Express,
  { fee = 50, payee = 'school', windowHours = 24 }: { fee?: number; payee?: 'school' | 'instructor'; windowHours?: number } = {}
): Promise<CorrectionSchool> {
  const school = await createBookingSchool(pool);
  const tid = school.tenantId;
  await pool.query(
    `UPDATE tenant_settings SET cancellation_fee_amount = $2, cancellation_fee_payee = $3, cancellation_fee_window_hours = $4 WHERE tenant_id = $1`,
    [tid, fee, payee, windowHours]
  );
  const mine = await school.instructor();
  const users = {} as Record<Role, string>;
  for (const role of ROLES) {
    users[role] = (await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`,
      [`${role}-${Date.now()}-${process.pid}-${++serial}@correct.example.com`, '$2b$10$' + 'x'.repeat(53), `Fake ${role}`]
    )).rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
      [users[role], tid, role, role === 'instructor' ? mine : null]
    );
  }
  const token = (role: Role) =>
    jwt.sign({ userId: users[role], tenantId: tid, email: `${role}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
  const send: CorrectionSchool['send'] = (method, path, role, body) => {
    const call = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token(role)}`);
    return body ? call.send(body) : call;
  };

  return {
    ...school,
    users,
    mine,
    send,
    mark: (lessonId, action, body, role = 'owner') => send('post', `/lessons/${lessonId}/${action}`, role, body),
    row: async (lessonId) => (await pool.query(
      `SELECT status, reviewed_by, reviewed_at, notes, to_char(start_time, 'HH24:MI') AS start FROM lessons WHERE id = $1 AND tenant_id = $2`,
      [lessonId, tid]
    )).rows[0],
    fees: async (lessonId) => (await pool.query(
      `SELECT id, reason, status, amount, payee, waived_by, waived_reason FROM fee_flags WHERE lesson_id = $1 AND tenant_id = $2 ORDER BY created_at, id`,
      [lessonId, tid]
    )).rows,
    addFee: async (lessonId, status, reason = 'No-show') => (await pool.query(
      `INSERT INTO fee_flags (tenant_id, student_id, enrollment_id, lesson_id, amount, reason, status, payee,
                              instructor_paid_method, instructor_paid_on, instructor_paid_marked_at)
       SELECT l.tenant_id, e.student_id, e.id, l.id, 50, $3, $4, $5, $6, $7, $8
         FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id WHERE l.id = $1 AND l.tenant_id = $2 RETURNING id`,
      [lessonId, tid, reason, status, status === 'paid_to_instructor' ? 'instructor' : 'school',
        ...(status === 'paid_to_instructor' ? ['cash', '2026-01-02', new Date()] : [null, null, null])]
    )).rows[0].id,
    everything: async () => JSON.stringify(await Promise.all(
      ['lessons', 'fee_flags', 'notifications', 'notification_queue', 'approval_requests', 'audit_log', 'enrollments', 'payments'].map(async (table) =>
        (await pool.query(`SELECT row_to_json(t)::text AS r FROM ${table} t WHERE tenant_id = $1 ORDER BY 1`, [tid])).rows)
    )),
    count: async (table) => (await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1`, [tid])).rows[0].n,
    async removeAll() {
      await removePayments(pool, tid);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const table of ['notifications', 'notification_queue', 'fee_flags', 'lessons', 'enrollments', 'user_tenant_memberships']) {
          await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
        }
        if ((await client.query('SELECT 1 FROM student_close_outs WHERE tenant_id = $1', [tid])).rows.length > 0) {
          // Append-only: its guard is off for this one teardown transaction, as in closeOutRealDb.
          await client.query('ALTER TABLE student_close_outs DISABLE TRIGGER USER');
          await client.query('DELETE FROM student_close_outs WHERE tenant_id = $1', [tid]);
          await client.query('ALTER TABLE student_close_outs ENABLE TRIGGER USER');
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      await school.remove();
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [Object.values(users)]);
    },
  };
}
