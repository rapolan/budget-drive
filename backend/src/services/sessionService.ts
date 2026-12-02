/**
 * Session Service
 *
 * A login token is a signed JWT, but the signature alone no longer decides
 * whether it is still good (fix/session-tokens, docs/ARCHITECTURE.md
 * section 64). Every authenticated request also asks the database:
 *   - does this user still exist, with users.status = 'active'?
 *   - does users.token_version still equal the token's `tv` claim? (bumped by
 *     logout, password change/reset, and deactivate/remove/role change - so
 *     one UPDATE cancels every token the person holds, on every device)
 *   - does the user still hold an ACTIVE membership in the token's tenant?
 * and returns the CURRENT role and instructor id from that membership, which
 * replace the (possibly stale) claims in the token.
 */

import { query } from '../config/database';
import type { JwtPayload } from '../utils/jwt';
import type { UserRole } from '../types';

export interface ActiveSession {
  role: UserRole;
  instructorId: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns today's role/instructorId for a token's claims, or null when the
 * token must be refused (malformed claims, no such active user, cancelled
 * token_version, or no active membership in that tenant). Callers must not
 * reveal which of those it was. A database failure throws (it is not a
 * verdict on the token, so it must not sign anyone out).
 *
 * One query, on the users primary key and the memberships user_id index.
 */
export const loadActiveSession = async (claims: JwtPayload): Promise<ActiveSession | null> => {
  const { userId, tenantId, tv } = claims;

  // A token issued before token_version existed has no tv claim: refused.
  // Non-UUID ids can only come from a token this server never issued;
  // refusing them here also keeps a bad id from becoming a DB error (500).
  if (typeof tv !== 'number' || !Number.isInteger(tv) || tv < 0) return null;
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) return null;
  if (typeof tenantId !== 'string' || !UUID_RE.test(tenantId)) return null;

  const result = await query(
    `SELECT m.role, m.instructor_id
       FROM users u
       JOIN user_tenant_memberships m
         ON m.user_id = u.id AND m.tenant_id = $2
      WHERE u.id = $1
        AND u.status = 'active'
        AND u.token_version = $3
        AND m.status = 'active'
      LIMIT 1`,
    [userId, tenantId, tv]
  );

  if (result.rows.length === 0) return null;
  return {
    role: result.rows[0].role as UserRole,
    instructorId: result.rows[0].instructor_id ?? null,
  };
};

/**
 * Cancels every token this user holds (all devices, all schools) by bumping
 * token_version. Returns the new version, or null if no such user.
 */
export const revokeAllSessions = async (userId: string): Promise<number | null> => {
  const result = await query(
    `UPDATE users SET token_version = token_version + 1, updated_at = NOW()
      WHERE id = $1
      RETURNING token_version`,
    [userId]
  );
  return result.rows.length > 0 ? Number(result.rows[0].token_version) : null;
};
