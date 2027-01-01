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
import { actorCte } from './auditService';
import { poolQueryable, type Queryable } from './balanceService';
import { withTransactionAndAfter, type OpenTransaction } from './transaction';
import { closeCalendarsForDepartedInstructor } from './instructorDepartureService';
import {
  InvitedMember,
  TeamMember,
  UserWithMembership,
  CreateUserInput,
  UpdateMembershipInput,
  UserTenantMembership,
  UserRole,
} from '../types';

const logger = createLogger('UserService');

const INVITE_TOKEN_TTL_DAYS = 7;

/**
 * What an answer carries about somebody who is invited and has not accepted
 * yet: exactly these fields (docs/ARCHITECTURE.md §72). The same for an email
 * with an account and for a new one. A field that isn't named here isn't sent;
 * the rest of the person's details come once they have accepted.
 */
const INVITED_FIELDS = [
  'id', 'email', 'role', 'membership_id', 'membership_status', 'instructor_id', 'invited_at',
] as const;

/** Columns that never leave this service, whatever a query selects. */
const PRIVATE_COLUMNS = ['password_hash', 'invite_token_hash', 'invite_token_expires_at'];

const withoutPrivateColumns = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).filter(([column]) => !PRIVATE_COLUMNS.includes(column)));

const invitedMember = (row: Record<string, unknown>): InvitedMember =>
  keysToCamel(Object.fromEntries(INVITED_FIELDS.map((field) => [field, row[field] ?? null])));

/** A row of users joined with its membership, as every /users answer shows it. */
const teamMember = (row: Record<string, unknown>): TeamMember =>
  row.membership_status === 'invited' ? invitedMember(row) : keysToCamel(withoutPrivateColumns(row));

/**
 * Hash an invite token for storage. Invite tokens are high-entropy random
 * values (32 bytes from crypto.randomBytes), not user-chosen secrets, so a
 * fast deterministic hash is appropriate here - unlike passwords, there's
 * no need for bcrypt's per-hash cost or salt to defend against brute force.
 */
const hashInviteToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');

/** How many other active owners the school has. A change that takes one away asks it while holding them (`holdingTheOwners`). */
const countOtherActiveOwners = async (db: Queryable, tenantId: string, userId: string): Promise<number> => {
  const result = await db.query(
    `SELECT COUNT(*) FROM user_tenant_memberships
     WHERE tenant_id = $1 AND role = 'owner' AND status = 'active' AND user_id != $2`,
    [tenantId, userId]
  );
  return parseInt(result.rows[0].count, 10);
};

/**
 * Runs `work` while the school's active owners are held: the owner count and
 * the change are one step (docs/ARCHITECTURE.md §72). Always in the order of
 * their id, and before anything else, so that no two of these wait for each
 * other. What `work` reads is read after the lock, and so up to date.
 */
const holdingTheOwners = <T>(tenantId: string, work: (tx: OpenTransaction) => Promise<T>): Promise<T> =>
  withTransactionAndAfter(async (tx) => {
    await tx.db.query(
      `SELECT user_id FROM user_tenant_memberships
        WHERE tenant_id = $1 AND role = 'owner' AND status = 'active'
        ORDER BY user_id FOR NO KEY UPDATE`,
      [tenantId]
    );
    return work(tx);
  });

/**
 * Roles only an owner may grant, change or remove (docs/ARCHITECTURE.md
 * §72): an admin manages staff, instructors and viewers, never owners or
 * other admins. Checked against BOTH the member's current role and the role
 * being given, on every Team action (add, invite, resend invite, change
 * role or status, reset password, remove).
 */
const OWNER_MANAGED_ROLES: readonly UserRole[] = ['owner', 'admin'];

export const assertCallerCanManage = (
  callerRole: UserRole | undefined,
  ...roles: (UserRole | undefined)[]
): void => {
  if (callerRole === 'owner') return;
  if (roles.some((role) => role !== undefined && OWNER_MANAGED_ROLES.includes(role))) {
    throw new AppError('Only an owner can add, change or remove owners and admins', 403);
  }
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

/** For what may only happen once the change is saved: after the commit, or now if there is no transaction. */
const onceSaved = (held: OpenTransaction | undefined, work: () => void): void => {
  if (held) held.afterCommit(async () => work());
  else work();
};

/** The member became an owner after the checks: nothing was saved, and the checks are done again. */
class BecameOwner extends AppError {
  constructor() {
    super('This person was changed at the same moment. Nothing was saved. Try again.', 409);
  }
}

const isOwnerNow = async (userId: string, tenantId: string): Promise<boolean> => {
  const result = await query(
    `SELECT role FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
    [userId, tenantId]
  );
  return result.rows[0]?.role === 'owner';
};

/** The change began before the role it ends: role_history refused ended_at < started_at. */
const endedBeforeItStarted = (error: unknown): boolean => {
  const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
  return code === '23514' && constraint === 'role_history_ends_after_it_starts';
};

/**
 * Makes a change to a membership, and makes it once more when it met another
 * change of the same membership (docs/ARCHITECTURE.md §72).
 *
 * The trigger that keeps role_history writes now(), the moment the statement
 * began, also when it then waited for somebody who was just accepting. The
 * role then started after the change that ends it, and the database refuses
 * the whole statement. Nothing was saved, and a second try has a later now().
 * Only for that one constraint, and for a member who became an owner after the
 * checks (BecameOwner). And only once.
 *
 * `change` is the checks AND the statement, so the second try looks at the
 * member again. Who is asking is read again too: their role may have changed
 * while the first try waited.
 */
const onceMoreIfItMetAnother = async <T>(
  change: (callerRole?: UserRole) => Promise<T>,
  tenantId: string,
  callerId?: string,
  callerRole?: UserRole
): Promise<T> => {
  try {
    return await change(callerRole);
  } catch (error) {
    if (!endedBeforeItStarted(error) && !(error instanceof BecameOwner)) throw error;
  }
  logger.info('A membership changed at the same moment, trying once more', { tenantId });
  if (!callerId) return change(callerRole);
  const roleNow = await getCurrentRole(callerId, tenantId);
  if (!roleNow || !OWNER_MANAGED_ROLES.includes(roleNow)) {
    throw new AppError('You do not have permission to perform this action', 403);
  }
  return change(roleNow);
};

/**
 * Get all users in a tenant (active + invited)
 */
export const getUsersByTenant = async (
  tenantId: string
): Promise<TeamMember[]> => {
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

  return result.rows.map(teamMember);
};

/**
 * Get single user with membership details
 */
export const getUserWithMembership = async (
  userId: string,
  tenantId: string
): Promise<TeamMember | null> => {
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
  return teamMember(result.rows[0]);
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
): Promise<TeamMember> => {
  // Same normalization fix as inviteUserToTenant - see its comment for
  // the reproduced bug this closes (an unnormalized stored email could
  // never match authService.login's own lowercased lookup).
  const normalizedEmail = userData.email.toLowerCase().trim();
  logger.info('Creating user and adding to tenant', { tenantId, email: normalizedEmail });

  assertCallerCanManage(callerRole, role);

  // This path only ever creates a BRAND-NEW account. A users row is global
  // (one per email, shared by every school), so attaching an email that
  // already has an account would hand this school's admin an active
  // membership on someone else's account with no consent from its owner
  // (and expose that person's name/phone in the response). An existing
  // account must be invited instead, which the account's own owner has to
  // accept while signed in (see acceptInvite). Only id is needed here -
  // never the password_hash.
  const userRes = await query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
  if (userRes.rows.length > 0) {
    throw new AppError(
      'An account with this email already exists. Invite them to your school instead, so they can accept it.',
      409
    );
  }

  const passwordHash = userData.password ? await hashPassword(userData.password) : null;
  const createRes = await query(
    `INSERT INTO users (email, full_name, phone, password_hash, email_verified, created_at, updated_at)
     VALUES ($1,$2,$3,$4, FALSE, NOW(), NOW())
     RETURNING id, email, full_name, phone, email_verified, created_at, updated_at`,
    [normalizedEmail, userData.fullName || null, userData.phone || null, passwordHash]
  );
  const user = createRes.rows[0];

  // Create membership if not exists
  const membershipCheck = await query(
    'SELECT * FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2',
    [user.id, tenantId]
  );

  if (membershipCheck.rows.length === 0) {
    const status = 'active';
    // The caller is recorded as who granted the role (role_history, §72).
    const insert = await query(
      `WITH ${actorCte(6)}
       INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, invited_by, invited_at, created_at, updated_at)
       SELECT $1::uuid, $2::uuid, $3, $4, $5::uuid, NOW(), NOW(), NOW() FROM actor
       RETURNING *`,
      [user.id, tenantId, role, status, invitedBy || null, invitedBy || null]
    );

    const combined = {
      ...user,
      ...insert.rows[0],
    };

    return keysToCamel(withoutPrivateColumns(combined)) as UserWithMembership;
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
export const updateUserMembership = (
  userId: string,
  tenantId: string,
  updates: UpdateMembershipInput,
  callerId?: string,
  callerRole?: UserRole
): Promise<UserTenantMembership | InvitedMember> =>
  onceMoreIfItMetAnother(
    (role) => checkAndUpdateMembership(userId, tenantId, updates, callerId, role),
    tenantId, callerId, callerRole
  );

const checkAndUpdateMembership = async (
  userId: string,
  tenantId: string,
  updates: UpdateMembershipInput,
  callerId?: string,
  callerRole?: UserRole,
  held?: OpenTransaction
): Promise<UserTenantMembership | InvitedMember> => {
  // Whether this change cancels every token the member holds (bump of
  // users.token_version, in the same statement as the change):
  //  - deactivating (status set to anything but 'active') - yes;
  //  - an actual role change - yes. authenticate() already reads the role
  //    from the database on every request, so the new role applies
  //    instantly either way; signing the member out as well means their
  //    open screens (menus and pages chosen for the OLD role) are replaced
  //    on their next action instead of lingering. This can never sign out
  //    the admin making the change: changing your own role is refused
  //    below, before any write.
  // Never for an invitation that isn't accepted yet: that person has no
  // session at this school. The statement itself looks at the status (below).
  let revokeSessions = updates.status !== undefined && updates.status !== 'active';

  if (updates.role !== undefined && callerId && userId === callerId) {
    throw new AppError('You cannot change your own role', 403);
  }

  // Every change (role, status, instructor link) to an owner or admin - and
  // giving anyone the owner or admin role - is the owner's alone (§72).
  const db = held?.db ?? poolQueryable;
  const existing = await db.query(
    `SELECT role, status, instructor_id FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
    [userId, tenantId]
  );
  if (existing.rows.length === 0) throw new AppError('Membership not found', 404);
  const currentRole: UserRole = existing.rows[0].role;
  const previousInstructorId: string | null = existing.rows[0].instructor_id ?? null;
  assertCallerCanManage(callerRole, currentRole, updates.role);

  // Accepting is the only way in (§72): until then the status stays as it is.
  if (updates.status !== undefined && existing.rows[0].status === 'invited') {
    throw new AppError("This person hasn't accepted the invitation yet.", 400);
  }

  // A school always keeps an active owner.
  const demotes = updates.role !== undefined && updates.role !== 'owner';
  const suspends = updates.status !== undefined && updates.status !== 'active';
  if (currentRole === 'owner' && (demotes || suspends)) {
    if (!held) {
      return holdingTheOwners(tenantId, (tx) => checkAndUpdateMembership(userId, tenantId, updates, callerId, callerRole, tx));
    }
    if ((await countOtherActiveOwners(db, tenantId, userId)) === 0) {
      throw new AppError(`Cannot ${demotes ? 'demote' : 'suspend'} the last owner of this tenant`, 400);
    }
  }
  if (updates.role !== undefined && updates.role !== currentRole) revokeSessions = true;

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
  values.push(callerId ?? null);
  const userParam = i++;
  const tenantParam = i++;
  const actorParam = i++;

  // `FROM actor` records the caller as who made the change (role_history,
  // audit_log, §72) - the membership trigger reads it in this same statement.
  const update = `UPDATE user_tenant_memberships SET ${fields.join(', ')}, updated_at = NOW()
       FROM actor
       WHERE user_id = $${userParam} AND tenant_id = $${tenantParam}
         ${updates.status !== undefined ? "AND status IS DISTINCT FROM 'invited'" : ''}
         ${currentRole === 'owner' ? '' : "AND role IS DISTINCT FROM 'owner'"}
       RETURNING user_tenant_memberships.*`;
  // One statement either way, so the change, its history and the token
  // cancellation can never be split. The bump only reaches a user this
  // tenant-scoped UPDATE actually matched, and never an invited one: with a
  // new status the UPDATE left those out, and without one `updated` still has
  // the status the row had when it was locked, also when it was accepted a
  // moment before.
  const whoToSignOut = updates.status !== undefined ? '' : `WHERE status IS DISTINCT FROM 'invited'`;
  // The email is only for the answer about an invited person.
  const answer = `SELECT updated.*, (SELECT u.email FROM users u WHERE u.id = updated.user_id) AS email FROM updated`;
  const sql = revokeSessions
    ? `WITH ${actorCte(actorParam)},
            updated AS (${update}),
            revoked AS (
              UPDATE users SET token_version = token_version + 1, updated_at = NOW()
               WHERE id IN (SELECT user_id FROM updated ${whoToSignOut})
            )
       ${answer}`
    : `WITH ${actorCte(actorParam)}, updated AS (${update}) ${answer}`;

  const res = await db.query(sql, values);
  if (res.rows.length === 0) {
    if (currentRole !== 'owner' && (await isOwnerNow(userId, tenantId))) throw new BecameOwner();
    throw new AppError('Membership not found', 404);
  }

  // An instructor's login suspended (any status but active): their
  // calendars stop receiving students' details (§93). Non-blocking.
  const { email, ...updated } = res.rows[0];
  if (updates.status !== undefined && updates.status !== 'active' && updated.instructor_id) {
    onceSaved(held, () => closeCalendarsForDepartedInstructor(updated.instructor_id, tenantId, 'membership_status'));
  } else if (currentRole === 'instructor' && updated.role !== 'instructor') {
    // An instructor moved to another role (staff, admin, viewer...) while
    // staying at the school: they no longer teach, so their calendars close
    // exactly as for a departure (§95). Changing TO instructor does nothing
    // here: the instructor connects Google and sets up a feed themselves.
    // The instructor record linked before the change is the one to close,
    // even if this same update re-linked or unlinked it.
    const instructorId = previousInstructorId ?? updated.instructor_id;
    if (instructorId) onceSaved(held, () => closeCalendarsForDepartedInstructor(instructorId, tenantId, 'role_changed'));
  }

  if (updated.status === 'invited') {
    return invitedMember({ ...updated, id: updated.user_id, email, membership_id: updated.id, membership_status: updated.status });
  }
  return keysToCamel(withoutPrivateColumns(updated)) as UserTenantMembership;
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
  callerId: string,
  callerRole?: UserRole
): Promise<{ temporaryPassword: string }> => {
  if (targetUserId === callerId) {
    throw new AppError('Use the change-password flow to reset your own password', 400);
  }

  // Tenant-scoped the same way updateUserMembership/removeUserFromTenant
  // are, but a user account is GLOBAL (one password for every school the
  // person belongs to), so scoping to "is a member here" is not enough: an
  // admin of one school must never be able to set the password of an
  // account that also belongs to - or is pending at - ANOTHER school, since
  // that would take over the person's access to that other school. Every
  // membership row of the target is therefore read: none for this tenant =
  // 404; any for a different tenant = 403.
  const memberships = await query(
    `SELECT tenant_id, role FROM user_tenant_memberships WHERE user_id = $1`,
    [targetUserId]
  );
  const here = memberships.rows.find((row: { tenant_id: string }) => row.tenant_id === tenantId) as
    | { tenant_id: string; role: UserRole }
    | undefined;
  if (!here) {
    throw new AppError('User not found in this tenant', 404);
  }
  assertCallerCanManage(callerRole, here.role);
  if (memberships.rows.some((row: { tenant_id: string }) => row.tenant_id !== tenantId)) {
    throw new AppError(
      'This account also belongs to another school, so its password can only be changed by the account owner.',
      403
    );
  }

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);

  // token_version bump in the same UPDATE: every session the member had
  // (any device) ends now; they sign in again with the temporary password.
  await query(
    `UPDATE users
        SET password_hash = $1, token_version = token_version + 1, updated_at = NOW()
      WHERE id = $2`,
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
export const removeUserFromTenant = (
  userId: string,
  tenantId: string,
  callerRole?: UserRole,
  callerId?: string
): Promise<void> =>
  onceMoreIfItMetAnother(
    (role) => checkAndRemoveMembership(userId, tenantId, role, callerId),
    tenantId, callerId, callerRole
  );

const checkAndRemoveMembership = async (
  userId: string,
  tenantId: string,
  callerRole?: UserRole,
  callerId?: string,
  held?: OpenTransaction
): Promise<void> => {
  const db = held?.db ?? poolQueryable;
  const existing = await db.query(
    `SELECT role, instructor_id FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
    [userId, tenantId]
  );
  if (existing.rows.length === 0) throw new AppError('Membership not found', 404);

  assertCallerCanManage(callerRole, existing.rows[0].role);
  const isOwner = existing.rows[0].role === 'owner';
  // A school always keeps an active owner.
  if (isOwner) {
    if (!held) return holdingTheOwners(tenantId, (tx) => checkAndRemoveMembership(userId, tenantId, callerRole, callerId, tx));
    if ((await countOtherActiveOwners(db, tenantId, userId)) === 0) {
      throw new AppError('Cannot remove the last owner of this tenant', 400);
    }
  }

  // Removal and the token cancellation in one statement. Cancelling is per
  // user, so this also signs them out of any OTHER school on every device;
  // they sign in again there, and this school's tokens stay refused anyway
  // (no membership).
  // Only for somebody who was in: an invitation that isn't accepted yet signs
  // nobody out. `removed` has the status of the row as it was deleted, also
  // when it was accepted a moment before.
  // `USING actor`: the caller is recorded as who ended the role (§72).
  const removed = await db.query(
    `WITH ${actorCte(3)},
     removed AS (
       DELETE FROM user_tenant_memberships USING actor
        WHERE user_id = $1 AND tenant_id = $2
          ${isOwner ? '' : "AND role IS DISTINCT FROM 'owner'"}
        RETURNING user_tenant_memberships.user_id, user_tenant_memberships.status
     ),
     signed_out AS (
       UPDATE users SET token_version = token_version + 1, updated_at = NOW()
        WHERE id IN (SELECT user_id FROM removed WHERE status IS DISTINCT FROM 'invited')
     )
     SELECT user_id FROM removed`,
    [userId, tenantId, callerId ?? null]
  );
  if (removed.rows.length === 0 && !isOwner && (await isOwnerNow(userId, tenantId))) throw new BecameOwner();

  // An instructor's login removed: their calendars stop receiving
  // students' details (§93). Non-blocking.
  if (existing.rows[0].instructor_id) {
    onceSaved(held, () => closeCalendarsForDepartedInstructor(existing.rows[0].instructor_id, tenantId, 'membership_removed'));
  }
};

/**
 * Invite user to tenant (creates invited membership record with a
 * time-limited accept token).
 *
 * @param callerRole - role of the user making this request, required to
 *   enforce that only an existing owner can invite someone as 'owner'
 * @returns the invited person (INVITED_FIELDS) plus the RAW (unhashed) invite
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
): Promise<InvitedMember & { inviteToken: string }> => {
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

  assertCallerCanManage(callerRole, role);

  // Ensure user exists (create minimal user record). full_name and
  // password_hash are both genuinely unknown at this point - neither is
  // chosen until the invite is accepted (AcceptInvite.tsx only ever sets
  // password_hash; full_name is never collected there either) - both
  // columns are nullable specifically for this state (migration 002).
  //
  // Only what the answer needs is read, also of an account that exists.
  const userRes = await query('SELECT id, email FROM users WHERE email = $1', [email]);
  let user = null;
  if (userRes.rows.length === 0) {
    const createRes = await query(
      `INSERT INTO users (email, full_name, password_hash, email_verified, created_at, updated_at)
       VALUES ($1,$2,$3,FALSE,NOW(),NOW())
       RETURNING id, email`,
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
       WHERE user_id = $5 AND tenant_id = $6 AND status = 'invited'
       RETURNING *`,
      [role, instructorId || null, invitedBy, inviteTokenHash, user.id, tenantId]
    );
    membershipRow = update.rows[0];
  }
  // A member already, also one who accepted a moment ago.
  if (!membershipRow) {
    throw new AppError('This user is already a member of this tenant', 409);
  }

  const invited = invitedMember({
    ...membershipRow,
    id: user.id,
    email: user.email,
    membership_id: membershipRow.id,
    membership_status: membershipRow.status,
  });
  return { ...invited, inviteToken };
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
  tenantId: string,
  callerRole?: UserRole
): Promise<{ inviteToken: string }> => {
  const existing = await query(
    `SELECT status, role FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
    [userId, tenantId]
  );
  if (existing.rows.length === 0) throw new AppError('Membership not found', 404);
  assertCallerCanManage(callerRole, existing.rows[0].role);
  if (existing.rows[0].status !== 'invited') {
    throw new AppError('This user has already accepted their invite', 400);
  }

  const inviteToken = crypto.randomBytes(32).toString('hex');
  const inviteTokenHash = hashInviteToken(inviteToken);

  const renewed = await query(
    `UPDATE user_tenant_memberships
     SET invited_at = NOW(), invite_token_hash = $1,
         invite_token_expires_at = NOW() + INTERVAL '${INVITE_TOKEN_TTL_DAYS} days',
         updated_at = NOW()
     WHERE user_id = $2 AND tenant_id = $3 AND status = 'invited'
     RETURNING id`,
    [inviteTokenHash, userId, tenantId]
  );
  // Accepted, or removed, a moment ago.
  if (renewed.rows.length === 0) {
    throw new AppError('This user has already accepted their invite', 400);
  }

  logger.info('Resent invite', { tenantId, userId });

  return { inviteToken };
};

/**
 * Look up a pending invite by its raw token so the accept-invite form knows
 * what to show. Same validity rules as acceptInvite (hash match, still
 * 'invited', not expired) and the same generic error for an unknown/used
 * token. Access stays token-only.
 *
 * Returns the invitee's email, whether this invite is for an EXISTING
 * account (`existingAccount`) and a name to pre-fill. For an existing
 * account the name is deliberately withheld (null): whoever holds the link -
 * including the admin who created it - must not learn anything about an
 * account that is not theirs beyond what they already typed (the email).
 * `existingAccount` is the only thing revealed about the account's state; it
 * says nothing more specific than "this email already has an account".
 */
export const getInviteInfo = async (
  token: string
): Promise<{ email: string; fullName: string | null; existingAccount: boolean }> => {
  const tokenHash = hashInviteToken(token);

  const result = await query(
    `SELECT u.email, u.full_name, utm.invite_token_expires_at,
            (u.password_hash IS NOT NULL) AS has_password,
            EXISTS (
              SELECT 1 FROM user_tenant_memberships other
              WHERE other.user_id = u.id AND other.status = 'active'
            ) AS has_active_membership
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

  const existingAccount = Boolean(row.has_password || row.has_active_membership);
  return {
    email: row.email,
    fullName: existingAccount ? null : row.full_name ?? null,
    existingAccount,
  };
};

/**
 * Accept an invite and activate the membership for the invite's school.
 *
 * A users row is global (one per email, shared by every school), so what an
 * invite link may do depends on whether the account already belongs to
 * someone:
 *
 * - BRAND-NEW account (no password yet AND no active membership anywhere):
 *   the invitee sets a password (and optionally a name) - exactly the
 *   original flow, old links included. The password write is guarded in SQL
 *   (`password_hash IS NULL`), so two racing accepts cannot both set one.
 * - EXISTING account (it has a password, or an active membership somewhere):
 *   the password is NEVER changed and any password in the request is
 *   ignored. The link alone is not enough to attach the account to this
 *   school: the caller must be SIGNED IN as that same account
 *   (`authenticatedUserId`, from a verified JWT, must equal the invite's
 *   user). No session = 401, a different user's session = 403.
 *   A password-less account that already has an active membership (created
 *   by an admin without a password) cannot be claimed from a link at all
 *   (409) - nobody can prove they own it.
 *
 * `fullName` (already trimmed/validated at the route) only ever FILLS a
 * missing name on a brand-new account; an existing account's profile is
 * never written here.
 */
export const acceptInvite = async (
  token: string,
  password?: string,
  fullName?: string,
  authenticatedUserId?: string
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

  // Never selects the hash itself - only whether one exists.
  const accountResult = await query(
    `SELECT (u.password_hash IS NOT NULL) AS has_password,
            EXISTS (
              SELECT 1 FROM user_tenant_memberships other
              WHERE other.user_id = u.id AND other.status = 'active'
            ) AS has_active_membership
     FROM users u
     WHERE u.id = $1`,
    [membership.user_id]
  );
  if (accountResult.rows.length === 0) {
    throw new AppError('Invalid or already-used invite token', 400);
  }
  const account = accountResult.rows[0];
  const existingAccount = Boolean(account.has_password || account.has_active_membership);

  if (!existingAccount) {
    if (typeof password !== 'string' || !password) {
      throw new AppError('Invite token and password are required', 400);
    }

    const passwordHash = await hashPassword(password);
    const claimed = await query(
      `UPDATE users
       SET password_hash = $1,
           full_name = COALESCE(NULLIF(BTRIM(full_name), ''), $3),
           updated_at = NOW()
       WHERE id = $2 AND password_hash IS NULL
       RETURNING id`,
      [passwordHash, membership.user_id, fullName ?? null]
    );
    if (claimed.rows.length === 0) {
      throw new AppError('Invalid or already-used invite token', 400);
    }
  } else {
    if (!account.has_password) {
      throw new AppError(
        'This account cannot be activated from an invite link. Ask your administrator to set a password for it.',
        409
      );
    }
    if (!authenticatedUserId) {
      throw new AppError('You already have an account. Sign in to join this school.', 401);
    }
    if (authenticatedUserId !== membership.user_id) {
      throw new AppError(
        'This invite was sent to a different account. Sign in with the email the invite was sent to.',
        403
      );
    }
  }

  // The role starts now; whoever sent the invite granted it (role_history,
  // §72) - `FROM actor` passes them to the membership trigger.
  const updatedMembership = await query(
    `WITH ${actorCte(2)}
     UPDATE user_tenant_memberships
     SET status = 'active', accepted_at = NOW(), invite_token_hash = NULL,
         invite_token_expires_at = NULL, updated_at = NOW()
     FROM actor
     WHERE id = $1 AND status = 'invited'
     RETURNING user_tenant_memberships.*`,
    [membership.id, membership.invited_by ?? null]
  );
  if (updatedMembership.rows.length === 0) {
    throw new AppError('Invalid or already-used invite token', 400);
  }

  const joined = await getUserWithMembership(membership.user_id, membership.tenant_id);
  if (!joined) throw new AppError('Failed to fetch activated membership', 500);
  return { ...joined, ...keysToCamel(updatedMembership.rows[0]) } as UserWithMembership;
};
