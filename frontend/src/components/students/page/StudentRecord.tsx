import { PageGlow } from '@/components/layout/PageGlow';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { OverviewStudent } from '@/api/students';
import { BadgesCard } from '@/components/badges/BadgesCard';
import { Button } from '@/components/common/Button';
import { Skeleton } from '@/components/common/Skeleton';
import { StatusLabel } from '@/components/common/StatusLabel';
import { FocusTrap } from '@/components/home/FocusTrap';
import { LessonSummary } from '@/components/home/LessonSummary';
import { HeadingButton, LoadError } from '@/components/home/ListCard';
import type { MarkRequest } from '@/components/home/MarkLessonDialog';
import { isOffice } from '@/components/layout/nav';
import { PageBar } from '@/components/layout/pageBar';
import { LessonDetailsPanel } from '@/components/lessons/LessonDetailsPanel';
import { ProgressRing } from '@/components/students/overview/ProgressRing';
import type { EditPart } from '@/components/students/edit/StudentEditPanel';
import { StudentMenu } from '@/components/students/menu/StudentMenu';
import { useStudentForms } from '@/components/students/overview/useStudentForms';
import { LessonsPart } from '@/components/students/page/LessonsPart';
import { HeadingsDown } from '@/components/students/page/headingsDown';
import { Heading } from '@/components/students/page/PartView';
import { ContactPart, HistoryPart, NotesPart, PaymentsPart, PermitPart, ProgramsPart } from '@/components/students/page/MoreParts';
import { Answers, AttentionLine, MarkLine } from '@/components/students/page/StudentTop';
import { useStudentParts, type Part, type StudentParts } from '@/components/students/page/useStudentParts';
import { agoWords, lastPaidWords } from '@/components/students/page/words';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { useBackCloses } from '@/hooks/useBackCloses';
import { useKeepFocus } from '@/hooks/useKeepFocus';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { studentOf } from '@/hooks/studentOf';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { markDeleted } from '@/hooks/useSideStudent';
import { useWhenLessonEnds } from '@/hooks/useWhenLessonEnds';
import type { Lesson } from '@/types';
import { notCounted } from '@/utils/lessonKind';
import { canReschedule, longDay, stateOn } from '@/utils/lessonsCalendar';
import { creditCanBeRefunded, debtCanBeWrittenOff } from '@/utils/balanceText';
import { FINISH } from '@/utils/finishWords';
import { ageWords, cardView, isMinor, lessonsCounted, nameLabel, nameSpoken, NO_BIRTH_DATE, programWords, type Viewer } from '@/utils/studentCards';
import { homeAddress } from '@/utils/studentPickupAddress';
import { DEFAULT_TENANT_TIMEZONE, toDateOnlyString } from '@/utils/timeFormat';
import { needsTurning18Alert } from '@/utils/turning18';

const NAMES = ['Lessons', 'Notes', 'Payments', 'Contact and address', 'Permit and DMV', 'Programs', 'History'] as const;
type PartName = (typeof NAMES)[number];
/** On a laptop beside the rest, which is in the left column. */
const RIGHT: PartName[] = ['Contact and address', 'Permit and DMV', 'Programs'];
/** The panel that edits it. */
const EDITS: Partial<Record<PartName, EditPart>> = { 'Contact and address': 'contact', 'Permit and DMV': 'permit', Notes: 'notes' };

/** The round buttons at the top. */
export const ROUND = '!h-[46px] !w-[46px] shrink-0 !px-0 !text-tx-primary lg:!h-11 lg:!w-11';
const IN_BAR = '!min-h-[54px] flex-1 whitespace-nowrap !text-base !font-semibold max-[359px]:!px-2 max-[359px]:!text-[15px]';
const H1 = 'min-w-0 break-words font-semibold !leading-[1.1] tracking-[-0.03em] text-tx-primary [overflow-wrap:anywhere] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

/** On the student's own page the focus goes to the name when it opens; beside the list it stays in the list. */
const Name: React.FC<{ children: React.ReactNode; studentId?: string; beside?: boolean; className?: string }> = ({ children, studentId, beside, className = '' }) => {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!beside) ref.current?.focus({ preventScroll: true });
  }, [beside]);
  return <Heading level={1} ref={ref} tabIndex={-1} data-student={studentId} className={`${H1} ${beside ? 'text-[26px]' : 'text-[30px]'} ${className}`}>{children}</Heading>;
};

/** Beside the list (docs/ARCHITECTURE.md §115). */
export interface Beside {
  /** As the list has it: there before anything else is. */
  name: string;
  /** false while the keys are still on their way through the list: nothing is asked for yet. */
  load: boolean;
  onFullPage: () => void;
  /** A form or dialog of this student opened, or all of them closed. */
  onBusy: (busy: boolean) => void;
  /** The server doesn't know them (any more). */
  onNotFound: () => void;
}

interface StudentRecordProps {
  id: string;
  /** On their own page: the way back, before the name. */
  back?: React.ReactNode;
  /** Absent: this is their own page. */
  beside?: Beside;
  onDeleted: () => void;
}

/**
 * A student, on their own page (docs/ARCHITECTURE.md §111) and beside the list
 * (§115). Give it the id as its key: another student is another one of these,
 * and nothing of the last one stays.
 */
export const StudentRecord: React.FC<StudentRecordProps> = ({ id, back, beside, onDeleted }) => {
  const { user } = useAuth();
  const { today } = useSchoolClock();
  // The server's own rules (§70, §72): the viewer reads, and only the owner and
  // the admins complete, waive, drop, delete, refund and write off.
  const canWrite = isOffice(user?.role);
  const viewer: Viewer = { canWrite, isManager: user?.role === 'owner' || user?.role === 'admin', canSeeMoney: canWrite };
  const load = beside?.load ?? true;

  const student = useQuery({ ...studentOf(id), enabled: load });
  const parts = useStudentParts(id, viewer.canSeeMoney, load);

  // At the school's midnight the next step can be another one.
  const { refetch } = student;
  const seen = useRef(today);
  useEffect(() => {
    if (seen.current && today !== seen.current) void refetch();
    seen.current = today;
  }, [today, refetch]);
  const nextLesson = student.data?.nextLesson;
  useWhenLessonEnds(nextLesson && nextLesson.date === today ? nextLesson.endTime : null, () => void refetch());

  const notFound = student.data === null;
  const tell = useRef(beside?.onNotFound);
  tell.current = beside?.onNotFound;
  useEffect(() => {
    if (notFound) tell.current?.();
  }, [notFound]);

  const failed = student.isError && <LoadError what="This student" onRetry={() => student.refetch()} />;
  const loading = (
    <div role="status" aria-label="Loading the student" className="space-y-4">
      <Skeleton width="100%" height={190} className="!rounded-[26px]" />
      <Skeleton width="100%" height={260} className="!rounded-[22px]" />
    </div>
  );
  if (student.data && today)
    return (
      <HeadingsDown.Provider value={beside ? 1 : 0}>
        {failed && <div className="mb-4">{failed}</div>}
        <Loaded student={student.data} parts={parts} viewer={viewer} today={today} back={back} beside={beside} onDeleted={onDeleted} />
      </HeadingsDown.Provider>
    );
  if (beside)
    return (
      <HeadingsDown.Provider value={1}>
        <div className="space-y-3.5">
          <div className="glass flex items-center gap-3.5 rounded-[26px] px-[22px] py-[18px]">
            <div className="min-w-0 flex-1"><Name beside studentId={id}>{beside.name}</Name></div>
            {!notFound && <FullPage onClick={beside.onFullPage} />}
          </div>
          {notFound ? <p role="alert" className="page-card px-5 py-8 text-center text-[15px] text-tx-secondary">This student wasn&apos;t found</p> : failed || loading}
        </div>
      </HeadingsDown.Provider>
    );
  return (
    <div className="space-y-4">
      {back}
      {notFound ? (
        <div className="page-card flex flex-col items-center gap-5 px-5 py-12 text-center">
          <Name className="!text-2xl">This student wasn&apos;t found</Name>
          <Link to="/students" className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-action px-5 py-2 text-sm font-medium text-on-action hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface">
            Go to Students
          </Link>
        </div>
      ) : (
        <>
          <h1 tabIndex={-1} className="sr-only">Student</h1>
          {failed || loading}
        </>
      )}
    </div>
  );
};

const FullPage: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <Button variant="secondary" aria-label="Open the full page" title="Open the full page" className={ROUND} onClick={onClick}>
    <Maximize2 className="h-[18px] w-[18px]" aria-hidden="true" />
  </Button>
);

const words = <T,>({ data, failed }: Part<T>, say: (data: T) => string): string => (data !== undefined ? say(data) : failed ? "Didn't load" : '');
const PARENTS = ['mother', 'father', 'parent'];

/** What a row says on a phone, before it is opened. `now`: it needs attention. */
function shortAnswers(student: OverviewStudent, parts: StudentParts, today: string, timezone: string): Record<PartName, { said: string; now?: boolean }> {
  const missing = !student.phone ? 'Phone missing' : !student.email ? 'Email missing' : !homeAddress(student) ? 'Address missing' : 'Complete';
  const expired = student.learnerPermitExpiration && toDateOnlyString(student.learnerPermitExpiration) < today;
  const turned18 = needsTurning18Alert(student, today);
  return {
    Lessons: {
      said: words(parts.lessons, (lessons) => {
        // The drives, like the ring above it (§121).
        const of = (status: Lesson['status'], word: string, extra = false) => {
          const n = lessons.filter((l) => l.status === status && !notCounted(l) && Boolean(l.isExtra) === extra).length;
          return n > 0 && `${n} ${extra ? 'extra ' : ''}${word}`;
        };
        return [of('completed', 'done'), of('completed', 'done', true), of('scheduled', 'booked'), of('scheduled', 'booked', true)].filter(Boolean).join(', ') || 'None yet';
      }),
    },
    Payments: { said: words(parts.payments, (payments) => (lastPaidWords(payments, today) ? `Last ${lastPaidWords(payments, today)}` : 'None yet')) },
    'Contact and address': isMinor(student, today)
      ? {
          said: words(parts.guardians, (all) => {
            if (all.length === 0) return 'Guardian missing';
            const word = all.every((g) => PARENTS.includes(g.relationship ?? '')) ? 'parent' : 'guardian';
            return `${all.length} ${word}${all.length === 1 ? '' : 's'}`;
          }),
          now: parts.guardians.data?.length === 0,
        }
      : { said: missing },
    'Permit and DMV': !student.dateOfBirth
      ? { said: 'Birth date missing', now: true }
      : { said: !student.learnerPermitNumber && !student.learnerPermitExpiration ? 'Permit missing' : expired ? 'Permit expired' : 'Permit on file', now: Boolean(expired) },
    Programs: {
      said: turned18 ? 'Turned 18' : programWords(student) ?? ({ completed: 'Completed', dropped: 'Dropped' } as Record<string, string>)[student.lifecycleStatus ?? ''] ?? 'None now',
      now: turned18,
    },
    Notes: { said: student.notes?.trim().replace(/\s+/g, ' ').slice(0, 80) || 'None' },
    History: { said: `Edited ${agoWords(student.updatedAt, today, timezone)}` },
  };
}

/**
 * Everything about a student (docs/ARCHITECTURE.md §111): when is the next lesson,
 * what do they owe, who do I call, and below it everything the record knows.
 * It reads; whatever changes something is a form or dialog that already exists.
 */
const Loaded: React.FC<Pick<StudentRecordProps, 'back' | 'beside' | 'onDeleted'> & { student: OverviewStudent; parts: StudentParts; viewer: Viewer; today: string }> = ({ student, parts, viewer, today, back, beside, onDeleted }) => {
  const queryClient = useQueryClient();
  const clock = { ...useSchoolClock(), today };
  const { tenantNow } = useTenant();
  const timezone = tenantNow?.timezone ?? DEFAULT_TENANT_TIMEZONE;
  const laptop = useMediaQuery('(min-width: 1024px)');
  const wide = Boolean(beside) || laptop;
  const pageRef = useRef<HTMLDivElement>(null);
  const { canWrite, isManager, canSeeMoney } = viewer;
  const view = cardView(student, today, viewer);
  const { name } = view;

  const findNow = useCallback((id: string) => (id === student.id ? student : undefined), [student]);
  const forms = useStudentForms({
    pageRef, today, viewer, findNow,
    // Whatever was saved in there, this page and the Students list both read it again.
    onClosed: () => {
      for (const key of ['students', 'lessons', 'payments', 'fee-flags', 'guardians', 'dashboard', 'certificate-stock', 'approvals']) void queryClient.invalidateQueries({ queryKey: [key] });
    },
    onDeleted: () => {
      markDeleted(queryClient, student.id);
      onDeleted();
    },
  });
  const { panel, show, close, openRecord, openPart, anyOpen } = forms;
  const onBusy = beside?.onBusy;
  useEffect(() => {
    if (!anyOpen) return;
    onBusy?.(true);
    return () => onBusy?.(false);
  }, [anyOpen, onBusy]);

  // On a phone one part at a time, over the whole screen; its Back closes it.
  const never = useRef(false);
  const full = useBackCloses<PartName>(never);
  const opened = wide ? null : full.open;
  useKeepFocus(pageRef, 'student', forms.anyOpen || opened !== null);
  const [allLessons, setAllLessons] = useState(false);

  // As in the record: a new lesson starts from the last one (§87).
  const book = () => forms.bookLesson(student, parts.lessons.data?.[parts.lessons.data.length - 1] ?? null);
  const archived = Boolean(student.archivedAt);
  // Archived: the record is closed, and restored first (the Balance box's rule, §67).
  const mayPay = canWrite && canSeeMoney && !archived;
  const mayBook = canWrite && !archived;
  const running = !archived && student.activeEnrollment?.status === 'active' && !student.activeEnrollment.completed ? student.activeEnrollment : undefined;

  const mark = (lesson: Lesson, how: Omit<MarkRequest, 'lesson'>) =>
    show({ kind: 'mark', student, request: { ...how, lesson: { ...lesson, student: name, instructor: parts.instructorName(lesson) ?? '' } } });
  // Beside the list "Reschedule" is under the next lesson, and so not in its row.
  const first = student.nextLesson && parts.lessons.data?.find((l) => l.id === student.nextLesson!.id);
  const nextToMove = beside && canWrite && first && canReschedule(first, clock) ? first : undefined;
  const openLesson = (lesson: Lesson) => show({ kind: 'lesson', student, lesson });

  // Behind the wheel is to finish: that is the main button then, and a lesson more is in the "…" (§108).
  const mayFinish = mayBook && student.nextStep === 'finish' && student.reason?.code === 'lessons_done';
  const finish = () => forms.step(student, 'finish');
  const main = mayFinish ? { words: FINISH, run: finish } : { words: 'Book a lesson', run: book };

  const menu = forms.menuFor(student, view, { mayArchive: !archived && !student.extraLessons && Boolean(parts.enrollments.data?.some((e) => e.completed)), onBook: mayFinish ? book : undefined });

  const common = { student, parts, today };
  const bodies: Record<PartName, React.ReactNode> = {
    Lessons: (
      <LessonsPart {...common} clock={clock} canWrite={canWrite} counted={lessonsCounted(student, view)} all={allLessons} movedElsewhere={nextToMove?.id} onReschedule={(lesson) => forms.moveLesson(student, lesson)} onMark={(lesson) => mark(lesson, {})} onBook={book}
        // Only for whom hours are counted, and while the program runs (§123).
        onAddHours={canWrite && running && student.progress?.track === 'hours' ? () => show({ kind: 'addHours', student, enrollmentId: running.id }) : undefined}
        onRemoveHours={canWrite && running ? (entry) => show({ kind: 'removeHours', student, enrollmentId: running.id, entry }) : undefined}
      />
    ),
    Payments: (
      <PaymentsPart
        {...common}
        asRequest={!isManager}
        onRefund={canWrite && creditCanBeRefunded(student) ? () => show({ kind: 'refund', student }) : undefined}
        onWriteOff={canWrite && debtCanBeWrittenOff(student) ? () => show({ kind: 'writeOff', student }) : undefined}
      />
    ),
    'Contact and address': <ContactPart student={student} parts={parts} replace={opened !== null} />,
    'Permit and DMV': <PermitPart {...common} onAdd={canWrite ? () => openPart(student, 'permit') : undefined} />,
    Programs: (
      <ProgramsPart {...common} onChoose={canWrite ? () => openRecord(student, 'progress') : undefined} onAdd={canWrite ? () => show({ kind: 'programs', student }) : undefined} />
    ),
    Notes: <NotesPart student={student} />,
    History: <HistoryPart {...common} timezone={timezone} canSeeMoney={canSeeMoney} canUndo={isManager} />,
  };
  const aside = (part: PartName): React.ReactNode => {
    if (part === 'Lessons') return Boolean(parts.lessons.data?.length) && <HeadingButton onClick={() => setAllLessons(!allLessons)}>{allLessons ? 'Fewer lessons' : 'All lessons'}</HeadingButton>;
    if (part === 'Payments') return <HeadingButton onClick={() => show({ kind: 'payments', student })}>All payments</HeadingButton>;
    const edit = part === 'Programs' ? () => show({ kind: 'programs', student }) : EDITS[part] && (() => openPart(student, EDITS[part]!));
    return canWrite && edit && (
      <Button variant="ghost" aria-label={`Edit ${part[0].toLowerCase()}${part.slice(1)}`} onClick={edit} className="-my-3 -mr-2 min-w-[44px] shrink-0 !px-2 !font-semibold !text-primary">Edit</Button>
    );
  };
  const shown = NAMES.filter((part) => part !== 'Payments' || canSeeMoney);

  const card = (part: PartName) => (
    <section key={part} aria-label={part} className="page-card min-w-0 px-[18px] pb-3 pt-[15px]">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <Heading level={2} tabIndex={-1} className="rounded text-[17px] font-semibold tracking-[-0.01em] text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{part}</Heading>
        {aside(part)}
      </div>
      {bodies[part]}
    </section>
  );

  const answers = (
    <Answers
      {...common}
      view={view}
      canWrite={canWrite}
      canSeeMoney={canSeeMoney}
      under={Boolean(beside)}
      onOpenLesson={openLesson}
      onReschedule={nextToMove && (() => forms.moveLesson(student, nextToMove))}
      onFinish={mayFinish ? undefined : finish}
      hoursDone={mayFinish}
      onSeeFee={() => show({ kind: 'fees', student })}
      onAddGuardian={() => openPart(student, 'contact', { addGuardian: true })}
    />
  );
  const badges = <BadgesCard studentId={student.id} today={today} drives={Boolean(student.progress)} className={beside ? 'order-first' : ''} />;
  const attention = student.nextStep === 'mark' ? (
    <MarkLine student={student} today={today} onMark={canWrite ? () => forms.step(student, 'mark') : undefined} />
  ) : student.nextStep === 'call' && student.reason && (
    <AttentionLine key={JSON.stringify(student.reason)} student={student} today={today} canWrite={canWrite} onSaved={forms.say} />
  );
  const age = ageWords(student, today);
  const label = nameLabel(student, viewer, today);
  const who = (
    <div className={`flex min-w-0 flex-1 items-center gap-3.5 ${beside ? 'basis-[230px]' : ''}`}>
      <span aria-hidden="true"><ProgressRing ring={view.ring} size={beside ? 'medium' : 'large'} /></span>
      <div className="min-w-0">
        <Name studentId={student.id} beside={Boolean(beside)}>{name}</Name>
        <p className="sr-only">{nameSpoken(student, view, label, today)}</p>
        <div aria-hidden="true" data-testid="who" className={`mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 leading-5 text-tx-secondary ${beside ? 'text-sm' : 'text-[15px]'}`}>
          {age ? <span>{age}</span> : <StatusLabel tone="warning">{NO_BIRTH_DATE}</StatusLabel>}
          {label && <StatusLabel tone={label.tone} className="!whitespace-normal">{label.words}</StatusLabel>}
        </div>
      </div>
    </div>
  );
  const more = <StudentMenu menu={menu} triggerClassName={`${ROUND} rounded-full border border-edge-strong bg-surface`} />;
  /** As it is now, also after it was saved. */
  const looked = panel?.kind === 'lesson' && (parts.lessons.data?.find((l) => l.id === panel.lesson.id) ?? panel.lesson);
  const said = shortAnswers(student, parts, today, timezone);

  return (
    <>
      <div ref={pageRef} tabIndex={-1} className="focus:outline-none">
        <p role="status" className="sr-only">{forms.announcement}</p>
        {forms.problem}
        {wide ? (
          <div className={beside ? 'space-y-3.5' : 'space-y-[18px]'}>
            <div className="glass rounded-[26px] px-[22px] py-[18px]">
              <div className={`flex items-center border-b border-edge-strong/50 pb-4 ${beside ? 'flex-wrap gap-x-3.5 gap-y-3' : 'gap-3.5'}`}>
                {back}
                {who}
                <div className={`flex shrink-0 items-center ${beside ? 'ml-auto gap-3' : 'gap-3.5'}`}>
                  {beside && <FullPage onClick={beside.onFullPage} />}
                  {more}
                  {mayPay && <Button variant="secondary" className={`${beside ? '' : '!text-[15px]'} !font-semibold !text-tx-primary`} onClick={() => show({ kind: 'pay', student })}>Take a payment</Button>}
                  {mayBook && <Button className={`!px-[18px] !font-semibold ${beside ? '' : '!text-[15px]'}`} onClick={main.run}>{main.words}</Button>}
                </div>
              </div>
              {attention && <div className="pt-3.5">{attention}</div>}
              <div className="pt-4">{answers}</div>
            </div>
            {/* Beside the list the room there is decides, not the window. */}
            <div className={beside ? '[container-type:inline-size]' : ''}>
              <div className={`${beside ? 'flex flex-col gap-3.5 [@container(min-width:700px)]:grid [@container(min-width:700px)]:grid-cols-2 [@container(min-width:700px)]:items-start' : 'grid grid-cols-[minmax(0,5fr)_minmax(0,4fr)] items-start gap-4'}`}>
                <div className="min-w-0 space-y-3.5">{shown.filter((part) => !RIGHT.includes(part)).map(card)}</div>
                {/* In one column it has no box of its own, and the badges are right under the answers. */}
                <div className={beside ? 'contents min-w-0 flex-col gap-3.5 [@container(min-width:700px)]:flex' : 'min-w-0 space-y-3.5'}>
                  {badges}
                  {RIGHT.map(card)}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-[18px]">
            <div className="flex items-center justify-between">
              {back}
              {more}
            </div>
            {who}
            {attention}
            <div className="page-card">{answers}</div>
            {badges}
            <ul aria-label={`More about ${name}`} className="page-card divide-y divide-edge">
              {shown.map((part) => (
                <li key={part}>
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => full.show(part)}
                    className="flex min-h-[54px] w-full items-center gap-3 rounded-[22px] px-4 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                  >
                    <span className="shrink-0 text-base font-semibold text-tx-primary max-[359px]:shrink">{part}</span>
                    <span className={`min-w-0 flex-1 ${part === 'Notes' ? 'truncate' : 'break-words'} text-right text-sm ${said[part].now ? 'font-semibold text-status-warning-text' : 'text-tx-secondary'}`}>{said[part].said}</span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-tx-secondary" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {!wide && (mayPay || mayBook) && (
        <PageBar label="Payment and booking">
          {mayPay && <Button variant="ghost" className={`${IN_BAR} !text-tx-primary`} onClick={() => show({ kind: 'pay', student })}>Take payment</Button>}
          {mayBook && <Button className={IN_BAR} onClick={main.run}>{main.words}</Button>}
        </PageBar>
      )}

      {opened && (
        <FocusTrap
          label={opened}
          onEscape={full.close}
          fallbackRef={pageRef}
          className="search-screen fixed inset-x-0 bottom-0 top-[var(--env-banner-h,0px)] z-40 overflow-y-auto overscroll-contain bg-appbg"
        >
          <PageGlow stays />
          <div className="mx-auto max-w-2xl space-y-4 pb-[calc(24px+env(safe-area-inset-bottom,0px))]">
            <Button variant="secondary" aria-label={`Back to ${name}`} title={`Back to ${name}`} className={ROUND} onClick={full.close}>
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </Button>
            {card(opened)}
          </div>
        </FocusTrap>
      )}

      {forms.dialogs}
      {looked && canWrite && (
        <LessonDetailsPanel
          key={`${looked.id}-${looked.status}`}
          lesson={looked}
          ended={stateOn(looked, clock) === 'mark'}
          onClose={close}
          canReschedule={canReschedule(looked, clock)}
          onReschedule={(lesson) => forms.moveLesson(student, lesson)}
          onComplete={() => mark(looked, { action: 'complete' })}
          onNoShow={() => mark(looked, { action: 'noShow' })}
          onCancel={() => mark(looked, { action: 'cancel' })}
          onBookAgain={(lesson) => forms.bookLesson(student, lesson)}
          onCorrect={() => mark(looked, { correction: true })}
          fallbackRef={pageRef}
        />
      )}
      {looked && !canWrite && (
        <LessonSummary
          item={{ lesson: looked, student: name, instructor: parts.instructorName(looked) ?? '', state: stateOn(looked, clock) }}
          day={longDay(toDateOnlyString(looked.date))}
          fallbackRef={pageRef}
          onClose={close}
        />
      )}
    </>
  );
};
