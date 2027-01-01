import type { OverviewQuery } from '@/api/students';
import type { StudentLifecycleStatus } from '@/types';
import { lifecycleInfo } from '@/utils/studentLifecycle';

type Step = NonNullable<OverviewQuery['step']>;
export type Only = NonNullable<OverviewQuery['only']>;
type Sort = NonNullable<OverviewQuery['sort']>;
type Program = 'all' | 'btw' | 'de';

/** '' is: not chosen. */
export interface StudentFilters {
  status: StudentLifecycleStatus;
  step: Step | '';
  program: Program;
  sort: Sort;
  /** From a link on Home or another page. */
  only: Only | '';
}
export const NO_FILTERS: StudentFilters = { status: 'active', step: '', program: 'all', sort: 'next_step', only: '' };

export const PROGRAMS: [Program, string][] = [['all', 'Both'], ['btw', 'Behind the wheel'], ['de', 'Driver education']];
export const SORTS: [Sort, string][] = [
  ['next_step', 'Next step'],
  ['name', 'Name'],
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['last_lesson', 'Longest since a lesson'],
  ['progress', 'Closest to done'],
];
export const STEPS: { step: Step; name: string; nobody: string }[] = [
  { step: 'mark', name: 'To mark', nobody: 'Nobody to mark' },
  { step: 'finish', name: 'To finish', nobody: 'Nobody to finish' },
  { step: 'book', name: 'To book', nobody: 'Nobody to book' },
  { step: 'pay', name: 'To pay', nobody: 'Nobody to pay' },
  { step: 'call', name: 'Follow up', nobody: 'Nobody to follow up' },
];
const ONLY: Record<Only, string> = { no_show: 'No-show follow-up', turning_18: 'Turning 18', needs_guardian: 'Needs a guardian' };

/** What a link can ask for in its state (useNeedsYou.ts and others). */
export const LINKS: Record<string, Partial<StudentFilters>> = {
  needs_attention: { step: 'call' },
  to_finish: { step: 'finish' },
  no_show_followup: { only: 'no_show' },
  turning_18: { only: 'turning_18' },
  needs_guardian: { only: 'needs_guardian' },
};

/** What is kept from the last time: anything unknown in it is dropped. */
export function readFilters(stored: string): StudentFilters {
  try {
    const kept = JSON.parse(stored) as Partial<StudentFilters>;
    const one = <T extends string>(value: unknown, of: readonly T[], otherwise: T) => (of.includes(value as T) ? (value as T) : otherwise);
    return {
      status: one(kept.status, ['active', 'dropped', 'completed', 'archived'], 'active'),
      step: one(kept.step, ['', 'mark', 'finish', 'book', 'pay', 'call'], ''),
      program: one(kept.program, ['all', 'btw', 'de'], 'all'),
      sort: one(kept.sort, SORTS.map(([sort]) => sort), 'next_step'),
      only: one(kept.only, ['', 'no_show', 'turning_18', 'needs_guardian'], ''),
    };
  } catch {
    return NO_FILTERS;
  }
}

export const queryOf = ({ status, step, program, sort, only }: StudentFilters): OverviewQuery => ({
  // A link's list is about every student it fits, not only the active ones, and so is "To mark".
  status: only || step === 'mark' ? undefined : status,
  step: step || undefined,
  only: only || undefined,
  program: program === 'all' ? undefined : program,
  sort: sort === 'next_step' ? undefined : sort,
});

/** The sections are there for the active students in the default order. */
export const inSections = ({ status, step, sort, only }: StudentFilters) => status === 'active' && !step && !only && sort === 'next_step';

export const listName = ({ status, step, only }: StudentFilters): string =>
  only ? ONLY[only] : (STEPS.find((s) => s.step === step)?.name ?? lifecycleInfo(status).label);

/** What the panel has chosen, in words; '' when all of it is the default. */
export function chosenWords({ status, program, sort }: StudentFilters): string {
  const words = [
    status !== 'active' && lifecycleInfo(status).label,
    program !== 'all' && PROGRAMS.find(([p]) => p === program)![1],
    sort !== 'next_step' && `sorted by ${SORTS.find(([s]) => s === sort)![1].toLowerCase()}`,
  ];
  return words.filter(Boolean).join(', ');
}
