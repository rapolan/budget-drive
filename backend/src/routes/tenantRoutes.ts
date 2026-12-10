/**
 * Tenant Routes
 * API routes for tenant management
 */

import { Router } from 'express';
import * as tenantController from '../controllers/tenantController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, allowAnyRole } from '../middleware/requireRole';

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
  tenantController.updateTenantSettings
);

export default router;
