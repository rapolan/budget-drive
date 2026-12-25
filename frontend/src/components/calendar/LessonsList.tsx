import React, { useEffect, useRef } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { lessonsApi } from '@/api';
import { Button } from '@/components/common/Button';
import { LoadError } from '@/components/home/ListCard';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import type { Lesson } from '@/types';
import { stateWord, type HomeLesson, type LessonState } from '@/utils/homeDay';
import { dayTitle, pickupCity, stateOn } from '@/utils/lessonsCalendar';
import { format12Hour, toDateOnlyString } from '@/utils/timeFormat';
import { FilterSelect, LessonsLoading, ROUND } from './CalendarControls';
import { DATE_CHOICES, daysOf, NO_FILTERS, readyToSearch, sameTyped, STATUS_CHOICES, wrongWayRound, type ListFilters, type Typed } from './listFilters';

const PER_PAGE = 50;
const TYPING_PAUSE_MS = 300;

interface LessonsListProps {
  filters: ListFilters;
  onFilters: React.Dispatch<React.SetStateAction<ListFilters>>;
  /** The page's own filter: an id, or "all". */
  instructorId: string;
  onAllInstructors: () => void;
  canWrite: boolean;
  /** A table; below 1024px a list. */
  wide: boolean;
  clock: SchoolClock;
  onOpen: (lesson: Lesson) => void;
  onMark: (item: HomeLesson) => void;
  onBook: () => void;
}

const PILL: Record<LessonState, string> = {
  done: 'bg-surface2 text-tx-secondary',
  mark: 'bg-status-warning-bg text-status-warning-text',
  now: 'bg-accent-soft text-primary',
  upcoming: 'bg-status-info-bg text-status-info-text',
  cancelled: 'bg-status-danger-bg text-status-danger-text',
  no_show: 'bg-status-danger-bg text-status-danger-text',
};
/** Home's words, but by the name of the filter for the two that have one. */
const wordFor = (state: LessonState, canMark: boolean) =>
  state === 'done' ? 'Completed' : state === 'upcoming' ? 'Scheduled' : stateWord(state, canMark);

const Pill: React.FC<{ state: LessonState; canMark: boolean }> = ({ state, canMark }) => (
  <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-semibold leading-5 ${PILL[state]}`}>{wordFor(state, canMark)}</span>
);

const FIELD = 'min-h-[44px] rounded-full border border-edge-strong bg-surface text-tx-primary';
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const COLUMNS = [['When', 'w-[28%]'], ['Student', 'w-[18%]'], ['Instructor', 'w-[18%]'], ['Pickup', 'w-[19%]'], ['Status', 'w-[17%]']];

/**
 * Every lesson of the school, searched by the server, a page at a time
 * (docs/ARCHITECTURE.md §105). What is chosen lives in the page, so it is still
 * there after opening a lesson or another view.
 */
export const LessonsList: React.FC<LessonsListProps> = ({
  filters, onFilters, instructorId, onAllInstructors, canWrite, wide, clock, onOpen, onMark, onBook,
}) => {
  const { typed, settled, dates, status, page } = filters;
  const { today } = clock;
  const listRef = useRef<HTMLDivElement>(null);

  /** Anything but turning a page starts again at the first. */
  const set = (change: Partial<ListFilters>) => onFilters((f) => ({ ...f, page: 1, ...change }));
  const write = (change: Partial<Typed>) => onFilters((f) => ({ ...f, typed: { ...f.typed, ...change } }));

  // The search and the page change together, once the typing stops: one request.
  useEffect(() => {
    const ready = readyToSearch(typed);
    if (!ready || sameTyped(ready, settled)) return;
    const timer = setTimeout(() => onFilters((f) => ({ ...f, settled: ready, page: 1 })), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed, settled, onFilters]);

  const { start, end } = today ? daysOf(filters, today) : { start: '', end: '' };
  const search = {
    q: settled.search || undefined,
    from: start || undefined,
    to: end || undefined,
    status: status === 'any' ? undefined : status,
    instructorId: instructorId === 'all' ? undefined : instructorId,
    page,
    limit: PER_PAGE,
  };
  // `today` is in the key: at the school's midnight a lesson becomes past.
  const { data, isError, isFetching, isPlaceholderData, refetch } = useQuery({
    queryKey: ['lessons', 'search', search, today],
    queryFn: () => lessonsApi.search(search),
    enabled: Boolean(today),
    placeholderData: keepPreviousData,
  });

  // The last lesson of the last page can go, for example by being marked.
  const lastPage = Math.max(1, data?.pagination.totalPages ?? 1);
  const pastTheEnd = Boolean(data && !isPlaceholderData && page > lastPage);
  useEffect(() => {
    if (pastTheEnd) onFilters((f) => ({ ...f, page: lastPage }));
  }, [pastTheEnd, lastPage, onFilters]);

  const toTheTop = () => {
    const list = listRef.current;
    list?.focus({ preventScroll: true });
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
  };
  const turn = (by: -1 | 1) => {
    onFilters((f) => ({ ...f, page: Math.max(1, f.page + by) }));
    toTheTop();
  };
  const clear = () => {
    onFilters(NO_FILTERS);
    onAllInstructors();
    toTheTop();
  };

  const total = data?.pagination.total ?? 0;
  const before = data ? (data.pagination.page - 1) * data.pagination.limit : 0;
  const count = (n: number) => n.toLocaleString('en-US');
  const paged = lastPage > 1;
  const range = data && !pastTheEnd && total > 0 && (
    <p aria-live="polite" className="whitespace-nowrap text-sm text-tx-secondary">
      {paged ? `${count(before + 1)} to ${count(before + data.data.length)} of ${count(total)}` : `${count(total)} ${total === 1 ? 'lesson' : 'lessons'}`}
    </p>
  );
  const pager = data && !pastTheEnd && paged && (
    <div className="flex gap-2.5">
      <Button variant="secondary" className={ROUND} aria-label="Previous page" disabled={page <= 1} onClick={() => turn(-1)}>
        <ChevronLeft className="h-5 w-5" aria-hidden="true" />
      </Button>
      <Button variant="secondary" className={ROUND} aria-label="Next page" disabled={page >= lastPage} onClick={() => turn(1)}>
        <ChevronRight className="h-5 w-5" aria-hidden="true" />
      </Button>
    </div>
  );

  // Split where the server split it, by its own today.
  const items: HomeLesson[] = (data?.data ?? []).map((lesson) => ({
    lesson,
    student: lesson.studentName || 'Unknown Student',
    instructor: lesson.instructorName || 'Unknown Instructor',
    state: stateOn(lesson, clock),
  }));
  const split = Math.max(0, (data?.counts.comingUp ?? 0) - before);
  const groups = [
    { name: 'Today and later', of: data?.counts.comingUp ?? 0, items: items.slice(0, split) },
    { name: 'Past', of: data?.counts.past ?? 0, items: items.slice(split) },
  ].filter((g) => g.items.length > 0);

  const when = (lesson: Lesson) => (
    <>
      {dayTitle(toDateOnlyString(lesson.date), today ?? '')}, <span className="text-tx-secondary">{format12Hour(lesson.startTime)}</span>
    </>
  );
  const canMark = (item: HomeLesson) => canWrite && item.state === 'mark';
  const heading = ({ name, of }: { name: string; of: number }) => (
    <h2 className="text-[13px] font-semibold text-tx-primary">
      {name}
      <span className="ml-2 font-medium text-tx-secondary">{count(of)}</span>
    </h2>
  );

  const table = () => (
    <table aria-label="Lessons" className="w-full table-fixed border-separate border-spacing-0 text-[15px]">
      <thead>
        <tr>
          {COLUMNS.map(([name, width]) => (
            <th key={name} scope="col" className={`${width} border-b border-edge-strong px-4 py-2.5 text-left text-[13px] font-medium text-tx-secondary`}>{name}</th>
          ))}
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody key={group.name} className="[&:last-child>tr:last-child>td]:border-b-0 [&_td]:border-b [&_td]:border-edge [&_td]:px-4 [&_td]:py-1">
          <tr>
            <th scope="rowgroup" colSpan={COLUMNS.length} className="border-b border-edge bg-surface2 px-4 py-2 text-left">{heading(group)}</th>
          </tr>
          {group.items.map((item) => {
            const { lesson, student, instructor, state } = item;
            return (
              <tr key={lesson.id} className="cursor-pointer hover:bg-surface2" onClick={() => onOpen(lesson)}>
                <td className="text-tx-primary">{when(lesson)}</td>
                <td>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(lesson);
                    }}
                    className={`min-h-[44px] max-w-full break-words rounded-lg text-left font-semibold text-tx-primary ${FOCUS}`}
                  >
                    {student}
                  </button>
                </td>
                <td className="break-words text-tx-primary">{instructor}</td>
                <td className="text-tx-secondary">
                  <span className="block truncate" title={lesson.pickupAddress || undefined}>
                    {pickupCity(lesson.pickupAddress) ?? (lesson.pickupAddress || 'Not set')}
                  </span>
                </td>
                <td>
                  {canMark(item) ? (
                    <button
                      type="button"
                      aria-label={`Mark this, ${student}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMark(item);
                      }}
                      className={`inline-flex min-h-[44px] items-center rounded-full hover:brightness-95 ${FOCUS}`}
                    >
                      <Pill state={state} canMark />
                    </button>
                  ) : (
                    <Pill state={state} canMark={canWrite} />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );

  const phoneList = () =>
    groups.map((group) => (
      <section key={group.name} aria-label={group.name}>
        <div className="border-b border-edge bg-surface2 px-4 py-2">{heading(group)}</div>
        <ul className="divide-y divide-edge">
          {group.items.map((item) => {
            const { lesson, student, instructor, state } = item;
            return (
              <li key={lesson.id} className="flex items-center gap-3 px-4 py-1.5">
                <button type="button" onClick={() => onOpen(lesson)} className={`flex min-h-[60px] min-w-0 flex-1 items-center gap-3 rounded-xl text-left ${FOCUS}`}>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-base font-semibold text-tx-primary">{student}</span>{' '}
                    <span className="block text-sm text-tx-primary">{when(lesson)}</span>{' '}
                    <span className="block break-words text-sm text-tx-secondary">{instructor}</span>
                  </span>
                  {!canMark(item) && <Pill state={state} canMark={canWrite} />}
                </button>
                {canMark(item) && (
                  <Button
                    variant="secondary"
                    aria-label={`Mark ${student}`}
                    onClick={() => onMark(item)}
                    className="shrink-0 !border-transparent !bg-status-warning-bg !text-status-warning-text hover:brightness-95"
                  >
                    Mark
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    ));

  const filtered = Boolean(settled.search || start || end || status !== 'any' || instructorId !== 'all');
  const empty = (
    <div className="page-card flex flex-col items-center gap-4 px-5 py-12 text-center">
      <p className="text-base font-semibold text-tx-primary">{filtered ? 'No lessons match' : 'No lessons yet'}</p>
      {filtered ? (
        <Button variant="secondary" className="!text-tx-primary" onClick={clear}>Clear search and filters</Button>
      ) : (
        canWrite && <Button onClick={onBook}>Book a lesson</Button>
      )}
    </div>
  );

  const dateField = (label: string, name: 'from' | 'to') => (
    <label className="flex min-w-0 items-center gap-2 text-sm text-tx-secondary max-lg:flex-1 max-lg:flex-col max-lg:items-stretch max-lg:gap-1">
      {label}
      <input
        type="date"
        value={typed[name]}
        onChange={(e) => write({ [name]: e.target.value })}
        aria-invalid={wrongWayRound(typed) || undefined}
        className={`${FIELD} ${FOCUS} min-w-0 px-4 text-sm max-lg:w-full`}
      />
    </label>
  );

  return (
    <div className="space-y-3 lg:space-y-[18px]">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className={`${FIELD} flex w-full items-center gap-3 pl-4 pr-1 focus-within:ring-2 focus-within:ring-primary lg:w-auto lg:max-w-[360px] lg:flex-[1_1_220px]`}>
          <Search className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          <input
            type="text"
            aria-label="Search lessons"
            placeholder="Student or instructor"
            value={typed.search}
            maxLength={100}
            autoComplete="off"
            onChange={(e) => write({ search: e.target.value })}
            className="-my-px h-[44px] min-w-0 flex-1 border-none bg-transparent text-base text-tx-primary outline-none placeholder:text-tx-secondary focus:ring-0 lg:text-[15px]"
          />
          {typed.search && (
            <Button variant="ghost" aria-label="Clear search" className="!w-11 !px-0" onClick={() => set({ typed: { ...typed, search: '' }, settled: { ...settled, search: '' } })}>
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
        <FilterSelect
          label="Date"
          value={dates}
          options={DATE_CHOICES}
          className="max-lg:max-w-none max-lg:flex-1"
          onChange={(next) => {
            // Custom starts from the days that were shown; any other choice empties
            // its two boxes, so a half-typed date can't hold up the search.
            const days = next === 'custom' ? { from: start, to: end } : { from: '', to: '' };
            set({ dates: next, typed: { ...typed, ...days }, settled: { ...settled, ...days } });
          }}
        />
        <FilterSelect label="Status" value={status} options={STATUS_CHOICES} className="max-lg:max-w-none max-lg:flex-1" onChange={(next) => set({ status: next })} />
        {wide && (
          <div className="ml-auto flex items-center gap-2.5">
            {range}
            {pager}
          </div>
        )}
        {dates === 'custom' && (
          <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex gap-3 max-lg:w-full">
              {dateField('From', 'from')}
              {dateField('To', 'to')}
            </div>
            {wrongWayRound(typed) && (
              <p role="alert" className="text-sm text-status-danger-text">The first day is after the last. The list below has not changed.</p>
            )}
          </div>
        )}
      </div>
      {!wide && range}

      <div
        ref={listRef}
        role="region"
        aria-label="Lessons"
        aria-busy={isFetching || undefined}
        tabIndex={-1}
        className="scroll-mt-4 space-y-3 focus:outline-none"
      >
        {isError && <LoadError what="This list" onRetry={() => refetch()} />}
        {!data || pastTheEnd ? (
          !isError && <LessonsLoading />
        ) : items.length === 0 ? (
          empty
        ) : (
          <div className="page-card overflow-hidden">{wide ? table() : phoneList()}</div>
        )}
      </div>
      {!wide && pager && <div className="flex justify-center">{pager}</div>}
    </div>
  );
};
