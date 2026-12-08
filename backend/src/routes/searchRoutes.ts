/**
 * Search Routes
 * API routes for cross-entity search
 */

import { Router } from 'express';
import * as searchController from '../controllers/searchController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { allowRoles, NOT_INSTRUCTOR } from '../middleware/requireRole';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// School-wide people search (Students page) - no instructor screen uses it,
// so instructors get 403 (docs/ARCHITECTURE.md §70).
router.get('/search/people', allowRoles(...NOT_INSTRUCTOR), searchController.searchPeople);

export default router;
