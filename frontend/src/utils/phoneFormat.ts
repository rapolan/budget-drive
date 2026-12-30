/**
 * Phone Formatting Utilities
 */

/**
 * Format a phone number as (XXX) XXX-XXXX progressively while typing.
 * Strips non-digit characters. 11 digits that start with 1 are a US number
 * with its country code, and show without the 1. Any other number of more than
 * 10 digits isn't one of ours: every digit shows, ungrouped, so nobody saves or
 * reads a number with its end cut off.
 * @param value - Raw input value (may include partial formatting already)
 * @returns Formatted phone string, or '' if no digits present
 */
export function formatPhoneNumber(value: string): string {
  const all = value.replace(/\D/g, '');
  const number = all.length === 11 && all.startsWith('1') ? all.slice(1) : all;

  if (number.length > 10) return value.trim().startsWith('+') ? `+${number}` : number;
  if (number.length === 0) return '';
  if (number.length <= 3) return `(${number}`;
  if (number.length <= 6) return `(${number.slice(0, 3)}) ${number.slice(3)}`;
  return `(${number.slice(0, 3)}) ${number.slice(3, 6)}-${number.slice(6)}`;
}
