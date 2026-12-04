import pool from '../config/database';
import { config } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import { createEmailTransporter, getEmailConfig, isEmailConfigured } from '../config/email';
import { createLogger } from '../utils/logger';
import { getTenantSettings } from './tenantService';
import {
  resolveTenantTimezone,
  formatTenantDateLong,
  formatWallClockTime12h,
} from '../utils/tenantTime';
import { coerceFiniteNumber, coerceWholeMinutes } from '../utils/numericCoercion';
import {
  generate24HourReminderEmail,
  generate1HourReminderEmail,
  generateBookingConfirmationEmail,
  generateCancellationEmail,
  generateCloseOutSummaryEmail,
} from '../templates/emailTemplates';

const logger = createLogger('NotificationProcessor');

/**
 * A queued row is never sent after its moment has passed. It is marked
 * 'cancelled' (an existing status - no migration) with an "Expired: ..."
 * error_message instead when either:
 *   - it is a reminder or booking confirmation and its lesson has already
 *     started (lesson date + start time, read in the school's timezone), or
 *   - it is more than STALE_AFTER_HOURS past its scheduled_send_time.
 */
const STALE_AFTER_HOURS = 1;
const LESSON_START_BOUND_TYPES = ['reminder_24h', 'reminder_1h', 'booking_confirmation'] as const;

/** What happened to one notification. */
export type NotificationOutcome = 'sent' | 'expired';

/** Result of one processQueue run. With email off nothing is touched. */
export interface ProcessQueueResult {
  emailEnabled: boolean;
  sent: number;
  expired: number;
  failed: number;
}

/** Result of a manual retry. 'email_off' means nothing was sent or changed. */
export type RetryOutcome = NotificationOutcome | 'email_off';

interface NotificationQueueItem {
  id: string;
  tenantId: string;
  lessonId: string;
  notificationType: 'reminder_24h' | 'reminder_1h' | 'booking_confirmation' | 'cancellation' | 'close_out_summary';
  // Set only for 'close_out_summary' (§67): the close-out whose cancelled
  // lessons the one summary email lists.
  closeOutId: string | null;
  recipientEmail: string;
  recipientType: 'student' | 'instructor';
  scheduledSendTime: Date;
  status: 'pending' | 'sent' | 'failed' | 'cancelled';
  attemptCount: number;
  lastAttemptAt: Date | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface LessonDetails {
  id: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  instructorId: string;
  instructorName: string;
  instructorEmail: string;
  lessonType: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  duration: number;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleYear?: number;
  cost?: number;
  status: string;
}

/**
 * Raw row returned by `getLessonDetails`. Postgres `numeric` columns
 * (`lessons.cost`, `EXTRACT(EPOCH ...)/60`) arrive from node-pg as strings
 * such as `"70.00"` or `"120.0000000000000000"` and are coerced at this
 * boundary into real numbers on `LessonDetails`.
 */
interface LessonDetailsRow {
  id: string;
  student_id: string;
  student_name: string;
  student_email: string | null;
  instructor_id: string;
  instructor_name: string;
  instructor_email: string | null;
  lesson_type: string;
  lesson_date: string;
  start_time: string;
  end_time: string;
  duration: string | number | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_year: number | string | null;
  cost: string | number | null;
  status: string;
}

export class NotificationProcessor {
  // Built lazily on the first real send - only after isEmailConfigured()
  // says email is on - so constructing the processor with email off
  // touches nothing.
  private transporter: Pick<ReturnType<typeof createEmailTransporter>, 'sendMail'> | null = null;
  private batchSize: number;
  private maxRetries: number;

  constructor() {
    this.batchSize = parseInt(process.env.NOTIFICATION_BATCH_SIZE || '50');
    this.maxRetries = parseInt(process.env.NOTIFICATION_MAX_RETRIES || '3');
  }

  /** One pooled query, connection always released. */
  private async runQuery(sql: string, params: unknown[]) {
    const client = await pool.connect();
    try {
      return await client.query(sql, params);
    } finally {
      client.release();
    }
  }

  /**
   * Process one school's due notifications. Triggered manually from
   * POST /notifications/process (there is no scheduler). Always scoped to a
   * single tenant: there is deliberately no all-schools mode, so one school's
   * staff can never send or mark another school's queued emails.
   *
   * Email off: returns immediately without reading or changing any row, so
   * queued rows stay 'pending' (no attempt counted, never marked 'failed').
   */
  async processQueue(tenantId: string): Promise<ProcessQueueResult> {
    const result: ProcessQueueResult = { emailEnabled: isEmailConfigured(), sent: 0, expired: 0, failed: 0 };

    if (!result.emailEnabled) {
      logger.info('Email is off - notification queue left untouched', { tenantId });
      return result;
    }

    try {
      const pendingNotifications = await this.getPendingNotifications(tenantId);

      for (const notification of pendingNotifications) {
        try {
          const outcome = await this.processNotification(notification);
          if (outcome === 'sent') result.sent++;
          else result.expired++;
        } catch (error) {
          logger.error('Failed to process notification', error as Error, {
            tenantId,
            notificationId: notification.id,
          });
          result.failed++;
        }
      }

      logger.info('Notification batch complete', { tenantId, ...result });
    } catch (error) {
      logger.error('Notification queue processing error', error as Error, { tenantId });
    }

    return result;
  }

  /**
   * Get pending notifications ready to send. scheduled_send_time is a UTC
   * wall-clock `timestamp without time zone` (lessonService writes the real
   * reminder instant through utcTimestampParamSql), so "due" is compared
   * against the current UTC wall-clock explicitly. Only the given tenant's
   * rows are ever returned.
   */
  private async getPendingNotifications(tenantId: string): Promise<NotificationQueueItem[]> {
    const client = await pool.connect();
    try {
      const result = await client.query(
        `SELECT * FROM notification_queue
         WHERE tenant_id = $1
         AND status = 'pending'
         AND scheduled_send_time <= (NOW() AT TIME ZONE 'UTC')
         AND attempt_count < $2
         ORDER BY scheduled_send_time ASC
         LIMIT $3`,
        [tenantId, this.maxRetries, this.batchSize]
      );

      return result.rows.map((row) => ({
        id: row.id,
        tenantId: row.tenant_id,
        lessonId: row.lesson_id,
        closeOutId: row.close_out_id ?? null,
        notificationType: row.notification_type,
        recipientEmail: row.recipient_email,
        recipientType: row.recipient_type,
        scheduledSendTime: row.scheduled_send_time,
        status: row.status,
        attemptCount: row.attempt_count,
        lastAttemptAt: row.last_attempt_at,
        errorMessage: row.error_message,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    } finally {
      client.release();
    }
  }

  /**
   * Process a single notification. Callers have already checked that email
   * is on. A stale row (see STALE_AFTER_HOURS) is expired, never sent.
   */
  private async processNotification(notification: NotificationQueueItem): Promise<NotificationOutcome> {
    try {
      // The school's timezone, read once and used for both the stale check
      // and the email's date/time text.
      const settings = await getTenantSettings(notification.tenantId);
      const timezone = resolveTenantTimezone(settings?.timezone);

      const staleReason = await this.getStaleReason(notification, timezone);
      if (staleReason) {
        await this.markNotificationExpired(notification.id, notification.tenantId, staleReason);
        logger.info('Notification expired, not sent', {
          tenantId: notification.tenantId,
          notificationId: notification.id,
          notificationType: notification.notificationType,
          reason: staleReason,
        });
        return 'expired';
      }

      if (notification.notificationType === 'close_out_summary') {
        const summary = await this.getCloseOutSummaryContent(notification, timezone);
        await this.sendEmail(notification.recipientEmail, summary.subject, summary.html, summary.text);
        await this.markNotificationSent(notification.id, notification.tenantId);
        logger.info('Notification sent', {
          tenantId: notification.tenantId,
          notificationId: notification.id,
          notificationType: notification.notificationType,
        });
        return 'sent';
      }

      // Fetch lesson details
      const lessonDetails = await this.getLessonDetails(notification.lessonId, notification.tenantId, timezone);

      if (!lessonDetails) {
        throw new Error(`Lesson not found: ${notification.lessonId}`);
      }

      // Generate email content based on type
      const emailContent = this.generateEmailContent(notification, lessonDetails);

      // Send email
      await this.sendEmail(notification.recipientEmail, emailContent.subject, emailContent.html, emailContent.text);

      // Mark as sent
      await this.markNotificationSent(notification.id, notification.tenantId);
    } catch (error: any) {
      logger.error('Failed to send notification', error, {
        tenantId: notification.tenantId,
        notificationId: notification.id,
      });

      // Mark as failed and increment attempt count
      await this.markNotificationFailed(notification.id, notification.tenantId, error.message);

      throw error;
    }

    // Outside the try above on purpose: nothing here can turn a sent
    // notification back into 'pending'/'failed'. The per-notification fee
    // is written only when BSV is on (treasury_transactions does not exist
    // in migrations 001-009); any failure is logged and swallowed.
    if (config.BSV_ENABLED) {
      try {
        await this.recordNotificationFee(notification.tenantId, notification.id);
      } catch (error) {
        logger.warn('Notification fee not recorded (notification was still sent)', {
          tenantId: notification.tenantId,
          notificationId: notification.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    logger.info('Notification sent', {
      tenantId: notification.tenantId,
      notificationId: notification.id,
      notificationType: notification.notificationType,
    });
    return 'sent';
  }

  /**
   * Why this row must not be sent any more, or null if it is still current.
   * Both comparisons happen in Postgres against NOW(): scheduled_send_time
   * is a UTC wall-clock `timestamp without time zone`, and the lesson start
   * is the school's wall-clock date + time resolved in the school's
   * timezone (never the server's). Tenant-scoped on both tables.
   */
  private async getStaleReason(notification: NotificationQueueItem, timezone: string): Promise<string | null> {
    const result = await this.runQuery(
      `SELECT
         nq.scheduled_send_time < (NOW() AT TIME ZONE 'UTC') - make_interval(hours => $4) AS overdue,
         ((l.date + l.start_time) AT TIME ZONE $3) <= NOW() AS lesson_started
       FROM notification_queue nq
       JOIN lessons l ON l.id = nq.lesson_id AND l.tenant_id = nq.tenant_id
       WHERE nq.id = $1 AND nq.tenant_id = $2`,
      [notification.id, notification.tenantId, timezone, STALE_AFTER_HOURS]
    );

    const row = result.rows[0] as { overdue: boolean; lesson_started: boolean } | undefined;
    if (!row) return null; // lesson missing: the normal path reports "Lesson not found"

    if (
      row.lesson_started &&
      (LESSON_START_BOUND_TYPES as readonly string[]).includes(notification.notificationType)
    ) {
      return 'Expired: the lesson had already started';
    }
    if (row.overdue) {
      return `Expired: more than ${STALE_AFTER_HOURS} hour past its scheduled send time`;
    }
    return null;
  }

  /**
   * Get lesson details from database. lessons.date/start_time/end_time are
   * the school's own wall-clock (see docs/ARCHITECTURE.md section 7), so the
   * date is read as text (never a pg Date, which pg parses in the Node
   * process's zone) and rendered with the tenant-time helpers.
   */
  private async getLessonDetails(
    lessonId: string,
    tenantId: string,
    knownTimezone?: string
  ): Promise<LessonDetails | null> {
    const timezone = knownTimezone ?? resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);

    const client = await pool.connect();
    try {
      const result = await client.query(
        `SELECT
          l.id,
          e.student_id,
          s.full_name as student_name,
          s.email as student_email,
          l.instructor_id,
          i.full_name as instructor_name,
          i.email as instructor_email,
          l.lesson_type,
          l.date::text as lesson_date,
          l.start_time,
          l.end_time,
          EXTRACT(EPOCH FROM (l.end_time::time - l.start_time::time))/60 as duration,
          v.make as vehicle_make,
          v.model as vehicle_model,
          v.year as vehicle_year,
          l.cost,
          l.status
        FROM lessons l
        JOIN enrollments e ON e.id = l.enrollment_id
        JOIN students s ON e.student_id = s.id
        JOIN instructors i ON l.instructor_id = i.id
        LEFT JOIN vehicles v ON l.vehicle_id = v.id
        WHERE l.id = $1 AND l.tenant_id = $2`,
        [lessonId, tenantId]
      );

      if (result.rows.length === 0) {
        return null;
      }

      const row = result.rows[0] as LessonDetailsRow;
      return {
        id: row.id,
        studentId: row.student_id,
        studentName: row.student_name,
        studentEmail: row.student_email ?? '',
        instructorId: row.instructor_id,
        instructorName: row.instructor_name,
        instructorEmail: row.instructor_email ?? '',
        lessonType: row.lesson_type,
        lessonDate: formatTenantDateLong(row.lesson_date, timezone),
        startTime: row.start_time,
        endTime: row.end_time,
        duration: coerceWholeMinutes(row.duration) ?? 0,
        vehicleMake: row.vehicle_make ?? undefined,
        vehicleModel: row.vehicle_model ?? undefined,
        vehicleYear: coerceFiniteNumber(row.vehicle_year),
        cost: coerceFiniteNumber(row.cost),
        status: row.status,
      };
    } finally {
      client.release();
    }
  }

  /**
   * The one close-out summary email (§67): every lesson that close-out
   * cancelled (lessons.close_out_id), dates read as text and formatted in
   * the school's timezone. Tenant-scoped on every table.
   */
  private async getCloseOutSummaryContent(
    notification: NotificationQueueItem,
    timezone: string
  ): Promise<{ subject: string; html: string; text: string }> {
    const result = await this.runQuery(
      `SELECT l.date::text AS lesson_date, l.start_time, i.full_name AS instructor_name, s.full_name AS student_name
       FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
       JOIN students s ON s.id = e.student_id AND s.tenant_id = e.tenant_id
       LEFT JOIN instructors i ON i.id = l.instructor_id AND i.tenant_id = l.tenant_id
       WHERE l.close_out_id = $1 AND l.tenant_id = $2
       ORDER BY l.date, l.start_time, l.id`,
      [notification.closeOutId, notification.tenantId]
    );
    if (result.rows.length === 0) {
      throw new Error(`No lessons found for close-out: ${notification.closeOutId}`);
    }
    return generateCloseOutSummaryEmail(
      {
        studentName: result.rows[0].student_name,
        lessons: result.rows.map((row) => ({
          lessonDate: formatTenantDateLong(row.lesson_date, timezone),
          lessonTime: formatWallClockTime12h(row.start_time),
          instructorName: row.instructor_name ?? '',
        })),
      },
      notification.recipientEmail
    );
  }

  /**
   * Generate email content based on notification type
   */
  private generateEmailContent(
    notification: NotificationQueueItem,
    lesson: LessonDetails
  ): { subject: string; html: string; text: string } {
    const lessonData = {
      studentName: lesson.studentName,
      instructorName: lesson.instructorName,
      lessonType: lesson.lessonType,
      lessonDate: lesson.lessonDate,
      lessonTime: formatWallClockTime12h(lesson.startTime),
      duration: lesson.duration,
      vehicleInfo: lesson.vehicleMake
        ? `${lesson.vehicleYear} ${lesson.vehicleMake} ${lesson.vehicleModel}`
        : undefined,
      cost: lesson.cost,
    };

    switch (notification.notificationType) {
      case 'reminder_24h':
        return generate24HourReminderEmail(lessonData, notification.recipientEmail);
      case 'reminder_1h':
        return generate1HourReminderEmail(lessonData, notification.recipientEmail);
      case 'booking_confirmation':
        return generateBookingConfirmationEmail(lessonData, notification.recipientEmail);
      case 'cancellation':
        return generateCancellationEmail(lessonData, notification.recipientEmail);
      default:
        throw new Error(`Unknown notification type: ${notification.notificationType}`);
    }
  }

  /**
   * Send email via SMTP
   */
  private async sendEmail(to: string, subject: string, html: string, text: string): Promise<void> {
    const emailConfig = getEmailConfig();
    const mailOptions = {
      from: `"${emailConfig.from.name}" <${emailConfig.from.email}>`,
      to,
      subject,
      text,
      html,
    };

    if (!this.transporter) {
      this.transporter = createEmailTransporter();
    }
    await this.transporter.sendMail(mailOptions);
  }

  /**
   * Mark a stale notification as expired: status 'cancelled' (an existing
   * status) with the reason in error_message. Not counted as a send
   * attempt. Tenant-scoped: a mismatched tenant matches no row.
   */
  private async markNotificationExpired(
    notificationId: string,
    tenantId: string,
    reason: string
  ): Promise<void> {
    await this.runQuery(
      `UPDATE notification_queue
       SET status = 'cancelled',
           error_message = $3,
           updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2`,
      [notificationId, tenantId, reason]
    );
  }

  /**
   * Mark notification as sent. Tenant-scoped: a mismatched tenant matches
   * no row and changes nothing.
   */
  private async markNotificationSent(notificationId: string, tenantId: string): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query(
        `UPDATE notification_queue
         SET status = 'sent',
             sent_at = NOW(),
             last_attempt_at = NOW(),
             attempt_count = attempt_count + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [notificationId, tenantId]
      );
    } finally {
      client.release();
    }
  }

  /**
   * Mark notification as failed. Tenant-scoped: a mismatched tenant matches
   * no row and changes nothing.
   */
  private async markNotificationFailed(
    notificationId: string,
    tenantId: string,
    errorMessage: string
  ): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query(
        `UPDATE notification_queue
         SET status = CASE
           WHEN attempt_count + 1 >= $3 THEN 'failed'
           ELSE 'pending'
         END,
         attempt_count = attempt_count + 1,
         last_attempt_at = NOW(),
         error_message = $4,
         updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [notificationId, tenantId, this.maxRetries, errorMessage]
      );
    } finally {
      client.release();
    }
  }

  /**
   * Record notification fee in treasury (1 sat per notification). Only
   * called when BSV_ENABLED is true (see processNotification); the caller
   * catches and logs any failure.
   */
  private async recordNotificationFee(tenantId: string, notificationId: string): Promise<void> {
    await this.runQuery(
      `INSERT INTO treasury_transactions (
        tenant_id,
        transaction_type,
        amount_sats,
        amount_usd,
        description,
        metadata,
        created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
      [
        tenantId,
        'notification_fee',
        1, // 1 satoshi per notification
        0.0000005, // ~$0.0000005 USD (approximate)
        `Email notification sent (ID: ${notificationId})`,
        JSON.stringify({ notificationId }),
      ]
    );
  }

  /**
   * Retry a notification manually. Tenant-scoped: another school's id is
   * indistinguishable from a missing one (404), so existence never leaks
   * across tenants. With email off nothing is sent or changed
   * ('email_off'); a stale row is expired, not sent ('expired').
   */
  async retryNotification(notificationId: string, tenantId: string): Promise<RetryOutcome> {
    const result = await this.runQuery(
      `SELECT * FROM notification_queue WHERE id = $1 AND tenant_id = $2`,
      [notificationId, tenantId]
    );

    if (result.rows.length === 0) {
      throw new AppError('Notification not found', 404);
    }

    if (!isEmailConfigured()) {
      logger.info('Email is off - notification retry did nothing', { tenantId, notificationId });
      return 'email_off';
    }

    const notification: NotificationQueueItem = {
      id: result.rows[0].id,
      tenantId: result.rows[0].tenant_id,
      lessonId: result.rows[0].lesson_id,
      closeOutId: result.rows[0].close_out_id ?? null,
      notificationType: result.rows[0].notification_type,
      recipientEmail: result.rows[0].recipient_email,
      recipientType: result.rows[0].recipient_type,
      scheduledSendTime: result.rows[0].scheduled_send_time,
      status: result.rows[0].status,
      attemptCount: result.rows[0].attempt_count,
      lastAttemptAt: result.rows[0].last_attempt_at,
      errorMessage: result.rows[0].error_message,
      createdAt: result.rows[0].created_at,
      updatedAt: result.rows[0].updated_at,
    };

    return this.processNotification(notification);
  }
}

// Singleton instance
export const notificationProcessor = new NotificationProcessor();
