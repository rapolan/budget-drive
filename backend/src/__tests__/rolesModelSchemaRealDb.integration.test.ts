import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, PoolClient } from 'pg';
import crypto from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of feat/roles-model's database rules
 * (docs/ARCHITECTURE.md §72, migrations 013 and 014), enforced by the
 * database itself, not by application code:
 *
 *   - role_history: a role change closes the open row and opens a new one;
 *     the only UPDATE allowed is setting ended_at once (never earlier than
 *     started_at); every other UPDATE, every DELETE and TRUNCATE fails; at
 *     most one open row per user per school.
 *   - audit_log: append-only - UPDATE, DELETE and TRUNCATE all fail.
 *   - users.identity_id: set for every user, unique, never changes.
 *   - fee_flags.payee: the backfill rule in 014 (a flag with a school
 *     payment record -> 'school'; otherwise the school's setting).
 *
 * In a database of its own (fixtures/ownDatabase.ts): the backfill below locks
 * fee_flags and writes to every row of it, which deadlocked with another file
 * that corrected a lesson at that moment.
 *
 * Gated behind TEST_DATABASE_URL (early return per test). Fake data only.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);

describe('real-Postgres: roles model schema rules (§72)', () => {
  let own: OwnDatabase;
  let pool: Pool;
  const stamp = Date.now();
  let tid: string;
  let ownerId: string;
  let userId: string;

  async function makeUser(role: string, grantedBy: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@schema.example.com`,
        PASSWORD_HASH,
        `Schema ${role}`,
      ])
    ).rows[0].id as string;
    await pool.query(
      `WITH actor AS (SELECT set_config('app.actor_user_id', COALESCE($4::text, ''), true))
       INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, invited_by)
       SELECT $1, $2, $3, 'active', $4::uuid FROM actor`,
      [id, tid, role, grantedBy]
    );
    return id;
  }

  /** Runs fn in a transaction that is always rolled back. */
  async function inRollback<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      return await fn(c);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  }

  /** The error a statement raises, run in its own rolled-back transaction. */
  async function failureOf(sql: string, params: unknown[] = []): Promise<string> {
    return inRollback(async (c) => {
      try {
        await c.query(sql, params);
        return 'no error';
      } catch (err) {
        return (err as Error).message;
      }
    });
  }

  const openRows = async (uid: string) =>
    (await pool.query(`SELECT * FROM role_history WHERE tenant_id = $1 AND user_id = $2 AND ended_at IS NULL`, [tid, uid])).rows;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    own = await ownDatabase();
    pool = new Pool({ connectionString: own.url });
    tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Schema School', $1, $2, 'active', 'basic') RETURNING id`,
        [`schema-${stamp}`, `schema-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, cancellation_fee_payee) VALUES ($1, 'Schema School', 'America/Los_Angeles', 'instructor')`,
      [tid]
    );
    ownerId = await makeUser('owner');
    userId = await makeUser('staff', ownerId);
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    // role_history and audit_log rows are kept forever by design (no FK, no
    // delete); only the rest of the fixture is removed.
    await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM tenant_settings WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM tenants WHERE id = $1', [tid]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[ownerId, userId]]);
    await pool.end();
    await own.drop();
  });

  describe('role_history', () => {
    it('a new active member gets exactly one open row with their role and who granted it', async () => {
      if (!TEST_DATABASE_URL) return;
      const rows = await openRows(userId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ role: 'staff', granted_by: ownerId, ended_at: null });
    });

    it('a role change closes the open row and opens a new one (same statement, one transaction), and logs old -> new with who did it', async () => {
      if (!TEST_DATABASE_URL) return;
      const before = (await openRows(userId))[0];
      await pool.query(
        `WITH actor AS (SELECT set_config('app.actor_user_id', $3::text, true))
         UPDATE user_tenant_memberships SET role = 'instructor' FROM actor WHERE user_id = $1 AND tenant_id = $2`,
        [userId, tid, ownerId]
      );
      const closed = (await pool.query(`SELECT * FROM role_history WHERE id = $1`, [before.id])).rows[0];
      expect(closed.ended_at).not.toBeNull();
      const open = await openRows(userId);
      expect(open).toHaveLength(1);
      expect(open[0]).toMatchObject({ role: 'instructor', granted_by: ownerId });
      expect(open[0].started_at.getTime()).toBe(closed.ended_at.getTime());

      const audit = (
        await pool.query(
          `SELECT * FROM audit_log WHERE tenant_id = $1 AND subject_type = 'user' AND subject_id = $2 AND action = 'role.change' ORDER BY created_at DESC LIMIT 1`,
          [tid, userId]
        )
      ).rows[0];
      expect(audit).toMatchObject({ actor_user_id: ownerId, old_value: { role: 'staff' }, new_value: { role: 'instructor' } });
    });

    it('closing an open row works (ended_at from NULL to a time)', async () => {
      if (!TEST_DATABASE_URL) return;
      const open = (await openRows(userId))[0];
      const result = await inRollback(async (c) => {
        await c.query(`UPDATE role_history SET ended_at = now() WHERE id = $1`, [open.id]);
        return (await c.query(`SELECT ended_at FROM role_history WHERE id = $1`, [open.id])).rows[0].ended_at;
      });
      expect(result).not.toBeNull();
    });

    it('changing ended_at again fails', async () => {
      if (!TEST_DATABASE_URL) return;
      const closed = (await pool.query(`SELECT id FROM role_history WHERE user_id = $1 AND ended_at IS NOT NULL LIMIT 1`, [userId])).rows[0];
      expect(await failureOf(`UPDATE role_history SET ended_at = now() + interval '1 day' WHERE id = $1`, [closed.id])).toMatch(/role_history/i);
      expect(await failureOf(`UPDATE role_history SET ended_at = NULL WHERE id = $1`, [closed.id])).toMatch(/role_history/i);
    });

    it('ended_at earlier than started_at fails', async () => {
      if (!TEST_DATABASE_URL) return;
      const open = (await openRows(userId))[0];
      expect(await failureOf(`UPDATE role_history SET ended_at = started_at - interval '1 minute' WHERE id = $1`, [open.id])).not.toBe('no error');
    });

    it('changing role, started_at, granted_by, user or school fails', async () => {
      if (!TEST_DATABASE_URL) return;
      const open = (await openRows(userId))[0];
      for (const set of [
        `role = 'admin'`,
        `started_at = started_at - interval '1 day'`,
        `granted_by = '${userId}'`,
        `user_id = '${ownerId}'`,
        `tenant_id = gen_random_uuid()`,
        `role = 'admin', ended_at = now()`,
      ]) {
        expect(await failureOf(`UPDATE role_history SET ${set} WHERE id = $1`, [open.id]), set).not.toBe('no error');
      }
    });

    it('DELETE always fails, open or closed, and TRUNCATE fails', async () => {
      if (!TEST_DATABASE_URL) return;
      const open = (await openRows(userId))[0];
      const closed = (await pool.query(`SELECT id FROM role_history WHERE user_id = $1 AND ended_at IS NOT NULL LIMIT 1`, [userId])).rows[0];
      expect(await failureOf(`DELETE FROM role_history WHERE id = $1`, [open.id])).not.toBe('no error');
      expect(await failureOf(`DELETE FROM role_history WHERE id = $1`, [closed.id])).not.toBe('no error');
      expect(await failureOf(`TRUNCATE role_history`)).not.toBe('no error');
    });

    it('two open rows for the same user in the same school fail', async () => {
      if (!TEST_DATABASE_URL) return;
      expect(
        await failureOf(`INSERT INTO role_history (tenant_id, user_id, role, granted_by) VALUES ($1, $2, 'viewer', $3)`, [tid, userId, ownerId])
      ).toMatch(/role_history_one_open_row/);
    });

    it('removing a member closes their open row (no open row left), and the history stays', async () => {
      if (!TEST_DATABASE_URL) return;
      const gone = await makeUser('viewer', ownerId);
      expect(await openRows(gone)).toHaveLength(1);
      await pool.query(
        `WITH actor AS (SELECT set_config('app.actor_user_id', $3::text, true))
         DELETE FROM user_tenant_memberships USING actor WHERE user_id = $1 AND tenant_id = $2`,
        [gone, tid, ownerId]
      );
      expect(await openRows(gone)).toHaveLength(0);
      const all = (await pool.query(`SELECT * FROM role_history WHERE tenant_id = $1 AND user_id = $2`, [tid, gone])).rows;
      expect(all).toHaveLength(1);
      expect(all[0].ended_at).not.toBeNull();
      await pool.query('DELETE FROM users WHERE id = $1', [gone]);
    });
  });

  describe('audit_log is append-only at the database level', () => {
    it('an UPDATE fails', async () => {
      if (!TEST_DATABASE_URL) return;
      const row = (await pool.query(`SELECT id FROM audit_log WHERE tenant_id = $1 LIMIT 1`, [tid])).rows[0];
      expect(row).toBeDefined();
      expect(await failureOf(`UPDATE audit_log SET new_value = '{"role":"owner"}'::jsonb WHERE id = $1`, [row.id])).toMatch(/append-only/i);
      expect(await failureOf(`UPDATE audit_log SET actor_user_id = NULL WHERE id = $1`, [row.id])).toMatch(/append-only/i);
    });

    it('a DELETE and a TRUNCATE fail', async () => {
      if (!TEST_DATABASE_URL) return;
      const row = (await pool.query(`SELECT id FROM audit_log WHERE tenant_id = $1 LIMIT 1`, [tid])).rows[0];
      expect(await failureOf(`DELETE FROM audit_log WHERE id = $1`, [row.id])).toMatch(/append-only/i);
      expect(await failureOf(`TRUNCATE audit_log`)).not.toBe('no error');
    });

    it('an INSERT still works (it is a log)', async () => {
      if (!TEST_DATABASE_URL) return;
      const inserted = await inRollback(async (c) =>
        (
          await c.query(
            `INSERT INTO audit_log (tenant_id, actor_user_id, action, subject_type, subject_id, old_value, new_value)
             VALUES ($1, $2, 'role.change', 'user', $3, '{"role":"staff"}', '{"role":"viewer"}') RETURNING id`,
            [tid, ownerId, userId]
          )
        ).rowCount
      );
      expect(inserted).toBe(1);
    });
  });

  describe('users.identity_id', () => {
    it('every user gets one, and they are all different', async () => {
      if (!TEST_DATABASE_URL) return;
      const rows = (await pool.query(`SELECT identity_id FROM users WHERE id = ANY($1::uuid[])`, [[ownerId, userId]])).rows;
      expect(rows.every((r) => /^[0-9a-f-]{36}$/.test(r.identity_id))).toBe(true);
      expect(new Set(rows.map((r) => r.identity_id)).size).toBe(2);
      expect((await pool.query(`SELECT count(*)::int AS n FROM users WHERE identity_id IS NULL`)).rows[0].n).toBe(0);
    });

    it('it never changes (UPDATE fails) and cannot be reused (UNIQUE)', async () => {
      if (!TEST_DATABASE_URL) return;
      const ownerIdentity = (await pool.query(`SELECT identity_id FROM users WHERE id = $1`, [ownerId])).rows[0].identity_id;
      expect(await failureOf(`UPDATE users SET identity_id = gen_random_uuid() WHERE id = $1`, [userId])).not.toBe('no error');
      expect(
        await failureOf(`INSERT INTO users (email, password_hash, identity_id) VALUES ($1, $2, $3)`, [
          `dup-${crypto.randomUUID()}@schema.example.com`,
          PASSWORD_HASH,
          ownerIdentity,
        ])
      ).toMatch(/users_identity_id_key/);
      // Other columns still update normally.
      expect(await failureOf(`UPDATE users SET full_name = 'Renamed' WHERE id = $1`, [userId])).toBe('no error');
    });
  });

  describe('fee_flags.payee backfill rule (migration 014, run as written)', () => {
    // The backfill UPDATE exactly as it appears in the migration file.
    const migration = readFileSync(join(__dirname, '../../database/migrations/014_fee_flag_payee.sql'), 'utf8');
    const backfill = migration.match(/UPDATE fee_flags ff[\s\S]*?END;/)![0];

    it('a flag with a school payment record -> school; others -> the school\'s setting', async () => {
      if (!TEST_DATABASE_URL) return;
      const result = await inRollback(async (c) => {
        // Re-create the pre-014 state for two fresh flags inside this
        // rolled-back transaction: payee not yet set.
        await c.query(`ALTER TABLE fee_flags ALTER COLUMN payee DROP NOT NULL`);
        const studentId = (await c.query(`INSERT INTO students (tenant_id, full_name) VALUES ($1, 'Backfill Student') RETURNING id`, [tid])).rows[0].id;
        const enrollmentId = (
          await c.query(
            `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required) VALUES ($1, $2, 'driver_training', 'active', 6) RETURNING id`,
            [tid, studentId]
          )
        ).rows[0].id;
        const instructorId = (
          await c.query(`INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date) VALUES ($1, 'Backfill Instructor', $2, '555-0199', '2026-01-01') RETURNING id`, [
            tid,
            `bf-${crypto.randomUUID()}@schema.example.com`,
          ])
        ).rows[0].id;
        const lessonId = (
          await c.query(
            `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
             VALUES ($1, $2, $3, 'behind_wheel', '2026-11-01', '09:00', '11:00', 120, 100, 'cancelled') RETURNING id`,
            [tid, enrollmentId, instructorId]
          )
        ).rows[0].id;
        const paymentId = (
          await c.query(
            `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
             VALUES ($1, $2, '2026-11-02', 50, 'cash', 'cancellation_fee', 'confirmed') RETURNING id`,
            [tid, enrollmentId]
          )
        ).rows[0].id;
        const flag = async (paid: string | null) =>
          (
            await c.query(
              `INSERT INTO fee_flags (tenant_id, student_id, enrollment_id, lesson_id, amount, reason, status, paid_payment_id, payee)
               VALUES ($1, $2, $3, $4, 50, 'Late cancellation', $5, $6, NULL) RETURNING id`,
              [tid, studentId, enrollmentId, lessonId, paid ? 'paid' : 'outstanding', paid]
            )
          ).rows[0].id as string;
        const withPayment = await flag(paymentId);
        const withoutPayment = await flag(null);

        await c.query(backfill); // setting is 'instructor'
        const read = async (id: string) => (await c.query(`SELECT payee FROM fee_flags WHERE id = $1`, [id])).rows[0].payee;
        const first = { withPayment: await read(withPayment), withoutPayment: await read(withoutPayment) };

        await c.query(`UPDATE fee_flags SET payee = NULL WHERE id = ANY($1::uuid[])`, [[withPayment, withoutPayment]]);
        await c.query(`UPDATE tenant_settings SET cancellation_fee_payee = 'school' WHERE tenant_id = $1`, [tid]);
        await c.query(backfill);
        const second = { withPayment: await read(withPayment), withoutPayment: await read(withoutPayment) };
        return { first, second };
      });

      expect(result.first).toEqual({ withPayment: 'school', withoutPayment: 'instructor' });
      expect(result.second).toEqual({ withPayment: 'school', withoutPayment: 'school' });
    });

    it('payee is required and only instructor/school; "paid to instructor" only on an instructor-payee flag', async () => {
      if (!TEST_DATABASE_URL) return;
      const cols = (
        await pool.query(`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'fee_flags' AND column_name = 'payee'`)
      ).rows[0];
      expect(cols.is_nullable).toBe('NO');
      const checks = (
        await pool.query(`SELECT conname FROM pg_constraint WHERE conrelid = 'fee_flags'::regclass AND contype = 'c'`)
      ).rows.map((r) => r.conname);
      expect(checks).toEqual(expect.arrayContaining(['fee_flags_payee_check', 'fee_flags_paid_to_instructor_payee', 'fee_flags_instructor_paid_complete']));
    });
  });
});
