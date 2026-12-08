/**
 * Classroom Routes
 * Driver education cohort/session scheduling (Phase 3 of the
 * compliance-records arc).
 */

import { Router } from 'express';
import * as classroomController from '../controllers/classroomController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { allowRoles, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';
import { validateUUID, validateRequired } from '../middleware/validate';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// Every route names its rule (docs/ARCHITECTURE.md §70). Classroom is run
// from the office's Classroom page; no instructor screen uses it, so
// instructors get 403, and only the office (never viewer) changes cohorts,
// rosters or attendance.
const officeRead = allowRoles(...NOT_INSTRUCTOR);
const officeWrite = allowRoles(...OFFICE);

router.post(
  '/classroom/cohorts',
  officeWrite,
  validateRequired(['name', 'capacity', 'sessions']),
  classroomController.createCohort
);
router.get('/classroom/cohorts', officeRead, classroomController.getCohorts);
router.get('/classroom/cohorts/:id', validateUUID('id'), officeRead, classroomController.getCohortById);
router.patch('/classroom/cohorts/:id', validateUUID('id'), officeWrite, classroomController.updateCohort);
router.get('/classroom/cohorts/:id/gaps', validateUUID('id'), officeRead, classroomController.getCohortAttendanceGaps);
router.get('/classroom/cohorts/:id/roster', validateUUID('id'), officeRead, classroomController.getCohortRoster);
router.get(
  '/classroom/cohorts/:id/roster-candidates',
  validateUUID('id'),
  officeRead,
  classroomController.searchRosterAddCandidates
);
router.post(
  '/classroom/cohorts/:id/join',
  validateUUID('id'),
  officeWrite,
  validateRequired(['enrollmentId']),
  classroomController.joinCohort
);
router.delete(
  '/classroom/cohorts/:cohortId/enrollments/:enrollmentId',
  validateUUID('cohortId'),
  validateUUID('enrollmentId'),
  officeWrite,
  classroomController.removeCohortEnrollment
);
router.post(
  '/classroom/cohorts/:id/close',
  validateUUID('id'),
  officeWrite,
  classroomController.closeCohort
);

router.post(
  '/classroom/sessions/:id/attendance',
  validateUUID('id'),
  officeWrite,
  validateRequired(['enrollmentId']),
  classroomController.recordAttendance
);

router.get('/classroom/make-up-candidates', officeRead, classroomController.searchMakeUpCandidates);
router.get('/classroom/online-in-progress', officeRead, classroomController.getOnlineDeInProgress);
router.get('/classroom/online-completed', officeRead, classroomController.getOnlineDeCompleted);

export default router;
