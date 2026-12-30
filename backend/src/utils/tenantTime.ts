/**
 * Tenant Timezone Helper Module
 *
 * The single place tenant-timezone date math happens (Constraint C - see
 * docs/ARCHITECTURE.md). No other backend file should reimplement offset/DST
 * logic, and none of this should be ported into the frontend.
 *
 * Why a library instead of hand-rolled offset math: DST transition dates
 * and rules vary by zone and change over time (countries periodically amend
 * their own DST laws). date-fns-tz reads the IANA tzdata bundled with Node's
 * own ICU build, which is the same source of truth browsers and OSes use -
 * hand-rolling this would mean re-deriving and maintaining that data
 * ourselves. date-fns-tz was chosen (over Luxon) because the frontend
 * already depends on date-fns for its own formatting - same underlying
 * library family. Frontend code must never import date-fns-tz or perform
 * timezone conversion itself; it only ever receives already-tenant-correct
 * strings/values.
 *
 * Storage is unchanged (Constraint A): `lessons.date`/`start_time`/
 * `end_time` and every other wall-clock column remain plain
 * `timestamp without time zone`/`date`/`time` values. This module changes
 * INTERPRETATION - which timezone a wall-clock value or a "today" means -
 * never how anything is stored.
 *
 * Pattern used throughout: `toZonedTime(utcInstant, timezone)` produces a
 * `Date` whose UTC-getter fields equal the tenant's wall-clock fields (a
 * "faked UTC" representation). date-fns's plain, timezone-naive functions
 * (`format`, `addDays`, `startOfMonth`, `endOfMonth`, `getDay`) are then
 * safe to apply directly to that representation, because they always read
 * UTC-equivalent getters when fed a Date this way - this holds regardless
 * of the PROCESS's own local timezone (verified against a non-UTC process
 * TZ during development), which matters because tests may run under a
 * different process TZ than production's TZ=UTC (see item 7). Never mix
 * this representation with `formatInTimeZone` (that would double-convert)
 * or with the Date's own local getters (`.getFullYear()` etc. - those read
 * the PROCESS's local time, not the tenant's, and are exactly the pattern
 * this module exists to replace).
 */

import { addDays, differenceInDays, endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import { formatInTimeZone, fromZonedTime, toZonedTime } from 'date-fns-tz';

/**
 * Documented fallback when a tenant has no timezone configured. Matches
 * tenant_settings.timezone's own DB default (001_baseline.sql), so an
 * unset value behaves identically to before this module existed.
 */
export const DEFAULT_TENANT_TIMEZONE = 'America/Los_Angeles';

/**
 * Resolves a tenant's configured timezone, falling back to the documented
 * default when unset. Pure/synchronous - callers that need the tenant's
 * timezone from the database call tenantService.getTenantSettings
 * themselves and pass the result in here; this module never touches the DB.
 */
export function resolveTenantTimezone(timezone: string | null | undefined): string {
  return timezone && timezone.trim() ? timezone : DEFAULT_TENANT_TIMEZONE;
}

/**
 * Today's date as YYYY-MM-DD in the given timezone. Never
 * toISOString().split('T')[0] - that reads the UTC calendar date, which
 * differs from the tenant's calendar date for roughly half of every day.
 */
export function tenantToday(timezone: string, reference: Date = new Date()): string {
  return format(toZonedTime(reference, timezone), 'yyyy-MM-dd');
}

/**
 * Tomorrow's date as YYYY-MM-DD in the given timezone.
 */
export function tenantTomorrow(timezone: string, reference: Date = new Date()): string {
  const zoned = toZonedTime(reference, timezone);
  return format(addDays(zoned, 1), 'yyyy-MM-dd');
}

/**
 * Adds `days` (may be negative) to `dateStr` (YYYY-MM-DD, interpreted in
 * the tenant's timezone) and returns the result, also as YYYY-MM-DD.
 */
export function addTenantDays(dateStr: string, days: number, timezone: string): string {
  const zonedInstant = fromZonedTime(`${dateStr} 00:00:00`, timezone);
  const zoned = toZonedTime(zonedInstant, timezone);
  return format(addDays(zoned, days), 'yyyy-MM-dd');
}

/**
 * Formats a Date (a real UTC instant) as a string in the given timezone.
 * General-purpose - used for YYYY-MM-DD extraction, HH:mm:ss extraction,
 * and human-readable formats (e.g. lesson invite dates). format string
 * follows date-fns's token syntax.
 */
export function formatInTenantZone(
  date: Date,
  timezone: string,
  formatStr: string = 'yyyy-MM-dd'
): string {
  return formatInTimeZone(date, timezone, formatStr);
}

/**
 * The inverse of formatInTenantZone: given a YYYY-MM-DD date and an
 * HH:MM or HH:MM:SS time meant as wall-clock in the tenant's timezone,
 * returns the correct UTC Date instant. This is the primitive that fixes
 * slot serialization and lesson storage - it replaces constructing a Date
 * with setHours() (which sets the PROCESS's local time) or parsing a
 * naive `${date}T${time}` string (same problem, implicitly).
 */
export function zonedWallClockToUtc(dateStr: string, timeStr: string, timezone: string): Date {
  const normalizedTime = timeStr.length === 5 ? `${timeStr}:00` : timeStr;
  return fromZonedTime(`${dateStr} ${normalizedTime}`, timezone);
}

/**
 * Long, human-readable form of a school-local YYYY-MM-DD date (e.g.
 * "Tuesday, December 10, 2025") for emails and invites. `dateStr` is already
 * the school's calendar date (lessons.date is tenant wall-clock, read as
 * `date::text`), so this only renders it - never `new Date(dateStr)`, which
 * parses a date-only string as UTC midnight and, printed in the server's
 * local zone, can land on the previous day. Anchoring at noon keeps the
 * rendered day stable across a DST shift.
 */
export function formatTenantDateLong(dateStr: string, timezone: string): string {
  const instant = zonedWallClockToUtc(dateStr, '12:00', timezone);
  return formatInTenantZone(instant, timezone, 'EEEE, MMMM d, yyyy');
}

/**
 * 12-hour clock text (e.g. "2:00 PM") for a school-local wall-clock time
 * given as HH:MM or HH:MM:SS (what a Postgres `time` column returns). Pure
 * string work - a wall-clock time carries no timezone to convert. A value
 * that is not HH:MM[:SS] is returned unchanged rather than printed as NaN.
 */
export function formatWallClockTime12h(timeStr: string): string {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(timeStr.trim());
  if (!match) return timeStr;
  const hours = Number(match[1]);
  const period = hours >= 12 ? 'PM' : 'AM';
  return `${hours % 12 || 12}:${match[2]} ${period}`;
}

/**
 * The real UTC instant `hoursBefore` hours before a school-local wall-clock
 * date+time (e.g. when a "24 hours before" reminder is due). Resolves the
 * wall-clock to an instant in the tenant's zone first, then subtracts real
 * elapsed time - so across a DST shift "24 hours before" is 24 elapsed hours
 * (the local clock reading differs by 23 or 25), never "same clock time
 * yesterday".
 */
export function instantBeforeTenantWallClock(
  dateStr: string,
  timeStr: string,
  timezone: string,
  hoursBefore: number
): Date {
  const start = zonedWallClockToUtc(dateStr, timeStr, timezone);
  return new Date(start.getTime() - hoursBefore * 60 * 60 * 1000);
}

/**
 * Start/end of the reference month (default: tenant "now") as YYYY-MM-DD
 * strings, in the tenant's timezone.
 */
export function tenantMonthBoundaries(
  timezone: string,
  reference: Date = new Date()
): { start: string; end: string } {
  const zoned = toZonedTime(reference, timezone);
  return {
    start: format(startOfMonth(zoned), 'yyyy-MM-dd'),
    end: format(endOfMonth(zoned), 'yyyy-MM-dd'),
  };
}

/**
 * Start/end of the month AFTER the reference month (default: tenant "now")
 * as YYYY-MM-DD strings, in the tenant's timezone. Composed entirely from
 * this module's own exports (never a hand-rolled month-add) so the
 * 31-day-to-30-day and December-to-January cases are handled by the same
 * date-fns machinery tenantMonthBoundaries already relies on: get this
 * month's boundaries, step one day past its end (guaranteed to land in
 * next month regardless of this month's length), then ask
 * tenantMonthBoundaries for THAT month's boundaries.
 */
export function tenantNextMonthBoundaries(
  timezone: string,
  reference: Date = new Date()
): { start: string; end: string } {
  const thisMonth = tenantMonthBoundaries(timezone, reference);
  const firstDayNextMonth = addTenantDays(thisMonth.end, 1, timezone);
  const referenceNextMonth = zonedWallClockToUtc(firstDayNextMonth, '00:00', timezone);
  return tenantMonthBoundaries(timezone, referenceNextMonth);
}

/**
 * This month so far and last month up to the same day, for "+5 on last month"
 * (docs/ARCHITECTURE.md §132), as YYYY-MM-DD strings, both ends included. A
 * day last month doesn't have is its last day: on March 31, February 1 to 28.
 */
export function tenantMonthSoFar(
  timezone: string,
  reference: Date = new Date()
): { thisMonth: { start: string; end: string }; lastMonth: { start: string; end: string } } {
  const today = tenantToday(timezone, reference);
  const { start } = tenantMonthBoundaries(timezone, reference);
  const lastDay = addTenantDays(start, -1, timezone);
  const sameDay = `${lastDay.slice(0, 7)}${today.slice(7)}`;
  return {
    thisMonth: { start, end: today },
    lastMonth: { start: `${lastDay.slice(0, 7)}-01`, end: sameDay < lastDay ? sameDay : lastDay },
  };
}

/**
 * Start/end of the reference week (default: tenant "now") as YYYY-MM-DD
 * strings, in the tenant's timezone. Sunday-start is a convention, not a
 * law - this may need to become a tenant setting later (mirroring
 * cancellation_fee_window_hours etc.); keeping it isolated to this one
 * function is what makes that a one-function edit rather than an
 * archaeology project across two codebases. Previously inlined once,
 * identically, inside tenantService.getTenantNow - extracted here so a
 * second caller (payment period summaries) doesn't have to re-derive the
 * same two lines a second time.
 */
export function tenantWeekBoundaries(
  timezone: string,
  reference: Date = new Date()
): { start: string; end: string } {
  const today = tenantToday(timezone, reference);
  const start = addTenantDays(today, -tenantDayOfWeek(today, timezone), timezone);
  return { start, end: addTenantDays(start, 6, timezone) };
}

/**
 * Day of week (0 = Sunday, 6 = Saturday) for a YYYY-MM-DD date string,
 * interpreted in the tenant's timezone. Formatted in that zone ('i' is
 * 1 = Monday to 7 = Sunday), never read off a Date's getters: that gave the
 * day before on every server east of UTC. Noon, because in some zones
 * midnight is skipped by a clock change.
 */
export function tenantDayOfWeek(dateStr: string, timezone: string): number {
  const noon = fromZonedTime(`${dateStr} 12:00:00`, timezone);
  return Number(formatInTimeZone(noon, timezone, 'i')) % 7;
}

/**
 * Parses a YYYY-MM-DD date string (as produced by this module) into a
 * plain Date at UTC midnight of that calendar date - for callers (e.g.
 * calculateAge) that need a Date object to compare year/month/day
 * components against, not a real "instant." Never use `new Date(dateStr)`
 * directly for this - depending on the string shape it can be parsed as
 * either UTC or process-local, which is exactly the ambiguity this module
 * exists to remove.
 */
export function parseTenantDateOnly(dateStr: string): Date {
  return parseISO(dateStr);
}

/**
 * Whole days between two YYYY-MM-DD date strings (both already resolved in
 * the tenant's timezone by the caller - this function does no timezone work
 * itself, it's pure calendar-day arithmetic on two already-unambiguous
 * strings, the same category as addTenantDays). Positive when `toDateStr`
 * is after `fromDateStr`, negative when before. Used for "days until
 * expiry" style comparisons (e.g. instructor license expiry) - never
 * subtract two `new Date(...)` instants for this, which reintroduces
 * process-local-time ambiguity for the exact reason this module exists.
 */
export function daysBetweenTenantDates(fromDateStr: string, toDateStr: string): number {
  return differenceInDays(parseTenantDateOnly(toDateStr), parseTenantDateOnly(fromDateStr));
}

/**
 * SQL fragment: resolves a `timestamp without time zone` column/expression
 * (one storing a UTC wall-clock value - see database.ts's pool-level
 * `options: '-c timezone=UTC'`, which makes this the guaranteed convention
 * for every such column going forward, confirmed already true in
 * production) to the tenant's own school-local calendar date, entirely in
 * SQL. `timezoneParamIndex` is the 1-based `$N` placeholder position the
 * caller's own query text will bind the tenant's timezone string to.
 *
 * This is THE shared "school's local date for any timestamp" resolution
 * (payments-dates-and-cards) - every query reading a date/timestamp column
 * for display, grouping, or range-filtering against the school's calendar
 * must use this, never a bare `column::date` (which answers "what date is
 * this UTC instant in UTC," not "what date is this in the tenant's own
 * timezone" - two different, frequently disagreeing answers) and never a
 * JS-side `new Date(row.column)` parse (pg's own JS-side type parser for a
 * `timestamp without time zone` value interprets the stored wall-clock
 * string using the NODE PROCESS's local TZ, not UTC - confirmed by direct
 * probe against a real Postgres instance: a correctly-UTC-stored value,
 * read back the normal way under a hostile `process.env.TZ`, produces a
 * JS `Date` representing the WRONG instant, off by the hostile zone's full
 * UTC offset. There is no JS-side fix for this - the date must be resolved
 * in SQL and read back as text, never parsed into a JS Date at all).
 *
 * Usage: `SELECT ${tenantLocalDateSql('p.created_at')} AS created_date
 * FROM payments p WHERE ... AND timezone = $3`, then read
 * `row.created_date` directly as the already-correct YYYY-MM-DD string -
 * never re-wrap it in `new Date(...)`.
 */
export function tenantLocalDateSql(columnExpr: string, timezoneParamIndex: number): string {
  return `((${columnExpr} AT TIME ZONE 'UTC') AT TIME ZONE $${timezoneParamIndex})::date::text`;
}

/**
 * Same as tenantLocalDateSql, but resolves the full school-local
 * wall-clock timestamp (date AND time) as text, not just the date -
 * for any future caller that needs "what did the clock on the wall read"
 * rather than just "what day was it."
 */
export function tenantLocalTimestampSql(columnExpr: string, timezoneParamIndex: number): string {
  return `((${columnExpr} AT TIME ZONE 'UTC') AT TIME ZONE $${timezoneParamIndex})::text`;
}

/**
 * SQL fragment for WRITING a real instant into a `timestamp without time
 * zone` column that stores UTC wall-clock. Bind `instant.toISOString()` (a
 * `Z`-suffixed string) at `$paramIndex`, never the `Date` itself: pg
 * serializes a bound `Date` as the NODE PROCESS's local wall-clock, and
 * Postgres silently drops the offset when casting to `timestamp without
 * time zone`, so the stored value is off by the process's UTC offset
 * whenever the process is not running in UTC (confirmed by probe: a
 * 16:00Z instant stored as 12:00 under TZ=America/New_York). Parsing the
 * ISO string as `timestamptz` and converting `AT TIME ZONE 'UTC'` is
 * independent of the process's zone.
 */
export function utcTimestampParamSql(paramIndex: number): string {
  return `($${paramIndex}::timestamptz AT TIME ZONE 'UTC')`;
}

/**
 * SQL for the real instant a school-local wall-clock date + time happens
 * (a timestamptz), e.g. a lesson's start: `(date + time) AT TIME ZONE tz`
 * reads the wall-clock in the SCHOOL's timezone, never the server's or the
 * Postgres session's. Compare it with NOW() to ask "has this started yet?"
 * - Close out uses it to split past lessons (kept) from future ones
 * (cancelled), and the notification processor's stale check uses the same
 * expression.
 */
export function tenantWallClockInstantSql(dateExpr: string, timeExpr: string, timezoneParamIndex: number): string {
  return `((${dateExpr} + ${timeExpr}) AT TIME ZONE $${timezoneParamIndex})`;
}
