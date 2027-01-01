/**
 * Student Controller
 * HTTP handlers for student-related endpoints
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import * as studentService from '../services/studentService';
import * as studentContactService from '../services/studentContactService';
import * as studentOverviewService from '../services/studentOverviewService';
import * as pageNumbersService from '../services/pageNumbersService';
import * as studentBadgeService from '../services/studentBadgeService';
import * as studentGuardianService from '../services/studentGuardianService';
import * as enrollmentService from '../services/enrollmentService';
import * as paymentReportingService from '../services/paymentReportingService';
import * as closeOutService from '../services/closeOutService';
import * as approvalService from '../services/approvalService';
import { actorFrom } from './approvalController';
import * as lessonService from '../services/lessonService';
import { getStandingOf, getStudentsOnList, type InstructorStanding } from '../services/instructorStudents';
import { getTenantSettings } from '../services/tenantService';
import { getTenantId } from '../middleware/tenantContext';
import { AppError } from '../middleware/errorHandler';
import { resolveTenantTimezone } from '../utils/tenantTime';
import { withLessonsOfLength } from '../services/studentProgressService';
import {
  studentForInstructor,
  enrollmentForInstructor,
  guardianForInstructor,
  type InstructorStudentView,
} from '../utils/instructorStudentView';
import type { Student } from '../types';

/**
 * Students as an instructor sees them (docs/ARCHITECTURE.md §72): the
 * whitelisted view in utils/instructorStudentView.ts - name, phone, pickup
 * address, permit status, minor, guardian name and phone, progress and the
 * last lesson's after-lesson note. Of a past student (§28) the note is their
 * own, and the contact only while the last lesson is recent. No email, date of birth, home address
 * (unless it is the pickup), permit number, office note or money, at any
 * depth. Every instructor read below goes through this one function.
 */
async function studentsForInstructor(
  tenantId: string,
  instructorId: string | undefined,
  students: Student[],
  standings: ReadonlyMap<string, InstructorStanding>
): Promise<InstructorStudentView[]> {
  if (students.length === 0 || !instructorId) return [];
  const idsOn = (list: 'now' | 'past') => students.filter((s) => standings.get(s.id)?.list === list).map((s) => s.id);
  // The list reads (My Students) carry no guardian - fetch the primary one
  // in one batch for just those rows; the single-student read has it.
  const missingGuardian = students.filter((s) => s.primaryGuardian === undefined).map((s) => s.id);
  const [settings, latestNotes, ownNotes, guardians] = await Promise.all([
    getTenantSettings(tenantId),
    lessonService.getLatestCompletedLessonNotes(tenantId, idsOn('now')),
    lessonService.getLatestCompletedLessonNotes(tenantId, idsOn('past'), instructorId),
    studentGuardianService.getGuardiansForStudentsBatch(missingGuardian, tenantId),
  ]);
  const timezone = resolveTenantTimezone(settings?.timezone);
  return students.flatMap((student) => {
    const standing = standings.get(student.id);
    // On neither list: nothing about them may be sent.
    if (!standing?.list) return [];
    const withGuardian =
      student.primaryGuardian === undefined
        ? ({ ...student, primaryGuardian: guardians.get(student.id) ?? null } as Student)
        : student;
    const notes = standing.list === 'now' ? latestNotes : ownNotes;
    return [studentForInstructor(withGuardian, timezone, notes.get(student.id), standing)];
  });
}

/** The caller's own student, on either list (§28); 403 for anyone else's. */
async function requireOwnStudent(tenantId: string, instructorId: string | undefined, studentId: string): Promise<InstructorStanding> {
  const standing = await getStandingOf(tenantId, instructorId, studentId);
  if (!standing) throw new AppError('Access denied: You can only view your own students', 403);
  return standing;
}

const LIFECYCLE_FILTERS =['active', 'dropped', 'completed', 'archived'] as const;

/**
 * @route   GET /api/v1/students?status=active|dropped|completed|archived
 * @desc    Get all students for current tenant (paginated). With `status`,
 *          only students in that state (filtered in the database, so the
 *          pages and total are right) plus `statusCounts` for the chips;
 *          without it, every student not archived (unchanged).
 * @access  Private
 */
export const getAllStudents = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 50;
  const statusParam = req.query.status;
  if (statusParam !== undefined && !(LIFECYCLE_FILTERS as readonly unknown[]).includes(statusParam)) {
    throw new AppError(`Invalid status. Choose one of: ${LIFECYCLE_FILTERS.join(', ')}.`, 400);
  }
  const status = statusParam as (typeof LIFECYCLE_FILTERS)[number] | undefined;

  // Enforce role-based data isolation for instructors: only their own
  // students, never money. An instructor membership not yet linked to an
  // instructor record has no students - it must never fall through to the
  // whole school's list (with balances) below.
  if (req.user?.role === 'instructor') {
    const { students, standings } = await getStudentsOnList(tenantId, req.user.instructorId, 'now');
    const safeStudents = await studentsForInstructor(tenantId, req.user.instructorId, students, standings);
    res.json({
      success: true,
      data: safeStudents,
      pagination: {
        page: 1,
        limit: safeStudents.length > 0 ? safeStudents.length : limit,
        total: safeStudents.length,
        totalPages: 1,
      },
    });
    return;
  }

  const result = await studentService.getAllStudents(tenantId, page, limit, status);

  res.json({
    success: true,
    data: result.students,
    pagination: {
      page: result.page,
      limit,
      total: result.total,
      totalPages: result.totalPages,
    },
    ...(result.statusCounts ? { statusCounts: result.statusCounts } : {}),
  });
});

/** Who asks for the overview: only owner and admin hear who can be deleted, only the office who is ready to finish and how many have a lesson to mark. */
const overviewViewer = ({ user }: Request) => {
  if (user?.role === 'instructor') return { instructor: { instructorId: user.instructorId } };
  const mayDelete = user?.role === 'owner' || user?.role === 'admin';
  const office = mayDelete || user?.role === 'staff';
  return { mayDelete, mayFinish: office, mayMark: office };
};

/**
 * @route   GET /api/v1/students/overview
 * @desc    The Students page (docs/ARCHITECTURE.md §108): one page of rows,
 *          each with its next step, plus counts for the whole school. The
 *          query is checked in the route. Same roles and same money rule as
 *          getAllStudents: an instructor gets their own students in the
 *          whitelisted view and may not ask who owes.
 * @access  Private
 */
export const getStudentOverview = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { status, step, program, only, group, sort = 'next_step' } = req.query as Partial<
    studentOverviewService.OverviewFilters
  >;
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 50);
  if ((step || group) && status && status !== 'active') {
    throw new AppError('step and group are only for active students', 400);
  }

  const isInstructor = req.user?.role === 'instructor';
  if (isInstructor && step === 'pay') {
    throw new AppError('Access denied: money is not shown to instructors', 403);
  }
  const viewer = overviewViewer(req);
  if ((step === 'finish' || group === 'finish') && !viewer.mayFinish) {
    throw new AppError('Access denied: only the office finishes a program', 403);
  }
  if (step === 'mark' && !viewer.mayMark) {
    throw new AppError('Access denied: only the office marks lessons here', 403);
  }

  const { rows, total, counts, standings, lessonEndsAt } = await studentOverviewService.getStudentOverview(
    tenantId,
    { status, step, program, only, group, sort, page, limit },
    viewer
  );
  const students = rows.map((r) => r.student);
  const shown = isInstructor ? await studentsForInstructor(tenantId, req.user?.instructorId, students, standings) : students;

  res.json({
    success: true,
    data: shown.map((student, i) => ({ ...student, ...rows[i].step })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    counts,
    ...(lessonEndsAt !== undefined && { lessonEndsAt }),
  });
});

/**
 * @route   GET /api/v1/students/numbers
 * @desc    New, booked and finished students of the whole school
 *          (docs/ARCHITECTURE.md §132)
 * @access  Private (Owner/Admin/Staff)
 */
export const getStudentNumbers = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await pageNumbersService.getStudentNumbers(getTenantId(req)) });
});

/**
 * @route   GET /api/v1/students/:id/overview
 * @desc    One student as GET /students/overview has them, for their own
 *          page (docs/ARCHITECTURE.md §111). Someone else's student is as
 *          little there as an unknown one: the same 404.
 * @access  Private (every role; an instructor their own students, no money)
 */
export const getOverviewOfStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const isInstructor = req.user?.role === 'instructor';
  const row = await studentOverviewService.getOverviewOfStudent(
    tenantId,
    req.params.id,
    overviewViewer(req)
  );
  if (!row) {
    throw new AppError('Student not found', 404);
  }
  const [student] = isInstructor
    ? await studentsForInstructor(tenantId, req.user?.instructorId, [row.student], row.standings)
    : [row.student];

  res.json({ success: true, data: { ...student, ...row.step } });
});

/**
 * @route   GET /api/v1/students/:id
 * @desc    Get student by ID. ?lessonMinutes=: with what is still to book in
 *          lessons of that length (docs/ARCHITECTURE.md §128)
 * @access  Private
 */
export const getStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const { lessonMinutes } = req.query;
  if (lessonMinutes !== undefined && !(typeof lessonMinutes === 'string' && /^\d{1,4}$/.test(lessonMinutes) && Number(lessonMinutes) >= 1 && Number(lessonMinutes) <= 24 * 60)) {
    throw new AppError('lessonMinutes must be a whole number of minutes', 400);
  }

  const student = await studentService.getStudentById(id, tenantId);

  if (!student) {
    res.status(404).json({
      success: false,
      error: 'Student not found',
    });
    return;
  }

  // An instructor opens only their own students, by the lessons they teach
  // (§28), and gets the whitelisted view - no money, no personal fields (§72).
  if (req.user?.role === 'instructor') {
    const standing = await requireOwnStudent(tenantId, req.user.instructorId, id);
    const [safe] = await studentsForInstructor(tenantId, req.user.instructorId, [student], new Map([[id, standing]]));
    res.json({
      success: true,
      data: safe,
    });
    return;
  }

  res.json({
    success: true,
    data: lessonMinutes !== undefined && student.progress ? { ...student, progress: withLessonsOfLength(student.progress, Number(lessonMinutes)) } : student,
  });
});

/**
 * @route   GET /api/v1/students/:id/badges
 * @desc    Mile One, Cali Cruiser and the Golden Ticket (docs/ARCHITECTURE.md
 *          §122): of each which one, earned or not, the day and what is to go.
 *          An empty list for driver education only.
 * @access  Private (whoever may open the student: the same rule as getStudent)
 */
export const getStudentBadges = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  if (req.user?.role === 'instructor') {
    const student = await studentService.getStudentById(id, tenantId);
    if (!student) throw new AppError('Student not found', 404);
    await requireOwnStudent(tenantId, req.user.instructorId, id);
  }
  const badges = await studentBadgeService.getStudentBadges(tenantId, id);
  if (!badges) throw new AppError('Student not found', 404);
  res.json({ success: true, data: badges });
});

/**
 * @route   POST /api/v1/students
 * @desc    Create new student. Body may include an optional
 *          `initialEnrollment: { programType, deDeliveryMode? }` to set up
 *          the student's first enrollment as driver_education instead of
 *          the default driver_training - omitted entirely, behavior is
 *          unchanged from before this field existed.
 * @access  Private
 */
export const createStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { initialEnrollment, ...studentData } = req.body;

  const student = await studentService.createStudent(
    tenantId,
    studentData,
    userId,
    initialEnrollment
  );

  res.status(201).json({
    success: true,
    data: student,
    message: 'Student created successfully',
  });
});

/**
 * @route   POST /api/v1/students/with-guardian
 * @desc    Atomically create a student and create-or-link one or more
 *          guardians (body: { student, guardians: [...], initialEnrollment?
 *          }) in a single transaction - a failure at any step leaves
 *          nothing persisted (no orphaned student, no orphaned guardian).
 *          initialEnrollment has the same shape/default as POST /students'.
 * @access  Private
 */
export const createStudentWithGuardian = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;

  const result = await studentService.createStudentWithGuardian(tenantId, req.body, userId);

  res.status(201).json({
    success: true,
    data: result,
    message: 'Student and guardian(s) created successfully',
  });
});

/**
 * @route   PUT /api/v1/students/:id
 * @desc    Update student
 * @access  Private
 */
export const updateStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const student = await studentService.updateStudent(id, tenantId, req.body, userId);

  res.json({
    success: true,
    data: student,
    message: 'Student updated successfully',
  });
});

/**
 * @route   POST /api/v1/students/:id/contacted
 * @desc    The office spoke to them: saves the contact and closes their
 *          no-show alerts, both or neither (docs/ARCHITECTURE.md §108)
 * @access  Private (owner, admin, staff)
 */
export const markContacted = asyncHandler(async (req: Request, res: Response) => {
  const when = await studentContactService.markContacted(getTenantId(req), req.params.id, req.user?.userId);
  res.json({ success: true, data: when, message: 'Student marked as contacted' });
});

/**
 * @route   DELETE /api/v1/students/:id
 * @desc    Permanently delete a student with no history; 409 for any
 *          student with records that must be kept (archive instead)
 * @access  Private (owner, admin)
 */
export const deleteStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  await studentService.deleteStudent(id, tenantId);

  res.json({
    success: true,
    message: 'Student deleted successfully',
  });
});

/**
 * @route   GET /api/v1/students/instructor/:instructorId
 * @desc    An instructor gets their Students, or with ?includeHistory=true
 *          their Past students, by the lessons they teach (§28). The office
 *          gets the students assigned to that instructor, unchanged.
 * @access  Private
 */
export const getStudentsByInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { instructorId } = req.params;
  const includeHistory = req.query.includeHistory === 'true';

  if (req.user?.role === 'instructor' && instructorId !== req.user?.instructorId) {
    res.status(403).json({
      success: false,
      error: 'Access denied: You can only view your own students',
    });
    return;
  }

  let shown: InstructorStudentView[] | Student[];
  if (req.user?.role === 'instructor') {
    const { students, standings } = await getStudentsOnList(tenantId, instructorId, includeHistory ? 'past' : 'now');
    shown = await studentsForInstructor(tenantId, instructorId, students, standings);
  } else {
    shown = await studentService.getStudentsByInstructor(tenantId, instructorId, includeHistory);
  }

  res.json({
    success: true,
    data: shown,
    count: shown.length,
  });
});

/**
 * @route   GET /api/v1/students/:id/guardians
 * @desc    Get guardians linked to a student
 * @access  Private
 */
export const getGuardiansForStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  // Instructors: only their own students' guardians (same 403 as
  // GET /students/:id), and only while they may have the contact (§28). Another school's student id is 404 for an
  // instructor; for everyone else the read is unchanged (tenant-scoped in
  // the service).
  if (req.user?.role === 'instructor') {
    const student = await studentService.getStudentById(id, tenantId);
    if (!student) throw new AppError('Student not found', 404);
    const { contact } = await requireOwnStudent(tenantId, req.user.instructorId, id);
    if (!contact) throw new AppError('More than 90 days ago. Ask the office for contact details.', 403);
  }

  const guardians = await studentGuardianService.getGuardiansForStudent(id, tenantId);

  // An instructor gets each guardian's name and phone only (§72).
  res.json({
    success: true,
    data: req.user?.role === 'instructor' ? guardians.map(guardianForInstructor) : guardians,
  });
});

/**
 * @route   POST /api/v1/students/:id/guardians
 * @desc    Link a guardian to a student (explicit choice only - Constraint B)
 * @access  Private
 */
export const linkGuardian = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;
  const { guardianId, relationship, isPrimary } = req.body;

  const link = await studentGuardianService.linkGuardianToStudent(
    id,
    guardianId,
    tenantId,
    { relationship, isPrimary },
    userId
  );

  res.status(201).json({
    success: true,
    data: link,
    message: 'Guardian linked to student',
  });
});

/**
 * @route   DELETE /api/v1/students/:id/guardians/:guardianId
 * @desc    Unlink a guardian from a student
 * @access  Private
 */
export const unlinkGuardian = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id, guardianId } = req.params;

  await studentGuardianService.unlinkGuardianFromStudent(id, guardianId, tenantId);

  res.json({
    success: true,
    message: 'Guardian unlinked from student',
  });
});

/**
 * @route   PUT /api/v1/students/:id/guardians/:guardianId/primary
 * @desc    Set a guardian as the primary guardian for a student
 * @access  Private
 */
export const setPrimaryGuardian = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id, guardianId } = req.params;

  await studentGuardianService.setPrimaryGuardian(id, guardianId, tenantId);

  res.json({
    success: true,
    message: 'Primary guardian updated',
  });
});

/**
 * @route   PUT /api/v1/students/:id/guardians/:guardianId
 * @desc    Change the relationship on an existing student-guardian link
 * @access  Private
 */
export const updateGuardianRelationship = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id, guardianId } = req.params;
  const { relationship } = req.body;

  const link = await studentGuardianService.updateGuardianRelationship(id, guardianId, tenantId, relationship ?? null);

  res.json({
    success: true,
    data: link,
    message: 'Guardian relationship updated',
  });
});

/**
 * @route   GET /api/v1/students/:id/enrollments
 * @desc    Get every program enrollment for a student
 * @access  Private (instructors: their own students only, without money)
 */
export const getEnrollmentsForStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  // Tenant-scoped: another school's (or a made-up) student id is 404.
  const student = await studentService.getStudentById(id, tenantId);
  if (!student) {
    throw new AppError('Student not found', 404);
  }

  // Instructors: only their own students (same 403 as
  // GET /students/:id), and never any money.
  const isInstructor = req.user?.role === 'instructor';
  if (isInstructor) await requireOwnStudent(tenantId, req.user?.instructorId, id);

  const enrollments = await enrollmentService.getEnrollmentsForStudent(id, tenantId, student);

  res.json({
    success: true,
    // An instructor gets program, status and assignment only (§72).
    data: isInstructor ? enrollments.map(enrollmentForInstructor) : enrollments,
  });
});

/**
 * @route   POST /api/v1/students/:id/enrollments
 * @desc    Create a new program enrollment for a student
 * @access  Private
 */
export const createEnrollmentForStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const enrollment = await enrollmentService.createEnrollment(id, tenantId, req.body, userId);

  res.status(201).json({
    success: true,
    data: enrollment,
    message: 'Enrollment created successfully',
  });
});

export const enrollInBtw = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const result = await enrollmentService.enrollInBtw(id, tenantId, req.body, userId);

  res.status(201).json({
    success: true,
    data: result,
    message: 'Enrolled in Behind-the-Wheel successfully',
  });
});

/**
 * @route   GET /api/v1/students/archive-worklist
 * @desc    Live-computed archive-eligibility worklist (Phase 4)
 * @access  Private
 */
export const getArchiveWorklist = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const { entries, waitingOnBalance, waitingOnRefund, waitingOnUnknownBalance } =
    await studentService.getArchiveReadyWorklist(tenantId);

  // data stays the plain list of eligible students; the waiting counts are
  // the ones held back only by money (§67): still owed, credit to refund,
  // or a balance that can't be worked out.
  res.json({
    success: true,
    data: entries,
    count: entries.length,
    waitingOnBalance,
    waitingOnRefund,
    waitingOnUnknownBalance,
  });
});

/**
 * @route   GET /api/v1/students/archive-held
 * @desc    Students currently held out of the archive worklist
 * @access  Private
 */
export const getHeldStudents = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const entries = await studentService.getHeldStudents(tenantId);

  res.json({
    success: true,
    data: entries,
    count: entries.length,
  });
});

/**
 * @route   GET /api/v1/students/archive
 * @desc    Sealed archive, newest-first (year/month grouping done client-side)
 * @access  Private
 */
export const getArchivedStudents = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const entries = await studentService.getArchivedStudents(tenantId);

  res.json({
    success: true,
    data: entries,
    count: entries.length,
  });
});

/**
 * @route   POST /api/v1/students/:id/archive
 * @desc    Seal a student's record - the worklist's per-row action, the
 *          bulk "Archive all eligible" action, and manual "Archive early"
 *          all call this same endpoint.
 * @access  Private
 */
export const archiveStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  if (!userId) {
    throw new AppError('User context required', 401);
  }

  const student = await studentService.archiveStudent(id, tenantId, userId);

  res.json({
    success: true,
    data: student,
    message: 'Student archived successfully',
  });
});

/**
 * @route   POST /api/v1/students/:id/archive-hold
 * @desc    Hold a student out of the archive worklist (no auto-expiry)
 * @access  Private
 */
export const holdStudentFromArchive = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;
  const { reason } = req.body;

  if (!userId) {
    throw new AppError('User context required', 401);
  }

  await studentService.holdStudentFromArchive(id, tenantId, userId, reason);

  res.json({
    success: true,
    message: 'Student held from archive',
  });
});

/**
 * @route   POST /api/v1/students/:id/archive-hold/clear
 * @desc    Clear a hold - student becomes re-evaluable, not re-archived
 * @access  Private
 */
export const clearArchiveHold = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  await studentService.clearArchiveHold(id, tenantId);

  res.json({
    success: true,
    message: 'Archive hold cleared',
  });
});

/**
 * @route   POST /api/v1/students/:id/restore
 * @desc    Restore an archived student to the working view. Confirm-guarded
 *          on the frontend; archive_hash/archive_ledger_txid are left in
 *          place as a historical seal record.
 * @access  Private
 */
export const restoreStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const student = await studentService.restoreStudent(id, tenantId);

  res.json({
    success: true,
    data: student,
    message: 'Student restored successfully',
  });
});

// =====================================================
// DROP STUDENT (internally "close-out", docs/ARCHITECTURE.md §67)
// =====================================================

/**
 * @route   GET /api/v1/students/:id/close-out
 * @desc    What dropping this student would do right now (lessons
 *          kept/cancelled, late-window lessons, the money line) - the Drop
 *          dialog's summary
 * @access  owner, admin
 */
export const getCloseOutPreview = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const preview = await closeOutService.getCloseOutPreview(tenantId, req.params.id);
  res.json({ success: true, data: preview });
});

/**
 * @route   POST /api/v1/students/:id/close-out
 * @desc    Drop a student: reason, withdraw, cancel future lessons - one
 *          transaction. Never writes off, never archives; the balance is
 *          left as it is and settled later from the Balance box.
 * @access  owner, admin
 */
export const closeOutStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  if (!userId) {
    throw new AppError('User context required', 401);
  }
  const result = await closeOutService.closeOutStudent(tenantId, req.params.id, userId, req.body);
  res.json({
    success: true,
    data: result,
    message: 'Student dropped. Settle any balance from the Balance box.',
  });
});

/**
 * @route   POST /api/v1/students/:id/refund-credit
 * @desc    Refund a student's credit against their own payments - one
 *          refund row per payment, all-or-nothing, every cap re-checked
 *          under lock. Records only (no card processor call).
 * @access  owner, admin
 */
export const refundStudentCredit = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  if (!userId) {
    throw new AppError('User context required', 401);
  }
  // Owner/admin acting directly (§73): logged as requester and approver.
  const body = req.body ?? {};
  const result = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: 'credit_refund',
    subjectId: req.params.id,
    reasonCode: body.reasonCode,
    note: body.note ?? null,
    details: { refunds: body.refunds },
  });
  res.status(201).json({ success: true, data: result, message: 'Credit refunded' });
});

/**
 * @route   POST /api/v1/students/:id/write-off
 * @desc    Write off a dropped or completed student's full remaining balance
 * @access  owner, admin
 */
export const writeOffStudentBalance = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  if (!userId) {
    throw new AppError('User context required', 401);
  }
  // Owner/admin acting directly (§73). expectedOutstanding is always passed
  // (even when missing) so the dialog's cross-check runs exactly as before.
  const body = req.body ?? {};
  const result = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: 'write_off',
    subjectId: req.params.id,
    reasonCode: body.reasonCode,
    note: body.note ?? null,
    details: { expectedOutstanding: body.expectedOutstanding },
  });
  res.json({ success: true, data: result, message: 'Balance written off' });
});

/**
 * @route   GET /api/v1/students/:id/write-offs
 * @desc    A student's write-offs and reversals, oldest first
 * @access  owner, admin, staff (same as payment history)
 */
export const getWriteOffsForStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const student = await studentService.getStudentById(req.params.id, tenantId);
  if (!student) {
    throw new AppError('Student not found', 404);
  }
  const entries = await closeOutService.getWriteOffsForStudent(tenantId, req.params.id);
  // The student's balance right after each entry - the same server-side
  // running balance the payment history rows carry, so the two line up.
  const runningBalance = await paymentReportingService.getPaymentHistoryRunningBalance(tenantId, req.params.id);
  const withBalance = entries.map((entry) => ({
    ...entry,
    balanceAfter: runningBalance.get(entry.id)?.balanceAfter ?? null,
  }));
  res.json({ success: true, data: withBalance, count: withBalance.length });
});

/**
 * @route   POST /api/v1/write-offs/:id/reverse
 * @desc    Reverse a write-off with a new, same-amount reversal row
 * @access  owner, admin
 */
export const reverseWriteOff = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  if (!userId) {
    throw new AppError('User context required', 401);
  }
  const result = await closeOutService.reverseWriteOff(tenantId, req.params.id, userId, req.body);
  res.json({ success: true, data: result, message: 'Write-off reversed - the amount is owed again' });
});
