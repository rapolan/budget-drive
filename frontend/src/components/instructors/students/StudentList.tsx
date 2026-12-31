import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { Button, PageHeader } from '@/components/common';
import { OwedToYou, SettledFees } from '@/components/instructors/OwedToYou';
import { ROUND } from '@/components/students/page/StudentRecord';
import { useSamePlace } from '@/hooks/useSamePlace';
import type { InstructorStudent } from '@/types';
import { StudentRow } from './StudentRow';

export const BackRound: React.FC<{ onClick: () => void; label: string }> = ({ onClick, label }) => (
  <Button variant="secondary" aria-label={label} title={label} className={ROUND} onClick={onClick}>
    <ChevronLeft className="h-5 w-5" aria-hidden="true" />
  </Button>
);

/** Its place in what the page remembers, beside the students' ids. */
const PAST = 'past';

interface StudentListProps {
  past: boolean;
  /** undefined: still loading, or it failed. */
  students: InstructorStudent[] | undefined;
  /** What stands in place of the list then. */
  instead: React.ReactNode;
  nextOf: (student: InstructorStudent) => string | null;
  fees: FeeFlagForInstructor[] | undefined;
  today: string;
  /** Given to the page a student opens on, so that it knows the way back. */
  linkState: object;
  onBack: () => void;
  /** Beside the list. Absent: the list is the page. */
  openId?: string;
  beside?: React.ReactNode;
}

/** The instructor's students, or the past ones (docs/ARCHITECTURE.md §28). From 1024px with one of them beside it. */
export const StudentList: React.FC<StudentListProps> = ({ past, students, instead, nextOf, fees, today, linkState, onBack, openId, beside }) => {
  const pageRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  // At the top, unless useSamePlace, which comes after this, puts it back where it was.
  const started = useRef(false);
  useLayoutEffect(() => {
    const main = pageRef.current?.closest('main');
    if (main && !started.current) main.scrollTop = 0;
    started.current = true;
  }, []);
  const [kept, setKept] = useSamePlace<{ opened: string | null }>(pageRef, { opened: null });

  // Back from a student, or from the past students: to what opened them, as soon as it is there. Otherwise a new page starts at its title.
  const back = useRef(kept.opened);
  const title = useRef(past);
  useEffect(() => {
    if (title.current && !back.current) titleRef.current?.querySelector('h1')?.focus({ preventScroll: true });
    title.current = false;
    if (!back.current || !students) return;
    const there = [...(pageRef.current?.querySelectorAll<HTMLElement>('[data-student]') ?? [])].find((el) => el.dataset.student === back.current);
    back.current = null;
    // Somebody who already went on with something else isn't pulled back.
    if (document.activeElement === document.body) (there ?? titleRef.current?.querySelector('h1'))?.focus({ preventScroll: true });
    setKept({ opened: null });
  });

  // Who is open stays in sight, also after a reload.
  const loaded = Boolean(students);
  useEffect(() => {
    if (openId && loaded) pageRef.current?.querySelector('[aria-current]')?.closest('li')?.scrollIntoView?.({ block: 'nearest' });
  }, [openId, loaded]);

  const opened = (what: string) => setKept({ opened: what });
  const name = past ? 'Your past students' : 'Your students';
  const list = (
    <div className="space-y-5">
      {past && <p className="break-words text-sm leading-5 text-tx-secondary">Your lessons of the last 12 months. For older ones, ask the office.</p>}
      <OwedToYou flags={fees} today={today} />
      {students?.length === 0 && (
        <p className="page-card px-[18px] py-6 text-lg font-semibold text-tx-primary">
          {past ? 'No past students yet.' : 'No students right now. Students show here when a lesson with you is booked.'}
        </p>
      )}
      {students && students.length > 0 && (
        <section aria-label={name}>
          <h2 className={past ? 'sr-only' : 'mb-2.5 text-lg font-semibold tracking-[-0.01em] text-tx-primary'}>
            {name} <span className="font-normal text-tx-secondary">{students.length}</span>
          </h2>
          <ul className="space-y-2.5">
            {students.map((student) => (
              <StudentRow key={student.id} student={student} past={past} next={nextOf(student)} open={student.id === openId} state={linkState} onOpen={() => opened(student.id)} />
            ))}
          </ul>
        </section>
      )}
      {!students && instead}
      <div className="!mt-2 flex flex-wrap gap-x-6">
        {!past && (
          <Link
            to="/my/students/past"
            state={linkState}
            data-student={PAST}
            onClick={() => opened(PAST)}
            className="inline-flex min-h-[44px] items-center rounded px-0.5 text-[0.9375rem] font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Past students
          </Link>
        )}
        <SettledFees flags={fees} />
      </div>
    </div>
  );

  return (
    <div ref={pageRef} className={beside ? 'side-by-side mx-auto flex w-full max-w-[1400px] flex-col' : 'mx-auto w-full max-w-[1400px]'}>
      <div ref={titleRef} className="mb-4 flex shrink-0 items-center gap-2.5">
        {past && <BackRound label="Back to your students" onClick={onBack} />}
        <PageHeader title={past ? 'Past students' : 'Students'} className="min-w-0 flex-1 [&_h1]:[overflow-wrap:anywhere]" />
      </div>
      {beside ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,5fr)_minmax(0,6fr)] grid-rows-[minmax(0,1fr)] gap-x-2">
          {/* Both reach past their cards, so that no shadow or focus ring is cut off. */}
          <div data-keeps-place data-testid="students-list" className="scrollbar-thin relative -mb-6 -ml-2.5 -mt-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 pb-6 pt-1">{list}</div>
          <div key={openId ?? ''} data-testid="student-beside" className="scrollbar-thin relative -mb-6 -mr-2.5 -mt-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 pb-6 pt-1">{beside}</div>
        </div>
      ) : list}
    </div>
  );
};
