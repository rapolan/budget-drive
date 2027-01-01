import type { QueryClient } from '@tanstack/react-query';

// What shows whether a program is finished: Home and Students and the student's page, the
// certificates and their forms, the classes, and the archive.
const SHOWS_PROGRAMS = ['students', 'student', 'dashboard', 'lessons', 'certificates', 'certificate-stock', 'classroom', 'archive'];

/** After a program was finished, wherever that was: everything that shows it is loaded again. */
export const refreshAfterFinish = (queryClient: QueryClient) =>
  Promise.all(SHOWS_PROGRAMS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
