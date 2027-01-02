/**
 * Calendar Feed Service
 * Generates ICS/iCal feeds for instructors
 * 
 * This provides a universal calendar subscription that works with:
 * - Google Calendar
 * - Apple Calendar
 * - Microsoft Outlook
 * - Any calendar app that supports iCal/ICS
 */

import { query } from '../config/database';
import crypto from 'crypto';
import { getTenantSettings } from './tenantService';
import { eventHasDetails } from '../utils/contactDays';
import { resolveTenantTimezone, tenantToday, zonedWallClockToUtc } from '../utils/tenantTime';
import { computeStudentProgress, calculateAge } from './studentProgressService';
import { loadMinutesElsewhere } from './otherSchoolHoursReads';
import { Lesson, StudentProgress } from '../types';

/**
 * Generate a unique, secure feed token for an instructor
 */
export const generateFeedToken = (): string => {
  return crypto.randomBytes(32).toString('hex');
};

/**
 * Get or create a feed token for an instructor
 */
export const getOrCreateFeedToken = async (
  instructorId: string,
  tenantId: string
): Promise<string> => {
  // Check if token exists
  const existing = await query(
    `SELECT calendar_feed_token FROM instructors 
     WHERE id = $1 AND tenant_id = $2`,
    [instructorId, tenantId]
  );

  if (existing.rows[0]?.calendar_feed_token) {
    return existing.rows[0].calendar_feed_token;
  }

  // Generate new token
  const token = generateFeedToken();
  
  await query(
    `UPDATE instructors 
     SET calendar_feed_token = $1 
     WHERE id = $2 AND tenant_id = $3`,
    [token, instructorId, tenantId]
  );

  return token;
};

/**
 * Get feed token for an instructor (without creating one)
 */
export const getFeedToken = async (
  instructorId: string,
  tenantId: string
): Promise<string | null> => {
  const result = await query(
    `SELECT calendar_feed_token FROM instructors 
     WHERE id = $1 AND tenant_id = $2`,
    [instructorId, tenantId]
  );

  return result.rows[0]?.calendar_feed_token || null;
};

/**
 * Get instructor by feed token (for public feed access). Only an ACTIVE
 * instructor's feed is served: a deactivated, on-leave or terminated
 * instructor's address answers 404, so a subscription they still hold
 * stops receiving students' names, phones and addresses
 * (docs/ARCHITECTURE.md §93).
 */
export const getInstructorByFeedToken = async (
  token: string
): Promise<{ id: string; tenantId: string; fullName: string } | null> => {
  const result = await query(
    `SELECT id, tenant_id, full_name
     FROM instructors
     WHERE calendar_feed_token = $1 AND status = 'active'`,
    [token]
  );

  if (result.rows.length === 0) return null;

  return {
    id: result.rows[0].id,
    tenantId: result.rows[0].tenant_id,
    fullName: result.rows[0].full_name,
  };
};

/**
 * Regenerate feed token (invalidates old subscriptions)
 */
export const regenerateFeedToken = async (
  instructorId: string,
  tenantId: string
): Promise<string> => {
  const token = generateFeedToken();
  
  await query(
    `UPDATE instructors 
     SET calendar_feed_token = $1 
     WHERE id = $2 AND tenant_id = $3`,
    [token, instructorId, tenantId]
  );

  return token;
};

/**
 * Revoke an instructor's feed address (no new one is made): used when the
 * instructor leaves (docs/ARCHITECTURE.md §93). Any calendar still
 * subscribed gets 404 from then on. A new address can be made later from
 * the instructor's profile, as for a first-time setup.
 */
export const revokeFeedToken = async (instructorId: string, tenantId: string): Promise<void> => {
  await query(
    `UPDATE instructors SET calendar_feed_token = NULL
     WHERE id = $1 AND tenant_id = $2`,
    [instructorId, tenantId]
  );
};

/**
 * Escape special characters for ICS format
 */
const escapeICS = (text: string | null | undefined): string => {
  if (!text) return '';
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
};

/**
 * Format date for ICS (YYYYMMDDTHHMMSS)
 */
const formatICSDate = (date: Date): string => {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
};

/**
 * The raw per-lesson row both loaders below produce (generateICSFeed's
 * batch query, getLessonForCalendarEvent's single-lesson query for Google
 * Calendar sync) - snake_case/raw pg types, internal to the calendar-content
 * builder. Only what the event may show, plus what decides it
 * (date_of_birth decides minor/adult and is never printed). Never the
 * student's email, permit number, address beyond the pickup, the office's
 * students.notes, or anything about money (docs/ARCHITECTURE.md §93).
 */
export interface CalendarLessonRow {
  id: string;
  // Always a plain YYYY-MM-DD string (timezone-audit) - both source
  // queries below cast date::text explicitly, so this is never a JS Date
  // pg would otherwise parse at midnight in the NODE PROCESS's own local
  // time (confirmed unsafe under a hostile process TZ by direct probe,
  // payments-dates-and-cards) rather than UTC.
  date: string;
  start_time: string;
  end_time: string;
  lesson_type: string;
  status: string;
  pickup_address: string | null;
  // The office's booking note (lessons.notes), shown as "Notes:".
  notes: string | null;
  duration: number | string;
  lesson_number: number | string | null;
  student_id: string;
  enrollment_id: string;
  student_name: string;
  student_phone: string | null;
  // YYYY-MM-DD (::text). Decides minor/adult only; never printed.
  student_date_of_birth: string | null;
  emergency_contact_phone: string | null;
}

/** A guardian as the event shows them: name and phone only. */
export interface CalendarGuardian {
  name: string;
  phone: string | null;
}

/** The previous completed lesson's after-lesson note (§72), if it has one. */
export interface CalendarPreviousLesson {
  date: string; // YYYY-MM-DD, the school's calendar day
  instructorFirstName: string | null;
  note: string;
}

/**
 * Everything the event shows that isn't on the lesson row itself, loaded in
 * batch by loadCalendarExtras so the ICS feed never runs a query per lesson.
 */
export interface CalendarLessonExtras {
  // This school's guardians of the student, primary first, then oldest link.
  guardians: CalendarGuardian[];
  // From studentProgressService.computeStudentProgress - the single source
  // of truth - over the lesson's enrollment. null when it can't be worked out.
  progress: StudentProgress | null;
  // An extra lesson after finishing (§135).
  isExtra?: boolean;
  previousLesson: CalendarPreviousLesson | null;
}

export type CalendarLessonEvent = CalendarLessonRow & CalendarLessonExtras;

export interface LessonEventContent {
  summary: string;
  description: string;
  location: string;
  startInstant: Date;
  endInstant: Date;
  isCancelled: boolean;
  /** Whether the lesson may still come with the student's contact, the pickup address and the office's note. */
  withDetails: boolean;
}

/** At most this many guardians on an event. */
export const MAX_CALENDAR_GUARDIANS = 2;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 14" from a school calendar day (YYYY-MM-DD). Pure day arithmetic, no instant. */
const shortCalendarDay = (ymd: string): string => {
  const [, month, day] = ymd.split('-').map(Number);
  return MONTHS[month - 1] ? `${MONTHS[month - 1]} ${day}` : ymd;
};

/**
 * Hours for display: "6", "6.5", "4.25", never "6.00". Postgres numeric
 * columns arrive as strings, so the value is coerced first. Same rule as the
 * frontend's utils/formatHours.ts (§91); the two sides can't share a module.
 */
export const formatCalendarHours = (value: unknown): string => {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
};

/**
 * The contact lines: a minor (under 18 by date_of_birth, today in the
 * school's timezone) with guardians linked gets each guardian's name and
 * phone, primary first, at most 2. Anyone else - an adult, a minor with no
 * guardian linked, or a student with no date of birth on file (not known to
 * be a minor) - gets "Emergency contact: <phone>" when one is on file.
 */
function contactLines(lesson: CalendarLessonEvent, timezone: string): string[] {
  const lines: string[] = [];
  if (lesson.student_phone) {
    lines.push(`Student phone: ${lesson.student_phone}`);
  }
  const age = lesson.student_date_of_birth ? calculateAge(lesson.student_date_of_birth, timezone) : null;
  const isMinor = age !== null && age < 18;
  const guardians = isMinor ? lesson.guardians.slice(0, MAX_CALENDAR_GUARDIANS) : [];
  if (guardians.length > 0) {
    for (const g of guardians) {
      lines.push(g.phone ? `Guardian: ${g.name}, ${g.phone}` : `Guardian: ${g.name}`);
    }
  } else if (lesson.emergency_contact_phone) {
    lines.push(`Emergency contact: ${lesson.emergency_contact_phone}`);
  }
  return lines;
}

/**
 * "Lesson 2 · 2 of 6 hours done": the lesson number the office set (the
 * same one the lesson panel shows), then the student's real progress from
 * studentProgressService. Replaces the old "Lesson #N of M" estimate
 * (hours_required / 2). Extra lessons after finishing (§135) have neither.
 */
function progressLine(lesson: CalendarLessonEvent): string | null {
  if (lesson.isExtra) return 'Extra lesson';
  const p = lesson.progress;
  const n = lesson.lesson_number != null && Number(lesson.lesson_number) > 0 ? Number(lesson.lesson_number) : null;
  let done: string | null = null;
  if (p?.track === 'completed') {
    done = 'Program completed';
  } else if (p?.track === 'hours') {
    done = Number(p.hoursRequired) > 0
      ? `${formatCalendarHours(p.hoursCompleted)} of ${formatCalendarHours(p.hoursRequired)} hours done`
      : `${formatCalendarHours(p.hoursCompleted)} hours done`;
  } else if (p?.track === 'lessons') {
    done = `${Number(p.lessonsCompleted)} of ${Number(p.lessonsBooked)} lessons done`;
  }
  if (n !== null && done) return `Lesson ${n} · ${done}`;
  if (done) return done;
  return n !== null ? `Lesson ${n}` : null;
}

/**
 * Builds the title/description/location/instant content for a single
 * lesson's calendar event - shared by the Google Calendar sync write path
 * (googleCalendarSyncService.ts) and this file's ICS feed, so both say the
 * same thing; each caller applies its own escaping on top (ICS text-escaping
 * here, Google API JSON fields there).
 *
 * Pure: everything it prints comes from the row and its extras. It prints
 * only the fields named below - never the date of birth it reads, and never
 * any other column a query might add (docs/ARCHITECTURE.md §93). The
 * student's contact, the pickup address and the office's note are left out of
 * a cancelled lesson, a no-show and a lesson of more than CONTACT_DAYS ago.
 */
export const buildLessonEventContent = (row: CalendarLessonEvent, timezone: string): LessonEventContent => {
  const withDetails = eventHasDetails(row, tenantToday(timezone), timezone);
  const lesson = withDetails
    ? row
    : { ...row, student_phone: null, guardians: [], emergency_contact_phone: null, pickup_address: null, notes: null };
  // lesson.date arrives as a plain YYYY-MM-DD string (timezone-audit) -
  // both source queries cast date::text explicitly. start_time/end_time are
  // tenant wall-clock strings; zonedWallClockToUtc gives the UTC instants.
  const dateStr = lesson.date;
  const startInstant = zonedWallClockToUtc(dateStr, lesson.start_time.slice(0, 5), timezone);
  const endInstant = zonedWallClockToUtc(dateStr, lesson.end_time.slice(0, 5), timezone);

  const descParts: string[] = [...contactLines(lesson, timezone)];

  const progress = progressLine(lesson);
  if (progress) {
    descParts.push('');
    descParts.push(progress);
  }

  descParts.push(`Type: ${lesson.lesson_type.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase())}`);

  const duration = Number(lesson.duration);
  const durationHours = Math.floor(duration / 60);
  const durationMins = duration % 60;
  const durationStr = durationHours > 0
    ? durationMins > 0 ? `${durationHours}h ${durationMins}m` : `${durationHours} hour${durationHours > 1 ? 's' : ''}`
    : `${durationMins} min`;
  descParts.push(`Duration: ${durationStr}`);

  if (lesson.notes || lesson.previousLesson) {
    descParts.push('');
  }
  if (lesson.notes) {
    descParts.push(`Notes: ${lesson.notes}`);
  }
  if (lesson.previousLesson) {
    const { date, instructorFirstName, note } = lesson.previousLesson;
    const who = instructorFirstName ? `${shortCalendarDay(date)}, ${instructorFirstName}` : shortCalendarDay(date);
    descParts.push(`Last lesson (${who}): ${note}`);
  }

  return {
    summary: `🚗 ${lesson.student_name}`,
    description: descParts.join('\n'),
    location: lesson.pickup_address || '',
    startInstant,
    endInstant,
    isCancelled: lesson.status === 'cancelled',
    withDetails,
  };
};

/** The lesson columns both loaders select - one list, so they can't drift apart. */
const CALENDAR_LESSON_COLUMNS = `
      l.id,
      l.date::text AS date,
      l.start_time,
      l.end_time,
      l.lesson_type,
      l.status,
      l.pickup_address,
      l.notes,
      l.duration,
      l.lesson_number,
      e.student_id,
      l.enrollment_id,
      s.full_name AS student_name,
      s.phone AS student_phone,
      s.date_of_birth::text AS student_date_of_birth,
      s.emergency_contact_phone`;

/**
 * Loads the guardians, progress and previous after-lesson note for a set of
 * lesson rows - three queries for the whole set, every one filtered by
 * tenant_id.
 *
 * The previous note follows lessonService.getLastCompletedLessonNoteForStudent's
 * rule exactly (§37, §72): the student's most recent COMPLETED lesson
 * strictly before this one by (date, start_time), any instructor, any of
 * the student's enrollments. Only that one lesson's note is used: if it has
 * no note, there is no line, never an older lesson's note.
 */
export const loadCalendarExtras = async (
  rows: CalendarLessonRow[],
  tenantId: string,
  standardLessonLengthMinutes: number,
  timezone: string
): Promise<CalendarLessonEvent[]> => {
  if (rows.length === 0) return [];

  const studentIds = [...new Set(rows.map(r => r.student_id))];
  const enrollmentIds = [...new Set(rows.map(r => r.enrollment_id))];
  const lessonIds = rows.map(r => r.id);

  const [guardianResult, enrollmentResult, lessonsResult, previousResult, minutesElsewhere] = await Promise.all([
    query(
      `SELECT sg.student_id, g.first_name, g.last_name, g.phone
         FROM student_guardians sg
         JOIN guardians g ON g.id = sg.guardian_id AND g.tenant_id = sg.tenant_id
        WHERE sg.tenant_id = $1 AND sg.student_id = ANY($2::uuid[])
        ORDER BY sg.student_id, sg.is_primary DESC, sg.created_at ASC, sg.id ASC`,
      [tenantId, studentIds]
    ),
    query(
      `SELECT id, is_extra, hours_required, completed, completed_at, completion_reason, track_override
         FROM enrollments
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, enrollmentIds]
    ),
    query(
      `SELECT enrollment_id, status, duration, lesson_type
         FROM lessons
        WHERE tenant_id = $1 AND enrollment_id = ANY($2::uuid[])`,
      [tenantId, enrollmentIds]
    ),
    query(
      `SELECT v.id AS lesson_id, p.date::text AS date, p.instructor_note, pi.full_name AS instructor_name
         FROM lessons v
         JOIN enrollments ve ON ve.id = v.enrollment_id AND ve.tenant_id = v.tenant_id
         CROSS JOIN LATERAL (
           SELECT l.date, l.instructor_note, l.instructor_id
             FROM lessons l
             JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
            WHERE l.tenant_id = v.tenant_id AND e.student_id = ve.student_id
              AND l.status = 'completed' AND l.id <> v.id
              AND (l.date, l.start_time) < (v.date, v.start_time)
            ORDER BY l.date DESC, l.start_time DESC
            LIMIT 1
         ) p
         LEFT JOIN instructors pi ON pi.id = p.instructor_id AND pi.tenant_id = v.tenant_id
        WHERE v.tenant_id = $1 AND v.id = ANY($2::uuid[])`,
      [tenantId, lessonIds]
    ),
    loadMinutesElsewhere(tenantId, enrollmentIds),
  ]);

  const guardiansByStudent = new Map<string, CalendarGuardian[]>();
  for (const g of guardianResult.rows) {
    const name = [g.first_name, g.last_name].filter((part: string | null) => part && part.trim()).join(' ').trim() || 'Guardian';
    const list = guardiansByStudent.get(g.student_id) ?? [];
    list.push({ name, phone: g.phone || null });
    guardiansByStudent.set(g.student_id, list);
  }

  const lessonsByEnrollment = new Map<string, Pick<Lesson, 'status' | 'duration' | 'lessonType'>[]>();
  for (const l of lessonsResult.rows) {
    const list = lessonsByEnrollment.get(l.enrollment_id) ?? [];
    list.push({ status: l.status, duration: Number(l.duration), lessonType: l.lesson_type });
    lessonsByEnrollment.set(l.enrollment_id, list);
  }
  const enrollments = new Map<string, (typeof enrollmentResult.rows)[number]>(
    enrollmentResult.rows.map(e => [e.id, e])
  );

  const previousByLesson = new Map<string, CalendarPreviousLesson>();
  for (const p of previousResult.rows) {
    const note = typeof p.instructor_note === 'string' ? p.instructor_note.trim() : '';
    if (!note) continue;
    const firstName = typeof p.instructor_name === 'string' ? p.instructor_name.trim().split(/\s+/)[0] || null : null;
    previousByLesson.set(p.lesson_id, { date: p.date, instructorFirstName: firstName, note });
  }

  return rows.map(row => {
    const enrollment = enrollments.get(row.enrollment_id);
    const progress = enrollment
      ? computeStudentProgress(
          {
            dateOfBirth: row.student_date_of_birth as unknown as Date | null,
            hoursRequired: enrollment.hours_required,
            completed: enrollment.completed,
            completedAt: enrollment.completed_at,
            completionReason: enrollment.completion_reason,
            trackOverride: enrollment.track_override,
            minutesElsewhere: minutesElsewhere.get(row.enrollment_id) ?? 0,
          },
          lessonsByEnrollment.get(row.enrollment_id) ?? [],
          standardLessonLengthMinutes,
          timezone
        )
      : null;
    return {
      ...row,
      isExtra: enrollment?.is_extra === true,
      guardians: (guardiansByStudent.get(row.student_id) ?? []).slice(0, MAX_CALENDAR_GUARDIANS),
      progress,
      previousLesson: previousByLesson.get(row.id) ?? null,
    };
  });
};

/**
 * Fetches a single lesson with everything its event shows, for the Google
 * Calendar sync write path (one lesson at a time, triggered by a
 * create/update/complete/no-show/cancel or a student re-sync), as opposed to
 * generateICSFeed's own batch load below (the whole feed at once).
 */
export const getLessonForCalendarEvent = async (
  lessonId: string,
  tenantId: string
): Promise<CalendarLessonEvent | null> => {
  const result = await query(
    `SELECT ${CALENDAR_LESSON_COLUMNS}
     FROM lessons l
     JOIN enrollments e ON l.enrollment_id = e.id AND e.tenant_id = l.tenant_id
     JOIN students s ON e.student_id = s.id AND s.tenant_id = l.tenant_id
     WHERE l.id = $1 AND l.tenant_id = $2`,
    [lessonId, tenantId]
  );
  if (result.rows.length === 0) return null;

  const settings = await getTenantSettings(tenantId);
  const [event] = await loadCalendarExtras(
    result.rows as CalendarLessonRow[],
    tenantId,
    settings?.standardLessonLengthMinutes ?? 120,
    resolveTenantTimezone(settings?.timezone)
  );
  return event;
};

/**
 * Generate ICS calendar feed for an instructor
 */
export const generateICSFeed = async (
  instructorId: string,
  tenantId: string
): Promise<string> => {
  // Get instructor info
  const instructorResult = await query(
    `SELECT full_name FROM instructors WHERE id = $1 AND tenant_id = $2`,
    [instructorId, tenantId]
  );

  const instructorName = instructorResult.rows[0]?.full_name || 'Instructor';

  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);

  // Get upcoming lessons for this instructor, including student contact info.
  // 'cancelled' is included deliberately (see the STATUS:CANCELLED emission
  // below) - excluding it here would silently drop the row from the feed
  // instead of telling the subscribed calendar client to remove it, which
  // some clients (notably ones that cache aggressively) leave behind as a
  // "ghost" event. 'no_show' stays visible as a normal event: the
  // instructor was actually there and that time was spent/blocked
  // regardless of whether the student showed, so the calendar should keep
  // reflecting that reality - only 'cancelled' emits STATUS:CANCELLED.
  const lessonsResult = await query(
    // l.date::text (timezone-audit) - see CalendarLessonRow's own comment.
    // CURRENT_DATE here is a generous (7-day) lookback cutoff for which
    // lessons to include in the feed at all, not a precise tenant-local
    // boundary decision - a day of session-timezone slop either way on
    // this cutoff has no visible effect, so it's left as-is.
    `SELECT ${CALENDAR_LESSON_COLUMNS}
     FROM lessons l
     JOIN enrollments e ON l.enrollment_id = e.id AND e.tenant_id = l.tenant_id
     JOIN students s ON e.student_id = s.id AND s.tenant_id = l.tenant_id
     WHERE l.instructor_id = $1
     AND l.tenant_id = $2
     AND l.status IN ('scheduled', 'completed', 'cancelled', 'no_show')
     AND l.date >= CURRENT_DATE - INTERVAL '7 days'
     ORDER BY l.date, l.start_time`,
    [instructorId, tenantId]
  );

  // Build ICS content. DTSTART/DTEND are emitted as UTC instants (Z suffix,
  // computed via the tenant-timezone helper module) rather than a
  // hardcoded `TZID=America/Los_Angeles` + hand-rolled VTIMEZONE block with
  // Pacific Time's specific DST rules baked in - see lessonInviteService's
  // generateICSContent for the same fix and its rationale (a UTC DTSTART is
  // RFC-5545-legal and every mainstream calendar client renders it in the
  // viewer's own local time, without needing us to re-derive tzdata for
  // 400+ possible zones). X-WR-TIMEZONE is purely informational (a label
  // some clients show), so it's set to the tenant's real zone.
  // Refresh hints: a subscription feed is pull-only - the client decides
  // when to re-poll, and with no hint Google in particular may only poll
  // once a day, so a cancellation could sit stale on the instructor's
  // calendar until tomorrow. X-PUBLISHED-TTL (the de facto standard,
  // originated by Apple/iCal, widely honored) and REFRESH-INTERVAL (the
  // newer RFC 7986 equivalent) both say "please re-check within an hour" -
  // emitting both maximizes client support. This is still only a hint:
  // exact timing is up to the client, so "prompt" here means observed
  // within roughly an hour for clients that honor it, not instant.
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Budget Driving School//Calendar Feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeICS(instructorName)}'s Driving Lessons`,
    `X-WR-TIMEZONE:${timezone}`,
    'X-PUBLISHED-TTL:PT1H',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
  ];

  // Add each lesson as an event - content (title/description/location/
  // instants) comes from the shared buildLessonEventContent builder above,
  // so this stays what the Google Calendar sync write path pushes for the
  // same lesson; only ICS-specific escaping/UID/
  // STATUS formatting happens here.
  // Guardians, progress and the previous note for every lesson at once
  // (three queries for the whole feed, never one per lesson).
  const events = await loadCalendarExtras(
    lessonsResult.rows as CalendarLessonRow[],
    tenantId,
    tenantSettings?.standardLessonLengthMinutes ?? 120,
    timezone
  );
  for (const lesson of events) {
    const content = buildLessonEventContent(lesson, timezone);

    // The SAME uid is kept for a cancelled lesson (not omitted, not a new
    // id) - this is what lets a subscribed client match the existing event
    // on its calendar and remove it, rather than just never seeing a new
    // one appear. no_show gets CONFIRMED like a normal lesson (see the
    // query comment above).
    const uid = `lesson-${lesson.id}@budgetdrivingschool.com`;
    const status = content.isCancelled ? 'CANCELLED' : 'CONFIRMED';

    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${formatICSDate(new Date())}`,
      `DTSTART:${formatICSDate(content.startInstant)}`,
      `DTEND:${formatICSDate(content.endInstant)}`,
      `SUMMARY:${escapeICS(content.summary)}`,
      `DESCRIPTION:${escapeICS(content.description)}`,
      `LOCATION:${escapeICS(content.location)}`,
      `STATUS:${status}`,
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');

  return lines.join('\r\n');
};


export default {
  generateFeedToken,
  getOrCreateFeedToken,
  getFeedToken,
  getInstructorByFeedToken,
  regenerateFeedToken,
  revokeFeedToken,
  generateICSFeed,
  buildLessonEventContent,
  loadCalendarExtras,
  getLessonForCalendarEvent,
};
