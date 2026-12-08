/**
 * Role Authorization Middleware
 * Restricts a route to specific roles within the current tenant membership
 */

import { Request, Response, NextFunction } from 'express';
import { AppError } from './errorHandler';
import { query } from '../config/database';
import { UserRole } from '../types';

/**
 * requireRole(...roles) - must run after authenticate() and
 * requireTenantContext(). Looks up the caller's CURRENT role and status
 * for the tenant directly from the database and rejects with 403 if the
 * role isn't one of the allowed roles, or the membership is no longer
 * active. (Since fix/session-tokens, authenticate() has already refused a
 * suspended/removed member with 401 and replaced req.user.role with the
 * database role, so this re-check is belt and braces.)
 */
/**
 * The middleware requireRole returns carries the roles it allows, so a test
 * can read every route's permission rule straight from the router
 * (studentRoutePermissions.test.ts: a /students route with no rule fails CI).
 */
export type RoleRuleMiddleware = ((req: Request, res: Response, next: NextFunction) => Promise<void>) & {
  allowedRoles: readonly UserRole[];
};

export const requireRole = (...roles: UserRole[]): RoleRuleMiddleware => {
  const middleware = async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.userId;
      const tenantId = req.tenantId;

      if (!userId || !tenantId) {
        throw new AppError('Authentication required before checking role', 401);
      }

      const result = await query(
        `SELECT role, status FROM user_tenant_memberships
         WHERE user_id = $1 AND tenant_id = $2`,
        [userId, tenantId]
      );

      if (result.rows.length === 0) {
        throw new AppError('No membership found for this tenant', 403);
      }

      const membership = result.rows[0];

      if (membership.status !== 'active') {
        throw new AppError('Your membership is not active', 403);
      }

      if (!roles.includes(membership.role)) {
        throw new AppError('You do not have permission to perform this action', 403);
      }

      next();
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
        return;
      }
      next(new AppError('Role authorization check failed', 403));
    }
  };
  return Object.assign(middleware, { allowedRoles: Object.freeze([...roles]) });
};

/**
 * Every role that can sign in. For a route instructors may call, the
 * controller then narrows an instructor to their own assigned students and
 * strips money (studentController).
 */
export const ANY_ROLE: readonly UserRole[] = ['owner', 'admin', 'staff', 'viewer', 'instructor'];

/**
 * The explicit "every signed-in role" rule (ANY_ROLE). There is nothing to
 * look up: authenticate() has already loaded the caller's current role
 * from the database and refused an inactive member. It exists so the route
 * still names its rule (deny by default - see RoleRuleMiddleware) and the
 * controller's own instructor narrowing is visible at the route.
 */
export const allowAnyRole = (): RoleRuleMiddleware => {
  const middleware = async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user?.userId || !req.tenantId) {
      next(new AppError('Authentication required before checking role', 401));
      return;
    }
    next();
  };
  return Object.assign(middleware, { allowedRoles: Object.freeze([...ANY_ROLE]) });
};

/**
 * Everyone except instructors: what owner/admin/staff (and viewer) could
 * already do, unchanged. Instructors get 403 before any handler runs.
 */
export const NOT_INSTRUCTOR: readonly UserRole[] = ['owner', 'admin', 'staff', 'viewer'];
