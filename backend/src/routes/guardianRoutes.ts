/**
 * Guardian Routes
 * API routes for guardian management
 */

import { Router } from 'express';
import * as guardianController from '../controllers/guardianController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { validateUUID, validateRequiredOneOf } from '../middleware/validate';
import { requireRole, allowRoles, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';

const router = Router();

// All guardian routes require authentication and tenant context
router.use(authenticate);
router.use(requireTenantContext);

// Only the office changes guardian records: create, edit and delete are
// 403 for instructors (docs/ARCHITECTURE.md §69) and for viewer, which is
// read-only (§70). Owner/admin/staff unchanged.
const officeWrite = requireRole(...OFFICE);
// Guardian reads: no instructor screen uses them (an instructor reads only
// their own students' guardians, via /students/:id/guardians), so an
// instructor gets 403 here before any query (docs/ARCHITECTURE.md §71).
// Viewer still reads them.
const guardianReaders = allowRoles(...NOT_INSTRUCTOR);

// Get all guardians (paginated)
router.get(
  '/guardians',
  guardianReaders,
  guardianController.getAllGuardians
);

// Find candidate guardians by partial name/email/phone match - registered
// before /guardians/:id so "candidates" and "exact-match" aren't swallowed
// by the :id param route.
router.get(
  '/guardians/candidates',
  guardianReaders,
  guardianController.findCandidates
);

// Exact-match check on email or phone
router.get(
  '/guardians/exact-match',
  guardianReaders,
  guardianController.findExactMatch
);

// Create new guardian
router.post(
  '/guardians',
  officeWrite,
  validateRequiredOneOf([['email'], ['phone']]),
  guardianController.createGuardian
);

// Get guardian by ID
router.get(
  '/guardians/:id',
  validateUUID('id'),
  guardianReaders,
  guardianController.getGuardian
);

// Update guardian
router.put(
  '/guardians/:id',
  validateUUID('id'),
  officeWrite,
  guardianController.updateGuardian
);

// Delete guardian (blocked while still linked to any student)
router.delete(
  '/guardians/:id',
  validateUUID('id'),
  officeWrite,
  guardianController.deleteGuardian
);

// Get students linked to a guardian
router.get(
  '/guardians/:id/students',
  validateUUID('id'),
  guardianReaders,
  guardianController.getStudentsForGuardian
);

export default router;
