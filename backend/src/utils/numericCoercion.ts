/**
 * Numeric coercion helpers for Postgres `numeric` columns (email-numeric-string-coercion).
 *
 * node-pg returns PostgreSQL `numeric` columns (such as `lessons.cost`,
 * `lessons.duration`, `enrollments.hours_required`, and `EXTRACT(EPOCH ...)/60`)
 * as strings like `"70.00"` or `"120.00"`. Per CLAUDE.md, numeric columns must
 * be coerced to JS numbers at the service boundary before arithmetic,
 * comparison, or formatting (`.toFixed()`).
 *
 * Kept small and pure so both service boundaries (notificationProcessor,
 * lessonInviteService) and defensive template layers (emailTemplates) apply
 * the exact same rules:
 * - `null`, `undefined`, empty/whitespace strings, and non-finite values
 *   resolve to `undefined` (never `NaN`).
 * - `"0.00"` and `0` both resolve to `0` so zero-as-string behaves identically
 *   to zero-as-number.
 */

export function coerceFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * Coerce a lesson duration (in minutes) from a Postgres numeric string or
 * number into a whole number of minutes (e.g. `"120.00"` -> `120`).
 */
export function coerceWholeMinutes(value: unknown): number | undefined {
  const parsed = coerceFiniteNumber(value);
  if (parsed === undefined) return undefined;
  return Math.round(parsed);
}
