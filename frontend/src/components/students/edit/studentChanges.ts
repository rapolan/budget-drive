import type { StudentChanges } from '@/types';
import { fullNameOf } from '@/utils/studentRules';
import type { Values } from '@/utils/formChanges';

const NAMES = ['firstName', 'middleName', 'lastName'];
const PICKUP = ['pickupAddressLine1', 'pickupAddressLine2', 'pickupCity', 'pickupState', 'pickupZipCode'];

/** The pickup address isn't in view, or in use, without its box ticked. */
export const pickupUnused = (key: string, values: Values) => !values.pickupAddressDifferentFromHome && PICKUP.includes(key);

/** An old record can hold the address in one line too, which would come back in place of an emptied street. */
export const withOldAddress = (values: Values, changed: string[], old?: string | null): [Values, string[]] =>
  changed.includes('addressLine1') && !String(values.addressLine1).trim() && old ? [{ ...values, address: '' }, [...changed, 'address']] : [values, changed];

/** What was typed, as it is saved: emptied is null, never ''. (Two students with '' as their email would be "the same" for the server.) */
export const saved = (value: string | boolean) => (typeof value === 'string' ? value.trim() || null : value);

/** Only what changed. The name is one thing: its parts and the full name go together. */
export function changesOf(values: Values, changed: string[]): StudentChanges {
  const renamed = changed.some((key) => NAMES.includes(key));
  const keys = renamed ? [...new Set([...NAMES, ...changed])] : changed;
  const changes = Object.fromEntries(keys.map((key) => [key, saved(values[key])]));
  if (renamed) changes.fullName = fullNameOf(...(NAMES.map((key) => changes[key] as string | null) as [string, string, string]));
  if ('hoursRequired' in changes) return { ...changes, hoursRequired: Number(changes.hoursRequired) };
  return changes;
}
