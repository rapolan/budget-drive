import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client, Pool } from 'pg';
import { buildCliClientConfig, generateCode, listCodes, hashSignupCode } from '../scripts/signupInviteCli';
import { createTenantWithOwner } from '../services/tenantSignupService';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { scriptClientConfig } = require('../../database/scriptClientConfig.js');

/**
 * Real-Postgres proof for fix/go-live-bootstrap: the operator scripts
 * (`npm run signup:invite`, `npm run bootstrap:tenant`) store UTC
 * wall-clock timestamps - the same convention the app's own pool enforces
 * (docs/ARCHITECTURE.md section 45 / 55) - even when the Postgres server's
 * OWN default time zone is not UTC.
 *
 * A non-UTC server is simulated with PGOPTIONS (libpq/node-pg fall back to
 * it whenever a connection sets no `options` of its own): every connection
 * opened in this file without explicit options gets a Pacific session.
 * Before the fix the scripts set no options, so they picked it up and
 * stored Pacific wall-clock (an invite code then expired 7-8 hours early,
 * because the signup endpoint checks `expires_at > NOW()` in a UTC
 * session). The fixed connection settings override it.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Migrations
 * must already be applied (`npm run migrate`). Fake names/emails only.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const HOSTILE_SERVER_DEFAULT = '-c timezone=America/Los_Angeles';

function envFromUrl(url: string): NodeJS.ProcessEnv {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
}

/** Minutes between a stored UTC-wall-clock value and the real UTC now (+ offset), measured in SQL. */
async function minutesOffFromUtcNow(pool: Pool, sql: string, params: unknown[], plusInterval = '0 days'): Promise<number> {
  const result = await pool.query(
    `SELECT EXTRACT(EPOCH FROM ((${sql}) - ((NOW() AT TIME ZONE 'UTC') + INTERVAL '${plusInterval}'))) / 60 AS minutes`,
    params
  );
  return Math.abs(Number(result.rows[0].minutes));
}

describe('real-Postgres: go-live scripts store UTC even on a non-UTC Postgres server', () => {
  // Verification pool: explicit UTC options, so it is never affected by PGOPTIONS.
  let pool: Pool;
  let originalPgOptions: string | undefined;
  const stamp = Date.now();
  const createdCodeHashes: string[] = [];
  let tenantId: string | undefined;
  let userId: string | undefined;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    originalPgOptions = process.env.PGOPTIONS;
    process.env.PGOPTIONS = HOSTILE_SERVER_DEFAULT;

    // Guard: the simulation itself must work, or the tests below prove nothing.
    const plain = new Client(envToClient(envFromUrl(TEST_DATABASE_URL)));
    await plain.connect();
    const tz = await plain.query('SHOW timezone');
    await plain.end();
    expect(tz.rows[0].TimeZone).toBe('America/Los_Angeles');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    if (originalPgOptions === undefined) delete process.env.PGOPTIONS;
    else process.env.PGOPTIONS = originalPgOptions;
    for (const hash of createdCodeHashes) {
      await pool.query('DELETE FROM signup_invite_codes WHERE code_hash = $1', [hash]);
    }
    if (tenantId) {
      await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM tenant_settings WHERE tenant_id = $1', [tenantId]);
    }
    if (userId) await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    if (tenantId) await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await pool.end();
  });

  it('signup:invite generate stores the expiry as UTC wall-clock, so the signup endpoint\'s own check sees the full lifetime', async () => {
    if (!TEST_DATABASE_URL) return;

    const client = new Client(buildCliClientConfig(envFromUrl(TEST_DATABASE_URL)));
    await client.connect();
    let generated;
    try {
      generated = await generateCode(client, { label: `UTC check ${stamp}`, days: 3 });
    } finally {
      await client.end();
    }
    const hash = hashSignupCode(generated.rawCode);
    createdCodeHashes.push(hash);

    // Stored created_at is UTC now, expires_at is UTC now + 3 days (within a minute).
    expect(await minutesOffFromUtcNow(pool, 'SELECT created_at FROM signup_invite_codes WHERE code_hash = $1', [hash])).toBeLessThan(1);
    expect(
      await minutesOffFromUtcNow(pool, 'SELECT expires_at FROM signup_invite_codes WHERE code_hash = $1', [hash], '3 days')
    ).toBeLessThan(1);

    // The printed expiry is the same instant, as UTC text (never parsed in the laptop's zone).
    expect(generated.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    const printedVsStored = await pool.query(
      `SELECT to_char(expires_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS stored FROM signup_invite_codes WHERE code_hash = $1`,
      [hash]
    );
    expect(generated.expiresAt).toBe(printedVsStored.rows[0].stored);
  });

  it('signup:invite list prints UTC text and an expired code reads "expired" by the same test the signup endpoint uses', async () => {
    if (!TEST_DATABASE_URL) return;

    // A code that expired 2 hours ago in real UTC terms.
    const expiredHash = hashSignupCode(`expired-${stamp}`);
    createdCodeHashes.push(expiredHash);
    await pool.query(
      `INSERT INTO signup_invite_codes (code_hash, label, expires_at, created_at)
       VALUES ($1, $2, (NOW() AT TIME ZONE 'UTC') - INTERVAL '2 hours', (NOW() AT TIME ZONE 'UTC') - INTERVAL '3 days')`,
      [expiredHash, `Expired ${stamp}`]
    );

    const client = new Client(buildCliClientConfig(envFromUrl(TEST_DATABASE_URL)));
    await client.connect();
    let rows;
    try {
      rows = await listCodes(client);
    } finally {
      await client.end();
    }

    const expired = rows.find((r) => r.label === `Expired ${stamp}`);
    const active = rows.find((r) => r.label === `UTC check ${stamp}`);
    expect(expired?.status).toBe('expired');
    expect(active?.status).toBe('active');
    for (const row of [expired!, active!]) {
      expect(row.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(row.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    }
  });

  it('bootstrap:tenant\'s connection settings write the new school and owner with UTC created_at / onboarding_completed_at', async () => {
    if (!TEST_DATABASE_URL) return;

    const client = new Client(scriptClientConfig(envFromUrl(TEST_DATABASE_URL)));
    await client.connect();
    try {
      await client.query('BEGIN');
      const result = await createTenantWithOwner(
        {
          tenantName: `UTC Check School ${stamp}`,
          tenantSlugBase: `utc-check-school-${stamp}`,
          tenantEmail: `office-${stamp}@utc-check.example.com`,
          tenantPhone: null,
          addressLine1: null,
          addressLine2: null,
          city: null,
          state: null,
          zipCode: null,
          licenseNumber: null,
          ownerEmail: `owner-${stamp}@utc-check.example.com`,
          ownerFullName: 'UTC Check Owner',
          ownerPasswordHash: '$2b$10$' + 'x'.repeat(53),
          planTier: 'enterprise',
          onboardingCompleted: true,
        },
        client
      );
      await client.query('COMMIT');
      tenantId = result.tenantId;
      userId = result.userId;
    } finally {
      await client.end();
    }

    expect(await minutesOffFromUtcNow(pool, 'SELECT created_at FROM tenants WHERE id = $1', [tenantId])).toBeLessThan(1);
    expect(
      await minutesOffFromUtcNow(pool, 'SELECT onboarding_completed_at FROM tenant_settings WHERE tenant_id = $1', [tenantId])
    ).toBeLessThan(1);
    expect(await minutesOffFromUtcNow(pool, 'SELECT created_at FROM users WHERE id = $1', [userId])).toBeLessThan(1);
  });
});

/** Same fields as the scripts use, but WITHOUT options - used only to prove the PGOPTIONS simulation works. */
function envToClient(env: NodeJS.ProcessEnv) {
  return {
    host: env.DB_HOST,
    port: env.DB_PORT ? parseInt(env.DB_PORT, 10) : 5432,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
  };
}
