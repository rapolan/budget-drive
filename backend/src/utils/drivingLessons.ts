/**
 * THE rule for which lessons count as driving (docs/ARCHITECTURE.md §121):
 * only behind the wheel. New lessons can't be anything else (§119); older ones
 * saved as another kind stay in the history, are charged and are time the
 * instructor worked, but are no part of the required driving hours.
 *
 * Everything that means "driving done" or "driving booked" uses one of the
 * exports below, never its own look at the kind.
 */
import type { Lesson } from '../types';

const DRIVING: Lesson['lessonType'] = 'behind_wheel';

export const countsAsDriving = (kind: Lesson['lessonType']): boolean => kind === DRIVING;

/** The same in SQL, for the lessons row called `alias`. A fixed text, never user input. */
export const countsAsDrivingSql = (alias: string): string => `${alias}.lesson_type = '${DRIVING}'`;
