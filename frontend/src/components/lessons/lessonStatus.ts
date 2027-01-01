import type { Lesson } from '@/types';

/** The state of a lesson in a word, as the Lessons page says it. */
export const LESSON_STATUS: Record<Lesson['status'], string> = { scheduled: 'Scheduled', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };
