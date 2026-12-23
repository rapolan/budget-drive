/**
 * Tenant Routes
 * API routes for tenant management
 */

import { Router } from 'express';
import * as tenantController from '../controllers/tenantController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, allowAnyRole } from '../middleware/requireRole';
import { validateHexColor, validateNumberFloors, NumberFloorRule, TRAINING_HOURS_MAX } from '../middleware/validate';

// The school's number settings (fix/112-followups, docs/ARCHITECTURE.md
// section 87): 0 is accepted where it means something - a 0-hour late
// cancellation window is "no late-cancellation fee", a $0 Cancellation /
// No-Show Fee is "no fee" (section 91) - and refused, naming the Settings
// box, where it never does. Labels match Settings > General, which shows the
// same messages before it sends anything. The two default-hours boxes share
// the training-hours ceiling (section 91), so a default never makes every
// new enrollment fail.
export const TENANT_SETTINGS_NUMBER_FLOORS: NumberFloorRule[] = [
  { field: 'defaultHoursRequired', label: 'Default Hours Required per Student', min: 0, allowMin: false, max: TRAINING_HOURS_MAX },
  {
    field: 'defaultDeHoursRequired',
    label: 'Default Hours Required per Driver Education Enrollment',
    min: 0,
    allowMin: false,
    max: TRAINING_HOURS_MAX,
  },
  { field: 'defaultDeClassroomCost', label: 'Default Classroom Driver Education Cost', min: 0, allowMin: false },
  { field: 'defaultDeOnlineCost', label: 'Default Online Driver Education Cost', min: 0, allowMin: false },
  { field: 'archiveInactivityGraceDays', label: 'Archive Inactivity Grace Period', min: 1, allowMin: true },
  { field: 'standardLessonLengthMinutes', label: 'Standard Lesson Length', min: 0, allowMin: false },
  { field: 'defaultLessonCost', label: 'Default Lesson Cost', min: 0, allowMin: false },
  { field: 'maxLessonsPerStudentPerDay', label: 'Max Lessons per Student per Day', min: 1, allowMin: true },
  {
    field: 'cancellationFeeAmount',
    label: 'Cancellation / No-Show Fee',
    min: 0,
    allowMin: true, // $0 = no fee for no-shows and late cancellations (section 91)
  },
  { field: 'cancellationFeeWindowHours', label: 'Late Cancellation Window', min: 0, allowMin: true },
];

const router = Router();

// Every route names its rule (docs/ARCHITECTURE.md §70). The school's name
// and settings are read by every screen, the instructor's included.
const anyRole = allowAnyRole();

// =====================================================
// MULTI-TENANT ROUTES (require authentication + tenant context)
// =====================================================

// Get current tenant info (full tenant details including type)
router.get(
  '/tenant/current',
  authenticate,
  requireTenantContext,
  anyRole,
  tenantController.getCurrentTenant
);

// Get current tenant settings (scoped to authenticated user's tenant)
router.get(
  '/tenant/settings',
  authenticate,
  requireTenantContext,
  anyRole,
  tenantController.getTenantSettings
);

// Update current tenant settings - the OWNER only (docs/ARCHITECTURE.md
// §72): school settings, the cancellation fee window/amount/payee, and
// billing/subscription when they exist. Admin gets 403.
router.put(
  '/tenant/settings',
  authenticate,
  requireTenantContext,
  requireRole('owner'),
  validateNumberFloors(TENANT_SETTINGS_NUMBER_FLOORS),
  validateHexColor('primaryColor', 'Brand color'),
  tenantController.updateTenantSettings
);

export default router;
