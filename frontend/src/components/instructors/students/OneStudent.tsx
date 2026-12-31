import React, { useEffect, useRef } from 'react';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { BadgesCard } from '@/components/badges/BadgesCard';
import { CardMessage } from '@/components/home/ListCard';
import { InstructorStudentFees } from '@/components/instructors/InstructorStudentFees';
import { ROW_PILL, SOFT_LINK } from '@/components/instructors/today/softLink';
import { HeadingsDown } from '@/components/students/page/headingsDown';
import { Heading } from '@/components/students/page/PartView';
import { ProgressRing } from '@/components/students/overview/ProgressRing';
import type { InstructorStudent, Lesson } from '@/types';
import { mapsLink } from '@/utils/instructorDay';
import { contactOf, permitWords, pickupOf, programLine, progressWords } from '@/utils/instructorStudents';
import { guardianName } from '@/utils/people';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { dayWords } from '@/utils/studentCards';
import { CallLink } from './CallStudent';
import { LessonsWithYou } from './LessonsWithYou';

const Row: React.FC<{ name: string; color?: string; action?: React.ReactNode; children: React.ReactNode }> = ({ name, color = 'text-tx-primary', action, children }) => (
  <div className="flex min-h-[64px] flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 pl-[18px] pr-3">
    <dt className="sr-only">{name}</dt>
    <dd className="min-w-0 flex-1 basis-36">
      <span aria-hidden="true" className="block break-words text-sm leading-5 text-tx-secondary [overflow-wrap:anywhere]">{name}</span>
      <span className={`block break-words text-base font-semibold leading-[1.375rem] [overflow-wrap:anywhere] ${color}`}>{children}</span>
    </dd>
    {action && <dd className="ml-auto">{action}</dd>}
  </div>
);

const H2 = 'mb-2.5 text-lg font-semibold tracking-[-0.01em] text-tx-primary';

interface OneStudentProps {
  student: InstructorStudent;
  /** From Past students: taught before, and not their student now. */
  past: boolean;
  /** The next lesson, or that there is none; of a past student the last one. null when that isn't known. */
  next: string | null;
  /** What they taught this student, newest first; undefined while it loads or when it failed. */
  lessons: Lesson[] | undefined;
  /** Set when the lessons didn't load. */
  onRetryLessons?: () => void;
  fees: FeeFlagForInstructor[] | undefined;
  today: string;
  /** On a page of its own: the way back, before the name. Absent: beside the list. */
  back?: React.ReactNode;
}

/** A student as their instructor sees them (docs/ARCHITECTURE.md §28, §72): what the list has from the server, and nothing more is asked for. */
export const OneStudent: React.FC<OneStudentProps> = ({ student, past, next, lessons, onRetryLessons, fees, today, back }) => {
  const nameRef = useRef<HTMLHeadingElement>(null);
  const alone = Boolean(back);
  useEffect(() => {
    // Beside the list the focus stays in the list.
    if (!alone) return;
    const main = nameRef.current?.closest('main');
    if (main) main.scrollTop = 0;
    nameRef.current?.focus({ preventScroll: true });
  }, [alone]);

  const { ring, line } = progressWords(student.progress, past);
  const permit = permitWords(student);
  const pickup = pickupOf(student);
  const program = programLine(student);
  const { guardian } = contactOf(student).contact!;
  const first = student.firstName || student.fullName;
  const contactClosed = student.contactOpen === false;
  const noteName = past ? 'Your last note' : 'Last note';

  const name = (
    <div className="min-w-0 flex-1">
      <Heading level={1} ref={nameRef} tabIndex={-1} className={`break-words rounded font-semibold !leading-[1.15] tracking-[-0.025em] text-tx-primary [overflow-wrap:anywhere] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${alone ? 'text-[1.625rem]' : 'text-2xl'}`}>
        {student.fullName}
      </Heading>
      {student.isMinor && !contactClosed && <p className="mt-0.5 text-sm leading-5 text-tx-secondary">Under 18</p>}
      {!alone && <Progress line={line} next={next} />}
    </div>
  );

  return (
    <HeadingsDown.Provider value={alone ? 0 : 1}>
      <section aria-label={student.fullName} className="space-y-3">
        {alone && <div className="flex items-center gap-2.5 pr-16">{back}{name}</div>}
        <div className={`page-card flex flex-wrap items-center gap-x-4 gap-y-2 px-[18px] ${alone ? 'py-4' : 'py-5'}`}>
          <ProgressRing ring={ring} size="large" />
          {alone ? <div className="min-w-0 flex-1 basis-40"><Progress line={line} next={next} /></div> : name}
        </div>

        <BadgesCard studentId={student.id} today={today} drives={Boolean(student.progress)} />

        {(lessons || student.lastLessonWithYou) && <LessonsWithYou lessons={lessons} onRetry={onRetryLessons} today={today} />}

        {contactClosed ? (
          <CardMessage>More than 90 days ago. Ask the office for contact details.</CardMessage>
        ) : (
          <dl className="page-card divide-y divide-edge">
            {student.phone && <Row name={first} action={<CallLink phone={student.phone} name={first} />}>{formatPhoneNumber(student.phone)}</Row>}
            {guardian &&
              (guardian.phone ? (
                <Row name={`Guardian, ${guardianName(guardian)}`} action={<CallLink phone={guardian.phone} name={guardianName(guardian)} />}>{formatPhoneNumber(guardian.phone)}</Row>
              ) : (
                <Row name="Guardian">{guardianName(guardian)}</Row>
              ))}
            {pickup && (
              <Row
                name="Pickup"
                action={<a className={`${SOFT_LINK} ${ROW_PILL}`} href={mapsLink(pickup)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${pickup}`}>Directions</a>}
              >
                {pickup}
              </Row>
            )}
            <Row name="Permit" color={permit.color}>{permit.words}</Row>
            {program && <Row name="Program">{program}</Row>}
          </dl>
        )}

        {fees && fees.length > 0 && (
          <section aria-label="Fees" className="pt-3">
            <Heading level={2} className={H2}>Fees</Heading>
            <div className="page-card p-3"><InstructorStudentFees flags={fees} today={today} /></div>
          </section>
        )}

        {student.lastLessonNote && (
          <section aria-label={noteName} className="pt-3">
            <Heading level={2} className={H2}>{noteName}</Heading>
            <div className="page-card px-[18px] py-3.5">
              <p className="text-sm leading-5 text-tx-secondary">{dayWords(student.lastLessonNote.date, today)}</p>
              <p className="mt-0.5 whitespace-pre-line break-words text-base leading-[1.375rem] text-tx-primary [overflow-wrap:anywhere]">{student.lastLessonNote.note}</p>
            </div>
          </section>
        )}
      </section>
    </HeadingsDown.Provider>
  );
};

const Progress: React.FC<{ line: string; next: string | null }> = ({ line, next }) => (
  <>
    <p className="break-words text-base font-semibold leading-[1.375rem] text-tx-primary">{line}</p>
    {next && <p className="mt-0.5 break-words text-sm leading-5 text-tx-secondary">{next}</p>}
  </>
);
