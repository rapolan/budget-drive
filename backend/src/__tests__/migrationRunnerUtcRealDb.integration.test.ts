import { describe, it, expect } from 'vitest';
import { Client } from 'pg';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';

/**
 * fix/health-check-and-small-fixes (docs/ARCHITECTURE.md section 56): the
 * migration runner connects with a UTC session, like the app's pool and
 * database/scriptClientConfig.js, so NOW() inside a migration and
 * schema_migrations.applied_at are UTC wall-clock even when the Postgres
 * server's own default zone is not UTC.
 *
 * The real-DB case runs the actual runner (`node database/run-all-migrations.js`)
 * as a child process against a brand-new throwaway database it creates and
 * drops, with PGOPTIONS simulating a Pacific-default server (node-pg falls
 * back to PGOPTIONS only when a connection sets no `options` of its own).
 * Gated behind TEST_DATABASE_URL, same convention as every other
 * *RealDb.integration.test.ts file; needs permission to CREATE DATABASE
 * (true for the CI and local postgres users).
 */

const execFileAsync = promisify(execFile);
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const RUNNER = path.resolve(__dirname, '../../database/run-all-migrations.js');

describe('migration runner uses a UTC session', () => {
  it('connects with options -c timezone=UTC', () => {
    const source = fs.readFileSync(RUNNER, 'utf8');
    expect(source).toMatch(/new Client\(\{[\s\S]*?options: '-c timezone=UTC'[\s\S]*?\}\)/);
  });

  it('records applied_at as UTC wall-clock on a Pacific-default server (real database, real runner)', async () => {
    if (!TEST_DATABASE_URL) return;

    const url = new URL(TEST_DATABASE_URL);
    const tempDb = `bdp_runner_utc_${Date.now()}`;
    const adminUrl = new URL(TEST_DATABASE_URL);
    adminUrl.pathname = '/postgres';

    const admin = new Client({ connectionString: adminUrl.toString(), options: '-c timezone=UTC' });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${tempDb}`);
    try {
      await execFileAsync(process.execPath, [RUNNER], {
        env: {
          ...process.env,
          DB_HOST: url.hostname,
          DB_PORT: url.port || '5432',
          DB_NAME: tempDb,
          DB_USER: decodeURIComponent(url.username),
          DB_PASSWORD: decodeURIComponent(url.password),
          PGOPTIONS: '-c timezone=America/Los_Angeles',
        },
        timeout: 120000,
      });

      const check = new Client({
        host: url.hostname,
        port: Number(url.port || 5432),
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        database: tempDb,
        options: '-c timezone=UTC',
      });
      await check.connect();
      try {
        const result = await check.query(
          `SELECT count(*)::int AS applied,
                  max(abs(EXTRACT(EPOCH FROM (applied_at - (NOW() AT TIME ZONE 'UTC'))))) / 60 AS max_minutes_off
           FROM schema_migrations`
        );
        const files = fs.readdirSync(path.resolve(__dirname, '../../database/migrations')).filter((f) => f.endsWith('.sql'));
        expect(result.rows[0].applied).toBe(files.length);
        // Before the fix this was ~420-480 minutes (the Pacific offset).
        expect(Number(result.rows[0].max_minutes_off)).toBeLessThan(5);
      } finally {
        await check.end();
      }
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${tempDb}`);
      await admin.end();
    }
  }, 180000);
});
