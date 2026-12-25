import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import { ArrowLeft, Calendar, ChevronDown, CircleSlash, DollarSign, Edit, GraduationCap, ListFilter, LogOut, Phone, Plus, Search, Trash2, X } from 'lucide-react';
import { guardiansApi, searchApi, studentsApi } from '@/api';
import type { OverviewStudent, StudentNextStep } from '@/api/students';
import { ViewSwitch } from '@/components/calendar/CalendarControls';
import { ModalShell, PageHeader, type ActionMenuItem } from '@/components/common';
import { Button } from '@/components/common/Button';
import { Skeleton } from '@/components/common/Skeleton';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { GuardianModal } from '@/components/guardians/GuardianModal';
import { GuardiansList } from '@/components/guardians/GuardiansList';
import { UnifiedSearchResults } from '@/components/guardians/UnifiedSearchResults';
import { FocusTrap } from '@/components/home/FocusTrap';
import { LoadError } from '@/components/home/ListCard';
import { isOffice } from '@/components/layout/nav';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { SmartBookingForm } from '@/components/scheduling/SmartBookingForm';
import { DeleteStudentDialog } from '@/components/students/DeleteStudentDialog';
import { DropStudentDialog } from '@/components/students/DropStudentDialog';
import { StudentModal, type GuardianPrefill } from '@/components/students/StudentModal';
import { CallPanel } from '@/components/students/overview/CallPanel';
import { FilterPanel } from '@/components/students/overview/FilterPanel';
import { FinishDialog } from '@/components/students/overview/FinishDialog';
import { StudentCard, StudentRow, type ListActions, type ShownStudent } from '@/components/students/overview/StudentCard';
import { StudentTable } from '@/components/students/overview/StudentTable';
import {
  chosenWords, inSections, LINKS, listName, NO_FILTERS, queryOf, readFilters, STEPS, type StudentFilters,
} from '@/components/students/overview/filters';
import { useAuth } from '@/contexts/AuthContext';
import { useDebounce } from '@/hooks/useDebounce';
import { useKeepFocus } from '@/hooks/useKeepFocus';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSamePlace } from '@/hooks/useSamePlace';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { useSessionState } from '@/hooks/useSessionState';
import { useStudentOverview } from '@/hooks/useStudentOverview';
import { useSwipeNavigation } from '@/hooks/useSwipeNavigation';
import type { Guardian, Lesson, LinkedStudent, Student } from '@/types';
import { cardView, completable, studentName, type Viewer } from '@/utils/studentCards';
import { bucketTimePreference } from '@/utils/timePreferenceBucket';

type View = 'cards' | 'list';
type LessonType = 'behind_wheel' | 'classroom' | 'observation' | 'road_test';
type RecordTab = 'details' | 'progress' | 'enrollments';

/** One of these at a time; the record and a guardian can be open under them. */
type Panel =
  | { kind: 'filters' }
  | { kind: 'call'; student: OverviewStudent; followUp: boolean }
  | { kind: 'pay' | 'fees' | 'drop' | 'delete'; student: Student }
  | { kind: 'finish'; student: Student; enrollmentId: string; program?: string }
  | { kind: 'book'; student: Student; again?: { instructorId: string; duration: number; lessonType: LessonType; timePreference: ReturnType<typeof bucketTimePreference>; pickupAddress: string } };

/** The view last used in this browser (§101: a choice, nobody's data). */
const VIEW_KEY = 'students_view';
const VIEWS: [View, string][] = [['cards', 'Cards'], ['list', 'List']];
const savedView = (): View => {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
};

// The booking form offers these four; an older lesson can carry another one.
const LESSON_TYPES: readonly string[] = ['behind_wheel', 'classroom', 'observation', 'road_test'];
const icon = 'h-4 w-4 shrink-0';
const GRID = 'grid gap-2 sm:max-lg:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(265px,1fr))] lg:gap-3';
const PILL = '!text-tx-primary !font-semibold whitespace-nowrap shrink-0 !bg-surface/60 hover:!bg-surface2';
const CHOSEN = '!border-primary !bg-accent-soft !text-primary !font-semibold whitespace-nowrap shrink-0';

const Loading = () => (
  <div role="status" aria-label="Loading students" className={GRID}>
    {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} width="100%" height={92} className="!rounded-[22px]" />)}
  </div>
);

/** A heading with its count, and the students under it. */
const Section: React.FC<{ name: string; count: number | undefined; children: React.ReactNode }> = ({ name, count, children }) => (
  <section aria-label={name} className="min-w-0">
    <h2 tabIndex={-1} className="mb-2 w-fit rounded text-lg font-semibold tracking-[-0.01em] text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      {name} <span className="font-normal text-tx-secondary">{count?.toLocaleString('en-US')}</span>
    </h2>
    {children}
  </section>
);

/**
 * Students (docs/ARCHITECTURE.md §108): every student of the school with their
 * next step first. The server decides the step, the order and the counts; this
 * page shows them and opens the forms that already exist.
 */
export const StudentsPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { today } = useSchoolClock();
  const wide = useMediaQuery('(min-width: 1024px)');
  useSwipeNavigation();

  // The server's own rules (§70, §72): the viewer reads, and only the owner and
  // the admins complete, waive, drop and delete.
  const canWrite = isOffice(user?.role);
  const isManager = user?.role === 'owner' || user?.role === 'admin';
  const viewer: Viewer = { canWrite, isManager, canSeeMoney: canWrite };

  const pageRef = useRef<HTMLDivElement>(null);
  // The payment form starts in its amount, also inside the dialog around it.
  const amountRef = useRef<HTMLInputElement | null>(null);
  const [quietOpen, setQuietOpen] = useSamePlace(pageRef, false);

  const [tab, setTab] = useSessionState<string>('students-active-view', 'students');
  const [storedFilters, storeFilters] = useSessionState<string>('students-filters', '');
  const filters = readFilters(storedFilters);
  const setFilters = (next: StudentFilters) => storeFilters(JSON.stringify(next));
  const [chosenView, setChosenView] = useState<View>(savedView);
  const view = wide ? chosenView : 'cards';
  const [term, setTerm] = useState('');
  const settledTerm = useDebounce(term, 400).trim();
  const searching = settledTerm.length >= 2;

  const [panel, setPanel] = useState<Panel | null>(null);
  const [record, setRecord] = useState<{ student: Student | null; tab: RecordTab; prefill?: GuardianPrefill } | null>(null);
  const [guardian, setGuardian] = useState<{ guardian: Guardian | null } | null>(null);
  const [announcement, setAnnouncement] = useState('');

  // What a link here asked for. Read while rendering, so the page never loads
  // everyone first when it was sent to a few of them.
  const [followed, setFollowed] = useState<Location | null>(null);
  const [linkedStudent, setLinkedStudent] = useState<string | null>(null);
  if (followed !== location) {
    setFollowed(location);
    const { filter, openStudentId } = (location.state ?? {}) as { filter?: string; openStudentId?: string };
    const asked = filter ? LINKS[filter] : undefined;
    if (asked) setFilters({ ...NO_FILTERS, ...asked });
    if (openStudentId) setLinkedStudent(openStudentId);
    if (asked || openStudentId) setTab('students');
  }

  const list = useStudentOverview(queryOf(filters), today, tab !== 'guardians');
  const sections = inSections(filters);
  const quiet = useStudentOverview({ ...queryOf(filters), group: 'quiet' }, today, tab !== 'guardians' && sections && view === 'cards' && quietOpen);
  const counts = list.last?.counts;
  const groups = list.rows ? counts?.groups : undefined;

  // ---- Opening and closing -------------------------------------------------

  /** Who the panel is about, to give the focus back when it closes. */
  const about = useRef<{ opener: HTMLElement | null; studentId?: string }>({ opener: null });
  const anyOpen = Boolean(panel || record || guardian);
  useKeepFocus(pageRef, 'student', anyOpen);
  const remember = (studentId?: string) => {
    if (!anyOpen) about.current = { opener: document.activeElement as HTMLElement | null, studentId };
  };
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !anyOpen) {
      const { opener, studentId } = about.current;
      const student = studentId && [...(pageRef.current?.querySelectorAll<HTMLElement>('[data-student]') ?? [])].find((el) => el.dataset.student === studentId);
      if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
      else (student || pageRef.current?.querySelector<HTMLElement>('h2') || pageRef.current)?.focus({ preventScroll: true });
    }
    wasOpen.current = anyOpen;
  }, [anyOpen]);

  const show = (next: Panel) => {
    remember('student' in next ? next.student.id : undefined);
    setPanel(next);
  };
  const close = () => setPanel(null);
  const openRecord = (student: Student | null, recordTab: RecordTab = 'details', prefill?: GuardianPrefill) => {
    remember(student?.id);
    setPanel(null);
    setRecord({ student, tab: recordTab, prefill });
  };

  // A student from the search or a link can be anywhere in the school.
  const openById = useMutation({
    mutationFn: (id: string) => studentsApi.getById(id),
    onSuccess: ({ data }) => data && openRecord(data),
  });
  const { mutate: openStudentById } = openById;
  const openGuardianById = useMutation({
    mutationFn: (id: string) => guardiansApi.getById(id),
    onSuccess: ({ data }) => {
      if (!data) return;
      remember();
      setGuardian({ guardian: data });
    },
  });

  // Done once: not again after a reload, or on the way back to this page.
  useEffect(() => {
    const state = location.state as { filter?: string; openStudentId?: string } | null;
    if (state?.filter || state?.openStudentId) navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  }, [location, navigate]);
  useEffect(() => {
    if (!linkedStudent) return;
    setLinkedStudent(null);
    openStudentById(linkedStudent);
  }, [linkedStudent, openStudentById]);

  /** From the record it starts from the student's last lesson; a card starts empty. */
  const bookLesson = (student: Student, last: Lesson | null) =>
    show({
      kind: 'book',
      student,
      ...(last && {
        again: {
          instructorId: last.instructorId,
          // Numeric columns arrive as strings ("60.00"); the form adds with it.
          duration: Number(last.duration),
          lessonType: (LESSON_TYPES.includes(last.lessonType) ? last.lessonType : 'behind_wheel') as LessonType,
          timePreference: bucketTimePreference(last.startTime),
          pickupAddress: last.pickupAddress || '',
        },
      }),
    });

  /** Guardian first: the name and the address come over, nothing of the brother or sister themselves. */
  const enrollAnother = (of: Guardian, primary: LinkedStudent | null) => {
    setGuardian(null);
    openRecord(null, 'details', {
      guardianId: of.id,
      lastName: of.lastName || primary?.lastName || undefined,
      addressLine1: primary?.addressLine1,
      addressLine2: primary?.addressLine2,
      city: primary?.city,
      state: primary?.state,
      zipCode: primary?.zipCode,
      emergencyContactFirstName: primary?.emergencyContactFirstName,
      emergencyContactLastName: primary?.emergencyContactLastName,
      emergencyContactPhone: primary?.emergencyContactPhone,
    });
  };

  // ---- What each student shows and does -------------------------------------

  const finishItems = (student: OverviewStudent) => {
    const programs = completable(student);
    const both = Boolean(student.activeEnrollment && student.deEnrollment);
    return programs.map(({ enrollmentId, program }) => {
      const words = program === 'btw' ? 'behind the wheel' : 'driver education';
      return { enrollmentId, program: both ? words : undefined, key: `complete-${program}`, label: both ? `Mark ${words} complete` : 'Mark complete' };
    });
  };

  const step = (student: OverviewStudent, pressed: StudentNextStep) => {
    switch (pressed) {
      case 'call': return show({ kind: 'call', student, followUp: true });
      case 'pay': return show({ kind: student.reason?.code === 'fee' ? 'fees' : 'pay', student });
      case 'book': return bookLesson(student, null);
      case 'add': return openRecord(student, student.reason?.code === 'no_program' ? 'enrollments' : 'details');
      case 'finish': {
        const done = student.reason?.code === 'class_done' ? 'de' : 'btw';
        const item = finishItems(student).find((i) => i.key === `complete-${done}`);
        return item && show({ kind: 'finish', student, enrollmentId: item.enrollmentId, program: item.program });
      }
    }
  };

  /** Everything the old rows and cards could do that isn't the one button (the list is in §108). */
  const menuFor = (student: OverviewStudent): ActionMenuItem[] => [
    ...(canWrite
      ? [
          { key: 'edit', label: 'Edit', icon: <Edit className={icon} />, onSelect: () => openRecord(student) },
          { key: 'book', label: 'Book lesson', icon: <Calendar className={icon} />, onSelect: () => bookLesson(student, null) },
        ]
      : []),
    { key: 'contact', label: 'Call, text or email', icon: <Phone className={icon} />, onSelect: () => show({ kind: 'call', student, followUp: false }) },
    ...(isManager
      ? finishItems(student).map(({ key, label, enrollmentId, program }) => ({
          key, label, icon: <GraduationCap className={icon} />, onSelect: () => show({ kind: 'finish', student, enrollmentId, program }),
        }))
      : []),
    ...(canWrite && student.hasOutstandingFee
      ? [{ key: 'fees-paid', label: 'Mark fees paid', icon: <DollarSign className={icon} />, onSelect: () => show({ kind: 'fees', student }) }]
      : []),
    // The waive form, with its reason, is on the record.
    ...(isManager && student.hasOutstandingFee
      ? [{ key: 'waive', label: 'Waive fees', icon: <CircleSlash className={icon} />, onSelect: () => openRecord(student, 'progress') }]
      : []),
    ...(isManager && student.closeOutAvailable
      ? [{ key: 'close-out', label: 'Drop student', icon: <LogOut className={icon} />, onSelect: () => show({ kind: 'drop', student }) }]
      : []),
    ...(isManager
      ? [{ key: 'delete', label: 'Delete', icon: <Trash2 className={icon} />, destructive: true, onSelect: () => show({ kind: 'delete', student }) }]
      : []),
  ];

  const program = filters.program === 'all' ? undefined : filters.program;
  const shown = (student: OverviewStudent): ShownStudent => ({ student, view: cardView(student, today ?? '', viewer, program), menu: menuFor(student) });
  // The record is a form that saves, so a viewer has nothing to open.
  const actions: ListActions = { onOpen: canWrite ? (student) => openRecord(student) : undefined, onStep: step };
  const cards = (students: OverviewStudent[]) => (
    <ul className={GRID}>{students.map((s) => <StudentCard key={s.id} {...shown(s)} {...actions} />)}</ul>
  );
  const phoneRows = (students: OverviewStudent[]) => (
    <ul className="page-card divide-y divide-edge">{students.map((s) => <StudentRow key={s.id} {...shown(s)} {...actions} />)}</ul>
  );
  const calm = (students: OverviewStudent[]) => (wide ? cards(students) : phoneRows(students));

  /** The student as the lists have them now. */
  const findNow = useCallback(
    (id: string): OverviewStudent | undefined => {
      for (const [, data] of queryClient.getQueriesData<InfiniteData<{ data: OverviewStudent[] }>>({ queryKey: ['students', 'overview'], type: 'active' }))
        for (const page of data?.pages ?? []) for (const row of page.data) if (row.id === id) return row;
      return undefined;
    },
    [queryClient]
  );

  // ---- The page -------------------------------------------------------------

  const search = useQuery({ queryKey: ['search', 'people', settledTerm], queryFn: () => searchApi.people(settledTerm), enabled: searching });

  const rows = list.rows;
  const of = (group: OverviewStudent['group']) => (rows ?? []).filter((s) => s.group === group);
  const next = of('next');
  const track = of('track');
  // The quiet ones come last and have a section of their own.
  const more = sections && view === 'cards' ? next.length + track.length < (groups ? groups.next + groups.track : 0) : list.hasNextPage;
  const showMore = (query: typeof list, there: boolean | undefined) =>
    query.isFetchNextPageError ? (
      <LoadError what="The next ones" onRetry={() => query.fetchNextPage()} />
    ) : (
      there && (
        <div className="flex justify-center">
          <Button variant="secondary" className="!bg-surface !text-tx-primary" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )
    );

  const plain = !filters.step && !filters.only && filters.program === 'all';
  const nobody = filters.step
    ? STEPS.find((s) => s.step === filters.step)!.nobody
    : filters.only || !plain
      ? 'No students match'
      : filters.status !== 'active'
        ? `No ${filters.status} students`
        : Object.values(counts?.lifecycle ?? {}).some((n) => n > 0)
          ? 'No active students'
          : 'No students yet';
  const everyone = filters.status === 'active' && plain;

  const listed = () => {
    if (!rows) return !list.isError && <Loading />;
    if (rows.length === 0)
      return (
        <div className="page-card flex flex-col items-center gap-4 px-5 py-12 text-center">
          <h2 tabIndex={-1} className="rounded text-base font-semibold text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{nobody}</h2>
          {everyone
            ? canWrite && <Button onClick={() => openRecord(null)}>Add a student</Button>
            : <Button variant="secondary" className="!text-tx-primary" onClick={() => setFilters(NO_FILTERS)}>Show all active students</Button>}
        </div>
      );
    if (view === 'list' || !sections)
      return (
        <>
          <Section name={listName(filters)} count={list.last?.pagination.total}>
            {view === 'list' ? <StudentTable students={rows.map(shown)} {...actions} /> : cards(rows)}
          </Section>
          {showMore(list, more)}
        </>
      );
    return (
      <>
        {next.length > 0 && <Section name="Next step" count={groups?.next}>{cards(next)}</Section>}
        {track.length > 0 && <Section name="On track" count={groups?.track}>{calm(track)}</Section>}
        {showMore(list, more)}
        {Boolean(groups?.quiet) && (
          <section aria-label="Quiet" className="min-w-0 space-y-2">
            <h2>
              <button
                type="button"
                aria-expanded={quietOpen}
                onClick={() => setQuietOpen(!quietOpen)}
                className="page-card flex min-h-[52px] w-full items-center gap-2 px-4 text-left text-lg font-semibold tracking-[-0.01em] text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Quiet <span className="font-normal text-tx-secondary">{groups!.quiet.toLocaleString('en-US')}</span>
                <span className="hidden text-sm font-normal tracking-normal text-tx-secondary sm:inline">No lesson for over 60 days, or paused</span>
                <ChevronDown aria-hidden="true" className={`ml-auto h-5 w-5 shrink-0 text-tx-secondary ${quietOpen ? 'rotate-180' : ''}`} />
              </button>
            </h2>
            {quietOpen && (
              <>
                {quiet.isError && <LoadError what="The quiet students" onRetry={() => quiet.refetch()} />}
                {quiet.rows ? calm(quiet.rows) : !quiet.isError && <Loading />}
                {showMore(quiet, quiet.rows && quiet.hasNextPage)}
              </>
            )}
          </section>
        )}
      </>
    );
  };

  const pickView = (picked: View) => {
    setChosenView(picked);
    try {
      window.localStorage.setItem(VIEW_KEY, picked);
    } catch {
      // Not kept for the next time; it still counts now.
    }
  };

  const guardians = tab === 'guardians';
  const addWords = guardians ? 'Add a guardian' : 'Add a student';
  const add = () => {
    if (!guardians) return openRecord(null);
    remember();
    setGuardian({ guardian: null });
  };
  const words = chosenWords(filters);
  const isChosen = (stepOf: StudentFilters['step']) => !filters.only && filters.status === 'active' && filters.step === stepOf;
  const pickStep = (stepOf: StudentFilters['step']) => setFilters({ ...filters, status: 'active', only: '', step: stepOf });
  const chip = (name: string, count: number | null | undefined, stepOf: StudentFilters['step']) => (
    <Button key={name} variant="secondary" aria-pressed={isChosen(stepOf)} className={isChosen(stepOf) ? CHOSEN : PILL} onClick={() => pickStep(stepOf)}>
      {name}{count != null && ` ${count.toLocaleString('en-US')}`}
    </Button>
  );
  const toGuardians = <Button variant="secondary" className={PILL} onClick={() => setTab('guardians')}>Guardians</Button>;

  const filterButton = !guardians && !searching && (
    <Button
      variant="secondary"
      aria-label={words ? `Filters: ${words}` : 'Filters'}
      aria-haspopup="dialog"
      title="Filters"
      className={`relative !w-11 shrink-0 !px-0 ${words ? CHOSEN : PILL}`}
      onClick={() => show({ kind: 'filters' })}
    >
      <ListFilter className="h-[18px] w-[18px]" aria-hidden="true" />
      {words && <span data-testid="filter-mark" aria-hidden="true" className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-primary ring-2 ring-surface" />}
    </Button>
  );

  return (
    <>
      <div ref={pageRef} tabIndex={-1} className="space-y-4 focus:outline-none" aria-busy={list.isFetching || undefined}>
        <div className="relative max-lg:flex max-lg:min-h-[46px] max-lg:items-center">
          <PageHeader
            title={guardians ? 'Guardians' : 'Students'}
            back={guardians && (
              <Button variant="ghost" aria-label="Back to Students" onClick={() => setTab('students')}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />Students
              </Button>
            )}
            actions={wide && (
              <>
                {!guardians && toGuardians}
                {!guardians && <ViewSwitch view={view} views={VIEWS} onChange={pickView} />}
                {canWrite && <Button onClick={add}>{addWords}</Button>}
              </>
            )}
          />
          {/* On a phone beside the avatar, which AppLayout puts at the right. */}
          {!wide && canWrite && (
            <Button aria-label={addWords} title={addWords} onClick={add} className="!absolute right-[56px] top-0 !h-[46px] !w-[46px] !px-0">
              <Plus className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
        </div>
        <p role="status" className="sr-only !mt-0">{announcement}</p>

        <div className="flex flex-wrap items-center gap-2.5 max-lg:gap-2">
          <div className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-full border border-edge-strong bg-surface/60 pl-4 pr-1 text-tx-primary focus-within:ring-2 focus-within:ring-primary lg:max-w-[340px]">
            <Search className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            <input
              type="text"
              aria-label="Search students and guardians"
              placeholder={wide ? 'Student, parent, phone or email' : 'Student, parent or phone'}
              value={term}
              autoComplete="off"
              onChange={(e) => setTerm(e.target.value)}
              className="-my-px h-[44px] min-w-0 flex-1 border-none bg-transparent text-base text-tx-primary outline-none placeholder:text-tx-secondary focus:ring-0 lg:text-[15px]"
            />
            {term && (
              <Button variant="ghost" aria-label="Clear search" className="!w-11 shrink-0 !px-0" onClick={() => setTerm('')}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
          {!wide && filterButton}
          {!guardians && !searching && (
            <div className="flex items-center gap-2 max-lg:-mx-[18px] max-lg:w-[calc(100%+36px)] max-lg:overflow-x-auto max-lg:px-[18px] max-lg:py-1 max-lg:-my-1 max-lg:[scrollbar-width:none] max-lg:[&::-webkit-scrollbar]:hidden lg:flex-wrap lg:gap-2.5">
              {filters.only && (
                <Button variant="secondary" aria-label={`Remove filter: ${listName(filters)}`} className={CHOSEN} onClick={() => setFilters(NO_FILTERS)}>
                  {listName(filters)}<X className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
              <div role="group" aria-label="Show" className="flex items-center gap-2 lg:flex-wrap lg:gap-2.5">
                {chip('Active', counts?.lifecycle.active, '')}
                {STEPS.filter((s) => s.step !== 'pay' || viewer.canSeeMoney).map(({ step: of, name }) =>
                  chip(name, of === 'book' ? counts?.toBook : of === 'pay' ? counts?.toPay : counts?.followUp, of)
                )}
              </div>
              {!wide && toGuardians}
            </div>
          )}
          {wide && filterButton}
        </div>

        {openById.isError && <LoadError what="This student" onRetry={() => openById.variables && openById.mutate(openById.variables)} />}
        {openGuardianById.isError && <LoadError what="This guardian" onRetry={() => openGuardianById.variables && openGuardianById.mutate(openGuardianById.variables)} />}

        {searching ? (
          search.isError ? (
            <LoadError what="The search" onRetry={() => search.refetch()} />
          ) : (
            <UnifiedSearchResults
              results={search.data?.data ?? []}
              isLoading={search.isPending}
              onSelectStudent={(id) => openById.mutate(id)}
              onSelectGuardian={(id) => openGuardianById.mutate(id)}
            />
          )
        ) : guardians ? (
          <GuardiansList
            onSelect={(picked) => {
              remember();
              setGuardian({ guardian: picked });
            }}
          />
        ) : (
          <>
            {list.isError && !list.isFetchNextPageError && <LoadError what="The students" onRetry={() => list.refetch()} />}
            {listed()}
          </>
        )}
      </div>

      {record && (
        <StudentModal
          student={record.student}
          onClose={() => setRecord(null)}
          onBookLesson={bookLesson}
          prefillFromGuardian={record.prefill}
          onViewGuardian={(id) => openGuardianById.mutate(id)}
          initialTab={record.tab}
          canCloseOut={isManager}
          canSeeMoney={viewer.canSeeMoney}
        />
      )}

      {guardian && <GuardianModal guardian={guardian.guardian} onClose={() => setGuardian(null)} onEnrollAnother={enrollAnother} />}

      {panel?.kind === 'filters' && (
        <FilterPanel
          filters={filters}
          counts={counts}
          onChange={(change) => setFilters({ ...filters, ...change })}
          onClear={() => setFilters({ ...filters, status: 'active', program: 'all', sort: 'next_step' })}
          onClose={close}
          fallbackRef={pageRef}
        />
      )}
      {panel?.kind === 'call' && (
        <CallPanel
          student={findNow(panel.student.id) ?? panel.student}
          view={cardView(findNow(panel.student.id) ?? panel.student, today ?? '', viewer)}
          today={today ?? ''}
          followUp={panel.followUp}
          canWrite={canWrite}
          fallbackRef={pageRef}
          onClose={close}
          onSaved={(said) => {
            setAnnouncement(said);
            const now = findNow(panel.student.id);
            if (!panel.followUp || now?.nextStep !== 'call') close();
          }}
          onOpenStudent={canWrite ? () => openRecord(panel.student) : undefined}
        />
      )}
      {panel?.kind === 'pay' && (
        <FocusTrap label={`Take a payment from ${studentName(panel.student)}`} fallbackRef={pageRef} startRef={amountRef}>
          <div ref={(form) => void (amountRef.current = form?.querySelector('input') ?? null)}>
            <PaymentModal isOpen onClose={close} student={panel.student} />
          </div>
        </FocusTrap>
      )}
      {panel?.kind === 'fees' && <MarkFeesPaidDialog studentId={panel.student.id} studentName={studentName(panel.student)} onClose={close} />}
      {panel?.kind === 'finish' && (
        <FinishDialog
          name={panel.student.fullName}
          enrollmentId={panel.enrollmentId}
          program={panel.program}
          fallbackRef={pageRef}
          onClose={close}
          onDone={() => {
            setAnnouncement(`${panel.student.fullName} marked complete`);
            close();
          }}
        />
      )}
      {panel?.kind === 'book' && (
        <ModalShell maxWidth="max-w-3xl">
          <FocusTrap label={`Book a lesson for ${studentName(panel.student)}`} fallbackRef={pageRef}>
            <SmartBookingForm
              preselectedStudent={panel.student}
              prefilledInstructorId={panel.again?.instructorId}
              prefilledDuration={panel.again?.duration}
              prefilledLessonType={panel.again?.lessonType}
              prefilledTimePreference={panel.again?.timePreference}
              prefilledPickupAddress={panel.again?.pickupAddress}
              onBookingComplete={() => {
                queryClient.invalidateQueries({ queryKey: ['lessons'] });
                queryClient.invalidateQueries({ queryKey: ['students'] });
                close();
              }}
              onCancel={close}
            />
          </FocusTrap>
        </ModalShell>
      )}
      <DeleteStudentDialog
        student={panel?.kind === 'delete' ? panel.student : null}
        onClose={close}
        onOpenStudentRecord={(student) => openRecord(student, 'enrollments')}
        onCloseOut={isManager ? (student) => show({ kind: 'drop', student }) : undefined}
      />
      <DropStudentDialog student={panel?.kind === 'drop' ? panel.student : null} onClose={close} />
    </>
  );
};
