import { useQueryClient } from '@tanstack/react-query';
import { studentsApi } from '@/api';
import type { Student } from '@/types';
import { changesOf } from './studentChanges';
import type { Values } from '@/utils/formChanges';

/** Saves what changed; every page that shows the student reads them again. */
export function useSaveStudent(student: Pick<Student, 'id'>) {
  const queryClient = useQueryClient();
  return async (values: Values, changed: string[]) => {
    const changes = changesOf(values, changed);
    await studentsApi.update(student.id, changes);
    // At once on the student's own page, also before it is read again.
    queryClient.setQueryData(['students', student.id, 'overview'], (now: object | null | undefined) => now && { ...now, ...changes });
    for (const key of ['students', 'lessons', 'payments', 'dashboard']) void queryClient.invalidateQueries({ queryKey: [key] });
    return changes;
  };
}
