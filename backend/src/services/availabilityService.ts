/**
 * Availability Service
 * Manages instructor availability schedules and time off
 */

import { query, getClient } from '../config/database';
import { Queryable, poolQueryable } from './balanceService';
import { InstructorAvailability, InstructorTimeOff, SchedulingSettings } from '../types';
import { AppError } from '../middleware/errorHandler';
import { createLogger } from '../utils/logger';

const logger = createLogger('AvailabilityService');

// =====================================================
// HELPER FUNCTIONS
// =====================================================

/**
 * Transform snake_case database row to camelCase TypeScript object
 */
const transformAvailability = (row: any): InstructorAvailability => ({
  id: row.id,
  tenantId: row.tenant_id,
  instructorId: row.instructor_id,
  dayOfWeek: row.day_of_week,
  startTime: row.start_time,
  endTime: row.end_time,
  maxStudents: row.max_students,
  isActive: row.is_active,
  notes: row.notes,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

// =====================================================
// INSTRUCTOR AVAILABILITY (RECURRING SCHEDULE)
// =====================================================

export const getInstructorAvailability = async (
  instructorId: string,
  tenantId: string
): Promise<InstructorAvailability[]> => {
  logger.debug('Fetching instructor availability', { tenantId, instructorId });

  const result = await query(
    `SELECT * FROM instructor_availability
     WHERE instructor_id = $1 AND tenant_id = $2 AND is_active = true
     ORDER BY day_of_week, start_time`,
    [instructorId, tenantId]
  );

  logger.debug('Successfully fetched instructor availability', {
    tenantId,
    instructorId,
    count: result.rows.length,
  });

  return result.rows.map(transformAvailability);
};

export const getAllInstructorsAvailability = async (
  tenantId: string
): Promise<InstructorAvailability[]> => {
  logger.debug('Fetching all instructors availability', { tenantId });

  const result = await query(
    `SELECT * FROM instructor_availability
     WHERE tenant_id = $1 AND is_active = true
     ORDER BY instructor_id, day_of_week, start_time`,
    [tenantId]
  );

  logger.debug('Successfully fetched all instructors availability', {
    tenantId,
    count: result.rows.length,
  });

  return result.rows.map(transformAvailability);
};

export const createAvailability = async (
  tenantId: string,
  instructorId: string,
  data: {
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    maxStudents?: number | null;
  }
): Promise<InstructorAvailability> => {
  logger.info('Creating instructor availability', {
    tenantId,
    instructorId,
    dayOfWeek: data.dayOfWeek,
    startTime: data.startTime,
    endTime: data.endTime,
  });

  // Validate instructor belongs to tenant
  const instructorCheck = await query(
    'SELECT id FROM instructors WHERE id = $1 AND tenant_id = $2',
    [instructorId, tenantId]
  );
  if (instructorCheck.rows.length === 0) {
    logger.error('Instructor not found for availability creation', undefined, {
      tenantId,
      instructorId,
    });
    throw new AppError('Instructor not found or does not belong to this organization', 404);
  }

  // Validate day of week
  if (data.dayOfWeek < 0 || data.dayOfWeek > 6) {
    logger.warn('Invalid day of week for availability', {
      tenantId,
      instructorId,
      dayOfWeek: data.dayOfWeek,
    });
    throw new AppError('dayOfWeek must be between 0 (Sunday) and 6 (Saturday)', 400);
  }

  // Validate time format and logic
  if (data.startTime >= data.endTime) {
    logger.warn('Invalid time range for availability', {
      tenantId,
      instructorId,
      startTime: data.startTime,
      endTime: data.endTime,
    });
    throw new AppError('startTime must be before endTime', 400);
  }

  // instructor_availability has no `notes` column in any migration; writing
  // it made this insert fail on every migrated database
  // (fix/health-check-and-small-fixes). A `notes` field sent by a client is
  // ignored.
  const result = await query(
    `INSERT INTO instructor_availability (
      tenant_id, instructor_id, day_of_week, start_time, end_time, max_students
    ) VALUES ($1, $2, $3, $4, $5, $6)
    RETURNING *`,
    [tenantId, instructorId, data.dayOfWeek, data.startTime, data.endTime, data.maxStudents ?? null]
  );

  const availability = transformAvailability(result.rows[0]);
  logger.info('Successfully created instructor availability', {
    tenantId,
    instructorId,
    availabilityId: availability.id,
  });

  return availability;
};

export const updateAvailability = async (
  id: string,
  tenantId: string,
  data: Partial<{
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    maxStudents: number | null;
    isActive: boolean;
  }>
): Promise<InstructorAvailability> => {
  logger.debug('Updating instructor availability', {
    tenantId,
    availabilityId: id,
    updates: Object.keys(data),
  });

  const fields: string[] = [];
  const values: any[] = [];
  let paramCount = 1;

  if (data.dayOfWeek !== undefined) {
    if (data.dayOfWeek < 0 || data.dayOfWeek > 6) {
      logger.warn('Invalid day of week for availability update', {
        tenantId,
        availabilityId: id,
        dayOfWeek: data.dayOfWeek,
      });
      throw new AppError('dayOfWeek must be between 0 (Sunday) and 6 (Saturday)', 400);
    }
    fields.push(`day_of_week = $${paramCount++}`);
    values.push(data.dayOfWeek);
  }
  if (data.startTime !== undefined) {
    fields.push(`start_time = $${paramCount++}`);
    values.push(data.startTime);
  }
  if (data.endTime !== undefined) {
    fields.push(`end_time = $${paramCount++}`);
    values.push(data.endTime);
  }
  if (data.maxStudents !== undefined) {
    fields.push(`max_students = $${paramCount++}`);
    values.push(data.maxStudents);
  }
  if (data.isActive !== undefined) {
    fields.push(`is_active = $${paramCount++}`);
    values.push(data.isActive);
  }
  // No `notes` branch: the column does not exist (see createAvailability).

  if (fields.length === 0) {
    logger.warn('No fields provided for availability update', {
      tenantId,
      availabilityId: id,
    });
    throw new AppError('No fields to update', 400);
  }

  values.push(id, tenantId);

  const result = await query(
    `UPDATE instructor_availability SET ${fields.join(', ')}
     WHERE id = $${paramCount} AND tenant_id = $${paramCount + 1}
     RETURNING *`,
    values
  );

  if (result.rows.length === 0) {
    logger.warn('Availability not found for update', {
      tenantId,
      availabilityId: id,
    });
    throw new AppError('Availability not found', 404);
  }

  logger.info('Successfully updated instructor availability', {
    tenantId,
    availabilityId: id,
  });

  return transformAvailability(result.rows[0]);
};

export const deleteAvailability = async (
  id: string,
  tenantId: string
): Promise<void> => {
  logger.info('Deleting instructor availability (soft delete)', {
    tenantId,
    availabilityId: id,
  });

  // Soft delete - set is_active to false
  const result = await query(
    `UPDATE instructor_availability SET is_active = false
     WHERE id = $1 AND tenant_id = $2
     RETURNING id`,
    [id, tenantId]
  );

  if (result.rows.length === 0) {
    logger.warn('Availability not found for deletion', {
      tenantId,
      availabilityId: id,
    });
    throw new AppError('Availability not found', 404);
  }

  logger.info('Successfully deleted instructor availability', {
    tenantId,
    availabilityId: id,
  });
};

export const setInstructorSchedule = async (
  tenantId: string,
  instructorId: string,
  schedule: Array<{
    dayOfWeek: number;
    startTime: string;
    endTime: string;
  }>
): Promise<InstructorAvailability[]> => {
  logger.info('Setting instructor schedule', {
    tenantId,
    instructorId,
    scheduleEntries: schedule.length,
  });

  // Validate instructor
  const instructorCheck = await query(
    'SELECT id FROM instructors WHERE id = $1 AND tenant_id = $2',
    [instructorId, tenantId]
  );
  if (instructorCheck.rows.length === 0) {
    logger.error('Instructor not found for schedule setting', undefined, {
      tenantId,
      instructorId,
    });
    throw new AppError('Instructor not found or does not belong to this organization', 404);
  }

  // Deactivate-then-insert runs as ONE transaction (all or nothing): if any
  // insert fails part-way, the deactivation and every earlier insert roll
  // back, so the instructor keeps exactly the hours they had before
  // (fix/availability-roles-and-transaction, docs/ARCHITECTURE.md section 57).
  // Same getClient() BEGIN/COMMIT/ROLLBACK shape as
  // studentGuardianService.setPrimaryGuardian.
  const availabilities: InstructorAvailability[] = [];
  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Deactivate all existing availability for this instructor
    await client.query(
      'UPDATE instructor_availability SET is_active = false WHERE instructor_id = $1 AND tenant_id = $2',
      [instructorId, tenantId]
    );

    // Insert new schedule
    for (const entry of schedule) {
      const result = await client.query(
        `INSERT INTO instructor_availability (
          tenant_id, instructor_id, day_of_week, start_time, end_time
        ) VALUES ($1, $2, $3, $4, $5)
        RETURNING *`,
        [tenantId, instructorId, entry.dayOfWeek, entry.startTime, entry.endTime]
      );
      availabilities.push(transformAvailability(result.rows[0]));
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    logger.warn('Setting instructor schedule failed; rolled back, previous hours kept', {
      tenantId,
      instructorId,
    });
    throw err;
  } finally {
    client.release();
  }

  logger.info('Successfully set instructor schedule', {
    tenantId,
    instructorId,
    createdEntries: availabilities.length,
  });

  return availabilities;
};

export interface WeekDayInput {
  dayOfWeek: number;
  isActive: boolean;
  startTime?: string;
  endTime?: string;
  maxStudents?: number | null;
}

/**
 * Save a whole week of availability in one request, from the weekly grid
 * editor. Upserts at most ONE row per day - the newest active row, if one
 * exists - and never touches any additional active rows for that day
 * (legacy/manual split-shift data the grid doesn't understand and must
 * not silently destroy). Unchecking a day sets is_active = false without
 * touching its stored times, so re-checking within the same edit session
 * (before reload) can restore them from client state; the DB row itself
 * simply survives, inactive, rather than being deleted.
 *
 * Transactional: every day is validated before BEGIN, so a bad payload
 * never opens a transaction, and one invalid day rejects the whole
 * request - there is no partial-week save.
 */
export const setWeekAvailability = async (
  tenantId: string,
  instructorId: string,
  days: WeekDayInput[]
): Promise<InstructorAvailability[]> => {
  logger.info('Saving weekly availability', {
    tenantId,
    instructorId,
    days: days.length,
  });

  const instructorCheck = await query(
    'SELECT id FROM instructors WHERE id = $1 AND tenant_id = $2',
    [instructorId, tenantId]
  );
  if (instructorCheck.rows.length === 0) {
    logger.error('Instructor not found for weekly availability save', undefined, {
      tenantId,
      instructorId,
    });
    throw new AppError('Instructor not found or does not belong to this organization', 404);
  }

  const seenDays = new Set<number>();
  for (const day of days) {
    if (day.dayOfWeek < 0 || day.dayOfWeek > 6) {
      throw new AppError(`Day ${day.dayOfWeek}: dayOfWeek must be between 0 (Sunday) and 6 (Saturday)`, 400);
    }
    if (seenDays.has(day.dayOfWeek)) {
      throw new AppError(`Day ${day.dayOfWeek}: duplicate entry for the same day of week`, 400);
    }
    seenDays.add(day.dayOfWeek);

    if (day.isActive) {
      if (!day.startTime || !day.endTime) {
        throw new AppError(`Day ${day.dayOfWeek}: startTime and endTime are required when working`, 400);
      }
      if (day.startTime >= day.endTime) {
        throw new AppError(`Day ${day.dayOfWeek}: startTime must be before endTime`, 400);
      }
    }
  }
  if (seenDays.size !== 7) {
    throw new AppError('days must contain exactly one entry for every day of the week (0-6)', 400);
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    for (const day of days) {
      const existing = await client.query(
        `SELECT id FROM instructor_availability
         WHERE instructor_id = $1 AND tenant_id = $2 AND day_of_week = $3 AND is_active = true
         ORDER BY created_at DESC, id DESC
         LIMIT 1
         FOR UPDATE`,
        [instructorId, tenantId, day.dayOfWeek]
      );
      const existingId: string | undefined = existing.rows[0]?.id;

      if (day.isActive) {
        if (existingId) {
          await client.query(
            `UPDATE instructor_availability
             SET start_time = $1, end_time = $2, max_students = $3, updated_at = NOW()
             WHERE id = $4`,
            [day.startTime, day.endTime, day.maxStudents ?? null, existingId]
          );
        } else {
          await client.query(
            `INSERT INTO instructor_availability
              (tenant_id, instructor_id, day_of_week, start_time, end_time, max_students, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, true)`,
            [tenantId, instructorId, day.dayOfWeek, day.startTime, day.endTime, day.maxStudents ?? null]
          );
        }
      } else if (existingId) {
        await client.query(
          `UPDATE instructor_availability
           SET is_active = false, updated_at = NOW()
           WHERE id = $1`,
          [existingId]
        );
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  logger.info('Successfully saved weekly availability', { tenantId, instructorId });

  return getInstructorAvailability(instructorId, tenantId);
};

// =====================================================
// TIME OFF / UNAVAILABILITY
// =====================================================

/**
 * Transform snake_case database row to camelCase TypeScript object
 */
const transformTimeOff = (row: any): InstructorTimeOff => ({
  id: row.id,
  tenantId: row.tenant_id,
  instructorId: row.instructor_id,
  startDate: row.start_date,
  endDate: row.end_date,
  startTime: row.start_time,
  endTime: row.end_time,
  reason: row.reason,
  notes: row.notes,
  isApproved: row.is_approved,
  approvedBy: row.approved_by,
  approvedAt: row.approved_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const getInstructorTimeOff = async (
  instructorId: string,
  tenantId: string,
  startDate?: Date,
  endDate?: Date
): Promise<InstructorTimeOff[]> => {
  logger.debug('Fetching instructor time off', {
    tenantId,
    instructorId,
    startDate: startDate?.toISOString(),
    endDate: endDate?.toISOString(),
  });

  let queryText = `
    SELECT * FROM instructor_time_off
    WHERE instructor_id = $1 AND tenant_id = $2
  `;
  const params: any[] = [instructorId, tenantId];
  let paramCount = 3;

  if (startDate) {
    queryText += ` AND end_date >= $${paramCount++}`;
    params.push(startDate);
  }
  if (endDate) {
    queryText += ` AND start_date <= $${paramCount++}`;
    params.push(endDate);
  }

  queryText += ' ORDER BY start_date, start_time';

  const result = await query(queryText, params);

  logger.debug('Successfully fetched instructor time off', {
    tenantId,
    instructorId,
    count: result.rows.length,
  });

  return result.rows.map(transformTimeOff);
};

export const createTimeOff = async (
  tenantId: string,
  instructorId: string,
  data: {
    startDate: Date;
    endDate: Date;
    startTime?: string;
    endTime?: string;
    reason: string;
    notes?: string;
    isApproved?: boolean;
    approvedBy?: string;
  }
): Promise<InstructorTimeOff> => {
  logger.info('Creating instructor time off', {
    tenantId,
    instructorId,
    startDate: data.startDate,
    endDate: data.endDate,
    reason: data.reason,
  });

  // Validate instructor
  const instructorCheck = await query(
    'SELECT id FROM instructors WHERE id = $1 AND tenant_id = $2',
    [instructorId, tenantId]
  );
  if (instructorCheck.rows.length === 0) {
    logger.error('Instructor not found for time off creation', undefined, {
      tenantId,
      instructorId,
    });
    throw new AppError('Instructor not found or does not belong to this organization', 404);
  }

  // Validate dates
  if (data.startDate > data.endDate) {
    logger.warn('Invalid date range for time off', {
      tenantId,
      instructorId,
      startDate: data.startDate,
      endDate: data.endDate,
    });
    throw new AppError('startDate must be before or equal to endDate', 400);
  }

  const result = await query(
    `INSERT INTO instructor_time_off (
      tenant_id, instructor_id, start_date, end_date, start_time, end_time,
      reason, notes, is_approved, approved_by, approved_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    RETURNING *`,
    [
      tenantId,
      instructorId,
      data.startDate,
      data.endDate,
      data.startTime || null,
      data.endTime || null,
      data.reason,
      data.notes || null,
      data.isApproved !== undefined ? data.isApproved : true,
      data.approvedBy || null,
      data.isApproved ? new Date() : null,
    ]
  );

  const timeOff = transformTimeOff(result.rows[0]);
  logger.info('Successfully created instructor time off', {
    tenantId,
    instructorId,
    timeOffId: timeOff.id,
    isApproved: timeOff.isApproved,
  });

  return timeOff;
};

export const updateTimeOff = async (
  id: string,
  tenantId: string,
  data: Partial<InstructorTimeOff>
): Promise<InstructorTimeOff> => {
  logger.debug('Updating instructor time off', {
    tenantId,
    timeOffId: id,
    updates: Object.keys(data),
  });

  const fields: string[] = [];
  const values: any[] = [];
  let paramCount = 1;

  if (data.startDate !== undefined) {
    fields.push(`start_date = $${paramCount++}`);
    values.push(data.startDate);
  }
  if (data.endDate !== undefined) {
    fields.push(`end_date = $${paramCount++}`);
    values.push(data.endDate);
  }
  if (data.startTime !== undefined) {
    fields.push(`start_time = $${paramCount++}`);
    values.push(data.startTime);
  }
  if (data.endTime !== undefined) {
    fields.push(`end_time = $${paramCount++}`);
    values.push(data.endTime);
  }
  if (data.reason !== undefined) {
    fields.push(`reason = $${paramCount++}`);
    values.push(data.reason);
  }
  if (data.notes !== undefined) {
    fields.push(`notes = $${paramCount++}`);
    values.push(data.notes);
  }
  if (data.isApproved !== undefined) {
    fields.push(`is_approved = $${paramCount++}`);
    values.push(data.isApproved);
    if (data.isApproved) {
      fields.push(`approved_at = NOW()`);
    }
  }
  if (data.approvedBy !== undefined) {
    fields.push(`approved_by = $${paramCount++}`);
    values.push(data.approvedBy);
  }

  if (fields.length === 0) {
    logger.warn('No fields provided for time off update', {
      tenantId,
      timeOffId: id,
    });
    throw new AppError('No fields to update', 400);
  }

  values.push(id, tenantId);

  const result = await query(
    `UPDATE instructor_time_off SET ${fields.join(', ')}
     WHERE id = $${paramCount} AND tenant_id = $${paramCount + 1}
     RETURNING *`,
    values
  );

  if (result.rows.length === 0) {
    logger.warn('Time off not found for update', {
      tenantId,
      timeOffId: id,
    });
    throw new AppError('Time off not found', 404);
  }

  logger.info('Successfully updated instructor time off', {
    tenantId,
    timeOffId: id,
  });

  return transformTimeOff(result.rows[0]);
};

export const deleteTimeOff = async (
  id: string,
  tenantId: string
): Promise<void> => {
  logger.info('Deleting instructor time off', {
    tenantId,
    timeOffId: id,
  });

  const result = await query(
    'DELETE FROM instructor_time_off WHERE id = $1 AND tenant_id = $2 RETURNING id',
    [id, tenantId]
  );

  if (result.rows.length === 0) {
    logger.warn('Time off not found for deletion', {
      tenantId,
      timeOffId: id,
    });
    throw new AppError('Time off not found', 404);
  }

  logger.info('Successfully deleted instructor time off', {
    tenantId,
    timeOffId: id,
  });
};

// =====================================================
// SCHEDULING SETTINGS
// =====================================================

/**
 * Transform snake_case database row to camelCase TypeScript object
 */
const transformSchedulingSettings = (row: any): SchedulingSettings => ({
  id: row.id,
  tenantId: row.tenant_id,
  bufferTimeBetweenLessons: row.buffer_time_between_lessons,
  bufferTimeBeforeFirstLesson: row.buffer_time_before_first_lesson,
  bufferTimeAfterLastLesson: row.buffer_time_after_last_lesson,
  minHoursAdvanceBooking: row.min_hours_advance_booking,
  maxDaysAdvanceBooking: row.max_days_advance_booking,
  defaultLessonDuration: row.default_lesson_duration,
  defaultMaxStudentsPerDay: row.default_max_students_per_day ?? 3, // Fallback to 3 if null
  lessonDurationTemplates: row.lesson_duration_templates ?? [
    { name: 'Quick (1 hour)', minutes: 60 },
    { name: 'Standard (2 hours)', minutes: 120 },
    { name: 'Extended (2.5 hours)', minutes: 150 },
    { name: 'Intensive (3 hours)', minutes: 180 }
  ], // Fallback to default templates if null
  allowBackToBackLessons: row.allow_back_to_back_lessons,
  defaultWorkStartTime: row.default_work_start_time,
  defaultWorkEndTime: row.default_work_end_time,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const getSchedulingSettings = async (
  tenantId: string,
  db: Queryable = poolQueryable
): Promise<SchedulingSettings> => {
  logger.debug('Fetching scheduling settings', { tenantId });

  const result = await db.query(
    'SELECT * FROM scheduling_settings WHERE tenant_id = $1',
    [tenantId]
  );

  if (result.rows.length === 0) {
    logger.info('Creating default scheduling settings', { tenantId });
    // Create default settings if none exist. Two first requests can both get
    // here; the no-op update hands the second one the row that is there.
    const createResult = await db.query(
      `INSERT INTO scheduling_settings (tenant_id)
       VALUES ($1)
       ON CONFLICT (tenant_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id
       RETURNING *`,
      [tenantId]
    );
    logger.info('Successfully created default scheduling settings', { tenantId });
    return transformSchedulingSettings(createResult.rows[0]);
  }

  logger.debug('Successfully fetched scheduling settings', { tenantId });
  return transformSchedulingSettings(result.rows[0]);
};

export const updateSchedulingSettings = async (
  tenantId: string,
  data: Partial<SchedulingSettings>
): Promise<SchedulingSettings> => {
  logger.info('Updating scheduling settings', {
    tenantId,
    updates: Object.keys(data),
  });

  const fields: string[] = [];
  const values: any[] = [];
  let paramCount = 1;

  if (data.bufferTimeBetweenLessons !== undefined) {
    fields.push(`buffer_time_between_lessons = $${paramCount++}`);
    values.push(data.bufferTimeBetweenLessons);
  }
  if (data.bufferTimeBeforeFirstLesson !== undefined) {
    fields.push(`buffer_time_before_first_lesson = $${paramCount++}`);
    values.push(data.bufferTimeBeforeFirstLesson);
  }
  if (data.bufferTimeAfterLastLesson !== undefined) {
    fields.push(`buffer_time_after_last_lesson = $${paramCount++}`);
    values.push(data.bufferTimeAfterLastLesson);
  }
  if (data.minHoursAdvanceBooking !== undefined) {
    fields.push(`min_hours_advance_booking = $${paramCount++}`);
    values.push(data.minHoursAdvanceBooking);
  }
  if (data.maxDaysAdvanceBooking !== undefined) {
    fields.push(`max_days_advance_booking = $${paramCount++}`);
    values.push(data.maxDaysAdvanceBooking);
  }
  if (data.defaultLessonDuration !== undefined) {
    fields.push(`default_lesson_duration = $${paramCount++}`);
    values.push(data.defaultLessonDuration);
  }
  if (data.defaultMaxStudentsPerDay !== undefined) {
    fields.push(`default_max_students_per_day = $${paramCount++}`);
    values.push(data.defaultMaxStudentsPerDay);
  }
  if (data.allowBackToBackLessons !== undefined) {
    fields.push(`allow_back_to_back_lessons = $${paramCount++}`);
    values.push(data.allowBackToBackLessons);
  }
  if (data.defaultWorkStartTime !== undefined) {
    fields.push(`default_work_start_time = $${paramCount++}`);
    values.push(data.defaultWorkStartTime);
  }
  if (data.defaultWorkEndTime !== undefined) {
    fields.push(`default_work_end_time = $${paramCount++}`);
    values.push(data.defaultWorkEndTime);
  }

  if (fields.length === 0) {
    logger.warn('No fields provided for scheduling settings update', { tenantId });
    throw new AppError('No fields to update', 400);
  }

  values.push(tenantId);

  const result = await query(
    `UPDATE scheduling_settings SET ${fields.join(', ')}
     WHERE tenant_id = $${paramCount}
     RETURNING *`,
    values
  );

  if (result.rows.length === 0) {
    // No row yet for this tenant - createTenantWithOwner now inserts one
    // for every NEW tenant, but an existing tenant from before that fix
    // (or one that otherwise never had this row created) would still hit
    // this. Create the default row, same as getSchedulingSettings's own
    // lazy-create, then immediately re-run the same UPDATE against it so
    // the caller's actual field values still land - a bare default-row
    // insert alone would silently drop whatever the caller asked to
    // change.
    logger.info('Scheduling settings row missing for update - creating default row first', { tenantId });
    // ON CONFLICT DO NOTHING - tenant_id is UNIQUE, so a concurrent
    // request hitting this same missing-row race (or getSchedulingSettings's
    // own lazy-create, triggered by an in-flight GET) could insert first;
    // either way the retry UPDATE below finds exactly one row to update.
    await query(
      `INSERT INTO scheduling_settings (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING`,
      [tenantId]
    );
    const retryResult = await query(
      `UPDATE scheduling_settings SET ${fields.join(', ')}
       WHERE tenant_id = $${paramCount}
       RETURNING *`,
      values
    );
    logger.info('Successfully updated scheduling settings after creating default row', { tenantId });
    return transformSchedulingSettings(retryResult.rows[0]);
  }

  logger.info('Successfully updated scheduling settings', { tenantId });

  return transformSchedulingSettings(result.rows[0]);
};
