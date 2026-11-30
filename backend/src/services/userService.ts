/**
 * User Service
 * Business logic for user & tenant membership management
 */

import crypto from 'crypto';
import { query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { keysToCamel } from '../utils/caseConversion';
import { createLogger } from '../utils/logger';
import { hashPassword } from './authService';
import {
  UserWithMembership,
  CreateUserInput,
  UpdateMembershipInput,
  UserTenantMembership,
  UserRole,
} from '../types';

const logger = createLogger('UserService');

const INVITE_TOKEN_TTL_DAYS = 7;

/**
 * Defense-in-depth: strips password_hash (snake_case, straight off a raw
 * pg row) from any object before it's ever returned from this service.
 * Every query in this file already selects an explicit column list rather
 * than `u.*`/`SELECT *` specifically to avoid fetching this column at
 * all - this is a second, independent layer so a future accidental
 * `u.*`/`SELECT *` reintroduced anywhere in this file still can't leak a
 * real hash through a controller's res.json(...), rather than relying on
 * the SQL alone.
 */
const omitPasswordHash = <T extends Record<string, unknown>>(row: T): Omit<T, 'password_hash'> => {
  const { password_hash: _passwordHash, ...rest } = row;
  return rest;
};

/**
 * Hash an invite token for storage. Invite tokens are high-entropy random
 * values (32 bytes from crypto.randomBytes), not user-chosen secrets, so a
 * fast deterministic hash is appropriate here - unlike passwords, there's
 * no need for bcrypt's per-hash cost or salt to defend against brute force.
 */
const hashInviteToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');

/**
 * Count active owners for a tenant. Used to protect against removing or
 * demoting the last owner, which would leave the tenant with no one able
 * to manage ownership-level settings.
 */
const countActiveOwners = async (tenantId: string, excludeUserId?: string): Promise<number> => {
  const result = await query(
    `SELECT COUNT(*) FROM user_tenant_memberships
     WHERE tenant_id = $1 AND role = 'owner' AND status = 'active'
       AND user_id != COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`,
    [tenantId, excludeUserId || null]
  );
  return parseInt(result.rows[0].count, 10);
};

/**
 * Get a user's current role for a tenant, fresh from the database (not
 * from a JWT claim, which can be stale). Returns null if there's no
 * membership.
 */
export const getCurrentRole = async (userId: string, tenantId: string): Promise<UserRole | null> => {
  const result = await query(
    `SELECT role FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2 AND status = 'active'`,
    [userId, tenantId]
  );
  return result.rows.length > 0 ? result.rows[0].role : null;
};

/**
 * Get all users in a tenant (active + invited)
 */
export const getUsersByTenant = async (
  tenantId: string
): Promise<UserWithMembership[]> => {
  logger.info('Fetching users for tenant', { tenantId });

  const result = await query(
    `SELECT
       u.id, u.email, u.full_name, u.phone, u.profile_photo_url,
       u.email_verified, u.last_login_at, u.created_at, u.updated_at,
       utm.id as membership_id,
       utm.role,
       utm.status as membership_status,
       utm.instructor_id,
       utm.invited_at,
       utm.accepted_at
     FROM users u
     INNER JOIN user_tenant_memberships utm ON u.id = utm.user_id
     WHERE utm.tenant_id = $1
       AND utm.status IN ('active','invited')
     ORDER BY utm.created_at DESC`,
    [tenantId]
  );

  return result.rows.map(omitPasswordHash).map(keysToCamel) as UserWithMembership[];
};

/**
 * Get single user with membership details
 */
export const getUserWithMembership = async (
  userId: string,
  tenantId: string
): Promise<UserWithMembership | null> => {
  const result = await query(
    `SELECT
       u.id, u.email, u.full_name, u.phone, u.profile_photo_url,
       u.email_verified, u.last_login_at, u.created_at, u.updated_at,
       utm.id as membership_id,
       utm.role,
       utm.status as membership_status,
       utm.instructor_id,
       utm.invited_at,
       utm.accepted_at
     FROM users u
     INNER JOIN user_tenant_memberships utm ON u.id = utm.user_id
     WHERE utm.tenant_id = $1 AND u.id = $2`,
    [tenantId, userId]
  );

  if (result.rows.length === 0) return null;
  return keysToCamel(omitPasswordHash(result.rows[0])) as UserWithMembership;
};

/**
 * Create new user and add to tenant (creates user row if needed)
 *
 * @param callerRole - role of the user making this request, required to
 *   enforce that only an existing owner can grant the 'owner' role
 */
export const createUserAndAddToTenant = async (
  tenantId: string,
  userData: CreateUserInput,
  role: UserRole,
  invitedBy?: string,
  callerRole?: UserRole
): Promise<UserWithMembership> => {
  // Same normalization fix as inviteUserToTenant - see its comment for
  // the reproduced bug this closes (an unnormalized stored email could
  // never match authService.login's own lowercased lookup).
  const normalizedEmail = userData.email.toLowerCase().trim();
  logger.info('Creating user and adding to tenant', { tenantId, email: normalizedEmail });

  if (role === 'owner' && callerRole !== 'owner') {
    throw new AppError('Only an owner can assign the owner role', 403);
  }

  // Upsert user by email (simple flow: if exists, use existing). Only id
  // is actually needed from this lookup - selecting specific columns
  // rather than * so a real password_hash (for an EXISTING user matched
  // by email) can never end up spread into the response below.
  const userRes = await query('SELECT id, email, full_name, phone, email_verified, created_at, updated_at FROM users WHERE email = $1', [normalizedEmail]);

  let user = null;
  if (userRes.rows.length === 0) {
    const passwordHash = userData.password ? await hashPassword(userData.password) : null;
    const createRes = await query(
      `INSERT INTO users (email, full_name, phone, password_hash, email_verified, created_at, updated_at)
       VALUES ($1,$2,$3,$4, FALSE, NOW(), NOW())
       RETURNING id, email, full_name, phone, email_verified, created_at, updated_at`,
      [normalizedEmail, userData.fullName || null, userData.phone || null, passwordHash]
    );
    user = createRes.rows[0];
  } else {
    user = userRes.rows[0];
  }

  // Create membership if not exists
  const membershipCheck = await query(
    'SELECT * FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2',
    [user.id, tenantId]
  );

  if (membershipCheck.rows.length === 0) {
    const status = 'active';
    const insert = await query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, invited_by, invited_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,NOW(),NOW(),NOW()) RETURNING *`,
      [user.id, tenantId, role, status, invitedBy || null]
    );

    const combined = {
      ...user,
      ...insert.rows[0],
    };

    return keysToCamel(omitPasswordHash(combined)) as UserWithMembership;
  }

  // Already member — return existing joined row
  const joined = await getUserWithMembership(user.id, tenantId);
  if (!joined) throw new AppError('Failed to fetch created membership', 500);
  return joined;
};

/**
 * Update user membership (role, status)
 *
 * @param callerId - user id of the caller, required to block a user from
 *   changing their own role
 * @param callerRole - role of the caller, required to enforce that only an
 *   owner can grant or revoke the 'owner' role, and to protect the last
 *   owner from being demoted
 */
export const updateUserMembership = async (
  userId: string,
  tenantId: string,
  updates: UpdateMembershipInput,
  callerId?: string,
  callerRole?: UserRole
): Promise<UserTenantMembership> => {
  if (updates.role !== undefined) {
    if (callerId && userId === callerId) {
      throw new AppError('You cannot change your own role', 403);
    }

    // Assigning OR revoking the owner role both require the caller to
    // already be an owner
    const existing = await query(
      `SELECT role FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
      [userId, tenantId]
    );
    if (existing.rows.length === 0) throw new AppError('Membership not found', 404);
    const currentRole: UserRole = existing.rows[0].role;

    if ((updates.role === 'owner' || currentRole === 'owner') && callerRole !== 'owner') {
      throw new AppError('Only an owner can assign or change the owner role', 403);
    }

    // Demoting the last active owner would leave the tenant with no owner
    if (currentRole === 'owner' && updates.role !== 'owner') {
      const remainingOwners = await countActiveOwners(tenantId, userId);
      if (remainingOwners === 0) {
        throw new AppError('Cannot demote the last owner of this tenant', 400);
      }
    }
  }

  const fields: string[] = [];
  const values: any[] = [];
  let i = 1;

  if (updates.role !== undefined) {
    fields.push(`role = $${i++}`);
    values.push(updates.role);
  }
  if (updates.status !== undefined) {
    fields.push(`status = $${i++}`);
    values.push(updates.status);
  }
  if (updates.instructorId !== undefined) {
    fields.push(`instructor_id = $${i++}`);
    values.push(updates.instructorId);
  }

  if (fields.length === 0) throw new AppError('No updates provided', 400);

  values.push(userId);
  values.push(tenantId);

  const sql = `UPDATE user_tenant_memberships SET ${fields.join(', ')}, updated_at = NOW() WHERE user_id = $${i++} AND tenant_id = $${i++} RETURNING *`;

  const res = await query(sql, values);
  if (res.rows.length === 0) throw new AppError('Membership not found', 404);
  return keysToCamel(res.rows[0]) as UserTenantMembership;
};

/**
 * Generates a temporary password an admin can read aloud/text to a
 * teammate - readable characters only (no ambiguous 0/O/1/l/I), long
 * enough to comfortably clear the 8-character minimum every other
 * password path in this app enforces (authService.ts's register/
 * changePassword).
 */
const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const generateTemporaryPassword = (length = 12): string => {
  const bytes = crypto.randomBytes(length);
  let password = '';
  for (let i = 0; i < length; i++) {
    password += TEMP_PASSWORD_ALPHABET[bytes[i] % TEMP_PASSWORD_ALPHABET.length];
  }
  return password;
};

/**
 * INTERIM password reset: an owner/admin sets a new temporary password for
 * ANOTHER team member directly, with no email involved - there is
 * currently no self-service "forgot password" flow anywhere in this app
 * (that needs email delivery, a separate, not-yet-built feature). The
 * admin must communicate the returned temporary password to the teammate
 * themselves (text/call/in person). This is explicitly a stand-in for
 * that future flow, not a replacement for it.
 *
 * Tenant-scoped the same way updateUserMembership/removeUserFromTenant
 * are: requires a `user_tenant_memberships` row for (targetUserId,
 * tenantId) to exist before touching anything, so an admin from a
 * DIFFERENT tenant gets a 404 rather than resetting a stranger's
 * password - this is checked, not assumed. Also blocks resetting the
 * caller's OWN password through this path - that's the existing
 * authenticated "change my password" flow (authService.changePassword),
 * which requires knowing the CURRENT password; this admin action
 * deliberately does not, so it must never apply to the admin's own
 * account.
 *
 * requireRole('owner','admin') at the route layer (userRoutes.ts) is the
 * actual authorization gate - matches the invite endpoint's own gating
 * exactly, not re-implemented here.
 */
export const resetUserPassword = async (
  targetUserId: string,
  tenantId: string,
  callerId: string
): Promise<{ temporaryPassword: string }> => {
  if (targetUserId === callerId) {
    throw new AppError('Use the change-password flow to reset your own password', 400);
  }

  const membership = await query(
    `SELECT id FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
    [targetUserId, tenantId]
  );
  if (membership.rows.length === 0) {
    throw new AppError('User not found in this tenant', 404);
  }

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);

  await query(
    `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
    [passwordHash, targetUserId]
  );

  logger.info('Admin reset a team member password', { tenantId, targetUserId, resetBy: callerId });

  return { temporaryPassword };
};

/**
 * Remove user from tenant.
 *
 * Removal is MORE consequential than a role change (it revokes all access
 * outright, rather than adjusting privilege), so it must never carry a
 * WEAKER guard than updateUserMembership already applies to the owner
 * role: removing ANY owner - not just the last one - requires the caller
 * to also be an owner. On top of that, the last remaining active owner can
 * never be removed by anyone, including another owner, since a tenant
 * must always retain at least one.
 *
 * @param callerRole - role of the user making this request, required to
 *   enforce that only an owner can remove another owner
 */
export const removeUserFromTenant = async (
  userId: string,
  tenantId: string,
  callerRole?: UserRole
): Promise<void> => {
  const existing = await query(
    `SELECT role FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
    [userId, tenantId]
  );
  if (existing.rows.length === 0) throw new AppError('Membership not found', 404);

  if (existing.rows[0].role === 'owner') {
    if (callerRole !== 'owner') {
      throw new AppError('Only an owner can remove another owner', 403);
    }
    const remainingOwners = await countActiveOwners(tenantId, userId);
    if (remainingOwners === 0) {
      throw new AppError('Cannot remove the last owner of this tenant', 400);
    }
  }

  await query('DELETE FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [userId, tenantId]);
};

/**
 * Invite user to tenant (creates invited membership record with a
 * time-limited accept token).
 *
 * @param callerRole - role of the user making this request, required to
 *   enforce that only an existing owner can invite someone as 'owner'
 * @returns the joined user/membership row plus the RAW (unhashed) invite
 *   token. The raw token is only ever available here, at generation time -
 *   only its hash is persisted - so the caller (controller) must build the
 *   invite link from this return value immediately.
 */
export const inviteUserToTenant = async (
  rawEmail: string,
  tenantId: string,
  role: UserRole,
  invitedBy: string,
  instructorId?: string,
  callerRole?: UserRole
): Promise<UserWithMembership & { inviteToken: string }> => {
  // Normalized the SAME way authService.login's own lookup normalizes -
  // this was a real bug (reproduced against a throwaway database before
  // this fix): an invite stored "Test@Example.com" verbatim, and login's
  // WHERE email = $1 against email.toLowerCase().trim() never matched
  // it, regardless of what case the user typed at login - not even the
  // exact original case, since login always searches for the lowercase
  // variant. An invited user could accept their invite and set a
  // password, then never be able to log in at all, unless the email
  // happened to be submitted fully lowercase to begin with.
  const email = rawEmail.toLowerCase().trim();
  logger.info('Inviting user to tenant', { tenantId, email, role, invitedBy, instructorId });

  if (role === 'owner' && callerRole !== 'owner') {
    throw new AppError('Only an owner can assign the owner role', 403);
  }

  // Ensure user exists (create minimal user record). full_name and
  // password_hash are both genuinely unknown at this point - neither is
  // chosen until the invite is accepted (AcceptInvite.tsx only ever sets
  // password_hash; full_name is never collected there either) - both
  // columns are nullable specifically for this state (migration 002).
  //
  // Only non-secret columns are selected/returned here - this branch also
  // runs for RE-inviting an EXISTING user (a real, non-null password_hash
  // in that case), which would otherwise spread their actual hash into
  // `combined` below and out through this function's return value.
  const userRes = await query('SELECT id, email, full_name, email_verified, created_at, updated_at FROM users WHERE email = $1', [email]);
  let user = null;
  if (userRes.rows.length === 0) {
    const createRes = await query(
      `INSERT INTO users (email, full_name, password_hash, email_verified, created_at, updated_at)
       VALUES ($1,$2,$3,FALSE,NOW(),NOW())
       RETURNING id, email, full_name, email_verified, created_at, updated_at`,
      [email, null, null]
    );
    user = createRes.rows[0];
  } else {
    user = userRes.rows[0];
  }

  // A user can have at most one membership row per tenant
  // (user_tenant_memberships_user_id_tenant_id_key, a UNIQUE(user_id,
  // tenant_id) constraint) - inviting an email that already has ANY
  // membership row for this tenant (active or invited) must never attempt
  // a second INSERT, or it 500s on that constraint. An 'invited' row is
  // updated in place with a fresh token/expiry instead (this is also
  // exactly what resendInvite below does); any other existing status
  // (active, suspended, declined) is a genuine conflict this function
  // does not attempt to resolve.
  const existingMembership = await query(
    `SELECT id, status FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
    [user.id, tenantId]
  );

  const inviteToken = crypto.randomBytes(32).toString('hex');
  const inviteTokenHash = hashInviteToken(inviteToken);

  let membershipRow;
  if (existingMembership.rows.length === 0) {
    const insert = await query(
      `INSERT INTO user_tenant_memberships
         (user_id, tenant_id, role, status, instructor_id, invited_by, invited_at,
          invite_token_hash, invite_token_expires_at, created_at, updated_at)
       VALUES ($1,$2,$3,'invited',$4,$5,NOW(),$6,NOW() + INTERVAL '${INVITE_TOKEN_TTL_DAYS} days',NOW(),NOW())
       RETURNING *`,
      [user.id, tenantId, role, instructorId || null, invitedBy, inviteTokenHash]
    );
    membershipRow = insert.rows[0];
  } else if (existingMembership.rows[0].status === 'invited') {
    const update = await query(
      `UPDATE user_tenant_memberships
       SET role = $1, instructor_id = $2, invited_by = $3, invited_at = NOW(),
           invite_token_hash = $4, invite_token_expires_at = NOW() + INTERVAL '${INVITE_TOKEN_TTL_DAYS} days',
           updated_at = NOW()
       WHERE user_id = $5 AND tenant_id = $6
       RETURNING *`,
      [role, instructorId || null, invitedBy, inviteTokenHash, user.id, tenantId]
    );
    membershipRow = update.rows[0];
  } else {
    throw new AppError('This user is already a member of this tenant', 409);
  }

  const combined = {
    ...user,
    ...membershipRow,
  };

  return { ...(keysToCamel(omitPasswordHash(combined)) as UserWithMembership), inviteToken };
};

/**
 * Resend an invite to a user who is still in 'invited' status (has not yet
 * accepted) - regenerates the invite token/expiry on their EXISTING
 * membership row (an UPDATE, never a fresh INSERT, for the same
 * unique-constraint reason documented on inviteUserToTenant above) and
 * returns a new raw token for the caller to build a fresh invite link
 * from. Tenant-scoped and role-gated the same way every other membership
 * mutation in this file is: requireRole('owner','admin') at the route
 * layer is the real authorization boundary.
 *
 * Explicitly refuses to "resend" for an already-active user - there is
 * nothing to resend once they've accepted.
 */
export const resendInvite = async (
  userId: string,
  tenantId: string
): Promise<{ inviteToken: string }> => {
  const existing = await query(
    `SELECT status FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
    [userId, tenantId]
  );
  if (existing.rows.length === 0) throw new AppError('Membership not found', 404);
  if (existing.rows[0].status !== 'invited') {
    throw new AppError('This user has already accepted their invite', 400);
  }

  const inviteToken = crypto.randomBytes(32).toString('hex');
  const inviteTokenHash = hashInviteToken(inviteToken);

  await query(
    `UPDATE user_tenant_memberships
     SET invited_at = NOW(), invite_token_hash = $1,
         invite_token_expires_at = NOW() + INTERVAL '${INVITE_TOKEN_TTL_DAYS} days',
         updated_at = NOW()
     WHERE user_id = $2 AND tenant_id = $3`,
    [inviteTokenHash, userId, tenantId]
  );

  logger.info('Resent invite', { tenantId, userId });

  return { inviteToken };
};

/**
 * Look up a pending invite by its raw token so the accept-invite form can
 * show who is being invited and pre-fill a name that is already on file.
 * Same validity rules as acceptInvite (hash match, still 'invited', not
 * expired) and the same generic error for an unknown/used token. Returns
 * only the invitee's own email and name - never ids, tenant or role.
 */
export const getInviteInfo = async (
  token: string
): Promise<{ email: string; fullName: string | null }> => {
  const tokenHash = hashInviteToken(token);

  const result = await query(
    `SELECT u.email, u.full_name, utm.invite_token_expires_at
     FROM user_tenant_memberships utm
     JOIN users u ON u.id = utm.user_id
     WHERE utm.invite_token_hash = $1 AND utm.status = 'invited'`,
    [tokenHash]
  );

  if (result.rows.length === 0) {
    throw new AppError('Invalid or already-used invite token', 400);
  }

  const row = result.rows[0];
  if (!row.invite_token_expires_at || new Date(row.invite_token_expires_at) < new Date()) {
    throw new AppError('This invite has expired', 400);
  }

  return { email: row.email, fullName: row.full_name ?? null };
};

/**
 * Accept an invite: validates the raw token against its stored hash and
 * expiry, sets the user's password, and activates the membership.
 *
 * `fullName` (already trimmed/validated at the route) is optional so an
 * older invite page that only sends a password still works. It only ever
 * FILLS a missing name - a name already on the account is kept, because the
 * invitee may be an existing user of another school and this public,
 * token-authenticated call must not rewrite an established profile.
 */
export const acceptInvite = async (
  token: string,
  password: string,
  fullName?: string
): Promise<UserWithMembership> => {
  const tokenHash = hashInviteToken(token);

  const result = await query(
    `SELECT * FROM user_tenant_memberships
     WHERE invite_token_hash = $1 AND status = 'invited'`,
    [tokenHash]
  );

  if (result.rows.length === 0) {
    throw new AppError('Invalid or already-used invite token', 400);
  }

  const membership = result.rows[0];

  if (!membership.invite_token_expires_at || new Date(membership.invite_token_expires_at) < new Date()) {
    throw new AppError('This invite has expired', 400);
  }

  const passwordHash = await hashPassword(password);

  await query(
    `UPDATE users
     SET password_hash = $1,
         full_name = COALESCE(NULLIF(BTRIM(full_name), ''), $3),
         updated_at = NOW()
     WHERE id = $2`,
    [passwordHash, membership.user_id, fullName ?? null]
  );

  const updatedMembership = await query(
    `UPDATE user_tenant_memberships
     SET status = 'active', accepted_at = NOW(), invite_token_hash = NULL,
         invite_token_expires_at = NULL, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [membership.id]
  );

  const joined = await getUserWithMembership(membership.user_id, membership.tenant_id);
  if (!joined) throw new AppError('Failed to fetch activated membership', 500);
  return { ...joined, ...keysToCamel(updatedMembership.rows[0]) } as UserWithMembership;
};

export default {
  getCurrentRole,
  getUsersByTenant,
  getUserWithMembership,
  createUserAndAddToTenant,
  updateUserMembership,
  resetUserPassword,
  removeUserFromTenant,
  inviteUserToTenant,
  resendInvite,
  getInviteInfo,
  acceptInvite,
};
