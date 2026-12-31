import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof that migration 006's backfill UPDATE actually
 * works against real data - NOT a mock.
 *
 * migration006Backfill.test.ts (the other file with a similar name) is
 * a mocked wiring test only: it proves tenantService.getTenantSettings
 * correctly passes an onboarding_completed_at value through camelCase
 * conversion, using a hand-written mock row. It never runs migration
 * 006's real SQL and cannot prove the backfill UPDATE itself does what
 * it claims - a text-level check of the application layer, not of the
 * migration.
 *
 * THIS file inserts a real tenant_settings row with
 * onboarding_completed_at NULL (simulating "a row that existed before
 * migration 006 ran"), re-runs the exact backfill statement migration 006
 * contains, and asserts against the real database that the row is no
 * longer NULL.
 *
 * Isolation: that statement is unscoped on purpose (it is the migration's
 * own text) and would mark EVERY school in the database as onboarded. Run
 * for real alongside other real-database test files, it used to flip
 * another file's not-yet-onboarded school mid-test. So each test here runs
 * entirely inside one transaction that is always rolled back: the
 * statement runs exactly as written, the assertions read inside the same
 * transaction, and no other connection ever sees a change. Nothing is
 * committed, so there is nothing to clean up.
 * And all of it in a database of its own (fixtures/ownDatabase.ts): until the
 * rollback the statement holds the settings of every school it touched, and
 * another file that changes one of them would wait for it.
 *
 * Gated behind TEST_DATABASE_URL via it.skipIf, same convention as
 * signupConcurrency.integration.test.ts - an absent env var shows as an
 * explicit, named skip, never a silent gap. Requires migration 006
 * already applied to the target database (run `npm run migrate` first).
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
let own: OwnDatabase;

// The EXACT statement from migration 006's own file.
const MIGRATION_006_BACKFILL = `UPDATE tenant_settings SET onboarding_completed_at = NOW()
           WHERE onboarding_completed_at IS NULL`;

/** Runs `body` in a transaction that is always rolled back. */
async function inRolledBackTransaction(body: (client: PoolClient) => Promise<void>) {
  const pool = new Pool({ connectionString: own.url });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await body(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
}

async function makeSchool(client: PoolClient, name: string, onboardingCompletedAt: string | null): Promise<string> {
  const tenantId = (
    await client.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
      [name, `backfill-${crypto.randomUUID()}`, `backfill-${crypto.randomUUID()}@example.com`]
    )
  ).rows[0].id as string;
  await client.query(
    `INSERT INTO tenant_settings (tenant_id, business_name, onboarding_completed_at) VALUES ($1, $2, $3)`,
    [tenantId, name, onboardingCompletedAt]
  );
  return tenantId;
}

const completedAt = async (client: PoolClient, tenantId: string) =>
  (await client.query('SELECT onboarding_completed_at FROM tenant_settings WHERE tenant_id = $1', [tenantId])).rows[0]
    .onboarding_completed_at;

describe('real-Postgres proof: migration 006 backfill actually sets onboarding_completed_at', () => {
  beforeAll(async () => { if (TEST_DATABASE_URL) own = await ownDatabase(); });
  afterAll(async () => { if (TEST_DATABASE_URL) await own.drop(); });

  it.skipIf(!TEST_DATABASE_URL)(
    'every pre-existing tenant_settings row ends up with a non-null onboarding_completed_at after the backfill UPDATE runs',
    async () => {
      await inRolledBackTransaction(async (client) => {
        const tenantId = await makeSchool(client, 'Backfill Proof School', null);
        expect(await completedAt(client, tenantId)).toBeNull();

        await client.query(MIGRATION_006_BACKFILL);

        expect(await completedAt(client, tenantId)).not.toBeNull();
      });
    }
  );

  it.skipIf(!TEST_DATABASE_URL)(
    'the backfill UPDATE never touches a row that already has a non-null onboarding_completed_at (idempotent, never overwrites a real wizard-completion timestamp)',
    async () => {
      await inRolledBackTransaction(async (client) => {
        const specificTimestamp = '2026-01-15T10:00:00.000Z';
        const tenantId = await makeSchool(client, 'Already Onboarded School', specificTimestamp);

        await client.query(MIGRATION_006_BACKFILL);

        expect(new Date(await completedAt(client, tenantId)).toISOString()).toBe(specificTimestamp);
      });
    }
  );

  it.skipIf(!TEST_DATABASE_URL)(
    'isolation: another connection never sees the backfill touch a school that is not onboarded yet',
    async () => {
      const outside = new Pool({ connectionString: own.url });
      let bystander = '';
      try {
        // A committed, not-yet-onboarded school, as another test file would have.
        const client = await outside.connect();
        try {
          bystander = await makeSchool(client, 'Bystander School', null);
        } finally {
          client.release();
        }

        await inRolledBackTransaction(async (client) => {
          await client.query(MIGRATION_006_BACKFILL);
          // Inside the transaction the bystander is backfilled too (the
          // statement is unscoped)...
          expect(await completedAt(client, bystander)).not.toBeNull();
          // ...but no other connection can see it.
          const seen = await outside.query('SELECT onboarding_completed_at FROM tenant_settings WHERE tenant_id = $1', [bystander]);
          expect(seen.rows[0].onboarding_completed_at).toBeNull();
        });

        const after = await outside.query('SELECT onboarding_completed_at FROM tenant_settings WHERE tenant_id = $1', [bystander]);
        expect(after.rows[0].onboarding_completed_at, 'rolled back, never committed').toBeNull();
      } finally {
        if (bystander) await outside.query('DELETE FROM tenants WHERE id = $1', [bystander]);
        await outside.end();
      }
    }
  );
});
