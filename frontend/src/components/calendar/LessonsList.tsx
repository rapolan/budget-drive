import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CalendarDays, CheckCircle, Clock, Edit, Eye, Keyboard, MapPin, RefreshCw, Search, X, type LucideIcon } from 'lucide-react';
import { lessonsApi } from '@/api';
import { DateRangeFilter, EmptyState, FilterButton, LoadingSpinner } from '@/components/common';
import { AuditColumn } from '@/components/common/AuditColumn';
import { Button } from '@/components/common/Button';
import { LoadError } from '@/components/home/ListCard';
import { StatusMenu } from '@/components/lessons/StatusMenu';
import type { ListFilters, StatusFilter } from './listFilters';
import { useTenant } from '@/contexts/TenantContext';
import { useLessonStatusActions, type MarkAction } from '@/hooks/useLessonStatusActions';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import type { Lesson } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { toMinutes } from '@/utils/homeDay';
import { canReschedule } from '@/utils/lessonsCalendar';
import { addCalendarDays, format12Hour, formatCalendarDate, toDateOnlyString } from '@/utils/timeFormat';

const PER_PAGE = 50;

interface LessonsListProps {
  filters: ListFilters;
  onFilters: (filters: ListFilters) => void;
  /** An id, or "all". */
  instructorId: string;
  instructorName: (lesson: Lesson) => string;
  canWrite: boolean;
  clock: SchoolClock;
  onOpen: (lesson: Lesson) => void;
  onReschedule: (lesson: Lesson) => void;
  onBookAgain: (lesson: Lesson) => void;
  onBook: () => void;
  onShortcuts: () => void;
  notify: { success: (message: string) => void; error: (message: string) => void };
}

const STATUS_LOOK: Record<Lesson['status'], { look: string; Icon: LucideIcon }> = {
  scheduled: { look: 'bg-status-info-bg text-status-info-text', Icon: Clock },
  completed: { look: 'bg-status-success-bg text-status-success-text', Icon: CheckCircle },
  cancelled: { look: 'bg-status-danger-bg text-status-danger-text', Icon: X },
  no_show: { look: 'bg-status-warning-bg text-status-warning-text', Icon: AlertCircle },
};

const ASK: Record<MarkAction, { question: string; done: string }> = {
  complete: { question: 'Mark this lesson as completed?', done: 'Lesson marked as completed' },
  noShow: { question: 'Mark this lesson as no-show? The student did not arrive for their scheduled lesson.', done: 'Lesson marked as no-show' },
  cancel: { question: 'Are you sure you want to cancel this lesson?', done: 'Lesson cancelled successfully' },
};

const HEADINGS = ['Date & Time', 'Student', 'Instructor', 'Pickup Location', 'Type', 'Status', 'History'];
const onlyWide = (heading: string) => (heading === 'History' ? 'hidden lg:table-cell' : '');

const RowButton: React.FC<{ label: string; Icon: LucideIcon; tone?: string; onClick: () => void }> = ({ label, Icon, tone = '!text-primary', onClick }) => (
  <Button
    variant="ghost"
    aria-label={label}
    title={label}
    className={`!w-11 !px-0 ${tone}`}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
  >
    <Icon className="h-4 w-4" aria-hidden="true" />
  </Button>
);

/**
 * The table of lessons, one page of the newest at a time, as the page has
 * always had it. Search and filters look only at the page that is loaded, and
 * it says so (docs/ARCHITECTURE.md §105).
 */
export const LessonsList: React.FC<LessonsListProps> = ({
  filters, onFilters, instructorId, instructorName, canWrite, clock, onOpen, onReschedule, onBookAgain, onBook, onShortcuts, notify,
}) => {
  const { tenantNow } = useTenant();
  const { markLesson } = useLessonStatusActions();
  const { search, status, range, page } = filters;
  const set = (change: Partial<ListFilters>) => onFilters({ ...filters, ...change });
  const { today, time } = clock;

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['lessons', 'list', page],
    queryFn: () => lessonsApi.getAll(page, PER_PAGE),
  });
  const loaded = useMemo(() => data?.data ?? [], [data]);
  const pagination = data?.pagination;

  const count = (filter: StatusFilter) =>
    loaded.filter((l) => filter === 'all' || (filter === 'today' ? toDateOnlyString(l.date) === today : l.status === filter)).length;

  const studentName = (lesson: Lesson) => lesson.studentName || 'Unknown Student';
  const words = search.trim().toLowerCase();
  const shown = loaded.filter((lesson) => {
    const date = toDateOnlyString(lesson.date);
    if (range.start && date < range.start) return false;
    if (range.end && date > range.end) return false;
    if (status === 'today' ? date !== today : status !== 'all' && lesson.status !== status) return false;
    if (instructorId !== 'all' && lesson.instructorId !== instructorId) return false;
    return [studentName(lesson), instructorName(lesson), lesson.lessonType, lesson.status].some((text) => text.toLowerCase().includes(words));
  });

  const byDate = (a: Lesson, b: Lesson) =>
    toDateOnlyString(a.date).localeCompare(toDateOnlyString(b.date)) || a.startTime.localeCompare(b.startTime);
  const tomorrow = today && addCalendarDays(today, 1);
  const nextWeek = today && addCalendarDays(today, 7);
  const groupOf = (lesson: Lesson) => {
    const date = toDateOnlyString(lesson.date);
    if (date === today) return 'Today';
    if (date === tomorrow) return 'Tomorrow';
    if (date < (today ?? '')) return 'Past';
    return date <= (nextWeek ?? '') ? 'This Week' : 'Later';
  };
  const groups = ['Today', 'Tomorrow', 'This Week', 'Later', 'Past']
    .map((name) => {
      const lessons = shown.filter((l) => groupOf(l) === name).sort(byDate);
      // Past: most recent first.
      return { name, lessons: name === 'Past' ? lessons.reverse() : lessons };
    })
    .filter((g) => g.lessons.length > 0);

  /** Starts within 24 hours. */
  const isSoon = (lesson: Lesson) => {
    if (lesson.status !== 'scheduled') return false;
    const date = toDateOnlyString(lesson.date);
    const ahead = toMinutes(lesson.startTime) - toMinutes(time) + (date === tomorrow ? 24 * 60 : 0);
    return (date === today || date === tomorrow) && ahead > 0 && ahead <= 24 * 60;
  };

  // `correction` re-marks a closed lesson; the server refuses that without it.
  const mark = async (action: MarkAction, lesson: Lesson, correction = false) => {
    if (!window.confirm(ASK[action].question)) return;
    try {
      await markLesson(action, lesson.id, correction);
      notify.success(ASK[action].done);
      if (action !== 'cancel' && status === 'all') set({ status: 'scheduled' });
    } catch (err) {
      notify.error(apiErrorMessage(err, "That didn't save. Check your connection and try again."));
    }
  };

  const badge = (lesson: Lesson) => {
    const { look, Icon } = STATUS_LOOK[lesson.status];
    return (
      <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${look}`}>
        <Icon className="mr-1 h-3 w-3" aria-hidden="true" />
        {lesson.status.replace(/_/g, ' ')}
      </span>
    );
  };

  const row = (lesson: Lesson) => {
    const soon = isSoon(lesson);
    const scheduled = lesson.status === 'scheduled';
    return (
      <tr key={lesson.id} className="group cursor-pointer hover:bg-surface2" onClick={() => onOpen(lesson)}>
        <td className="whitespace-nowrap py-3 pl-5 pr-4 align-top">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-tx-primary">{formatCalendarDate(toDateOnlyString(lesson.date))}</span>
            {soon && <span className="rounded-full bg-status-warning-bg px-2 py-0.5 text-xs font-medium text-status-warning-text">Soon</span>}
          </div>
          <div className="text-sm text-tx-secondary">
            {format12Hour(lesson.startTime)} - {format12Hour(lesson.endTime)}
          </div>
          {/* Shown with the row under the pointer or the focus; always there on
              touch. The space is always kept, so rows don't move. */}
          <div className="-ml-3 flex min-h-[44px] items-center opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100">
            {canWrite && scheduled && (
              <>
                <RowButton label="Edit lesson" Icon={Edit} onClick={() => onOpen(lesson)} />
                {canReschedule(lesson, clock) && <RowButton label="Reschedule lesson" Icon={RefreshCw} onClick={() => onReschedule(lesson)} />}
                <RowButton label="Mark lesson as completed" Icon={CheckCircle} tone="!text-status-success-text" onClick={() => mark('complete', lesson)} />
                <RowButton label="Mark lesson as no-show" Icon={AlertCircle} tone="!text-status-warning-text" onClick={() => mark('noShow', lesson)} />
                <RowButton label="Cancel lesson" Icon={X} tone="!text-status-danger-text" onClick={() => mark('cancel', lesson)} />
              </>
            )}
            {canWrite && lesson.status === 'cancelled' && <RowButton label="Book again" Icon={RefreshCw} onClick={() => onBookAgain(lesson)} />}
            {(!canWrite || lesson.status === 'completed' || lesson.status === 'no_show') && (
              <RowButton label="View lesson" Icon={Eye} onClick={() => onOpen(lesson)} />
            )}
          </div>
        </td>
        <td className="whitespace-nowrap px-4 py-3 align-top text-sm font-semibold text-tx-primary">{studentName(lesson)}</td>
        <td className="whitespace-nowrap px-4 py-3 align-top text-sm text-tx-primary">{instructorName(lesson)}</td>
        <td className="px-4 py-3 align-top text-sm text-tx-secondary">
          {lesson.pickupAddress ? (
            <span className="flex max-w-xs items-start gap-2">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate" title={lesson.pickupAddress}>{lesson.pickupAddress}</span>
            </span>
          ) : (
            'Not specified'
          )}
        </td>
        <td className="whitespace-nowrap px-4 py-3 align-top text-sm capitalize text-tx-secondary">{lesson.lessonType.replace(/_/g, ' ')}</td>
        <td className="whitespace-nowrap px-4 py-1 align-top [&_button]:min-h-[44px] [&_button]:min-w-[44px]">
          {canWrite ? (
            <StatusMenu
              trigger={badge(lesson)}
              onComplete={() => mark('complete', lesson, !scheduled)}
              onNoShow={() => mark('noShow', lesson, !scheduled)}
              onCancel={() => mark('cancel', lesson, !scheduled)}
            />
          ) : (
            badge(lesson)
          )}
        </td>
        <td className="hidden whitespace-nowrap py-3 pl-4 pr-5 align-top lg:table-cell">
          <AuditColumn createdByName={lesson.createdByName} updatedByName={lesson.updatedByName} createdAt={lesson.createdAt} updatedAt={lesson.updatedAt} />
        </td>
      </tr>
    );
  };

  const filterButton = (value: StatusFilter, label: string, variant: 'default' | 'info' | 'success' | 'danger' | 'warning') => (
    <FilterButton label={label} isActive={status === value} onClick={() => set({ status: value })} count={count(value)} variant={variant} />
  );

  return (
    <div className="space-y-3">
      <label className="page-card flex min-h-[48px] items-center gap-3 px-4 focus-within:ring-2 focus-within:ring-primary">
        <Search className="h-5 w-5 shrink-0 text-tx-secondary" aria-hidden="true" />
        <input
          type="text"
          aria-label="Search lessons"
          placeholder="Search by student, instructor, type, or status..."
          value={search}
          onChange={(e) => set({ search: e.target.value })}
          autoComplete="off"
          className="h-[46px] min-w-0 flex-1 border-none bg-transparent text-base text-tx-primary outline-none placeholder:text-tx-secondary sm:text-sm"
        />
        {search && (
          <Button variant="ghost" aria-label="Clear search" className="-mr-3 !w-11 !px-0" onClick={() => set({ search: '' })}>
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </label>

      {/* Shared with Payments, where these are smaller. */}
      <div className="[&_button]:min-h-[44px] [&_button]:min-w-[44px] [&_input]:min-h-[44px]">
        <DateRangeFilter
          value={range}
          onChange={(value) => set({ range: value })}
          tenantToday={tenantNow?.today ?? ''}
          tenantWeekStart={tenantNow?.weekStart ?? ''}
          tenantWeekEnd={tenantNow?.weekEnd ?? ''}
          tenantMonthStart={tenantNow?.monthBoundaries.start ?? ''}
          tenantMonthEnd={tenantNow?.monthBoundaries.end ?? ''}
        />
      </div>

      <div className="page-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <span className="text-sm font-medium text-tx-secondary">Status:</span>
        <div className="flex flex-1 flex-wrap gap-2 [&_button]:min-h-[44px]">
          {filterButton('all', 'All', 'default')}
          {filterButton('today', 'Today', 'info')}
          {filterButton('scheduled', 'Scheduled', 'info')}
          {filterButton('completed', 'Completed', 'success')}
          {filterButton('cancelled', 'Cancelled', 'danger')}
          {filterButton('no_show', 'No Show', 'warning')}
        </div>
        <Button variant="ghost" className="max-lg:hidden" onClick={onShortcuts}>
          <Keyboard className="h-4 w-4" aria-hidden="true" />
          Keyboard shortcuts
        </Button>
      </div>

      {data && (
        <p className="px-1 text-sm text-tx-secondary">
          Searching the {loaded.length} {loaded.length === 1 ? 'lesson' : 'lessons'} on this page
        </p>
      )}

      {isError && !data ? (
        <LoadError what="This list" onRetry={() => refetch()} />
      ) : (
        <div className="page-card">
          <div className="overflow-x-auto">
            <table aria-label="Lessons" className="min-w-full border-separate border-spacing-0">
              <thead>
                <tr>
                  {HEADINGS.map((heading) => (
                    <th key={heading} scope="col" className={`border-b border-edge px-4 py-3 text-left text-[13px] font-medium text-tx-secondary first:pl-5 last:pr-5 ${onlyWide(heading)}`}>
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>td]:border-b-0 [&_td]:border-b [&_td]:border-edge">
                {isLoading ? (
                  <tr><td colSpan={HEADINGS.length} className="py-12"><LoadingSpinner /></td></tr>
                ) : shown.length === 0 ? (
                  <tr>
                    <td colSpan={HEADINGS.length} className="py-2">
                      <EmptyState
                        icon={<CalendarDays className="h-10 w-10" />}
                        title="No lessons found"
                        description={
                          words ? `No lessons match your search for "${search.trim()}"`
                          : status !== 'all' ? 'No lessons match the selected filter. Try changing the filter or schedule a new lesson.'
                          : 'Get started by scheduling your first lesson'
                        }
                        action={canWrite ? <Button variant="secondary" onClick={onBook}>Schedule Lesson</Button> : undefined}
                      />
                    </td>
                  </tr>
                ) : (
                  groups.map(({ name, lessons }) => (
                    <React.Fragment key={name}>
                      <tr className="bg-surface2">
                        <td colSpan={HEADINGS.length} className="px-5 py-2">
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-semibold text-tx-primary">{name}</h3>
                            <span className="text-sm text-tx-secondary">{lessons.length}</span>
                          </div>
                        </td>
                      </tr>
                      {lessons.map(row)}
                    </React.Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="page-card flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm text-tx-secondary">
          <span>
            {shown.length} of {pagination.total} lessons{status !== 'all' && ' (filtered)'}
          </span>
          <div className="flex items-center gap-2">
            <span className="mr-1">Page {pagination.page} of {pagination.totalPages}</span>
            <Button variant="secondary" disabled={page === 1} onClick={() => set({ page: page - 1 })}>Previous</Button>
            <Button variant="secondary" disabled={page === pagination.totalPages} onClick={() => set({ page: page + 1 })}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
};
