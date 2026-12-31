import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { Pool, type PoolClient } from 'pg';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of migration 019 (docs/ARCHITECTURE.md §73): the database
 * itself refuses to change or delete a confirmed payment. Plain SQL, no app.
 * Everything happens in a transaction that is rolled back. Fake data only.
 * Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const FILE = path.join(__dirname, '../../database/migrations/019_payments_locked.sql');
const LOCKED = ['confirmed', 'refunded'] as const;
const FREE = ['pending', 'failed'] as const;

/** Every column of payments, with another value for it. */
const CHANGES: Record<string, string> = {
  id: 'gen_random_uuid()', tenant_id: "(SELECT id FROM tenants WHERE slug = 'lock-other')", enrollment_id: "(SELECT e.id FROM enrollments e JOIN tenants t ON t.id = e.tenant_id WHERE t.slug = 'lock-other')",
  date: "'2026-02-02'", amount: 'amount + 0.01', payment_method: "'zelle'", payment_type: "'package'", confirmation_date: 'now()', related_lesson_ids: 'ARRAY[gen_random_uuid()]',
  invoice_id: 'gen_random_uuid()', bsv_transaction_id: "'tx'", coda_row_id: "'row'", created_at: "'2020-01-01'", corrects_payment_id: "(SELECT id FROM payments WHERE notes = 'the other one')",
  status: "'failed'", created_by: "(SELECT id FROM users WHERE email = 'lock-second@example.com')",
};
const MAY_CHANGE: Record<string, string> = {
  notes: "'new'", reference_number: "'1042'", receipt_sent: 'true', receipt_url: "'https://example.com/r'", updated_at: "'2020-01-01'",
  updated_by: "(SELECT id FROM users WHERE email = 'lock-second@example.com')",
};

describe.runIf(TEST_DATABASE_URL)('real-Postgres: a confirmed payment is locked by the database', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let client: PoolClient;
  const ids = { tenant: '', student: '', enrollment: '', first: '', second: '' };

  beforeAll(async () => {
    own = await ownDatabase();
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
  });
  afterAll(async () => {
    await pool.end();
    await own.drop();
  });

  const one = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows[0]?.id as string;
  const school = async (slug: string) => {
    const tenant = await one(`INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $1, 'lock@example.com', 'active', 'basic') RETURNING id`, [slug]);
    const student = await one(`INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth) VALUES ($1, 'Fake Student', 'Fake', 'Student', '1995-01-01') RETURNING id`, [tenant]);
    const enrollment = await one(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required) VALUES ($1, $2, 'driver_training', 'active', 30) RETURNING id`, [tenant, student]);
    return { tenant, student, enrollment };
  };
  const pay = (status: string | null, notes: string | null = null) => one(
    `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, notes, created_by, updated_by)
     VALUES ($1, $2, '2026-01-01', 100, 'cash', 'lesson_payment', $3, $4, $5, $5) RETURNING id`,
    [ids.tenant, ids.enrollment, status, notes, ids.first]
  );
  const row = async (id: string) => (await client.query('SELECT * FROM payments WHERE id = $1', [id])).rows[0];
  /** Tries it, and undoes it. What the database said, or null when it was allowed. */
  const refusal = async (sql: string, params: unknown[] = []): Promise<string | null> => {
    await client.query('SAVEPOINT attempt');
    try {
      const { rowCount } = await client.query(sql, params);
      if (rowCount === 0) throw new Error(`Nothing to do: ${sql}`); // null after a TRUNCATE
      return null;
    } catch (error) {
      const { code, message } = error as Error & { code?: string };
      if (code !== 'BD001') throw error;
      return message;
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT attempt');
    }
  };

  beforeEach(async () => {
    client = await pool.connect();
    await client.query('BEGIN');
    Object.assign(ids, await school('lock-school'));
    await school('lock-other');
    ids.first = await one(`INSERT INTO users (email, full_name) VALUES ('lock-first@example.com', 'Fake First') RETURNING id`);
    ids.second = await one(`INSERT INTO users (email, full_name) VALUES ('lock-second@example.com', 'Fake Second') RETURNING id`);
    await pay('failed', 'the other one');
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
    client.release();
  });

  it('every column of payments is in one of the two lists here', async () => {
    const { rows } = await client.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments'`);
    expect(rows.map((r) => r.column_name).sort()).toEqual([...Object.keys(CHANGES), ...Object.keys(MAY_CHANGE)].sort());
  });

  it.each(LOCKED)('%s: every column that is locked is refused, one at a time', async (status) => {
    const id = await pay(status);
    for (const [column, value] of Object.entries(CHANGES)) {
      expect([column, await refusal(`UPDATE payments SET ${column} = ${value} WHERE id = $1`, [id])]).toEqual([column, `a ${status} payment never changes: use Refund, Void or Correct`]);
    }
    for (const other of ['pending', 'confirmed', 'failed', 'refunded'].filter((s) => s !== status)) {
      expect(await refusal('UPDATE payments SET status = $2 WHERE id = $1', [id, other])).toContain('never changes');
    }
  });

  it.each(LOCKED)('%s: to NULL is a change too, and one hidden among allowed ones', async (status) => {
    const id = await pay(status);
    expect(await refusal('UPDATE payments SET status = NULL WHERE id = $1', [id])).toContain('never changes');
    expect(await refusal(`UPDATE payments SET notes = 'x', reference_number = 'y', updated_at = now(), amount = 99 WHERE id = $1`, [id])).toContain('never changes');
    // One locked payment among free ones: nothing changes.
    expect(await refusal(`UPDATE payments SET amount = 1 WHERE enrollment_id = $1`, [ids.enrollment])).toContain('never changes');
  });

  it.each(LOCKED)('%s: the short list may change, and updated_at still sets itself', async (status) => {
    const id = await pay(status);
    const before = await row(id);
    for (const [column, value] of Object.entries(MAY_CHANGE)) expect([column, await refusal(`UPDATE payments SET ${column} = ${value} WHERE id = $1`, [id])]).toEqual([column, null]);
    await client.query("UPDATE payments SET updated_at = '2020-01-01' WHERE id = $1", [id]);
    await client.query("UPDATE payments SET notes = 'new' WHERE id = $1", [id]);
    const after = await row(id);
    expect(after.updated_at.getUTCFullYear()).toBeGreaterThan(2020);
    expect({ ...after, updated_at: before.updated_at }).toEqual({ ...before, notes: 'new' });
    // The same values again are no change.
    expect(await refusal('UPDATE payments SET amount = amount, status = status, date = date WHERE id = $1', [id])).toBeNull();
  });

  it.each(FREE)('%s: free, as before: every column, and it can be deleted', async (status) => {
    const id = await pay(status);
    for (const [column, value] of Object.entries({ ...CHANGES, ...MAY_CHANGE })) expect([column, await refusal(`UPDATE payments SET ${column} = ${value} WHERE id = $1`, [id])]).toEqual([column, null]);
    expect(await refusal('DELETE FROM payments WHERE id = $1', [id])).toBeNull();
  });

  it('pending to confirmed: once, with its date and transaction id, and then it is locked', async () => {
    const id = await pay('pending');
    await client.query(`UPDATE payments SET status = 'confirmed', confirmation_date = '2026-01-02', bsv_transaction_id = 'tx' WHERE id = $1`, [id]);
    expect(await refusal(`UPDATE payments SET confirmation_date = '2026-01-03' WHERE id = $1`, [id])).toContain('never changes');
    expect(await refusal(`UPDATE payments SET status = 'pending' WHERE id = $1`, [id])).toContain('never changes');
  });

  it.each(LOCKED)('%s: never deleted, also not with its enrollment, student or school', async (status) => {
    const id = await pay(status);
    const never = `a ${status} payment is never deleted: use Refund, Void or Correct`;
    expect(await refusal('DELETE FROM payments WHERE id = $1', [id])).toBe(never);
    expect(await refusal('DELETE FROM enrollments WHERE id = $1', [ids.enrollment])).toBe(never);
    expect(await refusal('DELETE FROM students WHERE id = $1', [ids.student])).toBe(never);
    expect(await refusal('DELETE FROM tenants WHERE id = $1', [ids.tenant])).toBe(never);
  });

  it.each(FREE)('%s: goes with its enrollment, student or school, as before', async (status) => {
    await pay(status);
    for (const [table, id] of [['enrollments', ids.enrollment], ['students', ids.student], ['tenants', ids.tenant]]) expect(await refusal(`DELETE FROM ${table} WHERE id = $1`, [id])).toBeNull();
  });

  it('TRUNCATE is refused (run on a copy below: on the real table it would wait for every other test)', async () => {
    const { rows } = await client.query(
      `SELECT pg_get_triggerdef(oid) AS made FROM pg_trigger WHERE tgrelid = 'payments'::regclass AND tgname = 'payments_no_truncate' AND tgenabled = 'O'`
    );
    expect(rows.map((r) => r.made)).toEqual(['CREATE TRIGGER payments_no_truncate BEFORE TRUNCATE ON public.payments FOR EACH STATEMENT EXECUTE FUNCTION payments_guard()']);
  });

  it('a user who took payments is deleted: the payment stays, without the name', async () => {
    const id = await pay('confirmed');
    const old = await pay('refunded');
    const before = await row(id);
    expect(await refusal('DELETE FROM users WHERE id = $1', [ids.first])).toBeNull();
    await client.query('DELETE FROM users WHERE id = $1', [ids.first]);
    expect({ ...(await row(id)), updated_at: null }).toEqual({ ...before, created_by: null, updated_by: null, updated_at: null });
    expect((await row(old)).created_by).toBeNull();
    // And nobody else is put in that place.
    expect(await refusal('UPDATE payments SET created_by = $2 WHERE id = $1', [id, ids.second])).toContain('never changes');
  });

  describe('the migration file, in a schema of its own', () => {
    beforeEach(async () => {
      await client.query('CREATE SCHEMA before_019');
      await client.query('SET LOCAL search_path = before_019');
      await client.query('CREATE TABLE payments (LIKE public.payments INCLUDING ALL)');
      await client.query('CREATE TRIGGER update_payments_updated_at BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()');
      await client.query(
        `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, updated_at)
         SELECT gen_random_uuid(), gen_random_uuid(), '2025-01-01', n, 'cash', 'Lesson Fee', (ARRAY['pending', 'confirmed', 'failed', 'refunded', NULL])[1 + n % 5], '2025-01-01'
           FROM generate_series(1, 50) n`
      );
    });
    const migrate = () => client.query((existsSync(FILE) ? readFileSync(FILE, 'utf8') : '').replace(/^(BEGIN|COMMIT);$/gm, ''));
    const everything = async () => (await client.query('SELECT p::text AS p, ctid::text FROM payments p ORDER BY id')).rows;

    it('changes no row, and leaves the other trigger', async () => {
      const before = await everything();
      await migrate();
      expect(await everything()).toEqual(before);
      const { rows } = await client.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'payments'::regclass AND NOT tgisinternal ORDER BY tgname`);
      expect(rows.map((r) => r.tgname)).toEqual(['payments_guard', 'payments_no_truncate', 'update_payments_updated_at']);
      expect(await refusal(`UPDATE payments SET amount = 1 WHERE status = 'confirmed'`)).toContain('never changes');
      expect(await refusal(`UPDATE payments SET amount = 1 WHERE status IS NULL OR status IN ('pending', 'failed')`)).toBeNull();
      expect(await refusal('TRUNCATE payments')).toContain('TRUNCATE is not allowed');
    });

    it('a column that is added later is locked too', async () => {
      await migrate();
      await client.query('ALTER TABLE payments ADD COLUMN added_later text');
      expect(await refusal(`UPDATE payments SET added_later = 'x' WHERE status = 'refunded'`)).toContain('never changes');
      expect(await refusal(`UPDATE payments SET added_later = 'x' WHERE status = 'pending'`)).toBeNull();
    });
  });
});
