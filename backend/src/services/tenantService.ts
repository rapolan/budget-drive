/**
 * Tenant Service
 * Business logic for tenant management
 */

import { query, getClient } from '../config/database';
import { Queryable, poolQueryable } from './balanceService';
import { recordAudit } from './auditService';
import { TenantSettings, TenantFullInfo } from '../types';
import { AppError } from '../middleware/errorHandler';
import { keysToCamel } from '../utils/caseConversion';
import {
  tenantToday,
  tenantTomorrow,
  formatInTenantZone,
  tenantWeekBoundaries,
  tenantMonthBoundaries,
} from '../utils/tenantTime';

/**
 * Get tenant by ID
 */
export const getTenantById = async (id: string): Promise<TenantFullInfo | null> => {
  const result = await query(
    'SELECT * FROM tenant_full_info WHERE id = $1',
    [id]
  );

  if (result.rows.length === 0) {
    return null;
  }

  return keysToCamel(result.rows[0]) as TenantFullInfo;
};

/**
 * Get tenant by slug - internal use only (slug-collision checks when
 * creating a tenant). This used to also back an unauthenticated public
 * route (GET /tenants/slug/:slug) that returned the FULL tenant_full_info
 * view - not just branding (name/slug/logo/theme), but contact details
 * (email, phone, support_email, support_phone, city, state),
 * subscription/plan status and dates, and every feature-flag/
 * dashboard_widgets setting, all to any caller who knew or guessed a slug,
 * with zero frontend consumer. The route and its controller were removed
 * (audited, no other code referenced them). If a public tenant-lookup
 * endpoint is built in the future (e.g. for white-label sites or a public
 * booking page), it must select only public-safe branding columns
 * explicitly - never `SELECT *` / return this function's result directly
 * to an unauthenticated caller.
 */
export const getTenantBySlug = async (slug: string): Promise<TenantFullInfo | null> => {
  const result = await query(
    'SELECT * FROM tenant_full_info WHERE slug = $1',
    [slug]
  );

  if (result.rows.length === 0) {
    return null;
  }

  return keysToCamel(result.rows[0]) as TenantFullInfo;
};

/**
 * Get tenant settings
 */
export const getTenantSettings = async (
  tenantId: string,
  db: Queryable = poolQueryable
): Promise<TenantSettings | null> => {
  const result = await db.query(
    'SELECT * FROM tenant_settings WHERE tenant_id = $1',
    [tenantId]
  );

  if (result.rows.length === 0) {
    return null;
  }

  return keysToCamel(result.rows[0]) as TenantSettings;
};

/**
 * Marks the first-login onboarding wizard as finished for this tenant -
 * either because every step was completed, or because the owner/admin
 * explicitly left via the global "finish later" exit. Idempotent
 * (calling it again just re-sets the same timestamp to NOW(), never
 * errors). Used ONLY to drive the wizard's own resume logic and the
 * /onboarding redirect decision - never read by the Dashboard's
 * getting-started checklist.
 */
export const markOnboardingCompleted = async (tenantId: string): Promise<void> => {
  const result = await query(
    `UPDATE tenant_settings SET onboarding_completed_at = NOW() WHERE tenant_id = $1 RETURNING tenant_id`,
    [tenantId]
  );

  if (result.rows.length === 0) {
    throw new AppError('Tenant settings not found', 404);
  }
};

export interface TenantNow {
  timezone: string;
  today: string;            // YYYY-MM-DD
  tomorrow: string;         // YYYY-MM-DD
  currentTime: string;      // HH:MM
  weekStart: string;        // YYYY-MM-DD, Sunday-start
  weekEnd: string;          // YYYY-MM-DD, weekStart + 6
  monthBoundaries: { start: string; end: string };
}

/**
 * Resolves the tenant's "now" - today/tomorrow/current-time/week/month
 * boundaries, all in the tenant's own timezone. This is the single value
 * the frontend threads through TenantContext instead of ever deriving a
 * date boundary from the browser's own clock (see docs/ARCHITECTURE.md §7).
 */
export const getTenantNow = (timezone: string, reference: Date = new Date()): TenantNow => {
  const week = tenantWeekBoundaries(timezone, reference);
  return {
    timezone,
    today: tenantToday(timezone, reference),
    tomorrow: tenantTomorrow(timezone, reference),
    currentTime: formatInTenantZone(reference, timezone, 'HH:mm'),
    weekStart: week.start,
    weekEnd: week.end,
    monthBoundaries: tenantMonthBoundaries(timezone, reference),
  };
};

/**
 * Update tenant settings
 */
export const updateTenantSettings = async (
  tenantId: string,
  data: Partial<TenantSettings>,
  // Who is changing them - for the audit line of an audited setting (§73).
  actorUserId?: string
): Promise<TenantSettings> => {
  const fields: string[] = [];
  const values: any[] = [];
  let paramCount = 1;

  // Branding
  if (data.businessName !== undefined) {
    fields.push(`business_name = $${paramCount++}`);
    values.push(data.businessName);
  }
  if (data.businessTagline !== undefined) {
    fields.push(`business_tagline = $${paramCount++}`);
    values.push(data.businessTagline);
  }
  if (data.licenseNumber !== undefined) {
    fields.push(`license_number = $${paramCount++}`);
    values.push(data.licenseNumber);
  }
  if (data.logoUrl !== undefined) {
    fields.push(`logo_url = $${paramCount++}`);
    values.push(data.logoUrl);
  }
  if (data.primaryColor !== undefined) {
    fields.push(`primary_color = $${paramCount++}`);
    values.push(data.primaryColor);
  }
  if (data.secondaryColor !== undefined) {
    fields.push(`secondary_color = $${paramCount++}`);
    values.push(data.secondaryColor);
  }
  if (data.accentColor !== undefined) {
    fields.push(`accent_color = $${paramCount++}`);
    values.push(data.accentColor);
  }

  // Contact
  if (data.supportEmail !== undefined) {
    fields.push(`support_email = $${paramCount++}`);
    values.push(data.supportEmail);
  }
  if (data.supportPhone !== undefined) {
    fields.push(`support_phone = $${paramCount++}`);
    values.push(data.supportPhone);
  }
  if (data.websiteUrl !== undefined) {
    fields.push(`website_url = $${paramCount++}`);
    values.push(data.websiteUrl);
  }

  // Address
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

  // Feature toggles
  if (data.enableBlockchain !== undefined) {
    fields.push(`enable_blockchain = $${paramCount++}`);
    values.push(data.enableBlockchain);
  }
  if (data.enableBlockchainPayments !== undefined) {
    fields.push(`enable_blockchain_payments = $${paramCount++}`);
    values.push(data.enableBlockchainPayments);
  }
  if (data.enableGoogleCalendar !== undefined) {
    fields.push(`enable_google_calendar = $${paramCount++}`);
    values.push(data.enableGoogleCalendar);
  }
  if (data.enableCertificates !== undefined) {
    fields.push(`enable_certificates = $${paramCount++}`);
    values.push(data.enableCertificates);
  }
  if (data.enableMultiPayment !== undefined) {
    fields.push(`enable_multi_payment = $${paramCount++}`);
    values.push(data.enableMultiPayment);
  }
  if (data.enableDriverEducation !== undefined) {
    fields.push(`enable_driver_education = $${paramCount++}`);
    values.push(data.enableDriverEducation);
  }

  // Student Defaults
  if (data.defaultHoursRequired !== undefined) {
    fields.push(`default_hours_required = $${paramCount++}`);
    values.push(data.defaultHoursRequired);
  }
  if (data.standardLessonLengthMinutes !== undefined) {
    fields.push(`standard_lesson_length_minutes = $${paramCount++}`);
    values.push(data.standardLessonLengthMinutes);
  }
  if (data.defaultLessonCost !== undefined) {
    fields.push(`default_lesson_cost = $${paramCount++}`);
    values.push(data.defaultLessonCost);
  }
  if (data.maxLessonsPerStudentPerDay !== undefined) {
    fields.push(`max_lessons_per_student_per_day = $${paramCount++}`);
    values.push(data.maxLessonsPerStudentPerDay);
  }
  if (data.deDiscountAmount !== undefined) {
    fields.push(`de_discount_amount = $${paramCount++}`);
    values.push(data.deDiscountAmount);
  }
  if (data.defaultDeHoursRequired !== undefined) {
    fields.push(`default_de_hours_required = $${paramCount++}`);
    values.push(data.defaultDeHoursRequired);
  }
  if (data.defaultDeClassroomCost !== undefined) {
    fields.push(`default_de_classroom_cost = $${paramCount++}`);
    values.push(data.defaultDeClassroomCost);
  }
  if (data.defaultDeOnlineCost !== undefined) {
    fields.push(`default_de_online_cost = $${paramCount++}`);
    values.push(data.defaultDeOnlineCost);
  }
  if (data.archiveInactivityGraceDays !== undefined) {
    fields.push(`archive_inactivity_grace_days = $${paramCount++}`);
    values.push(data.archiveInactivityGraceDays);
  }

  // Lesson Review & Cancellation Policy
  if (data.lessonCompletionMode !== undefined) {
    if (!['manual', 'auto'].includes(data.lessonCompletionMode)) {
      throw new AppError('Invalid lesson completion mode', 400);
    }
    fields.push(`lesson_completion_mode = $${paramCount++}`);
    values.push(data.lessonCompletionMode);
  }
  if (data.cancellationFeeAmount !== undefined) {
    fields.push(`cancellation_fee_amount = $${paramCount++}`);
    values.push(data.cancellationFeeAmount);
  }
  if (data.cancellationFeeWindowHours !== undefined) {
    fields.push(`cancellation_fee_window_hours = $${paramCount++}`);
    values.push(data.cancellationFeeWindowHours);
  }
  if (data.cancellationFeePayee !== undefined) {
    if (!['instructor', 'school'].includes(data.cancellationFeePayee)) {
      throw new AppError('Invalid cancellation fee payee', 400);
    }
    fields.push(`cancellation_fee_payee = $${paramCount++}`);
    values.push(data.cancellationFeePayee);
  }

  // Localization
  if (data.timezone !== undefined) {
    // Validated against Node's own ICU/IANA tzdata (the same source of
    // truth backend/src/utils/tenantTime.ts's date-fns-tz relies on) -
    // storage itself is untouched (Constraint A), this only rejects a
    // value date-fns-tz couldn't resolve at read time. null is only ever a
    // pre-explicit-choice state set at tenant creation, never a value a
    // client should be able to write back - reject it the same as any
    // other invalid zone rather than silently clearing the setting.
    if (!data.timezone || !Intl.supportedValuesOf('timeZone').includes(data.timezone)) {
      throw new AppError('Invalid timezone', 400);
    }
    fields.push(`timezone = $${paramCount++}`);
    values.push(data.timezone);
  }
  if (data.currencyCode !== undefined) {
    fields.push(`currency_code = $${paramCount++}`);
    values.push(data.currencyCode);
  }
  if (data.currencySymbol !== undefined) {
    fields.push(`currency_symbol = $${paramCount++}`);
    values.push(data.currencySymbol);
  }

  // Approvals (§73): may staff issue certificates directly (and approve
  // certificates prepared for review)? OFF by default. The route is
  // owner-only; every change is in the audit log.
  const staffIssueChanging = data.staffCanIssueCertificates !== undefined;
  if (staffIssueChanging) {
    if (typeof data.staffCanIssueCertificates !== 'boolean') {
      throw new AppError('staffCanIssueCertificates must be true or false', 400);
    }
    fields.push(`staff_can_issue_certificates = $${paramCount++}`);
    values.push(data.staffCanIssueCertificates);
  }

  if (fields.length === 0) {
    throw new AppError('No fields to update', 400);
  }

  values.push(tenantId);

  if (!staffIssueChanging) {
    const result = await query(
      `UPDATE tenant_settings SET ${fields.join(', ')} WHERE tenant_id = $${paramCount} RETURNING *`,
      values
    );
    if (result.rows.length === 0) {
      throw new AppError('Tenant settings not found', 404);
    }
    return keysToCamel(result.rows[0]) as TenantSettings;
  }

  // The audited setting: the change and its audit line commit together.
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const before = await client.query(
      `SELECT staff_can_issue_certificates FROM tenant_settings WHERE tenant_id = $1 FOR UPDATE`,
      [tenantId]
    );
    const result = await client.query(
      `UPDATE tenant_settings SET ${fields.join(', ')} WHERE tenant_id = $${paramCount} RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      throw new AppError('Tenant settings not found', 404);
    }

    const was = before.rows[0]?.staff_can_issue_certificates === true;
    if (was !== data.staffCanIssueCertificates) {
      await recordAudit(
        {
          tenantId,
          actorUserId: actorUserId ?? null,
          action: 'setting.staff_can_issue_certificates',
          subjectType: 'tenant',
          subjectId: tenantId,
          oldValue: { staffCanIssueCertificates: was },
          newValue: { staffCanIssueCertificates: data.staffCanIssueCertificates },
        },
        client
      );
    }
    await client.query('COMMIT');
    return keysToCamel(result.rows[0]) as TenantSettings;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};
