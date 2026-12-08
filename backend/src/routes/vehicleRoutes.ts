/**
 * Vehicle Routes
 * API routes for vehicle management
 */

import { Router } from 'express';
import * as vehicleController from '../controllers/vehicleController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { allowRoles, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';
import { validateUUID, validateRequired } from '../middleware/validate';

const router = Router();

// All vehicle routes require authentication and tenant context
router.use(authenticate);
router.use(requireTenantContext);

// Every route names its rule (docs/ARCHITECTURE.md §70). No instructor
// screen uses vehicles: instructors get 403; only the office (never
// viewer) changes them.
const officeRead = allowRoles(...NOT_INSTRUCTOR);
const officeWrite = allowRoles(...OFFICE);

// Get available vehicles (must be before /:id to avoid route conflict)
router.get(
  '/vehicles/available',
  officeRead,
  vehicleController.getAvailableVehicles
);

// Get all vehicles
router.get(
  '/vehicles',
  officeRead,
  vehicleController.getAllVehicles
);

// Create new vehicle - only ownership is required; the school knows who
// owns a vehicle before it knows make/model/mileage/registration details,
// which are filled in over time. ownerInstructorId's own presence (only
// when ownershipType is 'instructor_owned') is checked in vehicleService,
// since validateRequired can't express a conditional requirement.
router.post(
  '/vehicles',
  officeWrite,
  validateRequired(['ownershipType']),
  vehicleController.createVehicle
);

// Get vehicle by ID
router.get(
  '/vehicles/:id',
  validateUUID('id'),
  officeRead,
  vehicleController.getVehicle
);

// Update vehicle
router.put(
  '/vehicles/:id',
  validateUUID('id'),
  officeWrite,
  vehicleController.updateVehicle
);

// Delete vehicle (soft delete)
router.delete(
  '/vehicles/:id',
  validateUUID('id'),
  officeWrite,
  vehicleController.deleteVehicle
);

export default router;
