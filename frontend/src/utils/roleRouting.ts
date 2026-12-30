import type { UserRole } from '@/types';

// Where a role lands by default - the admin Dashboard for everyone except
// instructor-role users, who get their own purpose-built shell instead of
// the shared admin Dashboard with pieces hidden.
export function landingPathForRole(role?: UserRole): string {
  return role === 'instructor' ? '/my/today' : '/';
}

/** "My profile" in the account menu. An instructor has one profile, with the account's forms in it (docs/ARCHITECTURE.md §28). */
export function profilePathForRole(role?: UserRole): string {
  return role === 'instructor' ? '/my/profile' : '/profile';
}
