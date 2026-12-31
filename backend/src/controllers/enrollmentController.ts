/**
 * Enrollment Controller
 * HTTP handlers for program-enrollment endpoints. Flat /enrollments/:id/...
 * routes - an enrollment id is already tenant-unique, so no parent-student
 * ownership check is needed here (unlike /students/:id/enrollments' nested
 * list/create, which lives in studentController).
 */

import { Request, Response } from 'express';
import { asyncHandler, AppError } from '../middleware/errorHandler';
import { badgesEarnedByProgram } from '../services/studentBadgeService';
import * as enrollmentService from '../services/enrollmentService';
import * as studentService from '../services/studentService';
import * as transcriptService from '../services/transcriptService';
import * as otherSchoolHoursService from '../services/otherSchoolHoursService';
import * as adjustmentService from '../services/adjustmentService';
import { MOST_LESSONS_AT_ONCE } from '../utils/bookingRules';
import { checkPaymentStatus } from '../services/paymentStatusService';
import { getTenantId } from '../middleware/tenantContext';

/**
 * @route   GET /api/v1/enrollments/:id
 * @desc    Get a single enrollment with progress and payment summary
 * @access  Private
 */
export const getEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const enrollment = await enrollmentService.getEnrollmentById(id, tenantId);
  if (!enrollment) {
    throw new AppError('Enrollment not found', 404);
  }

  const student = await studentService.getStudentById(enrollment.studentId, tenantId);
  if (!student) {
    throw new AppError('Student not found', 404);
  }

  const withProgress = await enrollmentService.getEnrollmentByIdWithProgress(id, tenantId, student);

  res.json({
    success: true,
    data: withProgress,
  });
});

/**
 * @route   PATCH /api/v1/enrollments/:id
 * @desc    Update an enrollment's program fields
 * @access  Private
 */
export const updateEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const enrollment = await enrollmentService.updateEnrollment(id, tenantId, req.body, userId);

  res.json({
    success: true,
    data: enrollment,
    message: 'Enrollment updated successfully',
  });
});

/**
 * @route   POST /api/v1/enrollments/:id/complete
 * @desc    Mark an enrollment's program complete. Already complete: changes
 *          nothing and returns the record as stored.
 * @access  Private
 */
export const completeEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const { enrollment, alreadyComplete } = await enrollmentService.markEnrollmentCompleted(id, tenantId, req.body, userId);

  const badges = alreadyComplete ? [] : await badgesEarnedByProgram(tenantId, enrollment);
  res.json({
    success: true,
    data: enrollment,
    ...(badges.length > 0 && { badges }),
    message: alreadyComplete ? 'Already marked complete' : 'Enrollment marked complete',
  });
});

/**
 * @route   POST /api/v1/enrollments/:id/reopen
 * @desc    Make a completed or withdrawn enrollment active again. Requires a reason (validated at
 *          the route layer) and owner/admin role (requireRole at the route
 *          layer) - this is a guarded write, not a plain undo.
 * @access  Private (owner/admin only)
 */
export const reopenEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const enrollment = await enrollmentService.reopenEnrollment(id, tenantId, req.body, userId);

  res.json({
    success: true,
    data: enrollment,
    message: 'Enrollment reopened',
  });
});

/**
 * @route   POST /api/v1/enrollments/:id/withdraw
 * @desc    Withdraw an active enrollment before completion (13 CCR §340.27).
 *          Requires a reason (validated at the route layer) and owner/admin
 *          role (requireRole at the route layer) - same guarded-write shape
 *          as reopen.
 * @access  Private (owner/admin only)
 */
export const withdrawEnrollment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const enrollment = await enrollmentService.withdrawEnrollment(id, tenantId, req.body, userId);

  res.json({
    success: true,
    data: enrollment,
    message: 'Enrollment withdrawn',
  });
});

/**
 * @route   GET /api/v1/enrollments/:id/withdrawal-transcript
 * @desc    Generate a training-received transcript (13 CCR §340.27) for a
 *          driver_training enrollment that isn't completed. Authenticated
 *          (PII-bearing) - unlike the public .ics calendar feed, this is
 *          not a token-based public download.
 * @access  Private
 */
export const getWithdrawalTranscript = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const transcript = await transcriptService.generateWithdrawalTranscript(id, tenantId);

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${transcript.filename}"`);
  res.send(transcript.content);
});

/**
 * @route   POST /api/v1/enrollments/:id/payment-arrangement
 * @desc    Set (or overwrite) the "payment arrangement" marker on an
 *          enrollment - informational only, no booking-rule behavior is
 *          wired to it (payments-adjustments, explicit scope limit).
 * @access  Private (owner/admin)
 */
export const setPaymentArrangement = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user!.userId;
  const { id } = req.params;
  const { note } = req.body;

  const arrangement = await adjustmentService.setPaymentArrangement(tenantId, id, userId, note ?? null);

  res.json({
    success: true,
    data: arrangement,
    message: 'Payment arrangement set',
  });
});

/**
 * @route   DELETE /api/v1/enrollments/:id/payment-arrangement
 * @desc    Clears the "payment arrangement" marker on an enrollment.
 * @access  Private (owner/admin)
 */
export const clearPaymentArrangement = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  await adjustmentService.clearPaymentArrangement(tenantId, id);

  res.json({
    success: true,
    data: null,
    message: 'Payment arrangement cleared',
  });
});

/**
 * @route   GET /api/v1/enrollments/:id/payment-status?lessonCost=...
 * @desc    Pre-submit, purely informational check (payment-reminder-only)
 *          - SmartBookingForm calls this for the numbers of its payment
 *          part: the price after the discount, the credit, and what is owed
 *          once the lesson is booked (docs/ARCHITECTURE.md §127). Never
 *          blocks a booking. With &count=2 to 10: for that many lessons of
 *          this price, booked at once (§128).
 * @access  Private (Owner/Admin/Staff/Viewer)
 */
export const getPaymentStatus = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const lessonCost = Number(req.query.lessonCost);

  if (req.query.lessonCost === undefined || !Number.isFinite(lessonCost) || lessonCost < 0) {
    throw new AppError('lessonCost query parameter is required and must be a non-negative number', 400);
  }

  const { count } = req.query;
  if (count !== undefined && !(typeof count === 'string' && /^\d{1,2}$/.test(count) && Number(count) >= 1 && Number(count) <= MOST_LESSONS_AT_ONCE)) {
    throw new AppError(`count must be a whole number from 1 to ${MOST_LESSONS_AT_ONCE}`, 400);
  }

  const enrollment = await enrollmentService.getEnrollmentById(id, tenantId);
  if (!enrollment) {
    throw new AppError('Enrollment not found', 404);
  }

  const paymentStatus = await checkPaymentStatus(tenantId, id, lessonCost, count === undefined ? undefined : Number(count));

  res.json({
    success: true,
    data: paymentStatus,
  });
});

/**
 * @route   POST /api/v1/enrollments/:id/other-school-hours
 * @desc    Add driving hours a student did at another school
 * @access  Private (Owner/Admin/Staff)
 */
export const addOtherSchoolHours = asyncHandler(async (req: Request, res: Response) => {
  const { schoolName, hours, proofDate, proofKind } = req.body;
  const entry = await otherSchoolHoursService.addOtherSchoolHours(getTenantId(req), req.params.id, { schoolName, hours, proofDate, proofKind }, req.user!.userId);
  res.status(201).json({ success: true, data: entry, message: 'Hours from another school added' });
});

/**
 * @route   POST /api/v1/enrollments/:id/other-school-hours/:entryId/remove
 * @desc    Mark hours from another school removed. The entry itself is kept.
 * @access  Private (Owner/Admin/Staff)
 */
export const removeOtherSchoolHours = asyncHandler(async (req: Request, res: Response) => {
  const entry = await otherSchoolHoursService.removeOtherSchoolHours(getTenantId(req), req.params.id, req.params.entryId, req.user!.userId);
  res.json({ success: true, data: entry, message: 'Hours from another school removed' });
});
