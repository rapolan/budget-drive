/**
 * Lesson Routes
 * API routes for lesson/appointment management
 */

import { Router } from 'express';
import * as lessonController from '../controllers/lessonController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { allowRoles, allowAnyRole, NOT_INSTRUCTOR, OFFICE, OFFICE_AND_OWN_INSTRUCTOR } from '../middleware/requireRole';
import {
  validateUUID,
  validateUUIDQuery,
  validateRequired,
  validateRequiredOneOf,
  validateOneOf,
  validateOptionalBoolean,
  validateOptionalText,
  validateSearchTextQuery,
  validateOptionalDateBoundsQuery,
  validateOptionalOneOfQuery,
  validateOptionalUUIDQuery,
  validatePagingQuery,
  validateSeveralLessons,
  validateLessonPayment,
} from '../middleware/validate';
import { NOTE_REMOVAL_REASONS } from '../services/lessonNoteVersions';
import { CANCEL_REASONS } from '../utils/cancelReasons';

const INSTRUCTOR_NOTE_MAX = 2000;
const LESSON_STATUSES = ['scheduled', 'completed', 'cancelled', 'no_show'];

const router = Router();

// All lesson routes require authentication and tenant context
router.use(authenticate);
router.use(requireTenantContext);

// Every route names its rule (docs/ARCHITECTURE.md §70). An instructor's
// screens read only their own lesson list and mark their own lessons
// complete / no-show / cancelled (the controller refuses anyone else's with
// 403 and strips the price). Every other lesson read is 403 for them, and
// only the office (never viewer) books or edits lessons.
const officeRead = allowRoles(...NOT_INSTRUCTOR);
const officeWrite = allowRoles(...OFFICE);
const officeOnly = officeWrite;
const ownLessonAction = allowRoles(...OFFICE_AND_OWN_INSTRUCTOR);

// Search every lesson of the school (§105; must be before /:id)
router.get(
  '/lessons/search',
  officeRead,
  validateSearchTextQuery('q', 100),
  validateOptionalDateBoundsQuery('from', 'to'),
  validateOptionalOneOfQuery('status', LESSON_STATUSES),
  validateOptionalUUIDQuery('instructorId'),
  validatePagingQuery(100),
  lessonController.searchLessons
);

// The three numbers at the top of the Lessons page (§132; must be before
// /:id): whoever can open the page, so no viewer either.
router.get(
  '/lessons/numbers',
  officeOnly,
  validateOptionalUUIDQuery('instructorId'),
  lessonController.getLessonNumbers
);

// Get lessons by date range (must be before /:id)
router.get(
  '/lessons/date-range',
  officeRead,
  lessonController.getLessonsByDateRange
);

// Get lessons by status (must be before /:id)
router.get(
  '/lessons/status/:status',
  officeRead,
  lessonController.getLessonsByStatus
);

// A student's most recent lesson - powers "Book again" prefill (must be
// before the more general /lessons/student/:studentId below)
router.get(
  '/lessons/student/:studentId/most-recent',
  validateUUID('studentId'),
  officeRead,
  lessonController.getMostRecentLessonByStudent
);

// The student's most recent COMPLETED lesson's date/notes, excluding a
// given lesson - powers LessonDetailsPanel's "Last lesson" note (must be
// before the more general /lessons/student/:studentId below)
// Instructors may read it too, for their own students only (§28; 403
// otherwise, checked in the controller) and only the after-lesson note.
router.get(
  '/lessons/student/:studentId/last-completed-note',
  validateUUID('studentId'),
  allowAnyRole(),
  validateUUIDQuery('excludeLessonId'),
  lessonController.getLastCompletedLessonNoteByStudent
);

// Get lessons by student (must be before /:id)
router.get(
  '/lessons/student/:studentId',
  validateUUID('studentId'),
  officeRead,
  lessonController.getLessonsByStudent
);

// Get lessons by instructor (must be before /:id) - the instructor's My
// Schedule: their own id only (403 otherwise), no price.
router.get(
  '/lessons/instructor/:instructorId',
  validateUUID('instructorId'),
  allowAnyRole(),
  lessonController.getLessonsByInstructor
);

// Get all lessons (paginated)
router.get(
  '/lessons',
  officeRead,
  lessonController.getAllLessons
);

// Create new lesson - accepts either composed scheduledStart/scheduledEnd
// datetimes, or separate date/startTime/endTime fields (lessonService.ts's
// createLesson already supports both shapes)
router.post(
  '/lessons',
  officeWrite,
  validateRequired(['studentId', 'instructorId']),
  validateRequiredOneOf([
    ['scheduledStart', 'scheduledEnd'],
    ['date', 'startTime', 'endTime'],
  ]),
  // Paid while booking (§127): the same roles as POST /payments.
  validateLessonPayment,
  lessonController.createLesson
);

// Several lessons of one student at once, with one payment (§128)
router.post(
  '/lessons/several',
  officeWrite,
  ...validateSeveralLessons,
  validateLessonPayment,
  lessonController.createSeveralLessons
);

// Mark lesson as completed
router.post(
  '/lessons/:id/complete',
  validateUUID('id'),
  ownLessonAction,
  // Optional after-lesson note (§72) - the instructor's own; the controller
  // refuses one from the office with 403 before anything changes.
  validateOptionalText('instructorNote', INSTRUCTOR_NOTE_MAX, 'After-lesson note'),
  // Correcting a no-show may waive its unpaid fee too (§107) - owner/admin only,
  // checked in the controller.
  validateOptionalBoolean('waiveFee'),
  lessonController.completeLesson
);

// The instructor edits their after-lesson note on their own completed
// lesson, for 7 days from completion. Nobody else writes it.
router.patch(
  '/lessons/:id/instructor-note',
  validateUUID('id'),
  allowRoles('instructor'),
  validateOptionalText('instructorNote', INSTRUCTOR_NOTE_MAX, 'After-lesson note'),
  lessonController.updateInstructorNote
);

// Every version of that note, newest first. Not for a viewer, who sees the
// newest on the lesson; an instructor gets only what they wrote themselves, of
// their own lesson (the controller, 403 otherwise).
router.get(
  '/lessons/:id/instructor-note/versions',
  validateUUID('id'),
  ownLessonAction,
  lessonController.getNoteVersions
);

// Removes the text of one version for good: the owner's alone.
router.post(
  '/lessons/:id/instructor-note/versions/:versionId/remove-text',
  allowRoles('owner'),
  validateUUID('id'),
  validateUUID('versionId'),
  validateOneOf('reason', NOTE_REMOVAL_REASONS),
  lessonController.removeNoteText
);

// Mark lesson as no-show
router.post(
  '/lessons/:id/no-show',
  validateUUID('id'),
  ownLessonAction,
  lessonController.noShowLesson
);

// Cancel lesson, recording who reviewed it and when - the sole cancellation
// path (replaces the old DELETE /lessons/:id, which had no audit trail and
// no fee-window check).
router.post(
  '/lessons/:id/cancel',
  validateUUID('id'),
  ownLessonAction,
  // Why (§71): optional here - the office's flow does not ask - but if
  // sent it must be one of the two codes. An instructor must send one; the
  // controller enforces that after its own-lesson check.
  validateOneOf('cancelReason', CANCEL_REASONS, { required: false }),
  validateOptionalBoolean('waiveFee'),
  lessonController.cancelLesson
);

// Get lesson by ID
router.get(
  '/lessons/:id',
  validateUUID('id'),
  officeRead,
  lessonController.getLesson
);

// Update lesson
router.put(
  '/lessons/:id',
  validateUUID('id'),
  officeWrite,
  lessonController.updateLesson
);

export default router;
