/**
 * Instructor Service
 * Business logic for instructor management
 * CRITICAL: All queries filtered by tenant_id for multi-tenant security
 */

import { query } from '../config/database';
import { Instructor } from '../types';
import { AppError } from '../middleware/errorHandler';
import { keysToCamel } from '../utils/caseConversion';
import { createLogger } from '../utils/logger';
import { closeCalendarsForDepartedInstructor } from './instructorDepartureService';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantToday } from '../utils/tenantTime';

const logger = createLogger('InstructorService');

/**
 * An instructor record as every caller gets it. The calendar link is not part
 * of it, for no role: only calendarFeedService reads or writes that column
 * (docs/ARCHITECTURE.md §93). Everything here that returns an instructor goes
 * through this.
 */
const toInstructor = (row: Record<string, unknown>): Instructor => {
  const { calendar_feed_token: _calendarLink, ...record } = row;
  return keysToCamel(record) as Instructor;
};

export const getAllInstructors = async (tenantId: string): Promise<Instructor[]> => {
  logger.debug('Fetching all instructors', { tenantId });

  const result = await query(
    'SELECT * FROM instructors WHERE tenant_id = $1 ORDER BY created_at DESC',
    [tenantId]
  );

  logger.debug('Successfully fetched instructors', {
    tenantId,
    count: result.rows.length,
  });

  return result.rows.map(toInstructor);
};

export const getInstructorById = async (
  id: string,
  tenantId: string
): Promise<Instructor | null> => {
  logger.debug('Fetching instructor by ID', { tenantId, instructorId: id });

  const result = await query(
    'SELECT * FROM instructors WHERE id = $1 AND tenant_id = $2',
    [id, tenantId]
  );

  if (result.rows.length === 0) {
    logger.debug('Instructor not found', { tenantId, instructorId: id });
    return null;
  }

  return toInstructor(result.rows[0]);
};

export const createInstructor = async (
  tenantId: string,
  data: any,
  userId?: string
): Promise<Instructor> => {
  logger.info('Creating new instructor', {
    tenantId,
    fullName: data.fullName,
    email: data.email,
    employmentType: data.employmentType || 'w2_employee',
  });

  try {
    const result = await query(
      `INSERT INTO instructors (
        tenant_id, full_name, email, phone, date_of_birth, address,
        address_line1, address_line2, city, state, zip_code,
        employment_type, hire_date, termination_date, status, hourly_rate,
        drivers_license_number, drivers_license_expiration,
        instructor_license_number, instructor_license_expiration,
        provides_own_vehicle, mileage_reimbursement_rate,
        is_de_teacher, de_credential_number, de_credential_expiration,
        notes, created_by, updated_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'active', $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $26)
      RETURNING *`,
      [
        tenantId,
        data.fullName,
        data.email,
        data.phone,
        data.dateOfBirth || null,
        data.address || null,
        data.addressLine1 || null,
        data.addressLine2 || null,
        data.city || null,
        data.state || null,
        data.zipCode || null,
        data.employmentType || 'w2_employee',
        data.hireDate || tenantToday(resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone)),
        data.terminationDate || null,
        data.hourlyRate || null,
        data.driversLicenseNumber || null,
        data.driversLicenseExpiration || null,
        data.instructorLicenseNumber || null,
        data.instructorLicenseExpiration || null,
        data.providesOwnVehicle === true,
        // Matches the column's own DB default (0.67) explicitly, same as
        // employmentType/hireDate above - this INSERT always supplies every
        // value itself rather than omitting a column to let Postgres apply
        // its default, so a bare `?? null` here would have silently
        // overridden that default with NULL instead of 0.67.
        data.mileageReimbursementRate ?? 0.67,
        data.isDeTeacher === true,
        data.deCredentialNumber || null,
        data.deCredentialExpiration || null,
        data.notes || null,
        userId || null,
      ]
    );

    const instructor = toInstructor(result.rows[0]);
    logger.info('Successfully created instructor', {
      tenantId,
      instructorId: instructor.id,
      fullName: instructor.fullName,
    });

    return instructor;
  } catch (error) {
    logger.error('Failed to create instructor', error as Error, {
      tenantId,
      email: data.email,
    });
    throw error;
  }
};

export const updateInstructor = async (
  id: string,
  tenantId: string,
  data: Partial<Instructor>,
  userId?: string
): Promise<Instructor> => {
  logger.info('Updating instructor', {
    tenantId,
    instructorId: id,
    updateFields: Object.keys(data),
  });

  try {
    const fields: string[] = [];
    const values: any[] = [];
    let paramCount = 1;

    if (data.fullName !== undefined) {
      fields.push(`full_name = $${paramCount++}`);
      values.push(data.fullName);
    }
    if (data.dateOfBirth !== undefined) {
      fields.push(`date_of_birth = $${paramCount++}`);
      values.push(data.dateOfBirth || null);
    }
    if (data.hireDate !== undefined) {
      fields.push(`hire_date = $${paramCount++}`);
      values.push(data.hireDate || null);
    }
    if (data.terminationDate !== undefined) {
      fields.push(`termination_date = $${paramCount++}`);
      values.push(data.terminationDate || null);
    }
    if (data.email !== undefined) {
      // Same requirement POST /instructors enforces via validateRequired -
      // applied here instead of at the route layer because this route
      // supports genuine partial updates (e.g. { employmentType: '...' }
      // with no email key at all, which must keep working). email
      // OMITTED from the payload is fine and leaves it untouched (the
      // branch above); email PRESENT but empty/null means the caller is
      // explicitly trying to clear it, which would silently break Grant
      // Access (it no-ops with no email on file) - reject that specific
      // case with the same message/shape create already uses.
      if (!data.email) {
        throw new AppError('Missing required fields: email', 400);
      }
      fields.push(`email = $${paramCount++}`);
      values.push(data.email);
    }
    if (data.phone !== undefined) {
      fields.push(`phone = $${paramCount++}`);
      values.push(data.phone);
    }
    if (data.status !== undefined) {
      fields.push(`status = $${paramCount++}`);
      values.push(data.status);
    }
    if (data.hourlyRate !== undefined) {
      // Empty or 0 = "not set" (NULL), same as createInstructor above - never
      // a silent $0.00 rate (fix/112-followups, docs/ARCHITECTURE.md §87).
      fields.push(`hourly_rate = $${paramCount++}`);
      values.push(data.hourlyRate || null);
    }
    if (data.employmentType !== undefined) {
      fields.push(`employment_type = $${paramCount++}`);
      values.push(data.employmentType);
    }
    if (data.address !== undefined) {
      fields.push(`address = $${paramCount++}`);
      values.push(data.address);
    }
    if (data.addressLine1 !== undefined) {
      fields.push(`address_line1 = $${paramCount++}`);
      values.push(data.addressLine1);
    }
    if (data.addressLine2 !== undefined) {
      fields.push(`address_line2 = $${paramCount++}`);
      values.push(data.addressLine2);
    }
    if (data.city !== undefined) {
      fields.push(`city = $${paramCount++}`);
      values.push(data.city);
    }
    if (data.state !== undefined) {
      fields.push(`state = $${paramCount++}`);
      values.push(data.state);
    }
    if (data.zipCode !== undefined) {
      fields.push(`zip_code = $${paramCount++}`);
      values.push(data.zipCode);
    }
    if (data.driversLicenseNumber !== undefined) {
      fields.push(`drivers_license_number = $${paramCount++}`);
      values.push(data.driversLicenseNumber);
    }
    if (data.driversLicenseExpiration !== undefined) {
      fields.push(`drivers_license_expiration = $${paramCount++}`);
      values.push(data.driversLicenseExpiration || null);
    }
    if (data.instructorLicenseNumber !== undefined) {
      fields.push(`instructor_license_number = $${paramCount++}`);
      values.push(data.instructorLicenseNumber);
    }
    if (data.instructorLicenseExpiration !== undefined) {
      fields.push(`instructor_license_expiration = $${paramCount++}`);
      values.push(data.instructorLicenseExpiration || null);
    }
    if (data.providesOwnVehicle !== undefined) {
      fields.push(`provides_own_vehicle = $${paramCount++}`);
      values.push(data.providesOwnVehicle);
    }
    if (data.mileageReimbursementRate !== undefined) {
      fields.push(`mileage_reimbursement_rate = $${paramCount++}`);
      values.push(data.mileageReimbursementRate);
    }
    if (data.notes !== undefined) {
      fields.push(`notes = $${paramCount++}`);
      values.push(data.notes || null);
    }
    if (data.isDeTeacher !== undefined) {
      fields.push(`is_de_teacher = $${paramCount++}`);
      values.push(data.isDeTeacher);
    }
    if (data.deCredentialNumber !== undefined) {
      fields.push(`de_credential_number = $${paramCount++}`);
      values.push(data.deCredentialNumber);
    }
    if (data.deCredentialExpiration !== undefined) {
      fields.push(`de_credential_expiration = $${paramCount++}`);
      values.push(data.deCredentialExpiration || null);
    }
    if (userId) {
      fields.push(`updated_by = $${paramCount++}`);
      values.push(userId);
    }

    if (fields.length === 0) {
      logger.warn('No fields to update in instructor', { tenantId, instructorId: id });
      throw new AppError('No fields to update', 400);
    }

    values.push(id, tenantId);

    const result = await query(
      `UPDATE instructors SET ${fields.join(', ')}
       WHERE id = $${paramCount} AND tenant_id = $${paramCount + 1}
       RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      logger.warn('Instructor not found for update', { tenantId, instructorId: id });
      throw new AppError('Instructor not found', 404);
    }

    logger.info('Instructor updated successfully', {
      tenantId,
      instructorId: id,
      updatedFields: Object.keys(data),
    });

    // Set to anything but active (inactive, on leave, terminated): their
    // calendars stop receiving students' details (§93). Non-blocking.
    if (data.status !== undefined && data.status !== 'active') {
      closeCalendarsForDepartedInstructor(id, tenantId, 'instructor_status');
    }

    return toInstructor(result.rows[0]);
  } catch (error) {
    logger.error('Failed to update instructor', error as Error, {
      tenantId,
      instructorId: id,
    });
    throw error;
  }
};

export const deleteInstructor = async (
  id: string,
  tenantId: string
): Promise<void> => {
  logger.info('Terminating instructor', { tenantId, instructorId: id });

  try {
    const result = await query(
      `UPDATE instructors SET status = 'terminated'
       WHERE id = $1 AND tenant_id = $2
       RETURNING id`,
      [id, tenantId]
    );

    if (result.rows.length === 0) {
      logger.warn('Instructor not found for termination', { tenantId, instructorId: id });
      throw new AppError('Instructor not found', 404);
    }

    logger.info('Instructor terminated successfully', { tenantId, instructorId: id });
    closeCalendarsForDepartedInstructor(id, tenantId, 'instructor_deleted');
  } catch (error) {
    logger.error('Failed to terminate instructor', error as Error, {
      tenantId,
      instructorId: id,
    });
    throw error;
  }
};

export interface InstructorEarnings {
  totalLessons: number;
  grossEarnings: number;
  totalFees: number;
  netEarnings: number;
}

/**
 * Get instructor earnings for a date range: completed lessons only.
 *
 * There are no platform fees while BSV is off, so totalFees is always 0 and
 * netEarnings equals grossEarnings. Fees come back only once the BSV
 * treasury is built (the treasury_transactions table does not exist in
 * migrations 001-009; the old LEFT JOIN on it made this query fail).
 *
 * Starts from the instructor row scoped to the tenant, so another school's
 * instructor id (or a missing one) is a 404, never zeros.
 */
export const getInstructorEarnings = async (
  instructorId: string,
  tenantId: string,
  startDate?: string,
  endDate?: string
): Promise<InstructorEarnings> => {
  const startTime = Date.now();
  logger.info('Calculating instructor earnings', {
    tenantId,
    instructorId,
    startDate,
    endDate,
  });

  try {
    // Build date filter if provided
    let dateFilter = '';
    const params: any[] = [instructorId, tenantId];

    if (startDate && endDate) {
      dateFilter = ' AND l.date >= $3 AND l.date <= $4';
      params.push(startDate, endDate);
    } else if (startDate) {
      dateFilter = ' AND l.date >= $3';
      params.push(startDate);
    } else if (endDate) {
      dateFilter = ' AND l.date <= $3';
      params.push(endDate);
    }

    // The instructor row (tenant-scoped) with its completed lessons in range.
    // Every lesson condition sits in the LEFT JOIN so an instructor with no
    // matching lessons still returns one row (zeros); no row at all means the
    // instructor is not in this school.
    const earningsQuery = `
      SELECT
        COUNT(l.id) AS total_lessons,
        COALESCE(SUM(l.cost), 0) AS gross_earnings
      FROM instructors i
      LEFT JOIN lessons l
        ON l.instructor_id = i.id
        AND l.tenant_id = i.tenant_id
        AND l.status = 'completed'
        ${dateFilter}
      WHERE i.id = $1
        AND i.tenant_id = $2
      GROUP BY i.id
    `;

    const result = await query(earningsQuery, params);

    if (result.rows.length === 0) {
      logger.warn('Instructor not found for earnings', { tenantId, instructorId });
      throw new AppError('Instructor not found', 404);
    }

    // Postgres COUNT is bigint and SUM(numeric) is numeric: both arrive as
    // strings, so coerce here.
    const grossEarnings = Number(result.rows[0].gross_earnings) || 0;
    const earnings: InstructorEarnings = {
      totalLessons: Number(result.rows[0].total_lessons) || 0,
      grossEarnings,
      totalFees: 0,
      netEarnings: grossEarnings,
    };

    const duration = Date.now() - startTime;
    logger.info('Successfully calculated instructor earnings', {
      tenantId,
      instructorId,
      ...earnings,
      duration: `${duration}ms`,
    });

    return earnings;
  } catch (error) {
    logger.error('Failed to calculate instructor earnings', error as Error, {
      tenantId,
      instructorId,
      startDate,
      endDate,
    });
    throw error;
  }
};

/**
 * An instructor's OWN earnings figures (docs/ARCHITECTURE.md §72): how many
 * lessons they completed, the hours those took, and their hourly rate.
 * Deliberately no lesson prices, gross/net or any other money: lesson
 * prices are what students pay the school, not the instructor's pay. No
 * pay is computed here - a real pay calculation (hourly_rate,
 * mileage_reimbursement_rate) is a later PR. Same date filter as
 * getInstructorEarnings.
 */
export interface InstructorOwnEarnings {
  totalLessons: number;
  totalHours: number;
  hourlyRate: number | null;
}

export const getInstructorOwnEarnings = async (
  instructorId: string,
  tenantId: string,
  startDate?: string,
  endDate?: string
): Promise<InstructorOwnEarnings> => {
  const params: unknown[] = [instructorId, tenantId];
  let dateFilter = '';
  if (startDate) {
    params.push(startDate);
    dateFilter += ` AND l.date >= $${params.length}`;
  }
  if (endDate) {
    params.push(endDate);
    dateFilter += ` AND l.date <= $${params.length}`;
  }

  // lessons.duration is minutes (utils/numericCoercion.ts).
  const result = await query(
    `SELECT COUNT(l.id) AS total_lessons,
            COALESCE(SUM(l.duration), 0) AS total_minutes,
            i.hourly_rate
       FROM instructors i
       LEFT JOIN lessons l
         ON l.instructor_id = i.id AND l.tenant_id = i.tenant_id AND l.status = 'completed'
        ${dateFilter}
      WHERE i.id = $1 AND i.tenant_id = $2
      GROUP BY i.id`,
    params
  );
  if (result.rows.length === 0) throw new AppError('Instructor not found', 404);

  const row = result.rows[0];
  return {
    totalLessons: Number(row.total_lessons) || 0,
    totalHours: Math.round((Number(row.total_minutes) / 60) * 100) / 100,
    hourlyRate: row.hourly_rate === null ? null : Number(row.hourly_rate),
  };
};
