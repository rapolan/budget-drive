/**
 * Student Routes
 * API routes for student management
 */

import { Router } from 'express';
import * as studentController from '../controllers/studentController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, allowAnyRole, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';
import { validateUUID, validateRequired, validateRequiredOneOf, validateOneOf, validateNumeric, validateTrainingHours, validateOptionalOneOfQuery, validatePagingQuery } from '../middleware/validate';
import {
  OVERVIEW_GROUPS,
  OVERVIEW_ONLY,
  OVERVIEW_PROGRAMS,
  OVERVIEW_SORTS,
  OVERVIEW_STATUSES,
  OVERVIEW_STEPS,
} from '../services/studentOverviewService';
import { CLOSE_OUT_REASONS, WRITE_OFF_REASONS, WRITE_OFF_REVERSAL_REASONS } from '../utils/closeOutReasons';

const router = Router();

// All student routes require authentication and tenant context
router.use(authenticate);
router.use(requireTenantContext);

// Every route below names who may call it (docs/ARCHITECTURE.md §69) - deny
// by default: studentRoutePermissions.test.ts fails CI for a /students route
// without a requireRole rule. Instructors see only their own students
// (by the lessons they teach, §28), never money, and change no student, guardian, enrollment,
// archive or fee record:
//   anyRole       - every role; the controller narrows an instructor to
//                   their own students and strips money.
//   notInstructor - reads: owner/admin/staff/viewer; an instructor gets 403
//                   before any handler runs.
//   officeWrite   - writes: owner/admin/staff only. Viewer is read-only
//                   (§70) and an instructor changes no student record.
const anyRole = allowAnyRole();
const notInstructor = requireRole(...NOT_INSTRUCTOR);
const officeWrite = requireRole(...OFFICE);
const officeOnly = officeWrite;

// Get students by instructor
router.get(
  '/students/instructor/:instructorId',
  validateUUID('instructorId'),
  anyRole,
  studentController.getStudentsByInstructor
);

// Get all students (paginated)
router.get(
  '/students',
  anyRole,
  studentController.getAllStudents
);

// The Students page (§108): the same roles and money rule as the list above.
// A literal path, so before /students/:id.
router.get(
  '/students/overview',
  anyRole,
  validateOptionalOneOfQuery('status', OVERVIEW_STATUSES),
  validateOptionalOneOfQuery('step', OVERVIEW_STEPS),
  validateOptionalOneOfQuery('program', OVERVIEW_PROGRAMS),
  validateOptionalOneOfQuery('only', OVERVIEW_ONLY),
  validateOptionalOneOfQuery('group', OVERVIEW_GROUPS),
  validateOptionalOneOfQuery('sort', OVERVIEW_SORTS),
  validatePagingQuery(100),
  studentController.getStudentOverview
);

// The three numbers at the top of the Students page (§132): whoever can open
// the page, so no viewer either.
router.get('/students/numbers', officeOnly, studentController.getStudentNumbers);

// Archive (Phase 4) - literal paths registered before the dynamic
// /students/:id route below, same ordering reason as /students/instructor above.
router.get(
  '/students/archive-worklist',
  notInstructor,
  studentController.getArchiveWorklist
);

router.get(
  '/students/archive-held',
  notInstructor,
  studentController.getHeldStudents
);

router.get(
  '/students/archive',
  notInstructor,
  studentController.getArchivedStudents
);

// Create new student
// email and dateOfBirth are deliberately omitted here - a student may be
// created with neither known yet (student-dob-optional); email's
// requirement is conditional on age (adults only, once DOB is known),
// which a presence-only route validator can't express. Both checks live
// in studentService.createStudent. phone accepts either the student's own
// phone or a parent/guardian's, matching service logic that has always
// allowed either.
router.post(
  '/students',
  officeWrite,
  validateRequired(['fullName']),
  validateRequiredOneOf([['phone'], ['emergencyContactPhone']]),
  validateTrainingHours(), // more than 0, at most 200 (section 91)
  studentController.createStudent
);

// Atomically create a student and create-or-link one or more guardians in
// one transaction. Separate from the plain POST /students above - that
// route's contract stays untouched for adults and for minors deferring
// guardian setup.
router.post(
  '/students/with-guardian',
  officeWrite,
  validateRequired(['student', 'guardians']),
  validateTrainingHours('hoursRequired', 'student'), // section 91
  studentController.createStudentWithGuardian
);

// Get student by ID
router.get(
  '/students/:id',
  validateUUID('id'),
  anyRole,
  studentController.getStudent
);

// A student's own page (§111): their row of /students/overview, by the same
// roles and the same narrowing.
router.get(
  '/students/:id/overview',
  validateUUID('id'),
  anyRole,
  studentController.getOverviewOfStudent
);

router.get(
  '/students/:id/badges',
  validateUUID('id'),
  anyRole,
  studentController.getStudentBadges
);

// Update student
router.put(
  '/students/:id',
  validateUUID('id'),
  officeWrite,
  // Training Hours is saved on update (§87): only when sent (the form sends
  // it only when changed), more than 0 and at most 200 (section 91).
  validateTrainingHours(),
  studentController.updateStudent
);

// "Mark as contacted" (§108): the contact and the no-show alerts in one press.
router.post(
  '/students/:id/contacted',
  validateUUID('id'),
  officeWrite,
  studentController.markContacted
);

// Permanently delete a student - HARD delete, allowed only for a student
// with no history at all; anyone with lesson/payment/certificate/etc.
// records gets a 409 and must be archived instead (docs/ARCHITECTURE.md
// Â§66). Owner/admin only, gated per route - never router.use (Â§28).
router.delete(
  '/students/:id',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  studentController.deleteStudent
);

// Get every program enrollment for a student
router.get(
  '/students/:id/enrollments',
  validateUUID('id'),
  anyRole,
  studentController.getEnrollmentsForStudent
);

// Create a new program enrollment for a student
router.post(
  '/students/:id/enrollments',
  validateUUID('id'),
  officeWrite,
  validateRequired(['programType']),
  validateTrainingHours(), // section 91
  studentController.createEnrollmentForStudent
);

// Directional DE -> BTW enrollment: creates the driver_training enrollment
// and, atomically, optionally updates the permit and/or records DE
// completed elsewhere (the escape hatch) - see enrollmentService.enrollInBtw.
router.post(
  '/students/:id/enroll-in-btw',
  validateUUID('id'),
  officeWrite,
  validateTrainingHours(), // section 91
  studentController.enrollInBtw
);

// Seal a student's record (Phase 4 archive) - the worklist's per-row
// action, bulk "Archive all eligible", and manual "Archive early" all
// call this same endpoint.
router.post(
  '/students/:id/archive',
  validateUUID('id'),
  officeWrite,
  studentController.archiveStudent
);

// Hold a student out of the archive worklist - no auto-expiry, reviewed
// via GET /students/archive-held.
router.post(
  '/students/:id/archive-hold',
  validateUUID('id'),
  officeWrite,
  validateRequired(['reason']),
  studentController.holdStudentFromArchive
);

router.post(
  '/students/:id/archive-hold/clear',
  validateUUID('id'),
  officeWrite,
  studentController.clearArchiveHold
);

// Restore an archived student - confirm-guarded on the frontend.
router.post(
  '/students/:id/restore',
  validateUUID('id'),
  officeWrite,
  studentController.restoreStudent
);

// Drop student (docs/ARCHITECTURE.md §67; the API path keeps its internal
// name, /close-out) - owner/admin only, gated per route (never router.use,
// §28). The service re-validates everything (reason codes, "Other" needs a
// note, balance/lessons unchanged since the preview, never a write-off)
// inside its transaction; these validators turn an obviously bad request
// into a clear 400 first.
router.get(
  '/students/:id/close-out',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  studentController.getCloseOutPreview
);

router.post(
  '/students/:id/close-out',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  validateOneOf('reasonCode', CLOSE_OUT_REASONS),
  validateRequired(['expectedOutstanding', 'expectedFutureLessonIds']),
  validateNumeric(['expectedOutstanding', 'expectedCredit']),
  studentController.closeOutStudent
);

// Refund credit (§67 Balance box): one or more refunds against the
// student's own payments, capped at each payment's remaining amount and at
// each enrollment's credit, all-or-nothing. owner/admin only - the same
// gate as every other refund (paymentRoutes adjustmentsOnly).
router.post(
  '/students/:id/refund-credit',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  validateRequired(['reasonCode', 'refunds']),
  studentController.refundStudentCredit
);

// Write off a dropped or completed student's full remaining balance.
router.post(
  '/students/:id/write-off',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  validateOneOf('reasonCode', WRITE_OFF_REASONS),
  validateRequired(['expectedOutstanding']),
  validateNumeric(['expectedOutstanding']),
  studentController.writeOffStudentBalance
);

// A student's write-offs and reversals - same audience as payment history.
router.get(
  '/students/:id/write-offs',
  validateUUID('id'),
  requireRole('owner', 'admin', 'staff'),
  studentController.getWriteOffsForStudent
);

// Reverse a write-off (a new reversal row; the write-off itself is kept).
router.post(
  '/write-offs/:id/reverse',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  validateOneOf('reasonCode', WRITE_OFF_REVERSAL_REASONS),
  studentController.reverseWriteOff
);

// Get guardians linked to a student
router.get(
  '/students/:id/guardians',
  validateUUID('id'),
  anyRole,
  studentController.getGuardiansForStudent
);

// Link a guardian to a student (explicit choice only - Constraint B)
router.post(
  '/students/:id/guardians',
  validateUUID('id'),
  officeWrite,
  validateRequired(['guardianId']),
  studentController.linkGuardian
);

// Unlink a guardian from a student
router.delete(
  '/students/:id/guardians/:guardianId',
  validateUUID('id'),
  validateUUID('guardianId'),
  officeWrite,
  studentController.unlinkGuardian
);

// Set a guardian as the primary guardian for a student
router.put(
  '/students/:id/guardians/:guardianId/primary',
  validateUUID('id'),
  validateUUID('guardianId'),
  officeWrite,
  studentController.setPrimaryGuardian
);

// Change the relationship on an existing student-guardian link
// (relationship is a property of the link, not the guardian)
router.put(
  '/students/:id/guardians/:guardianId',
  validateUUID('id'),
  validateUUID('guardianId'),
  officeWrite,
  studentController.updateGuardianRelationship
);

export default router;
