/**
 * Onboarding Routes
 * First-login wizard resume/redirect state.
 */

import { Router } from 'express';
import * as onboardingController from '../controllers/onboardingController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, allowRoles, NOT_INSTRUCTOR } from '../middleware/requireRole';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// Read-only. No instructor screen reads it, so instructors get 403
// (docs/ARCHITECTURE.md §70: every route names its rule).
router.get('/onboarding/status', allowRoles(...NOT_INSTRUCTOR), onboardingController.getStatus);

// Write - finishing the set-up wizard is the OWNER's (it sets up the
// school's settings, which are owner-only since docs/ARCHITECTURE.md §72);
// admin gets 403. Per-route, not router.use(), matching the one correct
// existing pattern in this codebase and avoiding the historical
// router-level-middleware-leak bug (see financialAdminRouteRoleGating.test.ts).
router.post('/onboarding/complete', requireRole('owner'), onboardingController.complete);

export default router;
