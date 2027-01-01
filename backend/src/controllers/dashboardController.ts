/**
 * Dashboard Controller
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { getTenantId } from '../middleware/tenantContext';
import * as dashboardService from '../services/dashboardService';
import * as notificationService from '../services/notificationService';
import { badgesEarnedByLesson, mergeEarned } from '../services/studentBadgeService';
import { readyToFinish } from '../services/studentOverviewService';
import * as lessonService from '../services/lessonService';

/**
 * @route   GET /api/v1/dashboard/no-show-alerts
 * @desc    Students with an active (undismissed) no-show follow-up alert
 * @access  Private
 */
export const getNoShowAlerts = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const alerts = await dashboardService.getStudentsWithActiveNoShowAlert(tenantId);

  res.json({
    success: true,
    data: alerts,
  });
});

/**
 * @route   POST /api/v1/dashboard/alerts/:notificationId/dismiss
 * @desc    Dismiss a dashboard alert notification
 * @access  Private
 */
export const dismissAlert = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { notificationId } = req.params;

  await notificationService.dismissNotification(notificationId, tenantId, req.user?.userId);

  res.json({
    success: true,
    message: 'Alert dismissed',
  });
});

/**
 * @route   GET /api/v1/dashboard/license-expiry-alerts
 * @desc    Active instructors with a license expiring within 180 days or
 *          already expired
 * @access  Private
 */
export const getLicenseExpiryAlerts = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const alerts = await dashboardService.getInstructorsWithExpiringLicenses(tenantId);

  res.json({
    success: true,
    data: alerts,
  });
});

/**
 * @route   GET /api/v1/dashboard/review-queue
 * @desc    Past-due 'scheduled' lessons grouped by day, most overdue first
 * @access  Private
 */
export const getReviewQueue = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const instructorId =
    req.user?.role === 'instructor' && req.user?.instructorId ? req.user.instructorId : undefined;

  const days = await dashboardService.getLessonsNeedingReview(tenantId, instructorId);
  const totalCount = days.reduce((sum, day) => sum + day.lessons.length, 0);

  res.json({
    success: true,
    data: { days, totalCount },
  });
});

/**
 * @route   POST /api/v1/dashboard/review-queue/:date/complete-all
 * @desc    Mark every lesson in one review-queue day group as completed
 * @access  Private
 */
export const completeAllInDay = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { date } = req.params;

  const instructorId =
    req.user?.role === 'instructor' && req.user?.instructorId ? req.user.instructorId : undefined;

  const days = await dashboardService.getLessonsNeedingReview(tenantId, instructorId);
  const day = days.find(d => d.date === date);

  const completed = [];
  const earned = [];
  const marked: string[] = [];
  for (const { id } of day?.lessons ?? []) {
    const { lesson, changed } = await lessonService.completeLessonOnce(id, tenantId, userId);
    completed.push(lesson);
    if (!changed) continue;
    marked.push(lesson.studentId);
    earned.push(...(await badgesEarnedByLesson(tenantId, lesson)));
  }
  const badges = mergeEarned(earned);
  // Once, when all of them are saved, and only for the office (§108).
  const ready = req.user?.role === 'instructor' ? [] : await readyToFinish(tenantId, marked);

  res.json({
    success: true,
    data: completed,
    ...(ready.length > 0 && { ready }),
    ...(badges.length > 0 && { badges }),
    message: `${completed.length} lesson(s) marked as completed`,
  });
});

/**
 * @route   GET /api/v1/dashboard/getting-started-counts
 * @desc    Four cheap counts (instructors/vehicles/students/lessons)
 *          backing the Dashboard's getting-started checklist.
 * @access  Private (owner/admin/staff)
 */
export const getGettingStartedCounts = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const counts = await dashboardService.getGettingStartedCounts(tenantId);

  res.json({
    success: true,
    data: counts,
  });
});
