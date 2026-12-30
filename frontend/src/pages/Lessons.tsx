import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import { Search } from 'lucide-react';
import { instructorsApi, schedulingApi, studentsApi } from '@/api';
import type { Lesson } from '@/types';
import { DateNav, DayPicker, InstructorFilter, LessonsLoading, ViewSwitch } from '@/components/calendar/CalendarControls';
import { LessonNumbers } from '@/components/calendar/LessonNumbers';
import { LessonsList } from '@/components/calendar/LessonsList';
import { NO_FILTERS, type ListFilters } from '@/components/calendar/listFilters';
import { MonthView } from '@/components/calendar/MonthView';
import { WeekGrid } from '@/components/calendar/WeekGrid';
import { KeyboardShortcutsHelp, PageHeader, ToastContainer } from '@/components/common';
import { Button } from '@/components/common/Button';
import { MoreBelow, useMoreBelow } from '@/components/common/MoreBelow';
import { DayGrid } from '@/components/home/DayGrid';
import { FocusTrap } from '@/components/home/FocusTrap';
import { LessonSummary } from '@/components/home/LessonSummary';
import { CardMessage, LoadError } from '@/components/home/ListCard';
import { MarkLessonDialog, type MarkRequest } from '@/components/home/MarkLessonDialog';
import { TodayList } from '@/components/home/TodayList';
import { isOffice } from '@/components/layout/nav';
import { LessonDetailsPanel } from '@/components/lessons/LessonDetailsPanel';
import { SmartBookingForm, type BookingStart } from '@/components/scheduling/SmartBookingForm';
import { useAuth } from '@/contexts/AuthContext';
import { useCalendarKeys } from '@/hooks/useCalendarKeys';
import { useLessonsRange } from '@/hooks/useLessonsRange';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useOpenTimes } from '@/hooks/useOpenTimes';
import { useSamePlace } from '@/hooks/useSamePlace';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { useSessionState } from '@/hooks/useSessionState';
import { useToast } from '@/hooks/useToast';
import type { HomeLesson } from '@/utils/homeDay';
import {
  canReschedule, covers, datesOf, dayNumber, dayTitle, longDay, monthName, monthSheet, savedView, shortWeekday, stateOn, weekday, weekOf, weekTitle,
  type CalendarView, type DateRange, type OpenTime,
} from '@/utils/lessonsCalendar';
import { addCalendarDays, getMonthBoundaries, toDateOnlyString } from '@/utils/timeFormat';

type Booking = { kind: 'new'; time?: OpenTime } | { kind: 'reschedule' | 'again'; lesson: Lesson };

const ALL = 'all';
const LAPTOP: [CalendarView, string][] = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['list', 'List']];
const PHONE: [CalendarView, string][] = [['day', 'Days'], ['month', 'Month'], ['list', 'List']];
const MARKED = { complete: 'marked completed', noShow: 'marked as a no-show', cancel: 'cancelled' } as const;
interface Kept {
  /** null: today, also after midnight. */
  picked: string | null;
  /** The month a day was opened from: a day of February can be opened from January. */
  monthLeft: string | null;
  filters: ListFilters;
}
const NOTHING_KEPT: Kept = { picked: null, monthLeft: null, filters: NO_FILTERS };

/**
 * Lessons (docs/ARCHITECTURE.md §105): a week, a day or a month of lessons read
 * by the dates shown, and the list. Below 1024px, where the frame has its bar,
 * Week and Day are one list of a day with a button for each day of its week.
 */
export const LessonsPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const clock = useSchoolClock();
  const { today } = clock;
  const wide = useMediaQuery('(min-width: 1024px)');
  const roomBeside = useMediaQuery('(min-width: 1280px)');
  // A viewer is read-only (§70): nothing to press that writes, and no call the
  // server would refuse.
  const canWrite = isOffice(user?.role);
  const { toasts, success, removeToast } = useToast();

  const [saved, setView] = useSessionState<string>('lessons-view-mode', 'week');
  const [savedInstructor, setInstructor] = useSessionState<string>('lessons-calendar-instructor-filter', ALL);
  const chosenView = savedView(saved);
  const view: CalendarView = !wide && chosenView === 'week' ? 'day' : chosenView;
  // What was on screen is there again on the way back from a student (§111).
  const pageRef = useRef<HTMLDivElement>(null);
  const [kept, setKept] = useSamePlace<Kept>(pageRef, NOTHING_KEPT);
  const { picked, monthLeft, filters } = kept;
  const setPicked = (day: string | null) => setKept((now) => ({ ...now, picked: day }));
  const setMonthLeft = (day: string | null) => setKept((now) => ({ ...now, monthLeft: day }));
  const setFilters = useCallback(
    (next: ListFilters | ((now: ListFilters) => ListFilters)) =>
      setKept((now) => ({ ...now, filters: typeof next === 'function' ? next(now.filters) : next })),
    [setKept]
  );
  const date = picked ?? today;

  const [openId, setOpenId] = useState<string | null>(null);
  const [openFromList, setOpenFromList] = useState<Lesson | null>(null);
  const [marking, setMarking] = useState<MarkRequest | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [helping, setHelping] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const closeLesson = () => {
    setOpenId(null);
    setOpenFromList(null);
  };
  const go = (next: { view?: CalendarView; date?: string | null }) => {
    if (next.view) setView(next.view);
    if (next.date !== undefined) setPicked(next.date);
    if (next.view === 'month') {
      // Back to the month that was left, as long as it shows this day.
      if (monthLeft && date && date.slice(0, 7) !== monthLeft.slice(0, 7) && covers(monthSheet(monthLeft), { start: date, end: date })) setPicked(monthLeft);
      setMonthLeft(null);
    }
    closeLesson();
  };
  const openDay = (day: string) => go({ view: 'day', date: day });

  // What a link here asked for. Read while rendering, so the page never loads
  // this week first when it was sent to another one.
  const [followed, setFollowed] = useState<Location | null>(null);
  if (followed !== location) {
    setFollowed(location);
    const { openSmartBooking, scrollToTable, openDay: day } = (location.state ?? {}) as { openSmartBooking?: boolean; scrollToTable?: boolean; openDay?: string };
    if (openSmartBooking && canWrite) setBooking({ kind: 'new' });
    if (scrollToTable) {
      setView('list');
      setFilters({ ...NO_FILTERS, status: 'scheduled' });
    }
    if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) openDay(day);
  }
  // Done once: not again after a reload, or on the way back to this page.
  useEffect(() => {
    const { openSmartBooking: book, scrollToTable: table, openDay: day } = (location.state ?? {}) as Record<string, unknown>;
    if (book || table || day) navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  }, [location, navigate]);

  const instructorsQuery = useQuery({ queryKey: ['instructors'], queryFn: () => instructorsApi.getAll() });
  const instructors = instructorsQuery.data?.data;
  const hoursQuery = useQuery({
    queryKey: ['availability', 'all'],
    queryFn: () => schedulingApi.getAllInstructorsAvailability(),
    enabled: canWrite,
  });

  // A week at a time, or the weeks a month is on; a day comes with its week.
  const range: DateRange | null = !date || view === 'list' ? null : view === 'month' ? monthSheet(date) : weekOf(date);
  const lessonsQuery = useLessonsRange(range, { keepLast: true });
  const got = lessonsQuery.data;

  // Until the dates asked for are here, the last ones stay, under their own
  // name. What is loaded carries its own dates, so the two can't be mixed up.
  const need = range && date && view === 'day' && wide ? { start: date, end: date } : range;
  const [settled, setSettled] = useState<{ view: CalendarView; date: string } | null>(null);
  const here = Boolean(got && need && covers(got, need));
  if (here && date && (settled?.view !== view || settled.date !== date)) setSettled({ view, date });
  const waiting = !here && got && settled?.view === view && lessonsQuery.isPlaceholderData;
  const shown = waiting ? settled.date : date;
  const lessons = here || waiting ? got!.lessons : undefined;

  const names = useMemo(() => new Map(instructors?.map((i) => [i.id, i.fullName])), [instructors]);
  const instructor = savedInstructor !== ALL && instructors && !names.has(savedInstructor) ? ALL : savedInstructor;

  const items: HomeLesson[] = useMemo(
    () =>
      (lessons ?? [])
        .filter((l) => instructor === ALL || l.instructorId === instructor)
        .map((lesson) => ({
          lesson,
          student: lesson.studentName || 'Unknown Student',
          instructor: names.get(lesson.instructorId) || 'Unknown Instructor',
          state: stateOn(lesson, clock),
        })),
    [lessons, instructor, names, clock]
  );

  const active = useMemo(() => (instructors ?? []).filter((i) => i.status === 'active'), [instructors]);
  const hours = useMemo(() => hoursQuery.data ?? [], [hoursQuery.data]);
  const openTimes = useOpenTimes({
    enabled: canWrite && (wide || view === 'month'),
    // Of the month on screen, so its open times stay while the next one loads.
    range: view === 'month' && shown ? monthSheet(shown) : range,
    lessons,
    clock,
    // Another month and back is one request, not two.
    keepFor: view === 'month' ? 60_000 : 0,
  });
  const freeTimes = openTimes.times.filter((t) => instructor === ALL || t.instructorId === instructor);

  /** Of someone who still teaches: find-slots looks at no one else. */
  const hasHours = (day: string) =>
    active.some((i) => (instructor === ALL || i.id === instructor) && hours.some((h) => h.instructorId === i.id && h.dayOfWeek === weekday(day) && h.isActive !== false));

  /**
   * Everyone who works today still has a lesson to teach. Only then does "nothing
   * open" mean that today is full: else its times may just be over (§105).
   */
  const busyToday = () => {
    const teach = active.filter((i) => (instructor === ALL || i.id === instructor) && hours.some((h) => h.instructorId === i.id && h.dayOfWeek === weekday(today!) && h.isActive !== false));
    return teach.every((i) => items.some(({ lesson, state }) => lesson.instructorId === i.id && toDateOnlyString(lesson.date) === today && (state === 'upcoming' || state === 'now')));
  };

  const weekDates = useMemo(() => (shown ? datesOf(weekOf(shown)) : []), [shown]);

  /** Active instructors and whoever else has one of these lessons. */
  const rowsFor = (these: HomeLesson[]) => {
    const rows = new Map(active.map((i) => [i.id, i.fullName]));
    these.forEach((l) => rows.set(l.lesson.instructorId, l.instructor));
    return [...rows]
      .map(([id, name]) => ({ id, name }))
      .filter((row) => instructor === ALL || row.id === instructor)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  };

  const step = (by: -1 | 1) => {
    if (!date) return;
    if (view === 'month') return go({ date: getMonthBoundaries(date, by).start });
    go({ date: addCalendarDays(date, view === 'week' || !wide ? 7 * by : by) });
  };
  const toToday = () => go({ date: null });
  const book = () => setBooking({ kind: 'new' });

  const dated = view !== 'list';
  useCalendarKeys({
    1: () => go({ view: 'day' }),
    2: () => go({ view: 'week' }),
    3: () => go({ view: 'month' }),
    4: () => go({ view: 'list' }),
    ...(dated && { ArrowLeft: () => step(-1), ArrowRight: () => step(1), t: toToday }),
    ...(canWrite && { n: book }),
    '?': () => setHelping(true),
  });

  // Rescheduling and booking again need the student's full record, and by id:
  // a list of students is capped.
  const bookedStudentId = booking && booking.kind !== 'new' ? booking.lesson.studentId : undefined;
  const bookedStudent = useQuery({
    queryKey: ['students', 'by-id', bookedStudentId],
    queryFn: () => studentsApi.getById(bookedStudentId!),
    enabled: Boolean(bookedStudentId),
  });

  const openItem: HomeLesson | undefined =
    view === 'list'
      ? openFromList
        ? { lesson: openFromList, student: openFromList.studentName || 'Unknown Student', instructor: openFromList.instructorName || 'Unknown Instructor', state: stateOn(openFromList, clock) }
        : undefined
      : items.find((l) => l.lesson.id === openId);
  const beside = view === 'day' && roomBeside && canWrite;

  // Beside the calendar the panel is no dialog, so it takes the focus itself
  // and hands it back to the lesson.
  const panelRef = useRef<HTMLElement>(null);
  const moreInPanel = useMoreBelow(panelRef);
  const besideId = beside ? openItem?.lesson.id : undefined;
  useEffect(() => {
    if (besideId) panelRef.current?.focus({ preventScroll: true });
  }, [besideId]);
  const closeAndReturn = (id: string) => {
    closeLesson();
    // Safari doesn't focus a button that is clicked, so the lesson is looked up.
    setTimeout(() => document.querySelector<HTMLElement>(`[data-lesson="${CSS.escape(id)}"]`)?.focus());
  };

  const markFrom = (item: HomeLesson): MarkRequest['lesson'] => ({ ...item.lesson, student: item.student, instructor: item.instructor });
  const openLesson = (item: HomeLesson) => setOpenId(item.lesson.id);

  const title = !shown ? '' : view === 'month' ? monthName(shown) : view === 'day' && wide ? dayTitle(shown, today!) : weekTitle(weekDates[0], weekDates[6], today!);
  const dateNav = dated && (
    <DateNav step={view === 'month' ? 'month' : view === 'week' || !wide ? 'week' : 'day'} shown={title} onStep={step} onToday={toToday} nameFirst={view === 'month' && !wide} />
  );
  const filter = (
    <InstructorFilter
      value={instructor}
      instructors={(instructors ?? []).map((i) => ({ id: i.id, name: i.fullName })).sort((a, b) => a.name.localeCompare(b.name))}
      onChange={(id) => {
        setInstructor(id);
        setFilters((f) => ({ ...f, page: 1 }));
        closeLesson();
      }}
    />
  );
  // Six weeks need the height (§131). Only for whoever the server answers.
  const numbers = view !== 'month' && canWrite && (
    <LessonNumbers
      today={today}
      instructor={instructor === ALL ? undefined : { id: instructor, name: names.get(instructor) ?? '' }}
      enabled={instructor === ALL || Boolean(instructors) || instructorsQuery.isError}
    />
  );
  const pickView = (next: CalendarView) => go({ view: next });
  /** A calendar on a laptop: the page is as high as the window (§131). */
  const fits = wide && dated;

  const failed = (lessonsQuery.isError && !lessons) || (instructorsQuery.isError && !instructors);
  const ready = Boolean(shown && lessons && instructors && !(canWrite && hoursQuery.isLoading));
  const ofDay = items.filter((l) => toDateOnlyString(l.lesson.date) === shown);

  const calendar = failed ? (
    <LoadError
      what="The lessons"
      onRetry={() => {
        if (lessonsQuery.isError) lessonsQuery.refetch();
        if (instructorsQuery.isError) instructorsQuery.refetch();
      }}
    />
  ) : !ready ? (
    <LessonsLoading />
  ) : view === 'month' ? (
    <MonthView
      date={shown!}
      today={today!}
      lessons={items}
      open={openTimes.loaded ? freeTimes : null}
      hasHours={hasHours}
      busyToday={busyToday()}
      canMark={canWrite}
      wide={wide}
      onOpenDay={(day) => {
        setMonthLeft(shown!);
        openDay(day);
      }}
    />
  ) : view === 'week' ? (
    <WeekGrid
      label={`Lessons, ${title}`}
      dates={weekDates}
      today={today!}
      rows={rowsFor(items)}
      lessons={items}
      open={freeTimes}
      canMark={canWrite}
      onOpen={openLesson}
      onOpenDay={openDay}
      onBook={(time) => setBooking({ kind: 'new', time })}
    />
  ) : wide ? (
    <DayGrid
      key={shown}
      lessons={ofDay}
      time={clock.time}
      canMark={canWrite}
      onOpen={openLesson}
      calendar={{
        label: `Lessons on ${longDay(shown!)}`,
        instructors: rowsFor(ofDay),
        isToday: shown === today,
        open: freeTimes.filter((t) => t.date === shown),
        onBook: (time) => setBooking({ kind: 'new', time: { ...time, date: shown! } }),
        selectedId: openItem?.lesson.id ?? null,
      }}
    />
  ) : ofDay.length === 0 ? (
    <CardMessage>No lessons this day</CardMessage>
  ) : (
    <TodayList
      lessons={ofDay}
      canMark={canWrite}
      calendarLabel={`Lessons on ${longDay(shown!)}`}
      onOpen={openLesson}
      onMark={(l) => setMarking({ lesson: markFrom(l) })}
    />
  );

  const details = openItem && canWrite && (
    <LessonDetailsPanel
      key={`${openItem.lesson.id}-${openItem.lesson.status}`}
      lesson={openItem.lesson}
      ended={openItem.state === 'mark'}
      beside={beside}
      onClose={() => (beside ? closeAndReturn(openItem.lesson.id) : closeLesson())}
      canReschedule={canReschedule(openItem.lesson, clock)}
      onReschedule={(lesson) => {
        closeLesson();
        setBooking({ kind: 'reschedule', lesson });
      }}
      onComplete={() => setMarking({ lesson: markFrom(openItem), action: 'complete' })}
      onNoShow={() => setMarking({ lesson: markFrom(openItem), action: 'noShow' })}
      onCancel={() => setMarking({ lesson: markFrom(openItem), action: 'cancel' })}
      onBookAgain={(lesson) => {
        closeLesson();
        setBooking({ kind: 'again', lesson });
      }}
      onCorrect={() => setMarking({ lesson: markFrom(openItem), correction: true })}
      onOpenStudent={() => navigate(`/students/${openItem.lesson.studentId}`)}
    />
  );

  const time = booking?.kind === 'new' ? booking.time : undefined;
  const rowOf = time && instructors?.find((i) => i.id === time.instructorId);
  const start: BookingStart =
    booking?.kind === 'reschedule' ? { existingLesson: booking.lesson }
    // As long and from the same place, as on the student's page. Not who (§130).
    : booking?.kind === 'again' ? { lastLesson: booking.lesson }
    : time && rowOf ? { clicked: { instructor: rowOf, date: time.date, start: time.start, end: time.end } }
    : {};

  return (
    <>
      <div ref={pageRef} tabIndex={-1} className={`space-y-[18px] focus:outline-none ${fits ? 'fit-page' : ''}`} aria-busy={waiting || undefined}>
        {wide ? (
          <PageHeader
            title="Lessons"
            tools={
              <>
                <ViewSwitch view={view} views={LAPTOP} onChange={pickView} />
                {dateNav}
              </>
            }
            actions={
              <>
                {filter}
                {canWrite && <Button onClick={book}>Book a lesson</Button>}
              </>
            }
          />
        ) : (
          <>
            <PageHeader title="Lessons" />
            {numbers}
            <ViewSwitch view={view} views={PHONE} onChange={pickView} />
            {dateNav}
            {view === 'day' && shown && (
              <DayPicker
                dates={weekDates}
                date={shown}
                today={today!}
                name={(d) => ({ weekday: shortWeekday(d), day: dayNumber(d), full: longDay(d) })}
                onPick={(d) => go({ date: d })}
              />
            )}
            <div className="flex items-center justify-between gap-3">
              {filter}
              {view === 'day' && (
                <Button variant="secondary" aria-label="Search lessons" className="!w-11 !px-0 !text-tx-primary" onClick={() => go({ view: 'list' })}>
                  <Search className="h-[18px] w-[18px]" aria-hidden="true" />
                </Button>
              )}
            </div>
          </>
        )}
        {wide && numbers}
        <p role="status" className="sr-only !mt-0">{announcement}</p>

        {view === 'list' ? (
          <LessonsList
            filters={filters}
            onFilters={setFilters}
            instructorId={instructor}
            onAllInstructors={() => setInstructor(ALL)}
            canWrite={canWrite}
            wide={wide}
            clock={clock}
            onOpen={setOpenFromList}
            onMark={(item) => setMarking({ lesson: markFrom(item) })}
            onBook={book}
          />
        ) : (
          <div className={fits ? `grid flex-[1_0_auto] ${beside && openItem ? 'grid-cols-[minmax(0,1fr)_340px] gap-[18px]' : 'grid-cols-[minmax(0,1fr)]'}` : ''}>
            <div className={fits ? 'flex min-w-0 flex-col' : 'min-w-0'}>
              {calendar}
              {openTimes.failed && ready && <p className="px-1 pt-2 text-sm text-tx-secondary">Open times couldn&apos;t be loaded</p>}
            </div>
            {beside && details && (
              // As high as the calendar, never higher: what is longer scrolls in it (§131).
              <div className="relative flex h-0 min-h-full flex-col">
                <section
                  ref={panelRef}
                  tabIndex={-1}
                  aria-label="Lesson details"
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {details}
                </section>
                {moreInPanel && <MoreBelow />}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Outside the spaced column: its margins would push a full-screen backdrop down. */}
      {!beside && details && (
        <FocusTrap label="Lesson details" fallbackRef={pageRef}>
          {details}
        </FocusTrap>
      )}
      {openItem && !canWrite && (
        <LessonSummary item={openItem} day={longDay(toDateOnlyString(openItem.lesson.date))} fallbackRef={pageRef} onClose={closeLesson} />
      )}

      {marking && (
        <MarkLessonDialog
          {...marking}
          clock={clock}
          fallbackRef={pageRef}
          onClose={() => setMarking(null)}
          onMarked={(lesson, action) => {
            setAnnouncement(`${lesson.student}: lesson ${MARKED[action]}`);
            setMarking(null);
            // Beside the calendar the panel stays, with what can be done next.
            if (!beside) closeLesson();
          }}
        />
      )}

      {booking && !(bookedStudentId && bookedStudent.isLoading) && (
        <SmartBookingForm
          fallbackRef={pageRef}
          preselectedStudent={bookedStudent.data?.data}
          {...start}
          onBookingComplete={() => {
            const moved = booking.kind === 'reschedule';
            setBooking(null);
            queryClient.invalidateQueries({ queryKey: ['lessons'] });
            queryClient.invalidateQueries({ queryKey: ['availability'] });
            // A new booking clears the student's no-show alert.
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            if (moved) success('Lesson rescheduled', 'The lesson has been moved to its new time.');
            else success('Lesson booked successfully!', 'The lesson has been added to the schedule.');
          }}
          onCancel={() => setBooking(null)}
        />
      )}

      <KeyboardShortcutsHelp isOpen={helping} onClose={() => setHelping(false)} />
      <ToastContainer toasts={toasts} onClose={removeToast} />
    </>
  );
};
