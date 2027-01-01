/**
 * Lesson Controller
 * HTTP handlers for lesson-related endpoints
 */

import { Request, Response } from 'express';
import { asyncHandler, AppError } from '../middleware/errorHandler';
import { isCalendarDate } from '../utils/studentDateRules';
import * as lessonService from '../services/lessonService';
import * as lessonNoteVersions from '../services/lessonNoteVersions';
import type { NoteRemovalReason } from '../services/lessonNoteVersions';
import * as pageNumbersService from '../services/pageNumbersService';
import { badgesEarnedByLesson } from '../services/studentBadgeService';
import { readyToFinish } from '../services/studentOverviewService';
import * as studentService from '../services/studentService';
import { getStandingOf, lessonHasContact } from '../services/instructorStudents';
import type { Lesson } from '../types';
import type { CancelReason } from '../utils/cancelReasons';
import { getTenantId } from '../middleware/tenantContext';
import { createLogger } from '../utils/logger';
import { actorFrom } from './approvalController';

const logger = createLogger('LessonController');

/**
 * A lesson as an instructor may see it: no price (cost) and no DE discount
 * (deDiscountApplied, an amount off that price) - money never goes to an
 * instructor (docs/ARCHITECTURE.md §70). Everyone else gets it unchanged.
 */
function lessonForCaller<T extends object>(req: Request, lesson: T): T | Omit<T, 'cost' | 'deDiscountApplied'> {
  if (req.user?.role !== 'instructor') return lesson;
  const { cost: _cost, deDiscountApplied: _discount, ...rest } = lesson as T & { cost?: unknown; deDiscountApplied?: unknown };
  return rest as Omit<T, 'cost' | 'deDiscountApplied'>;
}

/** The office's note and the pickup address go with the contact (§28). */
const withoutContact = <T extends object>(lesson: T) => ({ ...lesson, pickupAddress: null, notes: null });

/**
 * The answer to a mark: for its instructor as the lesson list has it now that
 * it is marked. `contact`: may they have the student's contact with it?
 */
async function markedForCaller(req: Request, lesson: Lesson, studentId: string) {
  if (req.user?.role !== 'instructor') return { lesson, contact: true };
  const standing = lesson.status === 'completed' ? await getStandingOf(getTenantId(req), req.user.instructorId, studentId) : undefined;
  const contact = lessonHasContact(lesson.status, standing);
  const shown = lessonForCaller(req, lesson);
  return { lesson: contact ? shown : withoutContact(shown), contact };
}

/**
 * Who waives the lesson's unpaid fee along with this correction, or undefined
 * (§107). The same people who can waive a fee by hand; anyone else is refused
 * before anything is read or changed.
 */
function feeWaiverFrom(req: Request, allowCorrection: boolean): ReturnType<typeof actorFrom> | undefined {
  if (req.body?.waiveFee !== true) return undefined;
  if (req.user?.role !== 'owner' && req.user?.role !== 'admin') {
    throw new AppError('Only an owner or admin can waive a fee', 403);
  }
  if (!allowCorrection) {
    throw new AppError('A fee can only be waived this way when a no-show is corrected', 400);
  }
  return actorFrom(req);
}

/**
 * Enforces that an instructor-role caller can only act on their own
 * assigned lessons. Returns the lesson if the caller may proceed, or
 * null after already sending a 404/403 response.
 */
const loadLessonForOwnerCheck = async (
  req: Request,
  res: Response,
  id: string,
  tenantId: string
) => {
  const lesson = await lessonService.getLessonById(id, tenantId);

  if (!lesson) {
    res.status(404).json({
      success: false,
      error: 'Lesson not found',
    });
    return null;
  }

  if (req.user?.role === 'instructor' && lesson.instructorId !== req.user?.instructorId) {
    res.status(403).json({
      success: false,
      error: 'Access denied: You can only update your own assigned lessons',
    });
    return null;
  }

  return lesson;
};

/**
 * @route   GET /api/v1/lessons
 * @desc    Get all lessons for current tenant (paginated)
 * @access  Private
 */
export const getAllLessons = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 50;

  try {
    // Enforce role-based data isolation for instructors
    if (req.user?.role === 'instructor' && req.user?.instructorId) {
      const lessons = await lessonService.getLessonsByInstructor(tenantId, req.user.instructorId);
      logger.info('Fetched instructor lessons', { tenantId, count: lessons.length });
      res.json({
        success: true,
        data: lessons,
        pagination: {
          page: 1,
          limit: lessons.length > 0 ? lessons.length : limit,
          total: lessons.length,
          totalPages: 1,
        },
      });
      return;
    }

    const result = await lessonService.getAllLessons(tenantId, page, limit);
    logger.info('Fetched lessons', {
      tenantId,
      page,
      limit,
      resultCount: result.lessons.length,
      total: result.total,
    });
    res.json({
      success: true,
      data: result.lessons,
      pagination: {
        page: result.page,
        limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    });
  } catch (error) {
    logger.error('Failed to fetch lessons', error instanceof Error ? error : undefined, {
      tenantId,
      page,
      limit,
    });
    res.status(500).json({
      success: false,
      error: 'Failed to fetch lessons',
    });
  }
});

/**
 * @route   GET /api/v1/lessons/search
 * @desc    Every lesson of the school by name, dates, status and instructor,
 *          paginated: today and later first, then past ones, newest first
 * @access  Office and viewer
 */
export const searchLessons = asyncHandler(async (req: Request, res: Response) => {
  // The route has checked every one of these.
  const { q, from, to, status, instructorId, page, limit } = req.query as Record<string, string | undefined>;
  const { lessons, pagination, counts } = await lessonService.searchLessons(getTenantId(req), {
    q,
    from,
    to,
    status,
    instructorId,
    page: Number(page ?? 1),
    limit: Number(limit ?? 50),
  });

  res.json({
    success: true,
    data: lessons,
    pagination,
    counts,
  });
});

/**
 * @route   GET /api/v1/lessons/numbers
 * @desc    Lessons today, this week and done this month, of the whole school or
 *          of one instructor (docs/ARCHITECTURE.md §132)
 * @access  Private (Owner/Admin/Staff)
 */
export const getLessonNumbers = asyncHandler(async (req: Request, res: Response) => {
  // Checked by the route.
  const { instructorId } = req.query as { instructorId?: string };
  res.json({ success: true, data: await pageNumbersService.getLessonNumbers(getTenantId(req), instructorId) });
});

/**
 * @route   GET /api/v1/lessons/:id
 * @desc    Get lesson by ID
 * @access  Private
 */
export const getLesson = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const lesson = await lessonService.getLessonById(id, tenantId);

  if (!lesson) {
    res.status(404).json({
      success: false,
      error: 'Lesson not found',
    });
    return;
  }

  // Enforce access control: instructors can only view their own lessons
  if (req.user?.role === 'instructor' && lesson.instructorId !== req.user?.instructorId) {
    res.status(403).json({
      success: false,
      error: 'Access denied: You can only view your own assigned lessons',
    });
    return;
  }

  res.json({
    success: true,
    data: lesson,
  });
});

/**
 * @route   POST /api/v1/lessons
 * @desc    Create new lesson
 * @access  Private
 */
export const createLesson = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;

  const lesson = await lessonService.createLesson(tenantId, req.body, userId);

  res.status(201).json({
    success: true,
    data: lesson,
    message: 'Lesson created successfully',
  });
});

/**
 * @route   POST /api/v1/lessons/several
 * @desc    Books several lessons of one student, with one payment (§128)
 * @access  Private (Owner/Admin/Staff)
 */
export const createSeveralLessons = asyncHandler(async (req: Request, res: Response) => {
  const booked = await lessonService.createSeveralLessons(getTenantId(req), req.body, req.user?.userId);

  res.status(201).json({
    success: true,
    data: booked,
    message: `${booked.lessons.length} lesson(s) created successfully`,
  });
});

/**
 * @route   PUT /api/v1/lessons/:id
 * @desc    Update lesson
 * @access  Private
 */
export const updateLesson = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const lesson = await lessonService.updateLesson(id, tenantId, req.body, userId);

  res.json({
    success: true,
    data: lesson,
    message: 'Lesson updated successfully',
  });
});

/**
 * @route   POST /api/v1/lessons/:id/cancel
 * @desc    Cancel lesson, recording who reviewed it and when
 * @access  Private
 */
export const cancelLesson = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;
  const allowCorrection = req.body?.allowCorrection === true;
  // Already checked against CANCEL_REASONS by the route (validateOneOf).
  const cancelReason = (req.body?.cancelReason ?? null) as CancelReason | null;
  const waiveFeeAs = feeWaiverFrom(req, allowCorrection);

  const before = await loadLessonForOwnerCheck(req, res, id, tenantId);
  if (!before) {
    return;
  }

  // An instructor must say why (§71): "Student asked to cancel" keeps the
  // late-cancellation fee rule; "Instructor / school cancelled" never
  // charges the student. The office's cancel flow is unchanged and may
  // omit it.
  if (req.user?.role === 'instructor' && !cancelReason) {
    throw new AppError('Choose why this lesson is being cancelled', 400);
  }

  const lesson = await lessonService.cancelLesson(id, tenantId, userId, allowCorrection, cancelReason, waiveFeeAs);

  res.json({
    success: true,
    data: (await markedForCaller(req, lesson, before.studentId)).lesson,
    message: 'Lesson cancelled successfully',
  });
});

/**
 * @route   GET /api/v1/lessons/student/:studentId
 * @desc    Get lessons by student
 * @access  Private
 */
export const getLessonsByStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { studentId } = req.params;

  const lessons = await lessonService.getLessonsByStudent(tenantId, studentId);

  res.json({
    success: true,
    data: lessons,
    count: lessons.length,
  });
});

/**
 * @route   GET /api/v1/lessons/student/:studentId/most-recent
 * @desc    A student's single most recent lesson, or null if they have none
 *          - powers "Book again" prefill on the student record.
 * @access  Private
 */
export const getMostRecentLessonByStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { studentId } = req.params;

  const lesson = await lessonService.getMostRecentLessonForStudent(tenantId, studentId);

  res.json({
    success: true,
    data: lesson,
  });
});

/**
 * @route   GET /api/v1/lessons/student/:studentId/last-completed-note?excludeLessonId=<id>
 * @desc    The student's most recent COMPLETED lesson's date/notes, excluding
 *          a given lesson - powers LessonDetailsPanel's "Last lesson" note.
 *          A deliberately separate, narrower lookup from the most-recent
 *          endpoint above (no status filter there, and no exclusion).
 * @access  Private
 */
export const getLastCompletedLessonNoteByStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { studentId } = req.params;
  // Presence and UUID shape are already enforced by validateUUIDQuery at
  // the route layer - a malformed or missing value never reaches here.
  const excludeLessonId = req.query.excludeLessonId as string;

  if (req.user?.role === 'instructor') {
    // Instructors see the last note of their students and for a lesson they
    // are to teach, also when covering, and only their own of a past student
    // (§28). Only the after-lesson note - never the booking note.
    const student = await studentService.getStudentById(studentId, tenantId);
    if (!student) {
      throw new AppError('Student not found', 404);
    }
    const { instructorId } = req.user;
    const list = (await getStandingOf(tenantId, instructorId, studentId))?.list;
    const teaches = list === 'now' ? null : await lessonService.openLessonStatus(tenantId, instructorId, excludeLessonId, studentId);
    if (!list && !teaches) {
      throw new AppError('Access denied: not one of your students', 403);
    }
    const anyNote = list === 'now' || teaches === 'scheduled';
    const note = await lessonService.getLastCompletedLessonNoteForStudent(tenantId, studentId, excludeLessonId, anyNote ? undefined : instructorId);
    res.json({
      success: true,
      data: note ? { date: note.date, instructorNote: note.instructorNote } : null,
    });
    return;
  }

  const note = await lessonService.getLastCompletedLessonNoteForStudent(tenantId, studentId, excludeLessonId);

  res.json({
    success: true,
    data: note,
  });
});

/**
 * @route   GET /api/v1/lessons/instructor/:instructorId
 * @desc    Get lessons by instructor
 * @access  Private
 */
export const getLessonsByInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { instructorId } = req.params;

  if (req.user?.role === 'instructor' && instructorId !== req.user?.instructorId) {
    res.status(403).json({
      success: false,
      error: 'Access denied: You can only view your own assigned lessons',
    });
    return;
  }

  const lessons = await lessonService.getLessonsByInstructor(tenantId, instructorId);

  // Their own lessons, checked above: with who to call about them, the last
  // note and the hours (§28).
  if (req.user?.role === 'instructor' && lessons.length > 0) {
    const students = await lessonService.getStudentsOfOwnLessons(tenantId, instructorId);
    res.json({
      success: true,
      data: lessons.map((lesson) => {
        const { contact = null, training = null } = students.get(lesson.id) ?? {};
        const shown = lessonForCaller(req, lesson);
        return { ...(contact ? shown : withoutContact(shown)), contact, training };
      }),
      count: lessons.length,
    });
    return;
  }

  res.json({
    success: true,
    data: lessons.map((lesson) => lessonForCaller(req, lesson)),
    count: lessons.length,
  });
});

/**
 * @route   GET /api/v1/lessons/status/:status
 * @desc    Get lessons by status
 * @access  Private
 */
export const getLessonsByStatus = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { status } = req.params;

  const lessons = await lessonService.getLessonsByStatus(
    tenantId,
    status as 'scheduled' | 'completed' | 'cancelled' | 'no_show'
  );

  res.json({
    success: true,
    data: lessons,
    count: lessons.length,
  });
});

/**
 * @route   GET /api/v1/lessons/date-range
 * @desc    Get lessons by date range
 * @access  Private
 */
export const getLessonsByDateRange = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    res.status(400).json({
      success: false,
      error: 'startDate and endDate query parameters are required',
    });
    return;
  }

  // Plain calendar days all the way to SQL, never a JS Date (§105).
  const [start, end] = [String(startDate).slice(0, 10), String(endDate).slice(0, 10)];
  if (!isCalendarDate(start) || !isCalendarDate(end)) {
    res.status(400).json({
      success: false,
      error: 'startDate and endDate must be YYYY-MM-DD dates',
    });
    return;
  }

  const lessons = await lessonService.getLessonsByDateRange(tenantId, start, end);

  res.json({
    success: true,
    data: lessons,
    count: lessons.length,
  });
});

/**
 * @route   POST /api/v1/lessons/:id/complete
 * @desc    Mark lesson as completed
 * @access  Private
 */
export const completeLesson = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;
  const allowCorrection = req.body?.allowCorrection === true;
  // Already trimmed by validateOptionalText: undefined = not sent, null = blank.
  const instructorNote = req.body?.instructorNote as string | null | undefined;
  const isInstructor = req.user?.role === 'instructor';
  const waiveFeeAs = feeWaiverFrom(req, allowCorrection);

  // The after-lesson note is the instructor's own (§72). The office can
  // read it but never write it - refuse before anything changes.
  if (!isInstructor && instructorNote != null) {
    throw new AppError('Only the lesson\'s instructor can write the after-lesson note', 403);
  }

  const before = await loadLessonForOwnerCheck(req, res, id, tenantId);
  if (!before) {
    return;
  }

  const { lesson: marked, changed } = await lessonService.completeLessonOnce(id, tenantId, userId, allowCorrection, waiveFeeAs);
  let lesson = marked;

  if (isInstructor && instructorNote != null) {
    const saved = await lessonService.writeInstructorNote(
      id,
      tenantId,
      { userId: req.user!.userId, instructorId: req.user?.instructorId },
      instructorNote
    );
    lesson = { ...lesson, instructorNote: saved.instructorNote, instructorNoteUpdatedAt: saved.instructorNoteUpdatedAt };
  }

  const badges = changed ? await badgesEarnedByLesson(tenantId, lesson) : [];
  // Only the office finishes a program (§108).
  const ready = changed && !isInstructor ? await readyToFinish(tenantId, [lesson.studentId]) : [];
  const { lesson: shown, contact } = await markedForCaller(req, lesson, before.studentId);
  res.json({
    success: true,
    data: shown,
    ...(ready.length > 0 && { ready }),
    ...(badges.length > 0 && { badges: contact ? badges : badges.map((badge) => ({ ...badge, textTo: null })) }),
    message: 'Lesson marked as completed',
  });
});

/**
 * @route   PATCH /api/v1/lessons/:id/instructor-note
 * @desc    The instructor writes or edits the after-lesson note on their own
 *          completed lesson, for 7 days from completion (tenant time).
 *          Every write is a new version, and is logged without its text. Owner/admin/staff/viewer: 403.
 * @access  Instructor (own lesson)
 */
export const updateInstructorNote = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const note = (req.body?.instructorNote ?? null) as string | null;

  const saved = await lessonService.writeInstructorNote(
    id,
    tenantId,
    { userId: req.user!.userId, instructorId: req.user?.instructorId },
    note
  );

  res.json({
    success: true,
    data: saved,
    message: 'After-lesson note saved',
  });
});

/**
 * @route   GET /api/v1/lessons/:id/instructor-note/versions
 * @desc    Every version of a lesson's after-lesson note, newest first (§72).
 *          An instructor gets the ones they wrote, of their own lesson.
 * @access  Private (Owner/Admin/Staff, and the lesson's instructor)
 */
export const getNoteVersions = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  if (!(await loadLessonForOwnerCheck(req, res, id, tenantId))) {
    return;
  }

  const writtenBy = req.user?.role === 'instructor' ? req.user.userId : undefined;
  res.json({ success: true, data: await lessonNoteVersions.getNoteVersions(tenantId, id, { writtenBy }) });
});

/**
 * @route   POST /api/v1/lessons/:id/instructor-note/versions/:versionId/remove-text
 * @desc    Removes the text of one version for good, and from the lesson when
 *          it is the newest (§72)
 * @access  Owner
 */
export const removeNoteText = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id, versionId } = req.params;
  // Already checked against NOTE_REMOVAL_REASONS by the route (validateOneOf).
  await lessonNoteVersions.removeNoteText(tenantId, id, versionId, req.user!.userId, req.body.reason as NoteRemovalReason);

  res.json({ success: true, data: null, message: 'Text removed' });
});

export const noShowLesson = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;
  const allowCorrection = req.body?.allowCorrection === true;

  const before = await loadLessonForOwnerCheck(req, res, id, tenantId);
  if (!before) {
    return;
  }

  const lesson = await lessonService.noShowLesson(id, tenantId, userId, allowCorrection);

  res.json({
    success: true,
    data: (await markedForCaller(req, lesson, before.studentId)).lesson,
    message: 'Lesson marked as no-show',
  });
});
