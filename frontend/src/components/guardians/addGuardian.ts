import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { guardiansApi } from '@/api';
import { useDebounce } from '@/hooks/useDebounce';
import type { Guardian, GuardianCandidate, GuardianRelationship } from '@/types';

/**
 * Adding a guardian, for the full record (StudentModal) and the panel on the
 * student's own page (docs/ARCHITECTURE.md §112). The server does all the
 * matching and nothing here links by itself: it finds, and a person decides.
 */
export interface NewGuardian {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  relationship: GuardianRelationship | '';
}

export const COULD_NOT_ADD = "Couldn't add this guardian - try again.";

/** Who is on file already with exactly this email or phone. */
export const guardiansLike = async ({ email, phone }: Pick<NewGuardian, 'email' | 'phone'>): Promise<Guardian[]> => {
  if (!email.trim() && !phone.trim()) return [];
  return (await guardiansApi.findExactMatch({ email: email || undefined, phone: phone || undefined })).data ?? [];
};

export const createGuardian = async (g: NewGuardian): Promise<string> =>
  (
    await guardiansApi.create({
      firstName: g.firstName || undefined,
      lastName: g.lastName || undefined,
      email: g.email || undefined,
      phone: g.phone || undefined,
    })
  ).data!.id;

// The server ANDs what it is asked, so one box can only ask for one thing: this
// decides which.
const routeQuery = (term: string): { lastName?: string; email?: string; phone?: string } => {
  const trimmed = term.trim();
  if (trimmed.includes('@')) return { email: trimmed };
  if (/^[\d\s()+-]+$/.test(trimmed)) return { phone: trimmed };
  return { lastName: trimmed };
};

/** Guardians on file, by what is typed in the search box. */
export function useGuardianSearch(typed: string, enabled: boolean): GuardianCandidate[] {
  const term = useDebounce(typed, 400);
  const { data } = useQuery({
    queryKey: ['guardians', 'candidates', term],
    queryFn: () => guardiansApi.findCandidates(routeQuery(term)),
    enabled: enabled && term.trim().length >= 2,
  });
  return data?.data ?? [];
}

/** At most three who may be the one being typed: a hint, before the check when saving. */
export function useGuardianHints(typed: NewGuardian, enabled: boolean): GuardianCandidate[] {
  const fields = useDebounce(typed, 400);
  const ask = useMemo(() => {
    const [firstName, lastName, email, phone] = [fields.firstName, fields.lastName, fields.email, fields.phone].map((v) => v.trim());
    if (email) return { email };
    if (phone) return { phone };
    if (lastName) return { firstName: firstName || undefined, lastName };
    return null;
  }, [fields]);
  const { data } = useQuery({
    queryKey: ['guardians', 'candidates', 'inline-hint', ask],
    queryFn: () => guardiansApi.findCandidates(ask!),
    enabled: enabled && ask !== null,
  });
  return (data?.data ?? []).slice(0, 3);
}
