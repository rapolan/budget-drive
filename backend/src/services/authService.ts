/**
 * Authentication Service
 * Handles user authentication, password hashing, and login logic
 */

import bcrypt from 'bcrypt';
import { query } from '../config/database';
import { generateToken, JwtPayload } from '../utils/jwt';
import { AppError } from '../middleware/errorHandler';

const SALT_ROUNDS = 10;

export interface LoginResult {
  user: {
    id: string;
    email: string;
    fullName: string | null;
    role: string;
  };
  token: string;
  tenantId: string;
}

/**
 * Hash a password using bcrypt
 */
export const hashPassword = async (password: string): Promise<string> => {
  return bcrypt.hash(password, SALT_ROUNDS);
};

/**
 * Verify a password against a hash
 */
export const verifyPassword = async (password: string, hash: string): Promise<boolean> => {
  return bcrypt.compare(password, hash);
};

/**
 * Authenticate user with email and password
 * Returns user info and JWT token on success
 */
export const login = async (email: string, password: string): Promise<LoginResult> => {
  // Find user by email
  const userResult = await query(
    `SELECT id, email, password_hash, full_name, email_verified, token_version
     FROM users
     WHERE email = $1`,
    [email.toLowerCase().trim()]
  );

  if (userResult.rows.length === 0) {
    throw new AppError('Invalid email or password', 401);
  }

  const user = userResult.rows[0];

  // An invited-but-not-yet-accepted user has password_hash = NULL (they
  // haven't chosen a password yet - see AcceptInvite.tsx / migration 002).
  // bcrypt.compare REJECTS (doesn't return false) when given a null hash,
  // so this must be checked before calling verifyPassword, not after -
  // otherwise this throws an unhandled rejection (a 500) instead of the
  // same generic 401 every other invalid-login case returns. The message
  // stays identical to the "wrong password" case - confirming "this email
  // exists but hasn't set a password" would be a user-enumeration leak.
  if (user.password_hash === null) {
    throw new AppError('Invalid email or password', 401);
  }

  // Verify password
  const isValidPassword = await verifyPassword(password, user.password_hash);
  if (!isValidPassword) {
    throw new AppError('Invalid email or password', 401);
  }

  // Get user's tenant membership (use first active membership)
  const membershipResult = await query(
    `SELECT utm.tenant_id, utm.role, utm.status, utm.instructor_id, t.name as tenant_name
     FROM user_tenant_memberships utm
     JOIN tenants t ON t.id = utm.tenant_id
     WHERE utm.user_id = $1 AND utm.status = 'active'
     ORDER BY utm.created_at ASC
     LIMIT 1`,
    [user.id]
  );

  if (membershipResult.rows.length === 0) {
    throw new AppError('No active tenant membership found. Please contact your administrator.', 403);
  }

  const membership = membershipResult.rows[0];

  // Update last login timestamp
  await query(
    `UPDATE users SET last_login_at = NOW() WHERE id = $1`,
    [user.id]
  );

  // Generate JWT token
  const tokenPayload: JwtPayload = {
    userId: user.id,
    tenantId: membership.tenant_id,
    email: user.email,
    role: membership.role,
    instructorId: membership.instructor_id,
    // Current token_version: the token stays good until it expires (12h)
    // or the version is bumped (logout, password change, deactivation...).
    tv: Number(user.token_version ?? 0),
  };

  const token = generateToken(tokenPayload);

  return {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: membership.role,
    },
    token,
    tenantId: membership.tenant_id,
  };
};

/**
 * Change user password. Also bumps token_version in the same UPDATE, which
 * cancels every existing token for this user (every device). Returns the new
 * token_version so the caller can issue a fresh token for the session that
 * made the change.
 */
export const changePassword = async (
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<number> => {
  // Get current password hash
  const userResult = await query(
    `SELECT password_hash FROM users WHERE id = $1`,
    [userId]
  );

  if (userResult.rows.length === 0) {
    throw new AppError('User not found', 404);
  }

  // Same null-hash guard as login() - bcrypt.compare rejects rather than
  // returning false when given a null hash (an invited-but-not-accepted
  // user, see migration 002). Shouldn't be reachable here in practice
  // (login() already refuses to mint a token for such a user), but this
  // endpoint trusts userId from an already-verified JWT rather than
  // re-deriving it from a fresh login, so it's checked defensively too.
  if (userResult.rows[0].password_hash === null) {
    throw new AppError('Current password is incorrect', 401);
  }

  // Verify current password
  const isValid = await verifyPassword(currentPassword, userResult.rows[0].password_hash);
  if (!isValid) {
    throw new AppError('Current password is incorrect', 401);
  }

  // Validate new password
  if (newPassword.length < 8) {
    throw new AppError('New password must be at least 8 characters long', 400);
  }

  // Hash and update password
  const newPasswordHash = await hashPassword(newPassword);
  const updated = await query(
    `UPDATE users
        SET password_hash = $1, token_version = token_version + 1, updated_at = NOW()
      WHERE id = $2
      RETURNING token_version`,
    [newPasswordHash, userId]
  );
  if (updated.rows.length === 0) {
    throw new AppError('User not found', 404);
  }
  return Number(updated.rows[0].token_version);
};

/**
 * Issues a fresh token for an already-authenticated session, e.g. right after
 * a password change cancelled every older token. `session` is req.user, whose
 * role/instructorId authenticate() already took from the database.
 */
export const issueTokenForSession = (session: JwtPayload, tokenVersion: number): string =>
  generateToken({
    userId: session.userId,
    tenantId: session.tenantId,
    email: session.email,
    role: session.role,
    instructorId: session.instructorId,
    tv: tokenVersion,
  });

/**
 * Self-service profile update: changes ONLY the caller's own full_name and
 * (optionally) phone. The target row is always the authenticated user's own
 * id (from the verified JWT, never the request body), and the update only
 * applies if that user holds an active membership in the token's tenant - so
 * a token whose tenant the user does not belong to changes nothing. Email,
 * role and tenant are never touched here. `phone` undefined = leave as is,
 * null = clear. Returns the refreshed current-user payload (same shape as
 * getCurrentUser) so the client can update its auth state from the response.
 */
export const updateCurrentUserProfile = async (
  userId: string,
  tenantId: string,
  profile: { fullName: string; phone?: string | null }
) => {
  const params: unknown[] = [userId, tenantId, profile.fullName];
  let phoneClause = '';
  if (profile.phone !== undefined) {
    params.push(profile.phone);
    phoneClause = `, phone = $${params.length}`;
  }

  const result = await query(
    `UPDATE users u
     SET full_name = $3${phoneClause}, updated_at = NOW()
     WHERE u.id = $1
       AND EXISTS (
         SELECT 1 FROM user_tenant_memberships m
         WHERE m.user_id = u.id AND m.tenant_id = $2 AND m.status = 'active'
       )
     RETURNING u.id`,
    params
  );

  if (result.rows.length === 0) {
    throw new AppError('User not found or not a member of this tenant', 404);
  }

  return getCurrentUser(userId, tenantId);
};

/**
 * Get current user info with tenant membership
 */
export const getCurrentUser = async (userId: string, tenantId: string) => {
  const result = await query(
    `SELECT u.id, u.email, u.full_name, u.phone, u.profile_photo_url,
            u.email_verified, u.last_login_at, u.created_at,
            utm.role, utm.status as membership_status, utm.instructor_id
     FROM users u
     JOIN user_tenant_memberships utm ON utm.user_id = u.id
     WHERE u.id = $1 AND utm.tenant_id = $2`,
    [userId, tenantId]
  );

  if (result.rows.length === 0) {
    throw new AppError('User not found or not a member of this tenant', 404);
  }

  const user = result.rows[0];
  return {
    id: user.id,
    email: user.email,
    fullName: user.full_name,
    phone: user.phone,
    profilePhotoUrl: user.profile_photo_url,
    emailVerified: user.email_verified,
    lastLoginAt: user.last_login_at,
    createdAt: user.created_at,
    role: user.role,
    membershipStatus: user.membership_status,
    instructorId: user.instructor_id,
  };
};
