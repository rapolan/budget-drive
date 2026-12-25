import type { StudentChanges } from '@/types';
import { fullNameOf } from '@/utils/studentRules';
import type { Values } from './useEditForm';

const NAMES = ['firstName', 'middleName', 'lastName'];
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
