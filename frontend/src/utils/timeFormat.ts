/**
 * Time formatting utilities
 * Converts between 24-hour and 12-hour formats
 */

/**
 * Format time from HH:MM (24-hour) to 12-hour format with AM/PM
 * @param time24 - Time in HH:MM format (e.g., "14:30")
 * @returns Formatted time (e.g., "2:30 PM")
 */
export const format12Hour = (time24: string): string => {
  const [hoursStr, minutesStr] = time24.split(':');
  const hours = parseInt(hoursStr, 10);
  const minutes = minutesStr || '00';

  const ampm = hours >= 12 ? 'PM' : 'AM';
  const displayHour = hours % 12 || 12;

  return `${displayHour}:${minutes} ${ampm}`;
};

/**
 * Parse a YYYY-MM-DD date string in local timezone (not UTC). Also accepts
 * a full ISO datetime string (e.g. "2026-08-17T00:00:00.000Z") by taking
 * only its date portion - Postgres `date` columns come back through pg as
 * JS Date objects, which Express's res.json() then serializes via
 * Date.prototype.toJSON() (toISOString()), not as the plain YYYY-MM-DD
 * this function was originally written for. Splitting an unstripped ISO
 * string on '-' previously produced a NaN day component (the time-and-zone
 * suffix riding along on the last segment) and silently returned an
 * Invalid Date - this is what broke LessonHistoryTimeline's date display.
 * @param dateStr - Date in YYYY-MM-DD format, or a full ISO datetime string
 * @returns Date object in local timezone
 */
export const parseLocalDate = (dateStr: string): Date => {
  const datePart = dateStr.split('T')[0];
  const [year, month, day] = datePart.split('-').map(Number);
  return new Date(year, month - 1, day);
};

/**
 * Format a Date object as YYYY-MM-DD using its LOCAL calendar date, not UTC.
 * date.toISOString().split('T')[0] converts to UTC first, which rolls the
 * date back a day for any local time before midnight UTC (e.g. any evening
 * hour in US timezones) - this reads the local year/month/day fields
 * directly instead.
 * @param date - Date object
 * @returns Date string in YYYY-MM-DD format, in the date's local timezone
 */
export const formatLocalDate = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * A calendar day WITH its year (e.g. "Mar 14, 2009") - for dates where the
 * year matters: a date of birth, the day a certificate batch was received.
 * Takes a YYYY-MM-DD string already resolved by the backend; no time zone
 * conversion happens here.
 */
export const formatCalendarDate = (dateStr: string): string =>
  parseLocalDate(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Format date to short format (e.g., "Mon, Jan 15")
 * @param date - Date object or YYYY-MM-DD string
 * @returns Formatted date string
 */
export const formatShortDate = (date: Date | string): string => {
  // If string, parse as local date (not UTC)
  const d = typeof date === 'string' ? parseLocalDate(date) : date;
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
};

/**
 * Format a tenant-resolved YYYY-MM-DD date string as a full long-form label
 * (e.g. "Monday, January 15, 2026") - for page headers that used to render
 * `new Date()` directly. Always pass a value already resolved by the
 * backend (e.g. TenantNow.today), never derive the date from the browser's
 * own clock.
 * @param dateStr - YYYY-MM-DD string
 * @returns Formatted date string
 */
export const formatTenantDateLabel = (dateStr: string): string => {
  return parseLocalDate(dateStr).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
};

/**
 * Add N calendar days to a YYYY-MM-DD date string, returning a YYYY-MM-DD
 * string. Pure calendar-day arithmetic on an already-resolved local date -
 * not tenant-timezone interpretation of an instant, so this is safe to use
 * client-side even where tenant-timezone date math itself must stay
 * backend-only (see backend/src/utils/tenantTime.ts).
 * @param dateStr - Date in YYYY-MM-DD format
 * @param days - Number of days to add (may be negative)
 * @returns Date string in YYYY-MM-DD format
 */
export const addCalendarDays = (dateStr: string, days: number): string => {
  const date = parseLocalDate(dateStr);
  date.setDate(date.getDate() + days);
  return formatLocalDate(date);
};

/**
 * The calendar day (YYYY-MM-DD) of a DATE-column value as the API sends it.
 * A DATE column (lessons.date, students.date_of_birth, permit expiration,
 * enrollment_date ...) arrives as "2026-08-25T00:00:00.000Z" - the day at UTC
 * midnight (the server runs TZ=UTC, ARCHITECTURE section 7). Never pass that
 * to `new Date()`: midnight UTC is the previous evening west of UTC, so every
 * US browser would read the day before. Keep only the day part instead.
 * Also accepts a plain "YYYY-MM-DD" and a Date instance (which test fixtures
 * may construct; read as its UTC calendar day, matching the API's shape).
 * (fix/date-decisions, section 61)
 * @param value - DATE-column value: ISO string, YYYY-MM-DD string, or Date
 * @returns Date string in YYYY-MM-DD format
 */
export const toDateOnlyString = (value: Date | string): string =>
  typeof value === 'string' ? value.split('T')[0] : value.toISOString().slice(0, 10);

/**
 * Same fallback as the backend's DEFAULT_TENANT_TIMEZONE -
 * only for the brief moment before TenantContext has loaded tenantNow.
 */
export const DEFAULT_TENANT_TIMEZONE = 'America/Los_Angeles';

/**
 * The school's calendar date (e.g. "12/1/2026") for a real INSTANT - a
 * timestamp such as a payment's createdAt - never a DATE-column value (use
 * toDateOnlyString + parseLocalDate for those).
 *
 * Same approach as AuditColumn's tenant-zone formatting:
 * Intl.DateTimeFormat converts an already-correct UTC instant into the
 * school's own IANA zone (tenantNow.timezone). Not browser-local derivation,
 * and not date-fns-tz. Reading the instant's UTC day instead (the old
 * `toISOString()` approach) shows the NEXT day for anything recorded in a
 * US evening (fix/date-display, ARCHITECTURE section 62).
 * @param instant - A real instant: ISO timestamp string or Date
 * @param timezone - The school's IANA zone (tenantNow.timezone)
 * @returns The school-local date, en-US numeric (M/D/YYYY)
 */
export const formatInstantDateInTenantZone = (instant: Date | string, timezone: string): string =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).format(typeof instant === 'string' ? new Date(instant) : instant);

/** The same day as YYYY-MM-DD, to compare and to group by. */
export const schoolDayOf = (instant: Date | string, timezone: string): string => {
  const [month, date, year] = formatInstantDateInTenantZone(instant, timezone).split('/');
  return `${year}-${month.padStart(2, '0')}-${date.padStart(2, '0')}`;
};

/**
 * A real INSTANT with its time, in the school's zone: "Jan 5, 2027, 12:00 PM".
 * The same rules as formatInstantDateInTenantZone above.
 */
export const formatInstantInTenantZone = (instant: Date | string, timezone: string): string =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(typeof instant === 'string' ? new Date(instant) : instant);

/**
 * Number of calendar days between two YYYY-MM-DD date strings (end - start).
 * @param startDateStr - Date in YYYY-MM-DD format
 * @param endDateStr - Date in YYYY-MM-DD format
 * @returns Whole number of days between the two dates
 */
export const daysBetween = (startDateStr: string, endDateStr: string): number => {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const start = parseLocalDate(startDateStr);
  const end = parseLocalDate(endDateStr);
  return Math.round((end.getTime() - start.getTime()) / MS_PER_DAY);
};

/**
 * Start/end (both YYYY-MM-DD, inclusive) of the calendar month that is
 * `monthOffset` months away from `dateStr` (0 = the month dateStr falls in,
 * -1 = the previous month, -12 = the same month one year earlier, etc).
 * Pure calendar-month arithmetic on an already-resolved date string - same
 * "safe client-side" reasoning as addCalendarDays above. Always call this
 * with a tenant-resolved string (e.g. tenantNow.today), never a
 * browser-derived one, so the boundary itself stays tenant-correct.
 * @param dateStr - Date in YYYY-MM-DD format
 * @param monthOffset - Number of months to shift (may be negative)
 * @returns { start, end } as YYYY-MM-DD strings
 */
export const getMonthBoundaries = (dateStr: string, monthOffset: number): { start: string; end: string } => {
  const [year, month] = dateStr.split('T')[0].split('-').map(Number);
  const start = new Date(year, month - 1 + monthOffset, 1);
  const end = new Date(year, month + monthOffset, 0);
  return { start: formatLocalDate(start), end: formatLocalDate(end) };
};
