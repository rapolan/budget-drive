import { describe, it, expect } from 'vitest';
import { formatPhoneNumber } from './phoneFormat';
import { digits } from './people';

/** A field that shows what formatPhoneNumber makes of it after every key. */
const typed = (keys: string, start = ''): string => [...keys].reduce((shown, key) => formatPhoneNumber(shown + key), start);
const onlyDigits = (text: string) => text.replace(/\D/g, '');

describe('formatPhoneNumber', () => {
  it.each(['1 619 555 0100', '16195550100', '+1 (619) 555-0100', '1-619-555-0100', '+1.619.555.0100'])('%s shows without the 1', (number) => {
    expect(formatPhoneNumber(number)).toBe('(619) 555-0100');
    expect(typed(number)).toBe('(619) 555-0100');
  });

  it.each([
    ['', ''], ['-', ''], ['6', '(6'], ['619', '(619'], ['6195', '(619) 5'], ['619555', '(619) 555'], ['6195550', '(619) 555-0'],
    ['619 555 0100', '(619) 555-0100'], ['1', '(1'], ['1619', '(161) 9'],
  ])('as before: "%s" shows as "%s"', (number, shown) => {
    expect(formatPhoneNumber(number)).toBe(shown);
  });

  it.each([
    ['one digit too many', '619 555 01005', '61955501005'],
    ['another country', '+44 20 7946 0958', '+442079460958'],
    ['12 digits that start with a 1', '1 619 555 0100 5', '161955501005'],
    ['an extension', '(619) 555-0100 x12', '619555010012'],
  ])('%s: every digit is there', (_what, number, shown) => {
    expect(formatPhoneNumber(number)).toBe(shown);
    expect(onlyDigits(shown)).toBe(onlyDigits(number));
    // Saved as it shows, Call dials the same digits.
    expect(digits(shown)).toBe(digits(number));
  });

  it('a digit too many shows while typing, and one step back is the number again', () => {
    const full = typed('6195550100');
    expect(full).toBe('(619) 555-0100');
    const more = typed('5', full);
    expect(more).toBe('61955501005');
    expect(formatPhoneNumber(more.slice(0, -1))).toBe(full);
  });

  it('formatting twice is the same as once', () => {
    for (const number of ['1 619 555 0100', '619 555 0100', '+44 20 7946 0958', '619 555 01005', '61']) {
      expect(formatPhoneNumber(formatPhoneNumber(number))).toBe(formatPhoneNumber(number));
    }
  });
});
