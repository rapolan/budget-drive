/**
 * Scheduling Service
 * Smart scheduling logic: find available slots, detect conflicts, validate bookings
 */

import { query } from '../config/database';
import { Queryable, poolQueryable } from './balanceService';
import {
  TimeSlot,
  SchedulingConflict,
  AvailabilityRequest,
  RankedTimeSlot,
  RankedAvailabilityRequest,
  RankedAvailabilityResult,
} from '../types';
import { getSchedulingSettings } from './availabilityService';
import { getTenantSettings } from './tenantService';
import { getServiceAreasForInstructorsBatch } from './instructorServiceAreaService';
import { lessonInCar, readCarsForSearch } from './bookingCars';
import { extractZipCode, calculateProximityScore } from '../utils/zipCode';
import { AppError } from '../middleware/errorHandler';
import {
  resolveTenantTimezone,
  formatInTenantZone,
  tenantDayOfWeek,
  tenantTomorrow,
  addTenantDays,
  zonedWallClockToUtc,
  parseTenantDateOnly,
  formatWallClockTime12h,
} from '../utils/tenantTime';
import {
  HOLDS_ITS_TIME_SQL,
  blockingTimeOff,
  bookingWindow,
  dailyMaximum,
  hasStarted,
  lessonInsideBuffer,
  timeToMinutes,
} from '../utils/bookingRules';

// Resolves the tenant's configured timezone (Constraint B/C - all date/
// wall-clock interpretation in this file goes through backend/src/utils/
// tenantTime.ts, never server-local Date getters). Exported so other
// services (e.g. bookingPresetsService) reuse this exact resolution
// instead of duplicating the getTenantSettings/resolveTenantTimezone pair.
export const resolveTimezone = async (tenantId: string, db: Queryable = poolQueryable): Promise<string> => {
  const settings = await getTenantSettings(tenantId, db);
  return resolveTenantTimezone(settings?.timezone);
};

// Format a Date as YYYY-MM-DD in the tenant's timezone (replaces the old
// server-local formatDate helper).
const formatDate = (date: Date, timezone: string): string =>
  formatInTenantZone(date, timezone, 'yyyy-MM-dd');

/**
 * Find available time slots for scheduling lessons.
 *
 * Batched: issues a small, fixed number of queries for the whole request
 * (settings, instructor list, availability, time-off, lessons, cars) rather than
 * looping per-day-per-instructor, then computes availability/time-off/slot
 * generation entirely in memory from the pre-fetched data.
 *
 * The rules themselves (started, time off, buffer, daily maximum, cars) are the
 * booking check's own, from utils/bookingRules.ts.
 */
export const findAvailableSlots = async (
  request: AvailabilityRequest
): Promise<TimeSlot[]> => {
  const { tenantId, instructorId, vehicleId, startDate, endDate, studentId, excludeLessonId, picked = [] } = request;

  // Coerced once, here, rather than at every downstream use - duration is a
  // number in the type system but Postgres numeric columns (and any caller
  // that reuses a stored lesson's duration) can hand this function a
  // numeric string at runtime. Every use below (findSlotsInBlock's
  // arithmetic, and the duration stored onto each returned TimeSlot) reads
  // this coerced value, not request.duration directly.
  const duration = Number(request.duration);
  if (!Number.isFinite(duration)) {
    throw new AppError(`Invalid lesson duration: ${request.duration}`, 400);
  }

  const timezone = request.timezone ?? (await resolveTimezone(tenantId));
  const settings = await getSchedulingSettings(tenantId);
  const bufferTime = settings.bufferTimeBetweenLessons;
  // A calendar day is used as it is written; only a real instant is asked
  // which day it is at the school.
  const schoolDay = (day: Date | string) => (typeof day === 'string' ? day : formatDate(day, timezone));
  const startDateStr = schoolDay(startDate);
  const endDateStr = schoolDay(endDate);

  // Student daily limit (tenant_settings.max_lessons_per_student_per_day,
  // default 1) - only needed when a studentId is given; a day the student
  // is already at the cap is skipped entirely below, regardless of time.
  const maxLessonsPerStudentPerDay = studentId
    ? (await getTenantSettings(tenantId))?.maxLessonsPerStudentPerDay ?? 1
    : Infinity;

  // Get instructors to check (either specific one or all active instructors)
  let instructorsToCheck: string[] = [];
  if (instructorId) {
    instructorsToCheck = [instructorId];
  } else {
    const instructorsResult = await query(
      `SELECT id FROM instructors WHERE tenant_id = $1 AND status = 'active'`,
      [tenantId]
    );
    instructorsToCheck = instructorsResult.rows.map((row: any) => row.id);
  }

  if (instructorsToCheck.length === 0) {
    return [];
  }

  // Query 1: availability blocks for ALL candidate instructors, keyed by
  // (instructorId, dayOfWeek). day_of_week is static, so one query covers
  // every day in the range regardless of how many days are requested.
  const availabilityResult = await query(
    `SELECT instructor_id, day_of_week, start_time, end_time, max_students
     FROM instructor_availability
     WHERE instructor_id = ANY($1) AND tenant_id = $2 AND is_active = true
     ORDER BY instructor_id, day_of_week, start_time`,
    [instructorsToCheck, tenantId]
  );
  const availabilityByInstructorDay = new Map<string, any[]>();
  for (const row of availabilityResult.rows) {
    const key = `${row.instructor_id}|${row.day_of_week}`;
    const existing = availabilityByInstructorDay.get(key) || [];
    existing.push(row);
    availabilityByInstructorDay.set(key, existing);
  }

  // Query 2: approved time-off for ALL candidate instructors overlapping the
  // whole requested date range.
  const timeOffResult = await query(
    // ::text: as JS Dates these never matched the YYYY-MM-DD days below, so
    // approved time off was ignored.
    `SELECT instructor_id, start_date::text AS start_date, end_date::text AS end_date, start_time, end_time
     FROM instructor_time_off
     WHERE instructor_id = ANY($1) AND tenant_id = $2
     AND start_date <= $4 AND end_date >= $3
     AND is_approved = true`,
    [instructorsToCheck, tenantId, startDateStr, endDateStr]
  );
  const timeOffByInstructor = new Map<string, any[]>();
  for (const row of timeOffResult.rows) {
    const existing = timeOffByInstructor.get(row.instructor_id) || [];
    existing.push(row);
    timeOffByInstructor.set(row.instructor_id, existing);
  }

  // Query 3: lessons for ALL candidate instructors in the date range (used
  // for the Instructor dimension's overlap exclusion). excludeLessonId
  // (rescheduling an existing lesson) drops that lesson's own row here -
  // otherwise its current slot shows as already-occupied by itself.
  const lessonsResult = await query(
    // date::text (timezone-audit): read as plain text, never left for pg
    // to parse into a JS Date - confirmed by direct probe (payments-
    // dates-and-cards) that doing so is unsafe under a hostile process
    // TZ, contrary to a prior comment here claiming it was "UTC-midnight-
    // safe". This key feeds the scheduling-CONFLICT check directly.
    `SELECT instructor_id, date::text AS date, start_time, end_time
     FROM lessons
     WHERE instructor_id = ANY($1) AND tenant_id = $2
     AND date >= $3 AND date <= $4
     AND ${HOLDS_ITS_TIME_SQL}
     ${excludeLessonId ? 'AND id != $5' : ''}`,
    excludeLessonId
      ? [instructorsToCheck, tenantId, startDateStr, endDateStr, excludeLessonId]
      : [instructorsToCheck, tenantId, startDateStr, endDateStr]
  );
  const lessonsByInstructorDate = new Map<string, any[]>();
  for (const row of lessonsResult.rows) {
    const dateKey: string = row.date;
    const key = `${row.instructor_id}|${dateKey}`;
    const existing = lessonsByInstructorDate.get(key) || [];
    existing.push(row);
    lessonsByInstructorDate.set(key, existing);
  }

  // Query 4: the student's own lessons in the date range, so we never offer
  // a slot that overlaps a lesson the student already has booked (Student
  // dimension) - independent of which instructor the slot belongs to.
  // Resolves via enrollment_id (lessons.student_id was dropped in migration
  // 020) - measured via EXPLAIN ANALYZE against a 50k-lesson/5k-student
  // synthetic dataset before this change landed: the planner uses an
  // index-scan-to-index-scan nested loop (idx_enrollments_student ->
  // idx_lessons_enrollment), no sequential scan, execution time
  // indistinguishable from the old direct-column filter (both ~0.15-0.2ms).
  const studentLessonsByDate = new Map<string, any[]>();
  if (studentId) {
    // excludeLessonId matters MOST here, not just for overlap: without it,
    // rescheduling a lesson for a student already at
    // maxLessonsPerStudentPerDay (default 1) skips their ENTIRE day below
    // (studentLessonsToday.length >= maxLessonsPerStudentPerDay), since the
    // lesson being rescheduled still counts as "already has a lesson that
    // day" - confirmed live: searching with the lesson's own studentId
    // returned 0 slots for a day with real capacity, a different studentId
    // for the identical instructor/day/duration returned 2.
    const studentLessonsResult = await query(
      // date::text - same timezone-audit fix as the instructor lessons
      // query above, for the same reason (feeds the conflict check).
      `SELECT date::text AS date, start_time, end_time
       FROM lessons
       WHERE enrollment_id IN (SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2)
       AND tenant_id = $2
       AND date >= $3 AND date <= $4
       AND ${HOLDS_ITS_TIME_SQL}
       ${excludeLessonId ? 'AND id != $5' : ''}`,
      excludeLessonId
        ? [studentId, tenantId, startDateStr, endDateStr, excludeLessonId]
        : [studentId, tenantId, startDateStr, endDateStr]
    );
    for (const row of studentLessonsResult.rows) {
      const dateKey: string = row.date;
      const existing = studentLessonsByDate.get(dateKey) || [];
      existing.push(row);
      studentLessonsByDate.set(dateKey, existing);
    }
  }

  // The cars: every car and every lesson that has one, whoever teaches it (§118).
  const hasCar = request.hasCar ?? (await readCarsForSearch(tenantId, { from: startDateStr, to: endDateStr, vehicleId, excludeLessonId }));

  const availableSlots: TimeSlot[] = [];
  const vehicleForLesson: string | null = vehicleId || null;

  // Everything below is computed in memory - no further queries. Walk
  // TENANT calendar dates as strings (via addTenantDays), not a process-
  // local Date stepped with setDate/getDate - the day-walk itself must
  // resolve in tenant time, same as everything it derives.
  let dateCursor = startDateStr;

  while (dateCursor <= endDateStr) {
    const dayOfWeek = tenantDayOfWeek(dateCursor, timezone);
    const dateStr = dateCursor;

    for (const instId of instructorsToCheck) {
      const blocksForDay = availabilityByInstructorDay.get(`${instId}|${dayOfWeek}`) || [];
      if (blocksForDay.length === 0) {
        continue; // Instructor doesn't work on this day
      }

      const timeOffForInstructor = timeOffByInstructor.get(instId) || [];
      const timeOffToday = timeOffForInstructor.filter(
        (t) => t.start_date <= dateStr && t.end_date >= dateStr
      );

      const instructorLessons = lessonsByInstructorDate.get(`${instId}|${dateStr}`) || [];
      const studentLessonsToday = studentLessonsByDate.get(dateStr) || [];
      const pickedToday = picked
        .filter((p) => p.date === dateStr)
        .map((p) => ({ instructor_id: p.instructorId, start_time: p.startTime, end_time: p.endTime }));

      // Student daily limit: once the student already has as many lessons
      // this day as the tenant allows, skip the whole day for them -
      // regardless of time, mirroring checkSchedulingConflicts's
      // student_daily_limit check so slot search never offers what booking
      // would immediately reject.
      if (studentLessonsToday.length >= maxLessonsPerStudentPerDay) {
        continue;
      }

      for (const block of blocksForDay) {
        const blockStart = timeToMinutes(block.start_time);
        const blockEnd = timeToMinutes(block.end_time);
        const maxSlotsForBlock = block.max_students ?? settings.defaultMaxStudentsPerDay;

        for (const slot of theoreticalSlots(blockStart, blockEnd, maxSlotsForBlock, duration, bufferTime)) {
          // The slot's minutes-since-midnight are tenant wall-clock minutes
          // on dateStr - zonedWallClockToUtc converts that intended
          // wall-clock moment to the correct UTC instant, replacing the old
          // new Date(currentDate); setHours(...) (which set the PROCESS's
          // local time, not the tenant's).
          const startHHMM = `${String(Math.floor(slot.start / 60)).padStart(2, '0')}:${String(slot.start % 60).padStart(2, '0')}`;
          const endHHMM = `${String(Math.floor(slot.end / 60)).padStart(2, '0')}:${String(slot.end % 60).padStart(2, '0')}`;
          const slotStart = zonedWallClockToUtc(dateStr, startHHMM, timezone);
          const slotEnd = zonedWallClockToUtc(dateStr, endHHMM, timezone);

          if (hasStarted(slotStart)) continue;
          const window = bookingWindow(slotStart, slotEnd, bufferTime, timezone);
          // The other times that are picked count like booked lessons (§128). The
          // one that starts now doesn't: this is the same lesson, with whoever is
          // free for it. They need no look at the cars: one student's lessons are
          // never at the same time, and only that would take a car away.
          const besides = pickedToday.filter((p) => p.start_time !== window.start);
          const pickedWithThem = besides.filter((p) => p.instructor_id === instId);
          const theirLessons = [...instructorLessons, ...pickedWithThem];
          const studentLessons = [...studentLessonsToday, ...besides];
          if (studentLessons.length >= maxLessonsPerStudentPerDay) continue;
          if ([...theirLessons, ...studentLessons].some((l) => window.start < l.end_time && window.end > l.start_time)) continue;
          if (lessonInsideBuffer(theirLessons, window, settings.allowBackToBackLessons)) continue;
          if (blockingTimeOff(timeOffToday, window)) continue;
          // Also for the ones that are picked: this lesson may not take their place.
          const isFull = ({ start, end }: { start: string; end: string }) =>
            theirLessons.length >= dailyMaximum(blocksForDay.filter((b) => b.start_time <= start && b.end_time >= end), settings.defaultMaxStudentsPerDay);
          if (isFull(window) || pickedWithThem.some((p) => isFull({ start: p.start_time, end: p.end_time }))) continue;
          if (!hasCar(instId, dateStr, window)) continue;

          availableSlots.push({
            date: dateStr,
            startTime: slotStart.toISOString(),
            endTime: slotEnd.toISOString(),
            // Tenant wall-clock HH:MM - the frontend must read these
            // directly for display/booking, never derive them by parsing
            // startTime/endTime's ISO instant with the browser's own
            // getHours()/getMinutes() (see docs/ARCHITECTURE.md §7).
            startTimeLocal: startHHMM,
            endTimeLocal: endHHMM,
            instructorId: instId,
            vehicleId: vehicleForLesson ?? null,
            duration,
            available: true,
            reason: undefined,
          });
        }
      }
    }

    dateCursor = addTenantDays(dateCursor, 1, timezone);
  }

  return availableSlots;
};

/**
 * The fixed positions of the times in one block of hours, free or not: one
 * lesson, one buffer, the next lesson. At most maxSlots, and never past the
 * block's own end (an instructor can have several blocks a day).
 *
 * Example: blockStart=540 (9am), blockEnd=1020 (5pm), maxSlots=3, duration=120, buffer=30
 *   9:00-11:00 (540-660), 11:30-1:30 (690-810), 2:00-4:00 (840-960)
 */
function theoreticalSlots(
  blockStart: number,
  blockEnd: number,
  maxSlots: number,
  duration: number,
  bufferTime: number
): Array<{ start: number; end: number }> {
  const slots: Array<{ start: number; end: number }> = [];
  for (let start = blockStart; slots.length < maxSlots && start + duration <= blockEnd; start += duration + bufferTime) {
    slots.push({ start, end: start + duration });
  }
  return slots;
}

/**
 * Check for scheduling conflicts before booking a lesson. Every read goes
 * through `db`: inside withBookingLocks, pass the client that holds the locks.
 */
export const checkSchedulingConflicts = async (
  tenantId: string,
  instructorId: string,
  studentId: string,
  vehicleId: string | null,
  startTime: Date,
  endTime: Date,
  excludeLessonId?: string,
  db: Queryable = poolQueryable
): Promise<SchedulingConflict[]> => {
  const conflicts: SchedulingConflict[] = [];
  const timezone = await resolveTimezone(tenantId, db);
  const settings = await getSchedulingSettings(tenantId, db);

  const dateStr = formatDate(startTime, timezone);
  const dayOfWeek = tenantDayOfWeek(dateStr, timezone);
  const bufferMinutes = settings.bufferTimeBetweenLessons;
  const window = bookingWindow(startTime, endTime, bufferMinutes, timezone);
  const { start: startTimeStr, end: endTimeStr } = window;

  // 1. Check if instructor has availability on this day/time
  const availabilityResult = await db.query(
    `SELECT * FROM instructor_availability
     WHERE instructor_id = $1 AND tenant_id = $2 AND day_of_week = $3 AND is_active = true
     AND start_time <= $4 AND end_time >= $5
     ORDER BY start_time DESC, end_time ASC`,
    [instructorId, tenantId, dayOfWeek, startTimeStr, endTimeStr]
  );

  if (availabilityResult.rows.length === 0) {
    conflicts.push({
      type: 'outside_working_hours',
      message: 'Instructor is not available during this time',
    });
  }

  // 2. Check capacity: instructor's non-cancelled lesson count for this day
  // against max_students (the containing availability block's override from
  // check #1 above, else tenant default)
  const maxStudentsForDay = dailyMaximum(availabilityResult.rows, settings.defaultMaxStudentsPerDay);

  let dailyLessonCountQuery = `
    SELECT COUNT(*) FROM lessons
    WHERE instructor_id = $1 AND tenant_id = $2 AND date = $3
    AND ${HOLDS_ITS_TIME_SQL}
  `;
  const dailyLessonCountParams: any[] = [instructorId, tenantId, dateStr];

  if (excludeLessonId) {
    dailyLessonCountQuery += ` AND id != $4`;
    dailyLessonCountParams.push(excludeLessonId);
  }

  const dailyLessonCountResult = await db.query(dailyLessonCountQuery, dailyLessonCountParams);

  const dailyLessonCount = parseInt(dailyLessonCountResult.rows[0].count, 10);

  if (dailyLessonCount >= maxStudentsForDay) {
    conflicts.push({
      type: 'capacity_reached',
      message: `Instructor has reached their maximum of ${maxStudentsForDay} lessons for this day`,
    });
  }

  // 3. Check for instructor time off
  const timeOffResult = await db.query(
    `SELECT * FROM instructor_time_off
     WHERE instructor_id = $1 AND tenant_id = $2
     AND start_date <= $3 AND end_date >= $3
     AND is_approved = true`,
    [instructorId, tenantId, dateStr]
  );

  const timeOff = blockingTimeOff(timeOffResult.rows, window);
  if (timeOff) {
    conflicts.push({
      type: 'time_off',
      message:
        !timeOff.start_time || !timeOff.end_time
          ? 'Instructor has time off on this day'
          : 'Instructor has time off during this period',
      conflictingTimeOffId: timeOff.id,
    });
  }

  // 4. Check for overlapping lessons for instructor
  let lessonQuery = `
    SELECT id FROM lessons
    WHERE instructor_id = $1 AND tenant_id = $2
    AND date = $3
    AND ${HOLDS_ITS_TIME_SQL}
    AND (
      (start_time <= $4 AND end_time > $4)
      OR (start_time < $5 AND end_time >= $5)
      OR (start_time >= $4 AND end_time <= $5)
    )
  `;
  const lessonParams: any[] = [instructorId, tenantId, dateStr, startTimeStr, endTimeStr];

  if (excludeLessonId) {
    lessonQuery += ` AND id != $6`;
    lessonParams.push(excludeLessonId);
  }

  const instructorLessonsResult = await db.query(lessonQuery, lessonParams);

  if (instructorLessonsResult.rows.length > 0) {
    conflicts.push({
      type: 'instructor_busy',
      message: 'Instructor already has a lesson during this time',
      conflictingLessonId: instructorLessonsResult.rows[0].id,
    });
  }

  // 5. Check for buffer time violations
  let sameDayQuery = `
    SELECT id, start_time, end_time FROM lessons
    WHERE instructor_id = $1 AND tenant_id = $2 AND date = $3
    AND ${HOLDS_ITS_TIME_SQL}
  `;
  const sameDayParams: any[] = [instructorId, tenantId, dateStr];

  if (excludeLessonId) {
    sameDayQuery += ` AND id != $4`;
    sameDayParams.push(excludeLessonId);
  }

  const sameDayResult = await db.query(sameDayQuery, sameDayParams);
  const tooClose = lessonInsideBuffer(sameDayResult.rows, window, settings.allowBackToBackLessons);

  if (tooClose) {
    conflicts.push({
      type: 'buffer_violation',
      message: `Insufficient buffer time (${bufferMinutes} minutes required)`,
      conflictingLessonId: tooClose.id,
    });
  }

  // 6. Check that the car is free, whoever owns it
  const carLesson = vehicleId ? await lessonInCar(tenantId, vehicleId, dateStr, window, excludeLessonId, db) : undefined;
  if (carLesson) {
    conflicts.push({
      type: 'vehicle_busy',
      message: 'Vehicle is already assigned to another lesson',
      conflictingLessonId: carLesson.id,
    });
  }

  // 7. Check for student conflicts (optional - if we want to prevent double-booking students)
  if (studentId) {
    let studentLessonQuery = `
      SELECT id FROM lessons
      WHERE enrollment_id IN (SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2)
      AND tenant_id = $2 AND date = $3
      AND ${HOLDS_ITS_TIME_SQL}
      AND (
        (start_time <= $4 AND end_time > $4)
        OR (start_time < $5 AND end_time >= $5)
        OR (start_time >= $4 AND end_time <= $5)
      )
    `;
    const studentParams: any[] = [studentId, tenantId, dateStr, startTimeStr, endTimeStr];

    if (excludeLessonId) {
      studentLessonQuery += ` AND id != $6`;
      studentParams.push(excludeLessonId);
    }

    const studentLessonsResult = await db.query(studentLessonQuery, studentParams);

    if (studentLessonsResult.rows.length > 0) {
      conflicts.push({
        type: 'student_busy',
        message: 'Student already has a lesson scheduled during this time',
        conflictingLessonId: studentLessonsResult.rows[0].id,
      });
    }

    // 8. Check student daily limit: a student may only have so many lessons
    // booked on the same calendar day (tenant_settings.max_lessons_per_student
    // _per_day, default 1), regardless of whether this new time overlaps an
    // existing one (check #7 already covers overlap) - this catches a second,
    // non-overlapping lesson the same day. excludeLessonId honored so
    // rescheduling one of the student's own lessons within its own day
    // (moving its time but keeping the date) doesn't trip against itself.
    const tenantSettings = await getTenantSettings(tenantId, db);
    const maxLessonsPerStudentPerDay = tenantSettings?.maxLessonsPerStudentPerDay ?? 1;

    let studentDailyCountQuery = `
      SELECT COUNT(*) FROM lessons
      WHERE enrollment_id IN (SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2)
      AND tenant_id = $2 AND date = $3
      AND ${HOLDS_ITS_TIME_SQL}
    `;
    const studentDailyCountParams: string[] = [studentId, tenantId, dateStr];

    if (excludeLessonId) {
      studentDailyCountQuery += ` AND id != $4`;
      studentDailyCountParams.push(excludeLessonId);
    }

    const studentDailyCountResult = await db.query(studentDailyCountQuery, studentDailyCountParams);
    const studentDailyCount = parseInt(studentDailyCountResult.rows[0].count, 10);

    if (studentDailyCount >= maxLessonsPerStudentPerDay) {
      conflicts.push({
        type: 'student_daily_limit',
        message: `Student has reached their maximum of ${maxLessonsPerStudentPerDay} lesson${maxLessonsPerStudentPerDay === 1 ? '' : 's'} for this day`,
      });
    }
  }

  return conflicts;
};

export interface LessonTime {
  id: string;
  instructorId: string;
  studentId: string;
  vehicleId: string | null;
  /** The school's calendar day, YYYY-MM-DD, and wall-clock times. */
  date: string;
  startTime: string;
  endTime: string;
}

/**
 * Who already has another lesson at this lesson's time, in words for the
 * person correcting it (§107). Overlap only: end to start is fine, and hours,
 * time off, buffer and daily maximum are not looked at. Run it on the client
 * that holds the booking locks.
 */
export const findOverlaps = async (tenantId: string, lesson: LessonTime, db: Queryable): Promise<SchedulingConflict[]> => {
  const inTheWay = async (column: 'instructor_id' | 'vehicle_id' | 'student', value: string) => {
    const { rows } = await db.query(
      `SELECT id, start_time::text AS start_time, end_time::text AS end_time FROM lessons
       WHERE tenant_id = $1 AND date = $2 AND id != $3 AND ${HOLDS_ITS_TIME_SQL}
       AND start_time < $5 AND end_time > $4
       AND ${column === 'student' ? 'enrollment_id IN (SELECT id FROM enrollments WHERE student_id = $6 AND tenant_id = $1)' : `${column} = $6`}
       ORDER BY start_time, id LIMIT 1`,
      [tenantId, lesson.date, lesson.id, lesson.startTime, lesson.endTime, value]
    );
    return rows[0] as { id: string; start_time: string; end_time: string } | undefined;
  };
  const nameIn = async (table: 'instructors' | 'students', id: string): Promise<string | undefined> =>
    (await db.query(`SELECT full_name FROM ${table} WHERE id = $1 AND tenant_id = $2`, [id, tenantId])).rows[0]?.full_name;

  const found: SchedulingConflict[] = [];
  const add = (type: SchedulingConflict['type'], who: string, other: { id: string; start_time: string; end_time: string }) =>
    found.push({
      type,
      message: `${who} already has another lesson from ${formatWallClockTime12h(other.start_time)} to ${formatWallClockTime12h(other.end_time)} that day.`,
      conflictingLessonId: other.id,
    });

  const instructorLesson = await inTheWay('instructor_id', lesson.instructorId);
  if (instructorLesson) add('instructor_busy', (await nameIn('instructors', lesson.instructorId)) ?? 'The instructor', instructorLesson);

  const studentLesson = await inTheWay('student', lesson.studentId);
  if (studentLesson) add('student_busy', (await nameIn('students', lesson.studentId)) ?? 'The student', studentLesson);

  const carLesson = lesson.vehicleId ? await inTheWay('vehicle_id', lesson.vehicleId) : undefined;
  if (carLesson) {
    const { rows } = await db.query(
      `SELECT concat_ws(', ', NULLIF(concat_ws(' ', make, model), ''), license_plate) AS label FROM vehicles WHERE id = $1 AND tenant_id = $2`,
      [lesson.vehicleId, tenantId]
    );
    add('vehicle_busy', rows[0]?.label ? `The car (${rows[0].label})` : 'The car', carLesson);
  }
  return found;
};

/**
 * Validate a lesson booking (wrapper around checkSchedulingConflicts)
 */
export const validateLessonBooking = async (
  tenantId: string,
  instructorId: string,
  studentId: string,
  vehicleId: string | null,
  startTime: Date,
  endTime: Date,
  excludeLessonId?: string,
  db: Queryable = poolQueryable
): Promise<{ valid: boolean; conflicts: SchedulingConflict[] }> => {
  const conflicts = await checkSchedulingConflicts(
    tenantId,
    instructorId,
    studentId,
    vehicleId,
    startTime,
    endTime,
    excludeLessonId,
    db
  );

  return {
    valid: conflicts.length === 0,
    conflicts,
  };
};

/**
 * Find available slots ranked by proximity to a pickup zip code.
 *
 * Runs the (batched) 6D search across candidate instructors - either all
 * active instructors, or just `instructorId` if scoped to one - then, for
 * each slot, works out where the instructor would be coming from (their
 * last lesson that day ending before the slot, else their home zip) and
 * scores that against `pickupZip`. Slots are sorted by proximity score
 * (descending) then date/time (ascending), matching the ordering the
 * frontend previously computed client-side.
 */
// A custom range wider than this is rejected - bounds findRankedAvailableSlots's
// per-day, per-instructor scan against a pathological "anytime this year"
// query while still covering multi-month advance planning (state permit/
// road-test scheduling windows commonly run 3-6 months out).
export const MAX_DATE_RANGE_DAYS = 180;

export const findRankedAvailableSlots = async (
  request: RankedAvailabilityRequest
): Promise<RankedAvailabilityResult> => {
  const { tenantId, studentId, pickupZip, duration, startDate: requestedStart, endDate: requestedEnd, timePreference, instructorId, excludeLessonId, picked = [] } = request;

  const timezone = await resolveTimezone(tenantId);

  // "Tomorrow" and the search window's end both resolve in TENANT time, not
  // server "now" - the previous new Date() here was the single most
  // consequential server-local-time site in this file (see docs/
  // ARCHITECTURE.md's tenant-timezone section). When the caller omits an
  // explicit range, this is the same 14-day default that has always applied
  // (tomorrow through 13 days later).
  const startDateStr = requestedStart ?? tenantTomorrow(timezone);
  const endDateStr = requestedEnd ?? addTenantDays(startDateStr, 13, timezone);

  if (endDateStr < startDateStr) {
    throw new AppError('endDate must not be before startDate', 400);
  }
  const spanDays = (parseTenantDateOnly(endDateStr).getTime() - parseTenantDateOnly(startDateStr).getTime()) / (24 * 60 * 60 * 1000);
  if (spanDays > MAX_DATE_RANGE_DAYS) {
    throw new AppError(`Search range cannot exceed ${MAX_DATE_RANGE_DAYS} days`, 400);
  }

  // Candidate instructors: either just the one requested, or every active instructor
  let candidateInstructors: Array<{ id: string; full_name: string; zip_code: string | null }> = [];
  if (instructorId) {
    const result = await query(
      `SELECT id, full_name, zip_code FROM instructors WHERE id = $1 AND tenant_id = $2`,
      [instructorId, tenantId]
    );
    candidateInstructors = result.rows;
  } else {
    const result = await query(
      `SELECT id, full_name, zip_code FROM instructors WHERE tenant_id = $1 AND status = 'active'`,
      [tenantId]
    );
    candidateInstructors = result.rows;
  }

  const failedInstructors: string[] = [];
  const rankedSlots: RankedTimeSlot[] = [];

  if (candidateInstructors.length === 0) {
    return { slots: [], failedInstructors: [] };
  }

  const candidateIds = candidateInstructors.map((i) => i.id);

  // Each candidate's configured service-area zips, batched in one query. An
  // instructor absent from this map has no rows configured, which means
  // "serves everywhere" (Constraint B) - see inArea() below.
  const serviceAreasByInstructor = await getServiceAreasForInstructorsBatch(candidateIds, tenantId);

  const inArea = (instId: string): boolean => {
    const zips = serviceAreasByInstructor.get(instId);
    if (!zips || zips.length === 0) return true;
    return zips.includes(pickupZip);
  };

  // Lessons for all candidate instructors in the search window, used to work
  // out each instructor's "coming from" location for a given slot.
  // excludeLessonId drops the lesson being rescheduled from this too - its
  // own current slot shouldn't be used to compute where the instructor is
  // "coming from" for its own replacement slot.
  const lessonsResult = await query(
    // date::text - same timezone-audit fix as findAvailableSlots above
    // (this feeds ranked-slot ordering, not just raw conflict detection,
    // but the same day-shift risk applies).
    `SELECT instructor_id, date::text AS date, start_time, end_time, pickup_address
     FROM lessons
     WHERE instructor_id = ANY($1) AND tenant_id = $2
     AND date >= $3 AND date <= $4
     AND ${HOLDS_ITS_TIME_SQL}
     ${excludeLessonId ? 'AND id != $5' : ''}`,
    excludeLessonId
      ? [candidateIds, tenantId, startDateStr, endDateStr, excludeLessonId]
      : [candidateIds, tenantId, startDateStr, endDateStr]
  );
  const lessonsByInstructorDate = new Map<string, any[]>();
  const pickedRows = picked.map((p) => ({ instructor_id: p.instructorId, date: p.date, end_time: p.endTime, pickup_address: p.pickupAddress }));
  for (const row of [...lessonsResult.rows, ...pickedRows]) {
    const dateKey: string = row.date;
    const key = `${row.instructor_id}|${dateKey}`;
    const existing = lessonsByInstructorDate.get(key) || [];
    existing.push(row);
    lessonsByInstructorDate.set(key, existing);
  }

  // Determine an instructor's starting point (zip) for a given slot: the
  // pickup zip of their most recent lesson that day ending before the slot
  // starts, else their home zip.
  const getInstructorStartingPoint = (
    instId: string,
    slotDate: string,
    slotStartTime: string
  ): { zip: string | null; comingFrom: 'home' | 'lesson' } => {
    const instructor = candidateInstructors.find((i) => i.id === instId);
    const homeZip = instructor?.zip_code || null;

    const slotStartMinutes = timeToMinutes(
      slotStartTime.includes('T')
        ? formatInTenantZone(new Date(slotStartTime), timezone, 'HH:mm')
        : slotStartTime.slice(0, 5)
    );

    // Single linear pass over the shared (unfiltered) array stored in
    // lessonsByInstructorDate - deliberately no .filter()/.sort() here, so
    // this can never mutate the Map's stored arrays no matter how the
    // surrounding code changes later.
    const lessonsOnDate = lessonsByInstructorDate.get(`${instId}|${slotDate}`) || [];

    let mostRecent: (typeof lessonsOnDate)[number] | null = null;
    let mostRecentEndMinutes = -Infinity;
    for (const lesson of lessonsOnDate) {
      if (!lesson.end_time) continue;
      const endMinutes = timeToMinutes(lesson.end_time.slice(0, 5));
      if (endMinutes <= slotStartMinutes && endMinutes > mostRecentEndMinutes) {
        mostRecent = lesson;
        mostRecentEndMinutes = endMinutes;
      }
    }

    if (!mostRecent) {
      return { zip: homeZip, comingFrom: 'home' };
    }

    const previousZip = extractZipCode(mostRecent.pickup_address);

    return { zip: previousZip || homeZip, comingFrom: 'lesson' };
  };

  const filterByTimePreference = (slots: TimeSlot[]): TimeSlot[] => {
    if (!timePreference || timePreference === 'any') return slots;
    return slots.filter((slot) => {
      const hour = slot.startTime.includes('T')
        ? parseInt(formatInTenantZone(new Date(slot.startTime), timezone, 'HH'), 10)
        : parseInt(slot.startTime.split(':')[0], 10);
      switch (timePreference) {
        case 'morning':
          return hour >= 6 && hour < 12;
        case 'afternoon':
          return hour >= 12 && hour < 17;
        case 'evening':
          return hour >= 17 && hour < 21;
        default:
          return true;
      }
    });
  };

  // Once for everybody: the cars are the whole school's.
  const hasCar = await readCarsForSearch(tenantId, { from: startDateStr, to: endDateStr, excludeLessonId });

  for (const instructor of candidateInstructors) {
    try {
      const slots = await findAvailableSlots({
        tenantId,
        instructorId: instructor.id,
        startDate: startDateStr,
        endDate: endDateStr,
        duration,
        studentId,
        timezone,
        excludeLessonId,
        hasCar,
        picked,
      });

      const filteredSlots = filterByTimePreference(slots);

      for (const slot of filteredSlots) {
        const { zip, comingFrom } = getInstructorStartingPoint(instructor.id, slot.date, slot.startTime);
        const proximityScore = calculateProximityScore(zip, pickupZip);

        rankedSlots.push({
          ...slot,
          proximityScore,
          instructorName: instructor.full_name,
          instructorZip: zip,
          comingFrom,
          outsideServiceArea: !inArea(instructor.id),
        });
      }
    } catch (err) {
      failedInstructors.push(instructor.id);
    }
  }

  // Service area is a ranking signal, never a filter (Constraint A: this is
  // the only place area membership affects the result - no second search
  // path). A previous version filtered to in-area slots and fell back to
  // everyone only when that set was completely empty - but an unconfigured
  // instructor always counts as in-area (Constraint B), so a single
  // unconfigured candidate kept the filtered set non-empty forever, and any
  // instructor who DID configure a service area could be silently excluded
  // from every search, even as the closest match. All slots are always
  // returned now; in-area slots simply sort above out-of-area ones, and
  // proximity-then-date ordering is preserved within each group.
  rankedSlots.sort((a, b) => {
    if (a.outsideServiceArea !== b.outsideServiceArea) {
      return a.outsideServiceArea ? 1 : -1;
    }
    if (b.proximityScore !== a.proximityScore) {
      return b.proximityScore - a.proximityScore;
    }
    return new Date(a.startTime).getTime() - new Date(b.startTime).getTime();
  });

  return { slots: rankedSlots, failedInstructors };
};
