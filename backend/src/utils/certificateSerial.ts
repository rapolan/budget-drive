/**
 * DMV certificate serials (feat/certificate-inventory, docs/ARCHITECTURE.md
 * §74).
 *
 * The DMV ships certificate forms (DL 400B / 400C / 400D) in one continuous
 * serial range per shipment, e.g. CS7210001 to CS7210050. A serial is a
 * letter prefix plus a zero-padded number. The prefix and the digit count
 * are kept exactly (CS0000042 stays CS0000042, never CS42); typed lower-case
 * letters and surrounding spaces are normalised away, since they are the
 * same printed form.
 *
 * Pure functions only - no database, no clock.
 */

import { AppError } from '../middleware/errorHandler';

/** The most forms one batch may hold (a typo guard; DMV ships far fewer). */
export const MAX_BATCH_SIZE = 500;

/** A form held by an instructor for MORE than this many school days is flagged. */
export const HELD_TOO_LONG_DAYS = 45;

/** Longest number part counted exactly with a JS number (2^53 has 16 digits). */
const MAX_DIGITS = 15;

export const STOCK_FORM_TYPES = ['DL_400B', 'DL_400C', 'DL_400D'] as const;
export type StockFormType = (typeof STOCK_FORM_TYPES)[number];

/** Only behind-the-wheel forms ever leave the office with an instructor. */
export const HAND_OUT_FORM_TYPE: StockFormType = 'DL_400D';

export function isStockFormType(value: unknown): value is StockFormType {
  return typeof value === 'string' && (STOCK_FORM_TYPES as readonly string[]).includes(value);
}

/** "DL_400D" -> "DL 400D", for messages. */
export function formLabel(formType: string): string {
  return formType.replace('_', ' ');
}

export interface ParsedSerial {
  serial: string;
  prefix: string;
  number: number;
  digitCount: number;
}

/** Normalises a typed serial the way parseSerial does, without validating it. */
export function normalizeSerial(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

export function parseSerial(raw: unknown): ParsedSerial {
  const serial = normalizeSerial(raw);
  const match = /^([A-Z]+)(\d+)$/.exec(serial);
  if (!match) {
    throw new AppError(
      `"${typeof raw === 'string' ? raw.trim() : ''}" is not a certificate serial. Use the letters and number printed on the form, e.g. CS7210001.`,
      400
    );
  }
  const [, prefix, digits] = match;
  if (digits.length > MAX_DIGITS) {
    throw new AppError(`The serial ${serial} has too many digits to be a certificate serial.`, 400);
  }
  return { serial, prefix, number: Number(digits), digitCount: digits.length };
}

export function formatSerial(prefix: string, number: number, digitCount: number): string {
  const digits = String(number);
  if (digits.length > digitCount) {
    throw new AppError(`${prefix}${digits} does not fit in ${digitCount} digits`, 400);
  }
  return `${prefix}${digits.padStart(digitCount, '0')}`;
}

export interface SerialRange {
  prefix: string;
  digitCount: number;
  firstNumber: number;
  lastNumber: number;
  firstSerial: string;
  lastSerial: string;
  quantity: number;
  /** Every serial in the range, in order. */
  serials(): string[];
}

/**
 * A continuous range, both ends included. Both ends must have the same
 * letters and the same number of digits, the last may not come before the
 * first, and one range holds at most MAX_BATCH_SIZE forms.
 */
export function parseSerialRange(first: unknown, last: unknown, maxSize = MAX_BATCH_SIZE): SerialRange {
  const a = parseSerial(first);
  const b = parseSerial(last);
  if (a.prefix !== b.prefix) {
    throw new AppError(`Both serials must start with the same letters (${a.prefix} and ${b.prefix} differ).`, 400);
  }
  if (a.digitCount !== b.digitCount) {
    throw new AppError(
      `Both serials must have the same number of digits (${a.serial} has ${a.digitCount}, ${b.serial} has ${b.digitCount}).`,
      400
    );
  }
  if (b.number < a.number) {
    throw new AppError(`The last serial (${b.serial}) comes before the first (${a.serial}).`, 400);
  }
  const quantity = b.number - a.number + 1;
  if (quantity > maxSize) {
    throw new AppError(
      `That range holds ${quantity} forms. One batch can hold at most ${maxSize} - check the serials, or enter the shipment in parts.`,
      400
    );
  }
  const { prefix, digitCount } = a;
  return {
    prefix,
    digitCount,
    firstNumber: a.number,
    lastNumber: b.number,
    firstSerial: a.serial,
    lastSerial: b.serial,
    quantity,
    serials: () => Array.from({ length: quantity }, (_, i) => formatSerial(prefix, a.number + i, digitCount)),
  };
}

/**
 * Two ranges overlap when they share a prefix and their numbers intersect.
 * The digit count is deliberately ignored: CS7210040 and CS07210040 are the
 * same number, and treating them as the same form is the safer reading.
 */
export function rangesOverlap(
  a: Pick<SerialRange, 'prefix' | 'firstNumber' | 'lastNumber'>,
  b: Pick<SerialRange, 'prefix' | 'firstNumber' | 'lastNumber'>
): boolean {
  return a.prefix === b.prefix && a.firstNumber <= b.lastNumber && b.firstNumber <= a.lastNumber;
}

/** Days are school calendar days, resolved in SQL in the tenant's time zone. */
export function isHeldTooLong(daysHeld: number): boolean {
  return daysHeld > HELD_TOO_LONG_DAYS;
}
