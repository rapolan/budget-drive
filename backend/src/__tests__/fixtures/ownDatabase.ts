import { execFile } from 'child_process';
import { randomBytes } from 'crypto';
import path from 'path';
import { promisify } from 'util';
import { Client } from 'pg';
import { parseDbUrl } from './bookingSchool';

const RUNNER = path.resolve(__dirname, '../../../database/run-all-migrations.js');

export interface OwnDatabase {
  url: string;
  /** Close every connection first, the app's own pool too: otherwise this fails. */
  drop(): Promise<void>;
}

/**
 * An empty database with every migration applied, for one test file only.
 *
 * All real-database files run at the same time on the database of
 * TEST_DATABASE_URL. A file that locks a whole table there (ALTER TABLE,
 * CREATE TRIGGER, TRUNCATE ...), or runs a migration's statement over every
 * school's rows, makes the others wait or ends in a deadlock. Such a file uses
 * this instead (docs/TESTING.md section 1.10). testTableLocks.test.ts checks it.
 */
export async function ownDatabase(): Promise<OwnDatabase> {
  const shared = process.env.TEST_DATABASE_URL!;
  const name = `bdp_own_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const at = (database: string) => Object.assign(new URL(shared), { pathname: `/${database}` }).toString();
  const asAdmin = async (sql: string) => {
    const admin = new Client({ connectionString: at('postgres') });
    await admin.connect();
    try { await admin.query(sql); } finally { await admin.end(); }
  };
  const drop = () => asAdmin(`DROP DATABASE ${name}`);

  await asAdmin(`CREATE DATABASE ${name}`);
  try {
    await promisify(execFile)(process.execPath, [RUNNER], { env: { ...process.env, ...parseDbUrl(at(name)) } });
  } catch (error) {
    await drop();
    throw error;
  }
  return { url: at(name), drop };
}
