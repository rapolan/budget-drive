/**
 * Instructor Routes
 * API routes for instructor management
 */

import { Router } from 'express';
import * as instructorController from '../controllers/instructorController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, allowRoles, allowAnyRole, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';
import { validateUUID, validateRequired } from '../middleware/validate';

const router = Router();

// All instructor routes require authentication and tenant context
router.use(authenticate);
router.use(requireTenantContext);

// Every route names its rule (docs/ARCHITECTURE.md §70). An instructor's
// own screens read only GET /instructors/me; every other instructor record
// is the office's: instructors get 403 on the rest, and only the office
// (never viewer) changes instructor records.
const officeRead = allowRoles(...NOT_INSTRUCTOR);
const officeWrite = allowRoles(...OFFICE);

// Get all instructors
router.get(
  '/instructors',
  officeRead,
  instructorController.getAllInstructors
);

// Create new instructor
router.post(
  '/instructors',
  officeWrite,
  validateRequired(['fullName', 'email', 'phone']),
  instructorController.createInstructor
);

// Get the logged-in instructor's own record (must be before /:id) - the
// instructor's My Profile; the controller only ever returns the caller's own.
router.get(
  '/instructors/me',
  allowAnyRole(),
  instructorController.getMyInstructorProfile
);

// Get instructor by ID
router.get(
  '/instructors/:id',
  validateUUID('id'),
  officeRead,
  instructorController.getInstructor
);

// Update instructor
router.put(
  '/instructors/:id',
  validateUUID('id'),
  officeWrite,
  instructorController.updateInstructor
);

// Delete instructor (soft delete)
router.delete(
  '/instructors/:id',
  validateUUID('id'),
  officeWrite,
  instructorController.deleteInstructor
);

// Get instructor earnings
router.get(
  '/instructors/:id/earnings',
  validateUUID('id'),
  officeRead,
  instructorController.getInstructorEarnings
);

// Get the ZIP codes an instructor serves
router.get(
  '/instructors/:id/service-areas',
  validateUUID('id'),
  officeRead,
  instructorController.getServiceAreas
);

// Replace the full list of ZIP codes an instructor serves - admin-managed,
// not instructor self-service.
router.put(
  '/instructors/:id/service-areas',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  instructorController.setServiceAreas
);

export default router;
