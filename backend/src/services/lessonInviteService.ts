/**
 * Lesson Calendar Invite Service
 * Sends email invitations with ICS attachments when lessons are created
 */

import { createEmailTransporter, getEmailConfig, isEmailConfigured } from '../config/email';
import { query } from '../config/database';
import { getTenantSettings } from './tenantService';
import { lessonKindWords } from '../utils/lessonKindWords';
import {
  resolveTenantTimezone,
  zonedWallClockToUtc,
  formatTenantDateLong,
  formatWallClockTime12h as formatTime,
} from '../utils/tenantTime';
import { coerceFiniteNumber, coerceWholeMinutes } from '../utils/numericCoercion';
import { lessonsForHours, progressTrackOf } from './studentProgressService';

export interface LessonInviteData {
  lessonId: string;
  studentName: string;
  studentPhone: string;
  instructorName: string;
  instructorEmail: string;
  lessonDate: string; // YYYY-MM-DD, in the tenant's timezone
  startTime: string;  // HH:MM, in the tenant's timezone
  endTime: string;    // HH:MM, in the tenant's timezone
  lessonType: string;
  duration: number;   // in minutes
  lessonNumber?: number | null;
  isExtra?: boolean; // an extra lesson after finishing (§135): no number, no hours
  hoursRequired?: number | null;
  minutesElsewhere?: number; // of those hours, driven at another school (§123)
  standardLessonLengthMinutes: number; // the school's setting
  pickupAddress?: string;
  notes?: string;
  tenantName?: string;
  timezone: string; // IANA zone - authoritative for the date/time fields above
}

/**
 * Format a tenant-wall-clock date string to readable format (e.g.,
 * "Tuesday, December 10, 2025"). lessonDate/timezone are already
 * tenant-correct (resolved in sendLessonInviteForLesson) - this only needs
 * to render them, via the shared tenant-timezone helper rather than parsing
 * dateStr as a naive Date.
 */
export function formatDate(dateStr: string, timezone: string): string {
  return formatTenantDateLong(dateStr, timezone);
}

/**
 * Generate ICS calendar file content for a lesson
 */
export function generateICSContent(data: LessonInviteData): string {
  const uid = `lesson-${data.lessonId}@budgetdrivingschool.com`;

  // DTSTART/DTEND as UTC instants (Z suffix, computed from the tenant's
  // wall-clock date/time via the tenant-timezone helper module), rather
  // than a hardcoded `TZID=America/Los_Angeles` + a hand-rolled VTIMEZONE
  // block with Pacific Time's specific DST transition rules baked in.
  // Hand-rolling a correct VTIMEZONE block (accurate DST rules) for an
  // arbitrary IANA zone would mean re-deriving tzdata ourselves for 400+
  // possible zones - a UTC DTSTART is RFC-5545-legal and every mainstream
  // calendar client (Google, Apple, Outlook) renders it correctly in the
  // viewer's own local time.
  const startInstant = zonedWallClockToUtc(data.lessonDate, data.startTime, data.timezone);
  const endInstant = zonedWallClockToUtc(data.lessonDate, data.endTime, data.timezone);
  const toICSUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

  // Build description
  const descriptionParts = [
    `Student: ${data.studentName}`,
    `Phone: ${data.studentPhone}`,
  ];
  
  // Add lesson number info if available - this is an *estimate* for the
  // invite email's numbering copy, not the student's real progress. See
  // studentProgressService.computeStudentProgress for the single source of
  // truth on actual progress. Hours from another school are taken off: the
  // lessons are numbered and counted here.
  //
  // estimatedTotalLessons is a rough estimate, not a hard cap - a
  // reschedule or a student needing extra lessons can legitimately push
  // lessonNumber past it. "Lesson: 4 of 3" reads as nonsensical, so this
  // falls back to the bare "#N" form (same as the no-hoursRequired case
  // below) once N exceeds the estimate, rather than show a total that's
  // visibly wrong.
  const lessonNumber = coerceFiniteNumber(data.lessonNumber);
  const hoursRequired = coerceFiniteNumber(data.hoursRequired);
  const durationMinutes = coerceWholeMinutes(data.duration) ?? 0;

  if (data.isExtra) {
    descriptionParts.push('Extra lesson');
  } else if (lessonNumber && hoursRequired) {
    const estimatedTotalLessons = lessonsForHours(hoursRequired, data.standardLessonLengthMinutes, data.minutesElsewhere);
    descriptionParts.push(
      lessonNumber <= estimatedTotalLessons
        ? `Lesson: ${lessonNumber} of ${estimatedTotalLessons}`
        : `Lesson: #${lessonNumber}`
    );
  } else if (lessonNumber) {
    descriptionParts.push(`Lesson: #${lessonNumber}`);
  }
  
  descriptionParts.push(`Lesson Type: ${lessonKindWords(data.lessonType)}`);
  descriptionParts.push(`Duration: ${durationMinutes} minutes`);
  
  if (data.pickupAddress) {
    descriptionParts.push(`Pickup Address: ${data.pickupAddress}`);
  }
  if (data.notes) {
    descriptionParts.push(`Notes: ${data.notes}`);
  }
  
  const description = descriptionParts.join('\\n');
  const location = data.pickupAddress || '';
  
  // Build summary with lesson number if available
  const lessonLabel = data.isExtra
    ? 'Extra lesson'
    : lessonNumber
    ? `Lesson #${lessonNumber}`
    : 'Driving Lesson';
  const summary = `🚗 ${lessonLabel} - ${data.studentName}`;

  // Build ICS content
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Budget Driving School//Lesson Invite//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${toICSUtc(new Date())}`,
    `DTSTART:${toICSUtc(startInstant)}`,
    `DTEND:${toICSUtc(endInstant)}`,
    `SUMMARY:${escapeICS(summary)}`,
    `DESCRIPTION:${escapeICS(description)}`,
    `LOCATION:${escapeICS(location)}`,
    'STATUS:CONFIRMED',
    `ORGANIZER;CN=${data.tenantName || 'Budget Driving School'}:mailto:${getEmailConfig().from.email}`,
    `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE;CN=${data.instructorName}:mailto:${data.instructorEmail}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return lines.join('\r\n');
}

/**
 * Escape special characters for ICS format
 */
function escapeICS(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

/**
 * Generate HTML email content for lesson invite
 */
function generateEmailHTML(data: LessonInviteData): string {
  const formattedDate = formatDate(data.lessonDate, data.timezone);
  const formattedStartTime = formatTime(data.startTime);
  const formattedEndTime = formatTime(data.endTime);
  const durationMinutes = coerceWholeMinutes(data.duration) ?? 0;

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>New Lesson Scheduled</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
    <h1 style="margin: 0; font-size: 24px;">📅 New Lesson Scheduled</h1>
    <p style="margin: 10px 0 0 0; opacity: 0.9;">A new driving lesson has been assigned to you</p>
  </div>
  
  <div style="background: #ffffff; padding: 30px; border-left: 1px solid #e5e7eb; border-right: 1px solid #e5e7eb;">
    <p>Hi ${data.instructorName},</p>
    <p>You have a new driving lesson scheduled:</p>
    
    <div style="background: #f3f4f6; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; font-weight: 600; color: #4b5563;">Student</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; text-align: right;">${data.studentName}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; font-weight: 600; color: #4b5563;">Phone</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; text-align: right;">${data.studentPhone}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; font-weight: 600; color: #4b5563;">Date</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; text-align: right;">${formattedDate}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; font-weight: 600; color: #4b5563;">Time</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; text-align: right;">${formattedStartTime} - ${formattedEndTime}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; font-weight: 600; color: #4b5563;">Duration</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; text-align: right;">${durationMinutes} minutes</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; font-weight: 600; color: #4b5563;">Lesson Type</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; text-align: right;">${lessonKindWords(data.lessonType)}${data.isExtra ? ', extra lesson' : ''}</td>
        </tr>
        ${data.pickupAddress ? `
        <tr>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; font-weight: 600; color: #4b5563;">Pickup Location</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #e5e7eb; text-align: right;">${data.pickupAddress}</td>
        </tr>
        ` : ''}
        ${data.notes ? `
        <tr>
          <td style="padding: 8px 0; font-weight: 600; color: #4b5563;">Notes</td>
          <td style="padding: 8px 0; text-align: right;">${data.notes}</td>
        </tr>
        ` : ''}
      </table>
    </div>
    
    <div style="background: #dbeafe; border-left: 4px solid #3b82f6; padding: 15px; margin: 20px 0; border-radius: 4px;">
      <strong>📎 Calendar Invite Attached</strong>
      <p style="margin: 5px 0 0 0; font-size: 14px; color: #1e40af;">
        Open the attached .ics file to add this lesson to your calendar (Google Calendar, Apple Calendar, Outlook, etc.)
      </p>
    </div>
  </div>
  
  <div style="background: #f9fafb; padding: 20px 30px; border-radius: 0 0 10px 10px; border: 1px solid #e5e7eb; text-align: center; font-size: 12px; color: #6b7280;">
    <p style="margin: 0;">This is an automated message from ${data.tenantName || 'Budget Driving School'}</p>
  </div>
</body>
</html>
`;
}

/**
 * Generate plain text email content
 */
function generateEmailText(data: LessonInviteData): string {
  const formattedDate = formatDate(data.lessonDate, data.timezone);
  const formattedStartTime = formatTime(data.startTime);
  const formattedEndTime = formatTime(data.endTime);
  const durationMinutes = coerceWholeMinutes(data.duration) ?? 0;

  return `
New Lesson Scheduled
====================

Hi ${data.instructorName},

You have a new driving lesson scheduled:

Student: ${data.studentName}
Phone: ${data.studentPhone}
Date: ${formattedDate}
Time: ${formattedStartTime} - ${formattedEndTime}
Duration: ${durationMinutes} minutes
Lesson Type: ${lessonKindWords(data.lessonType)}${data.isExtra ? ', extra lesson' : ''}
${data.pickupAddress ? `Pickup Location: ${data.pickupAddress}` : ''}
${data.notes ? `Notes: ${data.notes}` : ''}

📎 A calendar invite (.ics file) is attached to this email.
Open it to add this lesson to your calendar.

---
This is an automated message from ${data.tenantName || 'Budget Driving School'}
`;
}

/**
 * Send lesson invite email to instructor
 */
export async function sendLessonInviteEmail(data: LessonInviteData): Promise<boolean> {
  try {
    const config = getEmailConfig();

    // Email off (SMTP_HOST/SMTP_USER/SMTP_PASS not all set): send nothing.
    if (!isEmailConfigured(config)) {
      return false;
    }

    const transporter = createEmailTransporter();
    
    const formattedDate = formatDate(data.lessonDate, data.timezone);
    const formattedTime = formatTime(data.startTime);
    
    // Generate ICS content
    const icsContent = generateICSContent(data);
    
    // Send email with ICS attachment
    await transporter.sendMail({
      from: `"${config.from.name}" <${config.from.email}>`,
      to: data.instructorEmail,
      subject: `📅 New Lesson Scheduled - ${formattedDate} at ${formattedTime}`,
      html: generateEmailHTML(data),
      text: generateEmailText(data),
      attachments: [
        {
          filename: `lesson-${data.lessonDate}.ics`,
          content: icsContent,
          contentType: 'text/calendar; charset=utf-8; method=REQUEST',
        },
      ],
      // Special headers for calendar invite
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8; method=REQUEST',
      },
      alternatives: [
        {
          contentType: 'text/calendar; charset=utf-8; method=REQUEST',
          content: icsContent,
        },
      ],
    });

    console.log(`✅ [LessonInvite] Email sent to ${data.instructorEmail} for lesson ${data.lessonId}`);
    return true;
  } catch (error) {
    console.error('❌ [LessonInvite] Failed to send email:', error);
    return false;
  }
}

/**
 * Raw row returned by `sendLessonInviteForLesson`. Postgres `numeric` columns
 * (`lessons.duration`, `enrollments.hours_required`) arrive from node-pg as
 * strings such as `"120.00"` or `"6.00"` and are coerced at this boundary so
 * the email/ICS never prints raw decimals like `"120.00 minutes"`.
 */
interface LessonInviteRow {
  id: string;
  lesson_date: string;
  start_time: string;
  end_time: string;
  duration: string | number | null;
  lesson_type: string;
  lesson_number: number | string | null;
  pickup_address: string | null;
  notes: string | null;
  student_name: string;
  student_phone: string | null;
  hours_required: string | number | null;
  is_extra?: boolean;
  date_of_birth: Date | null;
  track_override: 'hours' | 'lessons' | null;
  minutes_elsewhere: string | number;
  instructor_name: string;
  instructor_email: string;
  tenant_name: string | null;
}

/**
 * Get full lesson data and send invite email
 */
export async function sendLessonInviteForLesson(
  lessonId: string,
  tenantId: string
): Promise<boolean> {
  // Email off: do nothing at all, not even the lesson lookup.
  if (!isEmailConfigured()) {
    return false;
  }

  try {
    // Get lesson details with student and instructor info
    const result = await query(
      `SELECT 
        l.id,
        l.date::text as lesson_date,
        l.start_time,
        l.end_time,
        l.duration,
        l.lesson_type,
        l.lesson_number,
        l.pickup_address,
        l.notes,
        s.full_name as student_name,
        s.phone as student_phone,
        e.hours_required,
        e.is_extra,
        s.date_of_birth,
        e.track_override,
        (SELECT COALESCE(SUM(h.minutes), 0) FROM other_school_hours h
          WHERE h.enrollment_id = e.id AND h.tenant_id = l.tenant_id AND h.removed_at IS NULL) AS minutes_elsewhere,
        i.full_name as instructor_name,
        i.email as instructor_email,
        t.name as tenant_name
       FROM lessons l
       JOIN enrollments e ON l.enrollment_id = e.id
       JOIN students s ON e.student_id = s.id
       JOIN instructors i ON l.instructor_id = i.id
       LEFT JOIN tenants t ON l.tenant_id = t.id
       WHERE l.id = $1 AND l.tenant_id = $2`,
      [lessonId, tenantId]
    );

    if (result.rows.length === 0) {
      console.warn(`⚠️  [LessonInvite] Lesson ${lessonId} not found`);
      return false;
    }

    const lesson = result.rows[0] as LessonInviteRow;

    const tenantSettings = await getTenantSettings(tenantId);
    const timezone = resolveTenantTimezone(tenantSettings?.timezone);
    const countsHours = progressTrackOf({ dateOfBirth: lesson.date_of_birth, trackOverride: lesson.track_override }, timezone) === 'hours';

    // Build invite data. lesson_date is read as text in SQL (`date::text`),
    // never as a pg Date - pg parses a `date` column at midnight in the Node
    // process's own zone, so a Date round-trip can shift the calendar day.
    // start_time/end_time are already tenant wall-clock strings, stored
    // directly by lessonService. Numeric columns are coerced here so every
    // downstream formatter receives real numbers.
    const inviteData: LessonInviteData = {
      lessonId: lesson.id,
      studentName: lesson.student_name,
      studentPhone: lesson.student_phone || 'Not provided',
      instructorName: lesson.instructor_name,
      instructorEmail: lesson.instructor_email,
      lessonDate: lesson.lesson_date,
      startTime: lesson.start_time,
      endTime: lesson.end_time,
      lessonType: lesson.lesson_type,
      duration: coerceWholeMinutes(lesson.duration) ?? 0,
      lessonNumber: coerceFiniteNumber(lesson.lesson_number) ?? null,
      isExtra: lesson.is_extra === true,
      hoursRequired: coerceFiniteNumber(lesson.hours_required) ?? null,
      minutesElsewhere: countsHours ? coerceFiniteNumber(lesson.minutes_elsewhere) ?? 0 : 0,
      standardLessonLengthMinutes: tenantSettings?.standardLessonLengthMinutes ?? 120,
      pickupAddress: lesson.pickup_address ?? undefined,
      notes: lesson.notes ?? undefined,
      tenantName: lesson.tenant_name ?? undefined,
      timezone,
    };

    return await sendLessonInviteEmail(inviteData);
  } catch (error) {
    console.error('❌ [LessonInvite] Error getting lesson data:', error);
    return false;
  }
}

export default {
  sendLessonInviteEmail,
  sendLessonInviteForLesson,
};
