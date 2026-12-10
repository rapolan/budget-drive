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

/** The office: the only roles that change school records. */
export const OFFICE: readonly UserRole[] = ['owner', 'admin', 'staff'];

/**
 * Owner and admin: instructor pay and earnings, refunds, write-offs, fee
 * waivers and undos, certificate issue/void, payment edits, user
 * management (docs/ARCHITECTURE.md §72). Staff get 403.
 */
export const OWNER_ADMIN: readonly UserRole[] = ['owner', 'admin'];

/**
 * The office plus instructors, for an instructor's actions on their OWN
 * lessons, calendar feed or Google connection - the controller refuses
 * anyone else's with 403. Viewer is read-only, so never here.
 */
export const OFFICE_AND_OWN_INSTRUCTOR: readonly UserRole[] = ['owner', 'admin', 'staff', 'instructor'];

/**
 * allowRoles(...roles) - the same rule as requireRole, read from the role
 * authenticate() loaded from the database for THIS request (it already
 * refused an inactive member with 401), so it makes no second lookup.
 * Used for the permission rules added in fix/permissions-rest-of-api
 * (docs/ARCHITECTURE.md §70). Must run after authenticate().
 */
export const allowRoles = (...roles: UserRole[]): RoleRuleMiddleware => {
  const middleware = async (req: Request, _res: Response, next: NextFunction) => {
    const role = req.user?.role as UserRole | undefined;
    if (!req.user?.userId || !role) {
      next(new AppError('Authentication required before checking role', 401));
      return;
    }
    if (!roles.includes(role)) {
      next(new AppError('You do not have permission to perform this action', 403));
      return;
    }
    next();
  };
  return Object.assign(middleware, { allowedRoles: Object.freeze([...roles]) });
};

/**
 * The caller's own account (sign out, own name and phone, own password) -
 * any signed-in role, viewer included. Not tenant data, so no tenant
 * context is needed.
 */
export const allowOwnAccount = (): RoleRuleMiddleware => {
  const middleware = async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user?.userId) {
      next(new AppError('Authentication required before checking role', 401));
      return;
    }
    next();
  };
  return Object.assign(middleware, { allowedRoles: Object.freeze([...ANY_ROLE]), ownAccount: true as const });
};

/**
 * An explicitly public route (no sign-in: login, invite links, signup, the
 * health check, the ICS feed whose token is the credential, Google's OAuth
 * redirect). Does nothing at run time; it marks the route as deliberately
 * public so the route-rule test (deny by default) can tell it from a route
 * someone forgot to protect.
 */
export const publicRoute = (): RoleRuleMiddleware => {
  const middleware = async (_req: Request, _res: Response, next: NextFunction) => {
    next();
  };
  return Object.assign(middleware, { allowedRoles: Object.freeze([] as UserRole[]), public: true as const });
};
