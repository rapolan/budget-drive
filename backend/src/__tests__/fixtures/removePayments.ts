import type { Pool, PoolClient } from 'pg';

/**
 * Test cleanup and back-dating only: the triggers and foreign keys are off for
 * `work`, on this connection and in its open transaction. No lock on the table,
 * unlike ALTER TABLE ... DISABLE TRIGGER, which holds up every other test file.
 */
export async function withoutTriggers(client: PoolClient, work: () => Promise<unknown>): Promise<void> {
  await client.query("SET LOCAL session_replication_role = 'replica'");
  await work();
  await client.query("SET LOCAL session_replication_role = 'origin'");
}

/**
 * Test cleanup only: removes a fake school's payments, with their refunds and
 * voids. The database refuses that everywhere else (migrations 007 and 019), so
 * the triggers are off in this one transaction, without a lock on the tables.
 */
export async function removePayments(pool: Pool, tenantId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    // Foreign keys are off too: a fee that points at one of these payments lets go of it first.
    await client.query('UPDATE fee_flags SET paid_payment_id = NULL WHERE tenant_id = $1 AND paid_payment_id IS NOT NULL', [tenantId]);
    await client.query('DELETE FROM payment_adjustments WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM payments WHERE tenant_id = $1', [tenantId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
