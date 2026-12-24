import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';
import { formatInTenantZone } from '../utils/tenantTime';

vi.mock('../config/database', () => ({ query: mockQuery }));

const TENANT_ID = 'tenant-abc';
const INSTRUCTOR_ID = 'instructor-1';
const STUDENT_ID = 'student-1';
const VEHICLE_ID = 'vehicle-1';

const SETTINGS_ROW = {
  id: 'settings-1',
  tenant_id: TENANT_ID,
  buffer_time_between_lessons: 30,
  buffer_time_before_first_lesson: 0,
  buffer_time_after_last_lesson: 0,
  min_hours_advance_booking: 0,
  max_days_advance_booking: 90,
  default_lesson_duration: 120,
  default_max_students_per_day: 3,
  lesson_duration_templates: null,
  allow_back_to_back_lessons: false,
  default_work_start_time: '09:00:00',
  default_work_end_time: '17:00:00',
  created_at: new Date(),
  updated_at: new Date(),
};

// schedulingService now resolves the tenant's timezone (getTenantSettings,
// a query against tenant_settings - a different table from scheduling_
// settings above) before every date computation. Pinned to Pacific - slot-
// time assertions read the hour back via formatInTenantZone(..., 'America/
// Los_Angeles', 'H'), not new Date(...).getHours() (which reads the
// PROCESS's local hour, not the tenant's, and silently asserted the wrong
// thing whenever the process itself wasn't also Pacific - e.g. under CI's
// TZ=UTC). The hostile-clock coverage proving this works under OTHER
// timezones lives in tenantTimeHostileClock.test.ts.
const TENANT_SETTINGS_ROW = {
  id: 'tenant-settings-1',
  tenant_id: TENANT_ID,
  timezone: 'America/Los_Angeles',
  max_lessons_per_student_per_day: 1,
};

const slotHour = (isoString: string) => Number(formatInTenantZone(new Date(isoString), 'America/Los_Angeles', 'H'));

const AVAILABLE_ROW = { id: 'avail-1', start_time: '09:00:00', end_time: '17:00:00' };

/**
 * checkSchedulingConflicts issues these queries in order (with vehicleId and
 * studentId both provided):
 *   1. getTenantSettings -> SELECT tenant_settings (timezone)
 *   2. getSchedulingSettings -> SELECT scheduling_settings
 *   3. availability check
 *   4. capacity check (daily lesson count vs max_students)
 *   5. time-off check
 *   6. instructor-overlap check
 *   7. buffer-violation check
 *   8. vehicle lookup (ownership_type)
 *   9. vehicle-overlap check (only if vehicle is school-owned / no owner)
 *   10. student-overlap check
 *   11. getTenantSettings -> SELECT tenant_settings (max_lessons_per_student_per_day)
 *   12. student daily-count check
 *
 * Each test configures only the calls relevant to what it wants to assert;
 * unlisted calls default to "no rows"/zero-count (no conflict) via the
 * fallback below.
 */
function mockConflictSequence(overrides: Partial<{
  availability: any[];
  dailyLessonCount: number;
  timeOff: any[];
  instructorOverlap: any[];
  bufferViolation: any[];
  vehicleLookup: any[];
  vehicleOverlap: any[];
  studentOverlap: any[];
  studentDailyCount: number;
  tenantSettings: typeof TENANT_SETTINGS_ROW;
}> = {}) {
  mockQuery.mockReset();
  mockQuery
    .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW])) // getTenantSettings (timezone)
    .mockResolvedValueOnce(queryResult([SETTINGS_ROW])) // getSchedulingSettings
    .mockResolvedValueOnce(queryResult(overrides.availability ?? [AVAILABLE_ROW])) // availability
    .mockResolvedValueOnce(queryResult([{ count: String(overrides.dailyLessonCount ?? 0) }])) // capacity count
    .mockResolvedValueOnce(queryResult(overrides.timeOff ?? [])) // time off
    .mockResolvedValueOnce(queryResult(overrides.instructorOverlap ?? [])) // instructor overlap
    .mockResolvedValueOnce(queryResult(overrides.bufferViolation ?? [])) // buffer violation
    .mockResolvedValueOnce(queryResult(overrides.vehicleLookup ?? [{ ownership_type: 'school_owned', owner_instructor_id: null }])) // vehicle lookup
    .mockResolvedValueOnce(queryResult(overrides.vehicleOverlap ?? [])) // vehicle overlap
    .mockResolvedValueOnce(queryResult(overrides.studentOverlap ?? [])) // student overlap
    .mockResolvedValueOnce(queryResult([overrides.tenantSettings ?? TENANT_SETTINGS_ROW])) // getTenantSettings (max_lessons_per_student_per_day)
    .mockResolvedValueOnce(queryResult([{ count: String(overrides.studentDailyCount ?? 0) }])); // student daily count
}

describe('scheduling conflict detection', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('detects instructor already booked (instructor_busy)', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    mockConflictSequence({ instructorOverlap: [{ id: 'lesson-existing' }] });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );

    expect(conflicts).toContainEqual(
      expect.objectContaining({ type: 'instructor_busy', conflictingLessonId: 'lesson-existing' })
    );
  });

  it('detects vehicle already booked (vehicle_busy)', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    mockConflictSequence({ vehicleOverlap: [{ id: 'lesson-vehicle-conflict' }] });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );

    expect(conflicts).toContainEqual(
      expect.objectContaining({ type: 'vehicle_busy', conflictingLessonId: 'lesson-vehicle-conflict' })
    );
  });

  it('detects student already booked (student_busy)', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    mockConflictSequence({ studentOverlap: [{ id: 'lesson-student-conflict' }] });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );

    expect(conflicts).toContainEqual(
      expect.objectContaining({ type: 'student_busy', conflictingLessonId: 'lesson-student-conflict' })
    );
  });

  it('rejects a second lesson for the same student on the same day, even at a non-overlapping time (student_daily_limit)', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    // Tenant default max_lessons_per_student_per_day is 1 (TENANT_SETTINGS_ROW);
    // student already has 1 non-cancelled lesson that day, at a different time.
    mockConflictSequence({ studentDailyCount: 1 });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T14:00:00'),
      new Date('2026-08-03T16:00:00')
    );

    expect(conflicts).toContainEqual(expect.objectContaining({ type: 'student_daily_limit' }));
  });

  it('does not report student_daily_limit when the student has no lessons that day', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    mockConflictSequence({ studentDailyCount: 0 });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T14:00:00'),
      new Date('2026-08-03T16:00:00')
    );

    expect(conflicts).not.toContainEqual(expect.objectContaining({ type: 'student_daily_limit' }));
  });

  it('a tenant with max_lessons_per_student_per_day set to 2 allows a second lesson the same day', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    mockConflictSequence({
      studentDailyCount: 1,
      tenantSettings: { ...TENANT_SETTINGS_ROW, max_lessons_per_student_per_day: 2 },
    });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T14:00:00'),
      new Date('2026-08-03T16:00:00')
    );

    expect(conflicts).not.toContainEqual(expect.objectContaining({ type: 'student_daily_limit' }));
  });

  it('a tenant with max_lessons_per_student_per_day set to 2 rejects a third lesson the same day', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    mockConflictSequence({
      studentDailyCount: 2,
      tenantSettings: { ...TENANT_SETTINGS_ROW, max_lessons_per_student_per_day: 2 },
    });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T14:00:00'),
      new Date('2026-08-03T16:00:00')
    );

    expect(conflicts).toContainEqual(expect.objectContaining({ type: 'student_daily_limit' }));
  });

  it('student daily-limit check excludes excludeLessonId, so rescheduling a student\'s only lesson within its own day still works', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    const RESCHEDULED_LESSON_ID = 'lesson-being-rescheduled';

    // Student has exactly 1 lesson that day (the default cap), but it IS the
    // one being rescheduled - excluding it should bring the count to 0.
    mockQuery.mockReset();
    mockQuery
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW])) // getTenantSettings (timezone)
      .mockResolvedValueOnce(queryResult([SETTINGS_ROW])) // getSchedulingSettings
      .mockResolvedValueOnce(queryResult([AVAILABLE_ROW])) // availability
      .mockResolvedValueOnce(queryResult([{ count: '0' }])) // capacity count
      .mockResolvedValueOnce(queryResult([])) // time off
      .mockResolvedValueOnce(queryResult([])) // instructor overlap
      .mockResolvedValueOnce(queryResult([])) // buffer violation
      .mockResolvedValueOnce(queryResult([{ ownership_type: 'school_owned', owner_instructor_id: null }])) // vehicle lookup
      .mockResolvedValueOnce(queryResult([])) // vehicle overlap
      .mockResolvedValueOnce(queryResult([])) // student overlap
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW])) // getTenantSettings (max_lessons_per_student_per_day)
      .mockResolvedValueOnce(queryResult([{ count: '0' }])); // student daily count (excludeLessonId applied)

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T14:00:00'),
      new Date('2026-08-03T16:00:00'),
      RESCHEDULED_LESSON_ID
    );

    expect(conflicts).not.toContainEqual(expect.objectContaining({ type: 'student_daily_limit' }));

    // Confirm the daily-count query actually received the exclusion
    // (index 11: ...student overlap, getTenantSettings, THEN daily count)
    const dailyCountCall = mockQuery.mock.calls[11];
    expect(dailyCountCall[0]).toContain('id !=');
    expect(dailyCountCall[1]).toContain(RESCHEDULED_LESSON_ID);
  });

  it('detects buffer-time violation (allowBackToBackLessons: false)', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    // 10:00-12:00 UTC is 03:00-05:00 at the school; this lesson ends 15 minutes before.
    mockConflictSequence({ bufferViolation: [{ id: 'lesson-too-close', start_time: '01:45:00', end_time: '02:45:00' }] });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );

    expect(conflicts).toContainEqual(
      expect.objectContaining({ type: 'buffer_violation', conflictingLessonId: 'lesson-too-close' })
    );
  });

  it('detects instructor time-off collision (time_off)', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    mockConflictSequence({
      timeOff: [{ id: 'timeoff-1', start_time: null, end_time: null }],
    });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );

    expect(conflicts).toContainEqual(
      expect.objectContaining({ type: 'time_off', conflictingTimeOffId: 'timeoff-1' })
    );
  });

  it('rejects a booking beyond daily capacity even when the time itself is free (capacity_reached)', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    // AVAILABLE_ROW has no max_students override, so the tenant default (3) applies.
    // Instructor already has 3 non-cancelled lessons that day -> at capacity.
    mockConflictSequence({ dailyLessonCount: 3 });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );

    expect(conflicts).toContainEqual(expect.objectContaining({ type: 'capacity_reached' }));
  });

  it('does not report capacity_reached when the instructor is under the daily max', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    mockConflictSequence({ dailyLessonCount: 2 });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );

    expect(conflicts).not.toContainEqual(expect.objectContaining({ type: 'capacity_reached' }));
  });

  it('capacity check excludes excludeLessonId, so rescheduling one of the instructor\'s own lessons at max capacity succeeds', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');
    const RESCHEDULED_LESSON_ID = 'lesson-being-rescheduled';

    // Instructor is at the tenant default capacity (3), but one of those 3
    // lessons IS the one being rescheduled - excluding it should bring the
    // count to 2, under the cap of 3.
    mockQuery.mockReset();
    mockQuery
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW])) // getTenantSettings (timezone)
      .mockResolvedValueOnce(queryResult([SETTINGS_ROW])) // getSchedulingSettings
      .mockResolvedValueOnce(queryResult([AVAILABLE_ROW])) // availability
      .mockResolvedValueOnce(queryResult([{ count: '2' }])) // capacity count (excludeLessonId applied)
      .mockResolvedValueOnce(queryResult([])) // time off
      .mockResolvedValueOnce(queryResult([])) // instructor overlap
      .mockResolvedValueOnce(queryResult([])) // buffer violation
      .mockResolvedValueOnce(queryResult([{ ownership_type: 'school_owned', owner_instructor_id: null }])) // vehicle lookup
      .mockResolvedValueOnce(queryResult([])) // vehicle overlap
      .mockResolvedValueOnce(queryResult([])) // student overlap
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW])) // getTenantSettings (max_lessons_per_student_per_day)
      .mockResolvedValueOnce(queryResult([{ count: '0' }])); // student daily count

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T14:00:00'),
      new Date('2026-08-03T16:00:00'),
      RESCHEDULED_LESSON_ID
    );

    expect(conflicts).not.toContainEqual(expect.objectContaining({ type: 'capacity_reached' }));

    // Confirm the capacity-count query actually received the exclusion
    // (index 3: getTenantSettings, getSchedulingSettings, availability, THEN capacity count)
    const capacityCountCall = mockQuery.mock.calls[3];
    expect(capacityCountCall[0]).toContain('id !=');
    expect(capacityCountCall[1]).toContain(RESCHEDULED_LESSON_ID);
  });

  it('booking a NEW lesson at max capacity still fails, even though excludeLessonId is supported', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');

    // No excludeLessonId passed (this is a brand-new booking, not a
    // reschedule) - instructor already has 3 lessons that day, at the cap.
    mockConflictSequence({ dailyLessonCount: 3 });

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T14:00:00'),
      new Date('2026-08-03T16:00:00')
    );

    expect(conflicts).toContainEqual(expect.objectContaining({ type: 'capacity_reached' }));
  });

  it('enforces the correct per-block max_students for a split-shift instructor (morning cap 2, evening cap 4)', async () => {
    const { checkSchedulingConflicts } = await import('../services/schedulingService');

    // Morning block 09:00-12:00, max 2; evening block 17:00-20:00, max 4.
    // A lesson request at 18:00-20:00 falls inside the evening block only -
    // the WHERE clause on the availability query already filters to
    // containing blocks, but with an explicit ORDER BY the row is now
    // deterministic even if more than one block could match.
    mockQuery.mockReset();
    mockQuery
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW])) // getTenantSettings (timezone)
      .mockResolvedValueOnce(queryResult([SETTINGS_ROW])) // getSchedulingSettings
      .mockResolvedValueOnce(
        queryResult([{ id: 'avail-evening', start_time: '17:00:00', end_time: '20:00:00', max_students: 4 }])
      ) // availability - only the evening block matches the requested window
      .mockResolvedValueOnce(queryResult([{ count: '3' }])) // capacity count: 3 lessons already booked today
      .mockResolvedValueOnce(queryResult([])) // time off
      .mockResolvedValueOnce(queryResult([])) // instructor overlap
      .mockResolvedValueOnce(queryResult([])) // buffer violation
      .mockResolvedValueOnce(queryResult([{ ownership_type: 'school_owned', owner_instructor_id: null }])) // vehicle lookup
      .mockResolvedValueOnce(queryResult([])) // vehicle overlap
      .mockResolvedValueOnce(queryResult([])) // student overlap
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW])) // getTenantSettings (max_lessons_per_student_per_day)
      .mockResolvedValueOnce(queryResult([{ count: '0' }])); // student daily count

    // 3 lessons booked, evening cap is 4 -> under capacity, should succeed
    const conflictsUnderCap = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T18:00:00'),
      new Date('2026-08-03T20:00:00')
    );
    expect(conflictsUnderCap).not.toContainEqual(expect.objectContaining({ type: 'capacity_reached' }));

    // Same evening block (cap 4), but now 4 lessons already booked -> at capacity
    mockQuery.mockReset();
    mockQuery
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW]))
      .mockResolvedValueOnce(queryResult([SETTINGS_ROW]))
      .mockResolvedValueOnce(
        queryResult([{ id: 'avail-evening', start_time: '17:00:00', end_time: '20:00:00', max_students: 4 }])
      )
      .mockResolvedValueOnce(queryResult([{ count: '4' }]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([{ ownership_type: 'school_owned', owner_instructor_id: null }]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW]))
      .mockResolvedValueOnce(queryResult([{ count: '0' }]));

    const conflictsAtCap = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T18:00:00'),
      new Date('2026-08-03T20:00:00')
    );
    expect(conflictsAtCap).toContainEqual(expect.objectContaining({ type: 'capacity_reached' }));

    // A morning-block request (09:00-11:00, cap 2) with only 2 lessons
    // booked hits ITS OWN lower cap, even though the evening block's cap is 4
    mockQuery.mockReset();
    mockQuery
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW]))
      .mockResolvedValueOnce(queryResult([SETTINGS_ROW]))
      .mockResolvedValueOnce(
        queryResult([{ id: 'avail-morning', start_time: '09:00:00', end_time: '12:00:00', max_students: 2 }])
      ) // only the morning block matches a 09:00-11:00 request
      .mockResolvedValueOnce(queryResult([{ count: '2' }])) // 2 lessons already booked -> at the morning cap
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([{ ownership_type: 'school_owned', owner_instructor_id: null }]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW]))
      .mockResolvedValueOnce(queryResult([{ count: '0' }]));

    const conflictsMorningAtCap = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T09:00:00'),
      new Date('2026-08-03T11:00:00')
    );
    expect(conflictsMorningAtCap).toContainEqual(expect.objectContaining({ type: 'capacity_reached' }));
  });

  it('reports no conflicts on the happy path', async () => {
    const { checkSchedulingConflicts, validateLessonBooking } = await import('../services/schedulingService');
    mockConflictSequence();

    const conflicts = await checkSchedulingConflicts(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );
    expect(conflicts).toEqual([]);

    mockConflictSequence();
    const result = await validateLessonBooking(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      VEHICLE_ID,
      new Date('2026-08-03T10:00:00'),
      new Date('2026-08-03T12:00:00')
    );
    expect(result).toEqual({ valid: true, conflicts: [] });
  });
});

/**
 * findAvailableSlots (batched) issues these queries in order, regardless of
 * how many days/instructors are in the request:
 *   1. getTenantSettings -> SELECT tenant_settings (timezone)
 *   2. getSchedulingSettings -> SELECT scheduling_settings
 *   3. getTenantSettings -> SELECT tenant_settings (max_lessons_per_student_per_day) - only if studentId is provided
 *   4. availability for all candidate instructors (all days at once)
 *   5. time-off for all candidate instructors (whole date range)
 *   6. lessons for all candidate instructors (whole date range)
 *   7. student's own lessons in range (only if studentId is provided)
 */
function mockSlotsSequence(overrides: Partial<{
  availability: any[];
  timeOff: any[];
  lessons: any[];
  studentLessons: any[];
  hasStudentId: boolean;
  maxLessonsPerStudentPerDay: number;
}> = {}) {
  mockQuery.mockReset();
  mockQuery
    .mockResolvedValueOnce(queryResult([TENANT_SETTINGS_ROW]))
    .mockResolvedValueOnce(queryResult([SETTINGS_ROW]));
  if (overrides.studentLessons !== undefined || overrides.hasStudentId) {
    mockQuery.mockResolvedValueOnce(
      queryResult([{ ...TENANT_SETTINGS_ROW, max_lessons_per_student_per_day: overrides.maxLessonsPerStudentPerDay ?? 1 }])
    ); // getTenantSettings (max_lessons_per_student_per_day)
  }
  mockQuery
    .mockResolvedValueOnce(queryResult(overrides.availability ?? []))
    .mockResolvedValueOnce(queryResult(overrides.timeOff ?? []))
    .mockResolvedValueOnce(queryResult(overrides.lessons ?? []));
  if (overrides.studentLessons !== undefined) {
    mockQuery.mockResolvedValueOnce(queryResult(overrides.studentLessons));
  }
}

describe('findAvailableSlots - student dimension', () => {
  // The fixtures' day, 2026-08-03, is still to come: started times are never offered.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-01T12:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  beforeEach(() => {
    resetMockQuery();
  });

  it('never offers a slot overlapping the student\'s own existing lesson', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    // maxLessonsPerStudentPerDay: 2 - this test is specifically about the
    // TIME-overlap exclusion mechanism (a separate rule from the daily
    // limit); at the default cap of 1, the whole day would be skipped by
    // the daily-limit check before overlap exclusion ever ran.
    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00', max_students: 3 },
      ],
      studentLessons: [{ date: '2026-08-03', start_time: '09:00:00', end_time: '11:00:00' }],
      maxLessonsPerStudentPerDay: 2,
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
      studentId: STUDENT_ID,
    });

    // Buffer is 30 (SETTINGS_ROW), so theoretical slots are 9:00-11:00, 11:30-1:30, 2:00-4:00.
    // The student already has 9:00-11:00 booked, so that slot must be excluded.
    const slotStartHours = slots.map((s) => slotHour(s.startTime));
    expect(slotStartHours).not.toContain(9);
    expect(slots.length).toBeGreaterThan(0);
  });

  it('still offers a non-overlapping slot for the same student/day', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    // maxLessonsPerStudentPerDay: 2, for the same reason as the test above -
    // isolates the overlap-exclusion mechanism from the daily-limit check.
    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00', max_students: 3 },
      ],
      studentLessons: [{ date: '2026-08-03', start_time: '09:00:00', end_time: '11:00:00' }],
      maxLessonsPerStudentPerDay: 2,
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
      studentId: STUDENT_ID,
    });

    const slotStartHours = slots.map((s) => slotHour(s.startTime));
    expect(slotStartHours).toContain(11); // 11:30 local -> hour 11, still offered
  });
});

// One lesson per student per day (tenant_settings.max_lessons_per_student_
// per_day, default 1): slot search must exclude an entire day once the
// student is already at the cap for it, regardless of whether the
// theoretical slot's own time overlaps the existing lesson - a distinct,
// stronger rule than the time-overlap exclusion tested above.
describe('findAvailableSlots - student daily limit', () => {
  // The fixtures' day, 2026-08-03, is still to come: started times are never offered.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-01T12:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  beforeEach(() => {
    resetMockQuery();
  });

  it('omits a day entirely once the student already has a lesson that day (default cap of 1)', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00', max_students: 3 },
      ],
      // The student's existing lesson (2-4pm) does not overlap the
      // morning slots at all - a pure time-overlap check would still
      // offer 9-11am. The daily limit must exclude the whole day anyway.
      studentLessons: [{ date: '2026-08-03', start_time: '14:00:00', end_time: '16:00:00' }],
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
      studentId: STUDENT_ID,
    });

    expect(slots).toEqual([]);
  });

  it('a tenant with the limit set to 2 still offers slots on a day the student already has one lesson', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00', max_students: 3 },
      ],
      studentLessons: [{ date: '2026-08-03', start_time: '14:00:00', end_time: '16:00:00' }],
      maxLessonsPerStudentPerDay: 2,
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
      studentId: STUDENT_ID,
    });

    expect(slots.length).toBeGreaterThan(0);
  });

  it('does not apply the daily limit when no studentId is given (instructor-only/general search)', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    // hasStudentId: false (the default) - findAvailableSlots must not call
    // getTenantSettings for the daily-limit check at all when there's no
    // student to check it against.
    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00', max_students: 3 },
      ],
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
    });

    expect(slots.length).toBeGreaterThan(0);
  });
});

describe('findAvailableSlots - split shifts', () => {
  // The fixtures' day, 2026-08-03, is still to come: started times are never offered.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-01T12:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  beforeEach(() => {
    resetMockQuery();
  });

  it('offers slots in both a morning and an evening block for the same instructor/day', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '12:00:00', max_students: 1 },
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '17:00:00', end_time: '20:00:00', max_students: 1 },
      ],
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
    });

    const slotStartHours = slots.map((s) => slotHour(s.startTime)).sort((a, b) => a - b);
    expect(slotStartHours).toEqual([9, 17]);
  });

  it('never generates a slot that runs past its own block\'s end_time', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    // A tight 09:00-11:00 block with a 120-minute duration fits exactly one
    // slot (9:00-11:00) - max_students of 3 should NOT force a second slot
    // that would run past 11:00.
    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '11:00:00', max_students: 3 },
      ],
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
    });

    expect(slots).toHaveLength(1);
    expect(slotHour(slots[0].startTime)).toBe(9);
  });
});

describe('findAvailableSlots - partial-day time off', () => {
  // The fixtures' day, 2026-08-03, is still to come: started times are never offered.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-01T12:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  beforeEach(() => {
    resetMockQuery();
  });

  it('blocks the whole day when the time-off row has no start_time/end_time', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00', max_students: 3 },
      ],
      timeOff: [
        { instructor_id: INSTRUCTOR_ID, start_date: '2026-08-03', end_date: '2026-08-03', start_time: null, end_time: null },
      ],
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
    });

    expect(slots).toEqual([]);
  });

  it('only excludes slots overlapping a partial-day time-off window, leaving others available', async () => {
    const { findAvailableSlots } = await import('../services/schedulingService');

    // Theoretical slots: 9:00-11:00, 11:30-1:30, 2:00-4:00. Time off 9:00-11:00
    // should only remove the first slot.
    mockSlotsSequence({
      availability: [
        { instructor_id: INSTRUCTOR_ID, day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00', max_students: 3 },
      ],
      timeOff: [
        { instructor_id: INSTRUCTOR_ID, start_date: '2026-08-03', end_date: '2026-08-03', start_time: '09:00:00', end_time: '11:00:00' },
      ],
    });

    const slots = await findAvailableSlots({
      tenantId: TENANT_ID,
      instructorId: INSTRUCTOR_ID,
      startDate: new Date('2026-08-03T12:00:00Z'),
      endDate: new Date('2026-08-03T12:00:00Z'),
      duration: 120,
    });

    const slotStartHours = slots.map((s) => slotHour(s.startTime));
    expect(slotStartHours).not.toContain(9);
    expect(slots.length).toBeGreaterThan(0);
  });
});
