/**
 * One booking at a time for the same instructor, student or car on the same
 * day at one school (docs/ARCHITECTURE.md §106). Everything that gives a
 * lesson a time, an instructor, a student or a car runs its conflict check
 * and its save inside withBookingLocks.
 */

import { createHash } from 'crypto';
import { getClient } from '../config/database';
import type { Queryable } from './balanceService';

export interface BookingLockTarget {
  /** The school's calendar day, YYYY-MM-DD. */
  date: string;
  instructorId: string;
  studentId: string;
  /** The car, or every car the server may still choose from. */
  vehicleIds: string[];
}

/**
 * The lock numbers, in the order they are taken. Sorted by the number itself,
 * not by the name: every booking then takes shared locks in the same order,
 * even if two names ever hashed to one number. Those of several lessons (§128)
 * are one sorted list, so two such bookings can't wait for each other.
 */
export function bookingLockKeys(tenantId: string, target: BookingLockTarget | BookingLockTarget[]): bigint[] {
  const names = [target].flat().flatMap(({ date, instructorId, studentId, vehicleIds }) =>
    [`instructor:${instructorId}`, `student:${studentId}`, ...vehicleIds.map((id) => `vehicle:${id}`)].map((name) => `${date}:${name}`)
  );
  const keys = names.map((name) =>
    createHash('sha256').update(`booking:${tenantId}:${name}`.toLowerCase()).digest().readBigInt64BE()
  );
  return [...new Set(keys)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Set on an error that came from COMMIT itself: the connection was lost while
 * the database was saving, so nobody can say whether it was saved (§127).
 */
export const COMMIT_UNKNOWN = 'commitUnknown';

/** Runs `work` in one transaction, on one connection. */
export async function withTransaction<T>(work: (db: Queryable) => Promise<T>): Promise<T> {
  const client = await getClient();
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT').catch((error: Error & { code?: string }) => {
      // An error of the database's own (five characters) says that nothing was
      // saved, except when it was shutting down (57) or lost the connection (08).
      const refused = /^(?!57|08)[0-9A-Z]{5}$/.test(error.code ?? '');
      throw refused ? error : Object.assign(error, { [COMMIT_UNKNOWN]: true });
    });
    return result;
  } catch (error) {
    // If even the rollback fails, the connection is closed, which frees its locks.
    await client.query('ROLLBACK').catch((rollbackError: Error) => { broken = rollbackError; });
    throw error;
  } finally {
    client.release(broken);
  }
}

/**
 * Runs `work` in one transaction that holds the locks. `work` must use only
 * the client it is given: asking the pool for a second connection while
 * holding a lock could leave every connection waiting for another. Nothing
 * outside the database (email, calendar) belongs in it.
 */
export async function withBookingLocks<T>(
  tenantId: string,
  target: BookingLockTarget | BookingLockTarget[],
  work: (db: Queryable) => Promise<T>
): Promise<T> {
  return withTransaction(async (db) => {
    // One statement each: the order must not be the planner's to choose.
    for (const key of bookingLockKeys(tenantId, target)) {
      await db.query('SELECT pg_advisory_xact_lock($1::bigint)', [key.toString()]);
    }
    return work(db);
  });
}
