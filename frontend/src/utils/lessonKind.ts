import type { Lesson } from '@/types';

/**
 * Lessons are behind the wheel (docs/ARCHITECTURE.md §119). These are the other
 * kinds some older ones were saved as: shown as they are, never offered or sent.
 */
const OLDER: Partial<Record<Lesson['lessonType'], string>> = { classroom: 'Classroom', road_test_prep: 'Road test prep' };

/** "Classroom", "Road test prep"; null for a normal lesson. */
export const olderKind = (kind: Lesson['lessonType']): string | null => OLDER[kind] ?? null;

/** In place of a number, hours or progress: a lesson of who finished already (§135). */
export const EXTRA_LESSON = 'Extra lesson';

/**
 * What to say beside that kind, or null. Which lessons count is the server's
 * rule (§121): every lesson it sends carries the answer.
 */
export const notCounted = ({ countsAsDriving }: Pick<Lesson, 'countsAsDriving'>): string | null =>
  countsAsDriving === false ? "Doesn't count toward driving hours" : null;
