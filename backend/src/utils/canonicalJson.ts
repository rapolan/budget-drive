/**
 * Canonical JSON and its SHA-256: the same facts always give the same text,
 * whatever the order of the keys. Used by the approval snapshots
 * (docs/ARCHITECTURE.md §73) and the archive seal (§124). Both compare a hash
 * made today with one made long ago, so the text may never change.
 */

import crypto from 'crypto';

/** JSON with object keys sorted at every level - same value, same string. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value === undefined ? null : value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`);
  return `{${entries.join(',')}}`;
}

export function snapshotHash(snapshot: Record<string, unknown>): string {
  return crypto.createHash('sha256').update(stableStringify(snapshot), 'utf8').digest('hex');
}
