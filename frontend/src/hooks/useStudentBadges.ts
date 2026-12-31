import { useQuery } from '@tanstack/react-query';
import { studentsApi } from '@/api';

/** Under ['students'], so that whatever changes a lesson or a program asks for them again. */
export const useStudentBadges = (studentId: string, enabled = true) =>
  useQuery({ queryKey: ['students', studentId, 'badges'], queryFn: () => studentsApi.getBadges(studentId), enabled });
