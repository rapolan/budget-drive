import { withTransaction } from './bookingLocks';
import type { Queryable } from './balanceService';

export type AfterCommit = (work: () => Promise<void>) => void;

/** An open transaction, for a function that takes part in its caller's. */
export interface OpenTransaction {
  db: Queryable;
  /** Takes what may only happen once everything is saved, such as the ledger's work. */
  afterCommit: AfterCommit;
}

/** withTransaction, and then the work that was handed to `afterCommit`. After a rollback that work is dropped. */
export async function withTransactionAndAfter<T>(work: (tx: OpenTransaction) => Promise<T>): Promise<T> {
  const later: Array<() => Promise<void>> = [];
  const result = await withTransaction((db) => work({ db, afterCommit: (one) => later.push(one) }));
  for (const one of later) await one();
  return result;
}
