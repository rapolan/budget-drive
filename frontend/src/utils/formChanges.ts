import { digits } from './people';

export type Values = Record<string, string | boolean>;

/** Typing a phone number again the way the app writes it, or a space at the end, is no change. */
export const same = (key: string, a: string | boolean, b: string | boolean): boolean => {
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  if (/phone/i.test(key) && a.trim() && b.trim()) return digits(a) === digits(b);
  return a.trim() === b.trim();
};

/** For a form that keeps numbers as numbers: an emptied number box is the same as 0. */
const written = (value: unknown, openedWith: unknown): string | boolean => {
  if (typeof value === 'boolean') return value;
  if (typeof openedWith === 'number') return String(Number(value) || 0);
  return String(value ?? '');
};

/** Whether a form says anything else than what it opened with (docs/ARCHITECTURE.md §116). */
export const isChanged = <T extends object>(now: T, openedWith: T): boolean =>
  (Object.keys(now) as (keyof T & string)[]).some((key) => !same(key, written(now[key], openedWith[key]), written(openedWith[key], openedWith[key])));
