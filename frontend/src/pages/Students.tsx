import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate, type Location } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ListFilter, Plus, Search, X } from 'lucide-react';
import { searchApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { ViewSwitch } from '@/components/calendar/CalendarControls';
import { PageHeader } from '@/components/common';
import { Button } from '@/components/common/Button';
import { Skeleton } from '@/components/common/Skeleton';
import { GuardiansList } from '@/components/guardians/GuardiansList';
import { UnifiedSearchResults } from '@/components/guardians/UnifiedSearchResults';
import { LoadError } from '@/components/home/ListCard';
import { isOffice } from '@/components/layout/nav';
import { StudentRecord } from '@/components/students/page/StudentRecord';
import { FilterPanel } from '@/components/students/overview/FilterPanel';
import { SideKeys, SideRows } from '@/components/students/overview/SideList';
import { StudentCard, StudentRow, type ListActions, type ShownStudent } from '@/components/students/overview/StudentCard';
import { StudentNumbers } from '@/components/students/overview/StudentNumbers';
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
import { useSideStudent, type KeptOpen } from '@/hooks/useSideStudent';
import { useStudentForms } from '@/components/students/overview/useStudentForms';
import { useStudentOverview } from '@/hooks/useStudentOverview';
import { useWhenLessonEnds } from '@/hooks/useWhenLessonEnds';
import { SEARCH_FIELD } from '@/utils/searchField';
import { cardView, READY, studentName, type Viewer } from '@/utils/studentCards';

type View = 'cards' | 'side' | 'list';
/** The view last used in this browser (§101: a choice, nobody's data). */
const VIEW_KEY = 'students_view';
const VIEWS: [View, string][] = [['cards', 'Cards'], ['side', 'Side by side'], ['list', 'List']];
const savedView = (): View => {
  try {
    return VIEWS.find(([view]) => view === window.localStorage.getItem(VIEW_KEY))?.[0] ?? 'cards';
  } catch {
    return 'cards';
  }
};

const GRID = 'grid gap-2 sm:max-lg:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(265px,1fr))] lg:gap-3';
const PILL = '!text-tx-primary !font-semibold whitespace-nowrap shrink-0 !bg-surface/60 hover:!bg-surface2';
const CHOSEN = '!border-primary !bg-accent-soft !text-primary !font-semibold whitespace-nowrap shrink-0';

const Loading = () => (
  <div role="status" aria-label="Loading students" className={GRID}>
    {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} width="100%" height={92} className="!rounded-[22px]" />)}
  </div>
);

const SideLoading: React.FC<{ rows: number }> = ({ rows }) => (
  <div role="status" aria-label="Loading students" className="space-y-2">
    {Array.from({ length: rows }, (_, i) => <Skeleton key={i} width="100%" height={52} className="!rounded-2xl" />)}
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

/** Not there at 0, and never for a viewer. */
const ONLY_WITH_SOMEBODY = ['mark', 'finish'];

/** What is there again on the way back from a student: in memory only. */
interface Kept extends KeptOpen {
  quietOpen: boolean;
  term: string;
  /** Whose page was opened. */
  student: string | null;
}

/** An old link to one student goes to their page (§111), without loading the list first. */
export const StudentsPage: React.FC = () => {
  const { openStudentId } = (useLocation().state ?? {}) as { openStudentId?: string };
  return openStudentId ? <Navigate to={`/students/${encodeURIComponent(openStudentId)}`} replace /> : <StudentList />;
};

/**
 * Students (docs/ARCHITECTURE.md §108): every student of the school with their
 * next step first. The server decides the step, the order and the counts; this
 * page shows them and opens the forms that already exist.
 */
const StudentList: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { today } = useSchoolClock();
  const wide = useMediaQuery('(min-width: 1024px)');
  const roomy = useMediaQuery('(min-width: 1200px)');

  // The server's own rules (§70, §72): the viewer reads, and only the owner and
  // the admins complete, waive, drop and delete.
  const canWrite = isOffice(user?.role);
  const isManager = user?.role === 'owner' || user?.role === 'admin';
  const viewer: Viewer = { canWrite, isManager, canSeeMoney: canWrite };

  const pageRef = useRef<HTMLDivElement>(null);
  const [kept, setKept] = useSamePlace<Kept>(pageRef, { quietOpen: false, term: '', student: null, open: null, openFor: null });
  const { quietOpen, term } = kept;
  const setQuietOpen = (open: boolean) => setKept((now) => ({ ...now, quietOpen: open }));
  const setTerm = (typed: string) => setKept((now) => ({ ...now, term: typed }));

  const [tab, setTab] = useSessionState<string>('students-active-view', 'students');
  const [storedFilters, storeFilters] = useSessionState<string>('students-filters', '');
  const filters = readFilters(storedFilters);
  const setFilters = (next: StudentFilters) => storeFilters(JSON.stringify(next));
  const [chosenView, setChosenView] = useState<View>(savedView);
  // A tablet that is turned doesn't close a form of the student beside the list.
  const [sideBusy, setSideBusy] = useState(false);
  const fitting = chosenView === 'side' && !roomy && !sideBusy ? 'cards' : chosenView;
  const view = wide || sideBusy ? fitting : 'cards';
  const settledTerm = useDebounce(term, 400).trim();
  const searching = settledTerm.length >= 2;

  // What a link here asked for. Read while rendering, so the page never loads
  // everyone first when it was sent to a few of them.
  const [followed, setFollowed] = useState<Location | null>(null);
  if (followed !== location) {
    setFollowed(location);
    const { filter } = (location.state ?? {}) as { filter?: string };
    const asked = filter ? LINKS[filter] : undefined;
    if (asked) {
      setFilters({ ...NO_FILTERS, ...asked });
      setTab('students');
    }
  }
  // Done once: not again after a reload, or on the way back to this page.
  useEffect(() => {
    if ((location.state as { filter?: string } | null)?.filter) navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  }, [location, navigate]);

  const list = useStudentOverview(queryOf(filters), today, tab !== 'guardians');
  const sections = inSections(filters);
  const quiet = useStudentOverview({ ...queryOf(filters), group: 'quiet' }, today, tab !== 'guardians' && sections && view !== 'list' && quietOpen);
  const counts = list.last?.counts;
  useWhenLessonEnds(tab !== 'guardians' ? list.last?.lessonEndsAt : null, () => void queryClient.invalidateQueries({ queryKey: ['students'] }));
  const groups = list.rows ? counts?.groups : undefined;

  /** The student as the lists have them now. */
  const findNow = useCallback(
    (id: string): OverviewStudent | undefined => {
      for (const [, data] of queryClient.getQueriesData<InfiniteData<{ data: OverviewStudent[] }>>({ queryKey: ['students', 'overview'], type: 'active' }))
        for (const page of data?.pages ?? []) for (const row of page.data) if (row.id === id) return row;
      return undefined;
    },
    [queryClient]
  );

  // ---- Opening and closing -------------------------------------------------

  /** To read: their page. Who it was gets the focus on the way back. */
  const openStudent = (id: string) => {
    setKept((now) => ({ ...now, student: id }));
    navigate(`/students/${id}`);
  };
  const forms = useStudentForms({ pageRef, today, viewer, findNow, onOpenStudent: canWrite ? openStudent : undefined });
  const { panel, show, close, openRecord, menuFor, step } = forms;
  const listRef = useRef<HTMLDivElement>(null);
  const guardians = tab === 'guardians';
  const side = view === 'side' && !guardians;
  // The student on the right keeps the focus on their own side.
  useKeepFocus(side ? listRef : pageRef, 'student', forms.anyOpen);

  // Back from a student's page: once, as soon as they are on the page again.
  const back = useRef(kept.student);
  useEffect(() => {
    if (!back.current || forms.anyOpen) return;
    const there = [...(pageRef.current?.querySelectorAll<HTMLElement>('[data-student]') ?? [])].find((el) => el.dataset.student === back.current);
    // Somebody who already went on with something else isn't pulled back.
    if (there || document.activeElement !== document.body) {
      if (document.activeElement === document.body) there?.focus({ preventScroll: true });
      back.current = null;
      setKept((now) => ({ ...now, student: null }));
    }
  });

  // ---- What each student shows -----------------------------------------------

  const program = filters.program === 'all' ? undefined : filters.program;
  const shown = (student: OverviewStudent): ShownStudent => {
    const view = cardView(student, today ?? '', viewer, program);
    return { student, view, menu: menuFor(student, view) };
  };
  const actions: ListActions = { onOpen: canWrite ? (student) => openStudent(student.id) : undefined, onStep: step };
  const cards = (students: OverviewStudent[]) => (
    <ul className={GRID}>{students.map((s) => <StudentCard key={s.id} {...shown(s)} {...actions} />)}</ul>
  );
  const phoneRows = (students: OverviewStudent[]) => (
    <ul className="page-card divide-y divide-edge">{students.map((s) => <StudentRow key={s.id} {...shown(s)} {...actions} />)}</ul>
  );
  const calm = (students: OverviewStudent[]) => (wide ? cards(students) : phoneRows(students));

  // ---- The page -------------------------------------------------------------

  const search = useQuery({ queryKey: ['search', 'people', settledTerm], queryFn: () => searchApi.people(settledTerm), enabled: searching });

  const rows = list.rows;
  const of = (group: OverviewStudent['group']) => (rows ?? []).filter((s) => s.group === group);
  const ready = of('finish');
  const next = of('next');
  const track = of('track');
  // The quiet ones come last and have a section of their own.
  const more = sections && view !== 'list' ? ready.length + next.length + track.length < (groups ? (groups.finish ?? 0) + groups.next + groups.track : 0) : list.hasNextPage;
  const showMore = (query: typeof list, there: boolean | undefined) =>
    query.isFetchNextPageError ? (
      <LoadError inCard={view === 'side'} what="The next ones" onRetry={() => query.fetchNextPage()} />
    ) : (
      there && (
        <div className="flex justify-center">
          <Button variant="secondary" className="!bg-surface !text-tx-primary" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )
    );

  // ---- Side by side (§115) ----------------------------------------------------

  const picked = (students: OverviewStudent[]) => students.map((s) => ({ id: s.id, name: studentName(s) }));
  const unfolded = quietOpen ? quiet.rows ?? [] : [];
  const beside = useSideStudent({
    active: side,
    filters: JSON.stringify(filters),
    loaded: rows && picked([...rows, ...(quiet.rows ?? [])]),
    shown: picked(sections ? [...ready, ...next, ...track, ...unfolded] : rows ?? []),
    kept,
    keep: (open) => setKept((now) => ({ ...now, ...open })),
  });
  const here = (students: OverviewStudent[]) => students.filter((s) => !beside.wasDeleted(s.id));
  const sideShown = here(sections ? [...ready, ...next, ...track, ...unfolded] : rows ?? []);
  const { open } = beside;
  const openName = open && (sideShown.find((s) => s.id === open.id) ? studentName(sideShown.find((s) => s.id === open.id)!) : open.name);
  const stopId = sideShown.some((s) => s.id === open?.id) ? open?.id : sideShown[0]?.id;

  // Deleted: the focus was in a dialog that went with them.
  const toRow = useRef(false);
  useEffect(() => {
    if (!toRow.current) return;
    toRow.current = false;
    const row = listRef.current?.querySelector<HTMLElement>('[data-row][tabindex="0"]');
    (row ?? pageRef.current)?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [open?.id]);
  // Back from the search the list is a new one: with the open student in sight.
  const listing = side && !searching && Boolean(rows);
  const listedBefore = useRef(true);
  useEffect(() => {
    if (listing && !listedBefore.current) listRef.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest' });
    listedBefore.current = listing || !searching;
  }, [listing, searching]);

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

  const sideRows = (students: OverviewStudent[]) => (
    <SideRows
      students={here(students).map((student) => ({ student, view: cardView(student, today ?? '', viewer, program) }))}
      openId={open?.id}
      stopId={stopId}
      onOpen={({ student, view: { name } }) => beside.pick({ id: student.id, name })}
    />
  );
  const sideHeading = (name: string, count: number | undefined, students: OverviewStudent[]) =>
    students.length > 0 && (
      <section aria-label={name}>
        <h2 tabIndex={-1} className="mb-0.5 ml-2.5 w-fit rounded text-lg font-semibold tracking-[-0.01em] text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          {name} <span className="font-normal text-tx-secondary">{count?.toLocaleString('en-US')}</span>
        </h2>
        {sideRows(students)}
      </section>
    );
  const sideList = () => (
    <SideKeys onKeys={(id) => {
      const student = sideShown.find((s) => s.id === id);
      if (student) beside.pick({ id, name: studentName(student) }, 'keys');
    }}>
      {sections ? (
        <>
          {sideHeading(READY, groups?.finish, ready)}
          {sideHeading('Next step', groups?.next, next)}
          {sideHeading('On track', groups?.track, track)}
        </>
      ) : sideHeading(listName(filters), list.last?.pagination.total, rows!)}
      {showMore(list, more)}
      {sections && Boolean(groups?.quiet) && (
        <section aria-label="Quiet">
          <h2>
            <button
              type="button"
              aria-expanded={quietOpen}
              title="No lesson for over 60 days, or paused"
              onClick={() => setQuietOpen(!quietOpen)}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-2xl px-2.5 text-left text-lg font-semibold tracking-[-0.01em] text-tx-primary hover:bg-surface2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
            >
              Quiet <span className="font-normal text-tx-secondary">{groups!.quiet.toLocaleString('en-US')}</span>
              <ChevronDown aria-hidden="true" className={`ml-auto h-5 w-5 shrink-0 text-tx-secondary ${quietOpen ? 'rotate-180' : ''}`} />
            </button>
          </h2>
          {quietOpen && (
            <>
              {quiet.isError && <LoadError inCard what="The quiet students" onRetry={() => quiet.refetch()} />}
              {quiet.rows ? sideRows(quiet.rows) : !quiet.isError && <SideLoading rows={3} />}
              {showMore(quiet, quiet.rows && quiet.hasNextPage)}
            </>
          )}
        </section>
      )}
    </SideKeys>
  );

  const listed = () => {
    if (!rows) return !list.isError && (side ? <SideLoading rows={8} /> : <Loading />);
    if (rows.length === 0)
      return (
        <div className={`${view === 'side' ? '' : 'page-card '}flex flex-col items-center gap-4 px-5 py-12 text-center`}>
          <h2 tabIndex={-1} className="rounded text-base font-semibold text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{nobody}</h2>
          {everyone
            ? canWrite && <Button onClick={() => openRecord(null)}>Add a student</Button>
            : <Button variant="secondary" className="!text-tx-primary" onClick={() => setFilters(NO_FILTERS)}>Show all active students</Button>}
        </div>
      );
    if (side) return sideList();
    // The list is one table, but who is ready to finish stands on top here too.
    if (view === 'list' && sections && ready.length > 0) {
      const others = rows.filter((s) => s.group !== 'finish');
      const total = list.last?.pagination.total;
      return (
        <>
          <Section name={READY} count={groups?.finish}><StudentTable students={ready.map(shown)} {...actions} /></Section>
          {others.length > 0 && (
            <Section name="Other active students" count={total === undefined ? undefined : total - (groups?.finish ?? 0)}><StudentTable students={others.map(shown)} {...actions} /></Section>
          )}
          {showMore(list, more)}
        </>
      );
    }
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
        {ready.length > 0 && <Section name={READY} count={groups?.finish}>{cards(ready)}</Section>}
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

  const addWords = guardians ? 'Add a guardian' : 'Add a student';
  const add = () => {
    if (!guardians) return openRecord(null);
    forms.openGuardian(null);
  };
  const words = chosenWords(filters);
  const isChosen = (stepOf: StudentFilters['step']) => !filters.only && filters.status === 'active' && filters.step === stepOf;
  const pickStep = (stepOf: StudentFilters['step']) => setFilters({ ...filters, status: 'active', only: '', step: stepOf });
  const chip = (name: string, count: number | null | undefined, stepOf: StudentFilters['step']) => (
    <Button key={name} variant="secondary" aria-pressed={isChosen(stepOf)} className={isChosen(stepOf) ? CHOSEN : PILL} onClick={() => pickStep(stepOf)}>
      {name}{count != null && ` ${count.toLocaleString('en-US')}`}
    </Button>
  );
  const countOf = { mark: counts?.toMark, finish: counts?.toFinish, book: counts?.toBook, pay: counts?.toPay, call: counts?.followUp };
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

  const controls = (
    <div className={side ? 'flex flex-wrap items-center gap-x-2 gap-y-2.5' : 'flex flex-wrap items-center gap-2.5 max-lg:gap-2'}>
      <div className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-full border border-edge-strong bg-surface/60 pl-4 pr-1 text-tx-primary focus-within:ring-2 focus-within:ring-primary ${side ? '' : 'lg:max-w-[340px]'}`}>
        <Search className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <input
          {...SEARCH_FIELD}
          aria-label="Search students and guardians"
          placeholder="Student or parent"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          className="-my-px h-[44px] min-w-0 flex-1 border-none bg-transparent text-base text-tx-primary outline-none placeholder:text-tx-secondary focus:ring-0 lg:text-[15px]"
        />
        {term && (
          <Button variant="ghost" aria-label="Clear search" className="!w-11 shrink-0 !px-0" onClick={() => setTerm('')}>
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>
      {(!wide || side) && filterButton}
      {!guardians && !searching && (
        <div className={side ? 'flex basis-full flex-wrap gap-2' : 'flex items-center gap-2 max-lg:-mx-[18px] max-lg:w-[calc(100%+36px)] max-lg:overflow-x-auto max-lg:overscroll-x-contain max-lg:px-[18px] max-lg:py-1 max-lg:-my-1 max-lg:[scrollbar-width:none] max-lg:[&::-webkit-scrollbar]:hidden lg:flex-wrap lg:gap-2.5'}>
          {filters.only && (
            <Button variant="secondary" aria-label={`Remove filter: ${listName(filters)}`} className={CHOSEN} onClick={() => setFilters(NO_FILTERS)}>
              {listName(filters)}<X className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
          <div role="group" aria-label="Show" className={side ? 'flex flex-wrap gap-2' : 'flex items-center gap-2 lg:flex-wrap lg:gap-2.5'}>
            {chip('Active', counts?.lifecycle.active, '')}
            {STEPS.filter((s) => (s.step !== 'pay' || viewer.canSeeMoney) && (!ONLY_WITH_SOMEBODY.includes(s.step) || (canWrite && (Boolean(countOf[s.step]) || isChosen(s.step))))).map(({ step: of, name }) =>
              chip(name, countOf[of], of)
            )}
          </div>
          {!wide && toGuardians}
        </div>
      )}
      {wide && !side && filterButton}
    </div>
  );

  const results = searching ? (
    search.isError ? (
      <LoadError inCard={side} what="The search" onRetry={() => search.refetch()} />
    ) : (
      <UnifiedSearchResults
        results={search.data?.data ?? []}
        isLoading={search.isPending}
        onSelectStudent={(id) => (side ? beside.pick({ id, name: search.data?.data?.find((p) => p.type === 'student' && p.id === id)?.name ?? '' }) : openStudent(id))}
        onSelectGuardian={forms.openGuardianById}
        beside={side ? { openId: open?.id } : undefined}
      />
    )
  ) : guardians ? (
    <GuardiansList
      onSelect={forms.openGuardian}
    />
  ) : (
    <>
      {list.isError && !list.isFetchNextPageError && <LoadError inCard={side} what="The students" onRetry={() => list.refetch()} />}
      {listed()}
    </>
  );

  /** The part under the title: the list, and beside it whoever is open. Each scrolls by itself. */
  const sideBySide = () => (
    <div className="grid min-h-0 flex-1 grid-cols-[366px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-[18px]">
      <div ref={listRef} data-testid="side-list" className="relative z-[1] flex min-h-0 flex-col gap-2.5">
        {controls}
        {forms.problem}
        <div data-keeps-place data-testid="side-scroll" className="page-card scrollbar-thin min-h-0 overflow-y-auto overscroll-contain px-[7px] py-2">{results}</div>
      </div>
      {/* Reaches under the list and to the window's edges, so that no shadow or focus ring is cut off. Another student starts at the top. */}
      <div key={open?.id ?? ''} data-testid="side-student" data-starts-over className="scrollbar-thin -mb-6 -ml-8 -mr-6 -mt-5 overflow-y-auto overscroll-contain pb-6 pl-8 pr-6 pt-5">
        {open ? (
          <StudentRecord
            id={open.id}
            beside={{ name: openName ?? '', load: beside.load, onFullPage: () => openStudent(open.id), onBusy: setSideBusy, onNotFound: () => void list.refetch() }}
            onDeleted={() => {
              toRow.current = true;
              beside.onDeleted(open.id);
            }}
          />
        ) : rows || list.isError ? (
          <p className="page-card px-5 py-12 text-center text-[15px] text-tx-secondary">Choose a student</p>
        ) : (
          <div role="status" aria-label="Loading the student"><Skeleton width="100%" height={230} className="!rounded-[26px]" /></div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div ref={pageRef} tabIndex={-1} className={side ? 'side-by-side flex flex-col gap-[18px] focus:outline-none' : 'space-y-4 focus:outline-none'} aria-busy={list.isFetching || undefined}>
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
                {!guardians && <ViewSwitch view={view} views={roomy ? VIEWS : VIEWS.filter(([v]) => v !== 'side')} onChange={pickView} />}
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
        <p role="status" className="sr-only !mt-0">{forms.announcement}</p>

        {side && <p role="status" data-testid="opened" className="sr-only">{open && beside.load ? `${openName} is open` : ''}</p>}

        {side ? sideBySide() : (
          <>
            {!guardians && canWrite && <StudentNumbers today={today} />}
            {controls}
            {forms.problem}
            {results}
          </>
        )}
      </div>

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
      {forms.dialogs}
    </>
  );
};
