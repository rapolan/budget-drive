/**
 * Instructor Routes
 * API routes for instructor management
 */

import { Router } from 'express';
import * as instructorController from '../controllers/instructorController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, allowRoles, allowAnyRole, NOT_INSTRUCTOR, OFFICE, OWNER_ADMIN } from '../middleware/requireRole';
import { validateUUID, validateHireDate, validateRequired } from '../middleware/validate';

const router = Router();

// All instructor routes require authentication and tenant context
router.use(authenticate);
router.use(requireTenantContext);

// Every route names its rule (docs/ARCHITECTURE.md §70). An instructor's
// own screens read only GET /instructors/me; every other instructor record
// is the office's: instructors get 403 on the rest, and only the office
// (never viewer) changes instructor records. Since §72 staff may edit an
// instructor's contact, schedule and availability but not add or remove
// instructors, see or change pay (the controller drops pay fields for
// staff), or read earnings.
const officeRead = allowRoles(...NOT_INSTRUCTOR);
const officeWrite = allowRoles(...OFFICE);
const ownerAdmin = allowRoles(...OWNER_ADMIN);

// Get all instructors
router.get(
  '/instructors',
  officeRead,
  instructorController.getAllInstructors
);

// Create new instructor
router.post(
  '/instructors',
  ownerAdmin,
  validateRequired(['fullName', 'email', 'phone']),
  validateHireDate,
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
  validateHireDate,
  instructorController.updateInstructor
);

// Delete instructor (soft delete)
router.delete(
  '/instructors/:id',
  validateUUID('id'),
  ownerAdmin,
  instructorController.deleteInstructor
);

// Get instructor earnings - owner/admin and viewer (as before); an
// instructor their own only (another's -> 403), trimmed to lessons, hours,
// rate and own fee flags; staff 403 (no instructor pay, §72).
router.get(
  '/instructors/:id/earnings',
  validateUUID('id'),
  allowRoles('owner', 'admin', 'viewer', 'instructor'),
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
