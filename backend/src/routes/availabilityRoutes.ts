/**
 * Availability Routes
 * RESTful routes for availability and scheduling management
 */

import { Router } from 'express';
import * as availabilityController from '../controllers/availabilityController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole } from '../middleware/requireRole';
import { validateRequired, validateUUID, validateDateRangePair, validateNumeric } from '../middleware/validate';

const router = Router();

// Apply authentication and tenant context to all routes
router.use(authenticate);
router.use(requireTenantContext);

// Instructor HOURS (the weekly availability rows) - role-gated PER ROUTE,
// never router.use(requireRole(...)): this router is mounted at the generic
// /api/v1 prefix, so a router-wide gate would also catch every router
// mounted after it (docs/ARCHITECTURE.md section 28). requireRole re-reads
// the caller's membership from the database on every request.
//
// Owner/admin/staff only, for reads AND writes: the only screens that read
// or edit hours are Lessons and Scheduling (owner/admin/staff); no
// instructor-role screen (My Today / My Students / My Profile) touches them
// (fix/availability-roles-and-transaction, section 57).
// Time-off, scheduling-settings and slot-search routes below are unchanged.
const hoursReaders = requireRole('owner', 'admin', 'staff');
const hoursWriters = requireRole('owner', 'admin', 'staff');

// =====================================================
// INSTRUCTOR AVAILABILITY ROUTES
// =====================================================

// Get all instructors' availability
router.get(
  '/availability/all',
  hoursReaders,
  availabilityController.getAllInstructorsAvailability
);

// Get specific instructor's availability
router.get(
  '/availability/instructor/:instructorId',
  hoursReaders,
  validateUUID('instructorId'),
  availabilityController.getInstructorAvailability
);

// Create availability for instructor
router.post(
  '/availability/instructor/:instructorId',
  hoursWriters,
  validateUUID('instructorId'),
  validateRequired(['dayOfWeek', 'startTime', 'endTime']),
  availabilityController.createAvailability
);

// Set complete schedule for instructor (replaces existing)
router.post(
  '/availability/instructor/:instructorId/schedule',
  hoursWriters,
  validateUUID('instructorId'),
  validateRequired(['schedule']),
  availabilityController.setInstructorSchedule
);

// Save a whole week of availability in one request (weekly grid editor) -
// upserts at most one row per day, never deletes; see availabilityService's
// setWeekAvailability for the day-by-day upsert semantics.
router.put(
  '/availability/instructor/:instructorId/week',
  hoursWriters,
  validateUUID('instructorId'),
  validateRequired(['days']),
  availabilityController.setWeekAvailability
);

// =====================================================
// SCHEDULING SETTINGS ROUTES
// (Must be BEFORE /:id routes to avoid "settings" being matched as an ID)
// =====================================================

// Get scheduling settings
router.get(
  '/availability/settings',
  availabilityController.getSchedulingSettings
);

// Update scheduling settings
router.put(
  '/availability/settings',
  availabilityController.updateSchedulingSettings
);

// Update availability entry
router.put(
  '/availability/:id',
  hoursWriters,
  validateUUID('id'),
  availabilityController.updateAvailability
);

// Delete availability entry
router.delete(
  '/availability/:id',
  hoursWriters,
  validateUUID('id'),
  availabilityController.deleteAvailability
);

// =====================================================
// TIME OFF ROUTES
// =====================================================

// Get instructor's time off
router.get(
  '/availability/instructor/:instructorId/time-off',
  validateUUID('instructorId'),
  availabilityController.getInstructorTimeOff
);

// Create time off
router.post(
  '/availability/instructor/:instructorId/time-off',
  validateUUID('instructorId'),
  validateRequired(['startDate', 'endDate', 'reason']),
  availabilityController.createTimeOff
);

// Update time off
router.put(
  '/availability/time-off/:id',
  validateUUID('id'),
  availabilityController.updateTimeOff
);

// Delete time off
router.delete(
  '/availability/time-off/:id',
  validateUUID('id'),
  availabilityController.deleteTimeOff
);

// =====================================================
// SMART SCHEDULING ROUTES
// =====================================================

// Find available time slots
router.post(
  '/availability/find-slots',
  validateRequired(['startDate', 'endDate', 'duration']),
  validateNumeric(['duration']),
  availabilityController.findAvailableSlots
);

// Find available time slots ranked by proximity to a pickup zip
router.post(
  '/availability/find-slots-ranked',
  validateRequired(['studentId', 'pickupZip', 'duration']),
  validateNumeric(['duration']),
  validateDateRangePair('startDate', 'endDate'),
  availabilityController.findRankedAvailableSlots
);

// Server-computed date-range preset boundaries for the booking wizard
router.get(
  '/availability/date-presets',
  availabilityController.getDatePresets
);

// Check for conflicts
router.post(
  '/availability/check-conflicts',
  validateRequired(['instructorId', 'studentId', 'startTime', 'endTime']),
  availabilityController.checkConflicts
);

// Validate booking
router.post(
  '/availability/validate-booking',
  validateRequired(['instructorId', 'studentId', 'startTime', 'endTime']),
  availabilityController.validateBooking
);

export default router;
