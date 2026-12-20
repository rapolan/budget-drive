import { describe, it, expect } from 'vitest';
import { formatHours } from './formatHours';

// One shared formatter for hours everywhere they are shown
// (fix/phase1-polish, docs/ARCHITECTURE.md section 91): "6", "6.5", "6.25",
// never "6.00". Postgres numeric columns arrive as strings ("6.00"), so the
// value is coerced first (CLAUDE.md numeric rule).
describe('formatHours', () => {
  it.each([
    [6, '6'],
    ['6.00', '6'],
    ['6.50', '6.5'],
    [6.5, '6.5'],
    ['6.25', '6.25'],
    [1.3333333, '1.33'],
    [0, '0'],
    ['0.00', '0'],
    [30, '30'],
    ['30.00', '30'],
    [1.995, '2'],
    [-1.5, '-1.5'],
  ])('%j -> %j', (value, expected) => {
    expect(formatHours(value)).toBe(expected);
  });

  it.each([[null], [undefined], [''], ['abc'], [NaN]])('%j (not a number) -> the fallback', (value) => {
    expect(formatHours(value)).toBe('0');
    expect(formatHours(value, '—')).toBe('—');
  });
});
