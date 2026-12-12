import { describe, it, expect } from 'vitest';
import {
  parseSerial,
  parseSerialRange,
  formatSerial,
  rangesOverlap,
  MAX_BATCH_SIZE,
  HELD_TOO_LONG_DAYS,
  isHeldTooLong,
} from '../utils/certificateSerial';

/**
 * Certificate stock serials (feat/certificate-inventory, ARCHITECTURE §74):
 * a DMV serial is a letter prefix + a zero-padded number, and a shipment is
 * one continuous range. The prefix and the digit count are kept exactly.
 */
describe('parseSerial', () => {
  it('splits the letter prefix from the number and keeps the digit count (leading zeros included)', () => {
    expect(parseSerial('CS7210001')).toEqual({ serial: 'CS7210001', prefix: 'CS', number: 7210001, digitCount: 7 });
    expect(parseSerial('CS0000042')).toEqual({ serial: 'CS0000042', prefix: 'CS', number: 42, digitCount: 7 });
    expect(parseSerial('A001')).toEqual({ serial: 'A001', prefix: 'A', number: 1, digitCount: 3 });
  });

  it('trims spaces and upper-cases the prefix (a typed "cs" is the same form)', () => {
    expect(parseSerial('  cs7210001 ')).toEqual({ serial: 'CS7210001', prefix: 'CS', number: 7210001, digitCount: 7 });
  });

  it('refuses anything that is not letters then digits', () => {
    for (const bad of ['', '   ', '7210001', 'CS', 'CS-7210001', 'CS 7210001', 'C5S7210001', 'CS7210001A', 'CS72.1']) {
      expect(() => parseSerial(bad), JSON.stringify(bad)).toThrow(/serial/i);
    }
  });

  it('refuses a number too long to count safely', () => {
    expect(() => parseSerial('CS1234567890123456')).toThrow(/serial/i);
  });
});

describe('formatSerial', () => {
  it('pads back to the same digit count', () => {
    expect(formatSerial('CS', 42, 7)).toBe('CS0000042');
    expect(formatSerial('CS', 7210050, 7)).toBe('CS7210050');
  });
});

describe('parseSerialRange', () => {
  it('counts a continuous range, both ends included', () => {
    const r = parseSerialRange('CS7210001', 'CS7210050');
    expect(r).toMatchObject({ prefix: 'CS', digitCount: 7, firstNumber: 7210001, lastNumber: 7210050, quantity: 50 });
    expect(r.firstSerial).toBe('CS7210001');
    expect(r.lastSerial).toBe('CS7210050');
  });

  it('a single form is a range of one', () => {
    expect(parseSerialRange('CS0000001', 'CS0000001').quantity).toBe(1);
  });

  it('keeps leading zeros across the whole range', () => {
    const r = parseSerialRange('CS0000098', 'CS0000102');
    expect(r.quantity).toBe(5);
    expect(r.serials()).toEqual(['CS0000098', 'CS0000099', 'CS0000100', 'CS0000101', 'CS0000102']);
  });

  it('refuses ends with a different prefix', () => {
    expect(() => parseSerialRange('CS7210001', 'CT7210050')).toThrow(/same letters/i);
  });

  it('refuses ends with a different digit count', () => {
    expect(() => parseSerialRange('CS7210001', 'CS07210050')).toThrow(/same number of digits/i);
  });

  it('refuses a last serial that comes before the first', () => {
    expect(() => parseSerialRange('CS7210050', 'CS7210001')).toThrow(/before the first/i);
  });

  it(`caps one batch at ${MAX_BATCH_SIZE} forms`, () => {
    expect(MAX_BATCH_SIZE).toBe(500);
    expect(parseSerialRange('CS0000001', 'CS0000500').quantity).toBe(500);
    expect(() => parseSerialRange('CS0000001', 'CS0000501')).toThrow(/500/);
  });
});

describe('rangesOverlap', () => {
  const a = parseSerialRange('CS7210001', 'CS7210050');

  it('overlapping, touching-inside and identical ranges with the same prefix overlap', () => {
    expect(rangesOverlap(a, parseSerialRange('CS7210050', 'CS7210060'))).toBe(true);
    expect(rangesOverlap(a, parseSerialRange('CS7210010', 'CS7210020'))).toBe(true);
    expect(rangesOverlap(a, parseSerialRange('CS7210001', 'CS7210050'))).toBe(true);
    // A wide range (past the batch cap) still overlaps at its last serial.
    expect(rangesOverlap(a, parseSerialRange('CS7200000', 'CS7210001', 20_000))).toBe(true);
  });

  it('the next range along does not overlap', () => {
    expect(rangesOverlap(a, parseSerialRange('CS7210051', 'CS7210100'))).toBe(false);
  });

  it('another prefix never overlaps', () => {
    expect(rangesOverlap(a, parseSerialRange('CT7210001', 'CT7210050'))).toBe(false);
  });

  it('the same numbers written with a different digit count DO overlap (safer: the same form entered twice)', () => {
    expect(rangesOverlap(a, parseSerialRange('CS07210040', 'CS07210060'))).toBe(true);
  });
});

describe(`held too long: over ${HELD_TOO_LONG_DAYS} days`, () => {
  it('44 and 45 days are not flagged; 46 is', () => {
    expect(HELD_TOO_LONG_DAYS).toBe(45);
    expect(isHeldTooLong(44)).toBe(false);
    expect(isHeldTooLong(45)).toBe(false);
    expect(isHeldTooLong(46)).toBe(true);
  });
});
