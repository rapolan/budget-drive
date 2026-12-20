/**
 * Hours for display - the one shared formatter (fix/phase1-polish,
 * docs/ARCHITECTURE.md section 91): "6", "6.5", "6.25", never "6.00".
 *
 * Postgres numeric columns arrive as strings ("6.00"), so the value is
 * coerced with Number() first (CLAUDE.md numeric rule), rounded to two
 * decimals, and printed without trailing zeros. Anything that is not a
 * number (null, undefined, '', 'abc') shows `fallback`.
 */
export const formatHours = (value: unknown, fallback = '0'): string => {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
};
