/**
 * Availability Routes
 * RESTful routes for availability and scheduling management
 */

import { Router } from 'express';
import * as availabilityController from '../controllers/availabilityController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, allowRoles, NOT_INSTRUCTOR } from '../middleware/requireRole';
import {
  validateRequired,
  validateUUID,
  validatePickedTimes,
  validateDateRangePair,
  validateNumeric,
  validateTimeFields,
  validateTimeFieldsInList,
  validateOneOf,
  validateNumberFloors,
  NumberFloorRule,
} from '../middleware/validate';
import { TIME_OFF_REASONS } from '../utils/timeOffReasons';

// Settings > Scheduling's boxes (fix/112-followups, docs/ARCHITECTURE.md
// section 87): no buffer (0) is valid; a 0-minute lesson or a 0-student day
// never is. Labels match the Scheduling tab, which shows the same messages.
const SCHEDULING_SETTINGS_NUMBER_FLOORS: NumberFloorRule[] = [
  { field: 'defaultLessonDuration', label: 'Default Lesson Duration', min: 0, allowMin: false },
  { field: 'bufferTimeBetweenLessons', label: 'Buffer Time Between Lessons', min: 0, allowMin: true },
  // integer column: a decimal is a clear 400, not a database error (section 91)
  { field: 'defaultMaxStudentsPerDay', label: 'Default Max Students Per Instructor Per Day', min: 1, allowMin: true, integer: true },
];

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
// Scheduling-settings writes and time-off routes have their own gates below
// (section 58); slot-search/booking-check routes use bookingReaders (§70).
const hoursReaders = requireRole('owner', 'admin', 'staff');
const hoursWriters = requireRole('owner', 'admin', 'staff');
// School-wide scheduling settings: only owner/admin change them - the only
// screens that save them (Settings, the onboarding wizard) are owner/admin
// only, matching PUT /tenant/settings (section 28). Reading stays open.
const settingsWriters = requireRole('owner', 'admin');
// Time off: owner/admin/staff for reads and writes - only the Scheduling
// page (owner/admin/staff) uses it; no instructor-role screen does
// (fix/availability-remaining-gates, section 58).
const timeOffUsers = requireRole('owner', 'admin', 'staff');
// Reading scheduling settings and the booking helpers (slot search, date
// presets, conflict and booking checks - POSTs that change nothing): only
// the office books lessons, and no instructor screen uses them, so
// instructors get 403; viewer keeps the reads it had (docs/ARCHITECTURE.md
// §70).
const bookingReaders = allowRoles(...NOT_INSTRUCTOR);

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
  validateTimeFields(['startTime', 'endTime']),
  availabilityController.createAvailability
);

// Set complete schedule for instructor (replaces existing)
router.post(
  '/availability/instructor/:instructorId/schedule',
  hoursWriters,
  validateUUID('instructorId'),
  validateRequired(['schedule']),
  validateTimeFieldsInList('schedule', ['startTime', 'endTime'], { required: true }),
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
  // Only days marked as working are saved, so only their times are checked
  // (the service itself still requires both times on a working day).
  validateTimeFieldsInList('days', ['startTime', 'endTime'], { onlyWhen: (day) => day.isActive === true }),
  availabilityController.setWeekAvailability
);

// =====================================================
// SCHEDULING SETTINGS ROUTES
// (Must be BEFORE /:id routes to avoid "settings" being matched as an ID)
// =====================================================

// Get scheduling settings
router.get(
  '/availability/settings',
  bookingReaders,
  availabilityController.getSchedulingSettings
);

// Update scheduling settings
router.put(
  '/availability/settings',
  settingsWriters,
  validateNumberFloors(SCHEDULING_SETTINGS_NUMBER_FLOORS),
  availabilityController.updateSchedulingSettings
);

// Update availability entry
router.put(
  '/availability/:id',
  hoursWriters,
  validateUUID('id'),
  validateTimeFields(['startTime', 'endTime']),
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
  timeOffUsers,
  validateUUID('instructorId'),
  availabilityController.getInstructorTimeOff
);

// Create time off
router.post(
  '/availability/instructor/:instructorId/time-off',
  timeOffUsers,
  validateUUID('instructorId'),
  validateRequired(['startDate', 'endDate']),
  // reason: one of the fixed codes the database allows (a missing or empty
  // reason gets the same list-of-choices message) - section 59.
  validateOneOf('reason', TIME_OFF_REASONS),
  // '' has always meant 'no time' when creating time off (the service maps
  // it to null), so it stays allowed here.
  validateTimeFields(['startTime', 'endTime'], { emptyIsAbsent: true }),
  availabilityController.createTimeOff
);

// Update time off
router.put(
  '/availability/time-off/:id',
  timeOffUsers,
  validateUUID('id'),
  validateTimeFields(['startTime', 'endTime']),
  // Optional on update (approving sends only isApproved); if sent, it must
  // be one of the allowed codes.
  validateOneOf('reason', TIME_OFF_REASONS, { required: false }),
  availabilityController.updateTimeOff
);

// Delete time off
router.delete(
  '/availability/time-off/:id',
  timeOffUsers,
  validateUUID('id'),
  availabilityController.deleteTimeOff
);

// =====================================================
// SMART SCHEDULING ROUTES
// =====================================================

// Find available time slots
router.post(
  '/availability/find-slots',
  bookingReaders,
  validateRequired(['startDate', 'endDate', 'duration']),
  validateNumeric(['duration']),
  availabilityController.findAvailableSlots
);

// Find available time slots ranked by proximity to a pickup zip
router.post(
  '/availability/find-slots-ranked',
  bookingReaders,
  validateRequired(['studentId', 'pickupZip', 'duration']),
  validateNumeric(['duration']),
  validateDateRangePair('startDate', 'endDate'),
  validatePickedTimes,
  availabilityController.findRankedAvailableSlots
);

// Server-computed date-range preset boundaries for the booking wizard
router.get(
  '/availability/date-presets',
  bookingReaders,
  availabilityController.getDatePresets
);

// Check for conflicts
router.post(
  '/availability/check-conflicts',
  bookingReaders,
  validateRequired(['instructorId', 'studentId', 'startTime', 'endTime']),
  availabilityController.checkConflicts
);

// Validate booking
router.post(
  '/availability/validate-booking',
  bookingReaders,
  validateRequired(['instructorId', 'studentId', 'startTime', 'endTime']),
  availabilityController.validateBooking
);

export default router;
