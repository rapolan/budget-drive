/**
 * Invite-code management CLI for self-service school signup.
 *
 * Usage: npm run signup:invite -- <command> [options]
 *   generate --label "School Name" [--days 14]
 *   list
 *   revoke --id <uuid>
 *
 * Does NOT run its own build (see bootstrap-first-tenant.js for the same
 * decision and rationale) - invoke via `node dist/scripts/signupInviteCli.js`
 * after `npm run build`, never self-building, so a stale/missing build
 * is never silently masked.
 *
 * The DB-touching logic for each command is split into small, exported,
 * independently-testable functions; main()'s own job is only argv
 * parsing and console output.
 */
import crypto from 'crypto';
import { Client } from 'pg';
import dotenv from 'dotenv';

export interface SqlClientLike {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>;
}

const DEFAULT_EXPIRY_DAYS = 14;

/** Same fast-deterministic-hash reasoning as userService.ts's hashInviteToken - a high-entropy random value, not a user-chosen secret. */
export function hashSignupCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

export function generateRawCode(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Connection settings for this CLI. `options: '-c timezone=UTC'` matches
 * the app's own pool (backend/src/config/database.ts, docs/ARCHITECTURE.md
 * section 45): every `timestamp without time zone` column stores UTC
 * wall-clock, and the app checks invite expiry with `expires_at > NOW()`
 * in a UTC session. Without this, NOW() here would use the Postgres
 * server's own default zone, so a code generated against a non-UTC server
 * (e.g. a local Pacific install) would store its expiry hours off from how
 * the app reads it (fix/go-live-bootstrap).
 */
export function buildCliClientConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    host: env.DB_HOST || 'localhost',
    port: env.DB_PORT ? parseInt(env.DB_PORT, 10) : 5432,
    user: env.DB_USER || 'postgres',
    password: env.DB_PASSWORD,
    database: env.DB_NAME || 'driving_school',
    options: '-c timezone=UTC',
  };
}

/**
 * A stored UTC wall-clock timestamp, formatted in SQL as an ISO-8601 UTC
 * string. Never let pg parse these columns into a JS Date: pg reads a
 * `timestamp without time zone` in the NODE PROCESS's zone, so on a laptop
 * in Pacific time every printed date would be off by the UTC offset
 * (section 45's read-path rule).
 */
const utcText = (column: string) => `to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

export interface GenerateCodeResult {
  id: string;
  rawCode: string;
  label: string | null;
  /** ISO-8601 UTC, e.g. "2026-12-15T23:58:03Z". */
  expiresAt: string;
}

export async function generateCode(
  client: SqlClientLike,
  options: { label?: string; days?: number }
): Promise<GenerateCodeResult> {
  const rawCode = generateRawCode();
  const codeHash = hashSignupCode(rawCode);
  const days = options.days && options.days > 0 ? options.days : DEFAULT_EXPIRY_DAYS;

  const result = await client.query(
    `INSERT INTO signup_invite_codes (code_hash, label, expires_at)
     VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 day'))
     RETURNING id, label, ${utcText('expires_at')} AS expires_at_utc`,
    [codeHash, options.label || null, days]
  );

  return {
    id: result.rows[0].id,
    rawCode,
    label: result.rows[0].label,
    expiresAt: result.rows[0].expires_at_utc,
  };
}

export interface InviteCodeListRow {
  id: string;
  label: string | null;
  /** ISO-8601 UTC strings (see utcText). */
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  usedByTenantName: string | null;
  revokedAt: string | null;
  /** Decided in SQL with the same `expires_at > NOW()` test the signup endpoint uses. */
  status: 'used' | 'active' | 'expired';
}

export async function listCodes(client: SqlClientLike): Promise<InviteCodeListRow[]> {
  const result = await client.query(
    `SELECT
       sic.id, sic.label,
       ${utcText('sic.created_at')} AS created_at_utc,
       ${utcText('sic.expires_at')} AS expires_at_utc,
       ${utcText('sic.used_at')} AS used_at_utc,
       ${utcText('sic.revoked_at')} AS revoked_at_utc,
       CASE
         WHEN sic.used_at IS NOT NULL THEN 'used'
         WHEN sic.expires_at > NOW() THEN 'active'
         ELSE 'expired'
       END AS status,
       t.name AS used_by_tenant_name
     FROM signup_invite_codes sic
     LEFT JOIN tenants t ON t.id = sic.used_by_tenant_id
     WHERE sic.revoked_at IS NULL
     ORDER BY sic.created_at DESC`
  );

  return result.rows.map((row) => ({
    id: row.id,
    label: row.label,
    createdAt: row.created_at_utc,
    expiresAt: row.expires_at_utc,
    usedAt: row.used_at_utc,
    usedByTenantName: row.used_by_tenant_name,
    revokedAt: row.revoked_at_utc,
    status: row.status,
  }));
}

export interface RevokeCodeResult {
  success: boolean;
  reason?: 'not_found' | 'already_used' | 'already_revoked';
}

export async function revokeCode(client: SqlClientLike, id: string): Promise<RevokeCodeResult> {
  const existing = await client.query(
    `SELECT used_at, revoked_at FROM signup_invite_codes WHERE id = $1`,
    [id]
  );

  if (existing.rows.length === 0) {
    return { success: false, reason: 'not_found' };
  }
  if (existing.rows[0].used_at !== null) {
    return { success: false, reason: 'already_used' };
  }
  if (existing.rows[0].revoked_at !== null) {
    return { success: false, reason: 'already_revoked' };
  }

  await client.query(`UPDATE signup_invite_codes SET revoked_at = NOW() WHERE id = $1`, [id]);
  return { success: true };
}

function parseArgs(argv: string[]): { command: string; flags: Record<string, string> } {
  const [command, ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) {
      const key = rest[i].slice(2);
      const value = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : 'true';
      flags[key] = value;
      if (value !== 'true') i++;
    }
  }
  return { command, flags };
}

function buildSignupLink(rawCode: string): string {
  // The invite link uses a URL FRAGMENT (#code=...), not a query param -
  // a fragment is never sent to the server and never appears in a
  // Referer header, unlike a query param, which is strictly worse for a
  // value that's effectively a bearer secret.
  const base = process.env.FRONTEND_URL || 'http://localhost:5173';
  return `${base}/signup#code=${rawCode}`;
}

async function main() {
  dotenv.config({ quiet: true });

  const { command, flags } = parseArgs(process.argv.slice(2));

  const frontendUrl = process.env.FRONTEND_URL;
  const isProduction = process.env.NODE_ENV === 'production';
  if (command === 'generate' && isProduction && (!frontendUrl || frontendUrl.includes('localhost'))) {
    console.warn('⚠️  WARNING: FRONTEND_URL is unset or still points at localhost while NODE_ENV=production.');
    console.warn('   The signup link printed below will not work for a real prospective school.');
    console.warn('   Set FRONTEND_URL to this app\'s real public frontend URL before sending the link out.\n');
  }

  const client = new Client(buildCliClientConfig());

  try {
    await client.connect();

    if (command === 'generate') {
      const days = flags.days ? parseInt(flags.days, 10) : undefined;
      const result = await generateCode(client, { label: flags.label, days });
      console.log('============================================================');
      console.log('  New signup invite code generated');
      console.log('============================================================\n');
      console.log(`Label:      ${result.label || '(none)'}`);
      console.log(`Expires:    ${result.expiresAt} (UTC)`);
      console.log(`Signup link (shown ONCE - not recoverable, send it to the school now):`);
      console.log(`  ${buildSignupLink(result.rawCode)}\n`);
    } else if (command === 'list') {
      const rows = await listCodes(client);
      if (rows.length === 0) {
        console.log('No active (non-revoked) invite codes.');
      } else {
        console.log('All times UTC.');
        console.log('Label                          | Created              | Expires               | Used At               | Used By             | Status');
        console.log('-'.repeat(130));
        for (const row of rows) {
          console.log(
            `${(row.label || '(none)').padEnd(30)} | ${row.createdAt.slice(0, 19).padEnd(20)} | ` +
            `${row.expiresAt.slice(0, 19).padEnd(21)} | ${(row.usedAt ? row.usedAt.slice(0, 19) : '-').padEnd(21)} | ` +
            `${(row.usedByTenantName || '-').padEnd(19)} | ${row.status}`
          );
        }
      }
    } else if (command === 'revoke') {
      if (!flags.id) {
        console.error('❌ --id <uuid> is required for revoke.');
        process.exit(1);
      }
      const result = await revokeCode(client, flags.id);
      if (!result.success) {
        const messages: Record<string, string> = {
          not_found: `❌ No invite code found with id "${flags.id}".`,
          already_used: `❌ This invite code has already been used - revoking it now would have no effect.`,
          already_revoked: `❌ This invite code is already revoked.`,
        };
        console.error(messages[result.reason!]);
        process.exit(1);
      }
      console.log(`✅ Invite code ${flags.id} revoked.`);
    } else {
      console.error(`❌ Unknown command "${command || ''}". Usage: generate | list | revoke`);
      process.exit(1);
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('❌ signup:invite failed:', error.message);
    process.exit(1);
  });
}
