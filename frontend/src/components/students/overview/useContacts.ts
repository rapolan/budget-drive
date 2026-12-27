import { useQuery } from '@tanstack/react-query';
import { guardiansApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { guardianName, primaryFirst, relation } from '@/utils/people';
import { isMinor, mayHaveGuardians, studentName } from '@/utils/studentCards';

export interface Person {
  key: string;
  name: string;
  firstName: string;
  /** "Student", or what the guardian is. */
  who: string;
  phone?: string | null;
  email?: string | null;
}

/** Whom to call, text or email about a student: for a minor the guardians first. The student is there before the guardians are. */
export function useContacts(student: OverviewStudent, today: string) {
  const asks = mayHaveGuardians(student, today);
  const guardians = useQuery({
    queryKey: ['students', student.id, 'guardians'],
    queryFn: () => guardiansApi.getForStudent(student.id),
    enabled: asks,
  });
  const name = studentName(student);
  const self: Person = { key: 'student', name, firstName: student.firstName || name, who: 'Student', phone: student.phone, email: student.email };
  const theirs: Person[] = primaryFirst(guardians.data?.data ?? []).map((g) => ({
    key: g.id,
    name: guardianName(g),
    firstName: g.firstName || guardianName(g),
    who: relation(g.relationship),
    phone: g.phone,
    email: g.email,
  }));
  const minor = isMinor(student, today);
  return {
    people: minor ? [...theirs, self] : [self, ...theirs],
    guardiansFirst: minor,
    /** This student can have guardians. */
    asks,
    loading: asks && guardians.isPending,
    failed: guardians.isError,
    /** Everybody there is to know of is in `people`. */
    known: !asks || guardians.isSuccess,
    retry: () => void guardians.refetch(),
  };
}
