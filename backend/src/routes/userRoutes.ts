import express from 'express';
import * as userController from '../controllers/userController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole } from '../middleware/requireRole';

const router = express.Router();

// All routes require auth and tenant context
router.use(authenticate);
router.use(requireTenantContext);

// The Team roster is user management: owner and admin only (§72). Staff,
// instructors and viewers have no user management, so no roster either.
router.get('/', requireRole('owner', 'admin'), userController.getTeamMembers);
router.get('/:id', requireRole('owner', 'admin'), userController.getUserDetails);

// Only owner/admin can manage team membership, and only an owner can add,
// change or remove owners and admins (userService.assertCallerCanManage).
router.post('/', requireRole('owner', 'admin'), userController.createTeamMember);
router.post('/invite', requireRole('owner', 'admin'), userController.inviteTeamMember);
router.post('/:id/reset-password', requireRole('owner', 'admin'), userController.resetTeamMemberPassword);
router.post('/:id/resend-invite', requireRole('owner', 'admin'), userController.resendTeamInvite);
router.patch('/:id', requireRole('owner', 'admin'), userController.updateTeamMember);
router.delete('/:id', requireRole('owner', 'admin'), userController.removeTeamMember);

export default router;
