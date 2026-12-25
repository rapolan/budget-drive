import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { dashboardApi, instructorsApi, lessonsApi, studentsApi } from '@/api';
import type { Lesson, Student } from '@/types';
import { Button } from '@/components/common/Button';
import { ModalShell } from '@/components/common/ModalShell';
import { PageHeader } from '@/components/common/PageHeader';
import { HomeSkeleton, Skeleton } from '@/components/common/Skeleton';
import { GettingStartedChecklist } from '@/components/dashboard/GettingStartedChecklist';
import { NextLessons } from '@/components/home/ComingUp';
import { DayCard } from '@/components/home/DayCard';
import { DayGrid } from '@/components/home/DayGrid';
import { FocusTrap } from '@/components/home/FocusTrap';
import { LessonSummary } from '@/components/home/LessonSummary';
import { CardMessage, HeadingButton, HomeSection, LoadError } from '@/components/home/ListCard';
import { MarkLessonDialog, type MarkRequest } from '@/components/home/MarkLessonDialog';
import { NeedsYou } from '@/components/home/NeedsYou';
import { StudentSearch } from '@/components/home/StudentSearch';
import { TodayList } from '@/components/home/TodayList';
import { ToMark } from '@/components/home/ToMark';
import { isOffice } from '@/components/layout/nav';
import { LessonDetailsPanel } from '@/components/lessons/LessonDetailsPanel';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { SmartBookingForm } from '@/components/scheduling/SmartBookingForm';
import { StudentModal } from '@/components/students/StudentModal';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { countOn, useHomeDays } from '@/hooks/useHomeDays';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useNeedsYou } from '@/hooks/useNeedsYou';
import { useOpenTimes } from '@/hooks/useOpenTimes';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { layoutDay, toMinutes, type DayLayout, type HomeLesson } from '@/utils/homeDay';
import { canReschedule, longDay, stateOn, weekOf, type OpenTime } from '@/utils/lessonsCalendar';
import { addCalendarDays, formatShortDate, parseLocalDate, toDateOnlyString } from '@/utils/timeFormat';

type Booking = { kind: 'new'; student?: Student; time?: OpenTime } | { kind: 'reschedule' | 'again'; lesson: Lesson };

const plural = (n: number) => `${n} ${n === 1 ? 'lesson' : 'lessons'}`;

const MARKED = { complete: 'marked completed', noShow: 'marked as a no-show', cancel: 'cancelled' } as const;

type DayHours = Pick<DayLayout, 'fromHour' | 'toHour'>;

/** To mark on a phone, a laptop and a big monitor; the Review Queue has them all. */
const MARK_ROWS = { phone: 5, laptop: 3, monitor: 6 };
const NEEDS_YOU_ROWS = 3;

/**
 * Home (docs/ARCHITECTURE.md §104): today, what is left to mark, and what needs
 * someone. No money totals. Below 1024px, where the frame has its bar, the day
 * is a list. From there up it is a grid under a week to pick a day from, and
 * from 1600px the next day with lessons stands under it.
 */
export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { settings } = useTenant();
  const clock = useSchoolClock();
  const { today, time } = clock;
  const wide = useMediaQuery('(min-width: 1024px)');
  const monitor = useMediaQuery('(min-width: 1600px)');
  // Everyone else here (the viewer) is read-only (§70): no write buttons, and
  // no call the server would refuse.
  const canWrite = isOffice(user?.role);
  const canApprove = user?.role === 'owner' || user?.role === 'admin' || (user?.role === 'staff' && settings?.staffCanIssueCertificates === true);

  const [addingStudent, setAddingStudent] = useState(false);
  const [takingPayment, setTakingPayment] = useState(false);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [openLesson, setOpenLesson] = useState<Lesson | null>(null);
  const [marking, setMarking] = useState<MarkRequest | null>(null);
  // Saved, but maybe still in the list until it has been read again.
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState('');
  const pageRef = useRef<HTMLDivElement>(null);
  const needsYouRef = useRef<HTMLElement>(null);

  const days = useHomeDays(today, { calendar: wide, ahead: monitor });
  const { todayQuery, shownQuery, nextQuery, shown, waiting, shownLessons, next, nextLessons } = days;
  const [follow, setFollow] = useState(0);
  const pickAndFollow = (date: string | null) => {
    days.pick(date);
    setFollow((n) => n + 1);
  };

  // Every lesson there is, up to 1,000: only for what needs someone, and what
  // comes after today. The days are read by date.
  const lessonsQuery = useQuery({ queryKey: ['lessons'], queryFn: () => lessonsApi.getAll(1, 1000) });
  const instructorsQuery = useQuery({ queryKey: ['instructors'], queryFn: () => instructorsApi.getAll() });
  // Only for a name a lesson came without; useNeedsYou reads the same list.
  const studentsQuery = useQuery({ queryKey: ['students'], queryFn: () => studentsApi.getAll(1, 1000) });
  const queueQuery = useQuery({ queryKey: ['dashboard', 'review-queue'], queryFn: () => dashboardApi.getReviewQueue() });

  const lessons = lessonsQuery.data?.data;
  const instructors = instructorsQuery.data?.data;
  const students = studentsQuery.data?.data;
  const needsYou = useNeedsYou(today, lessonsQuery);

  const studentName = useMemo(() => {
    const names = new Map(students?.map((s) => [s.id, s.fullName]));
    return (lesson: Lesson) => lesson.studentName || names.get(lesson.studentId) || 'Unknown Student';
  }, [students]);

  const itemsOn = useMemo(() => {
    const names = new Map(instructors?.map((i) => [i.id, i.fullName]));
    return (from: Lesson[] | undefined, date: string | null): HomeLesson[] =>
      (from ?? [])
        .filter((l) => toDateOnlyString(l.date) === date)
        .map((lesson) => ({
          lesson,
          student: studentName(lesson),
          instructor: names.get(lesson.instructorId) || 'Unknown Instructor',
          state: stateOn(lesson, clock),
        }));
  }, [instructors, studentName, clock]);
  const todays = useMemo(() => itemsOn(todayQuery.data?.lessons, today), [itemsOn, todayQuery.data, today]);
  /** They have a row in the grid also without a lesson. */
  const active = useMemo(() => (instructors ?? []).filter((i) => i.status === 'active').map((i) => ({ id: i.id, name: i.fullName })), [instructors]);

  const openTimes = useOpenTimes({ enabled: canWrite && wide, range: shown ? weekOf(shown) : null, lessons: shownLessons, clock });
  // Never the same day twice.
  const nextShown = next !== null && next !== shown && next !== days.date;
  const nextOpenTimes = useOpenTimes({ enabled: canWrite && next !== null, range: next ? weekOf(next) : null, lessons: nextLessons, clock });

  const queue = queueQuery.data?.data;
  const toMark = useMemo(
    () => (queue?.days ?? []).flatMap((day) => day.lessons).filter((l) => !marked.has(l.id)),
    [queue, marked]
  );

  // A lesson that ends while Home is open belongs in "To mark" at once: the
  // server decides, so ask it again.
  const ended = todays.filter((l) => l.state === 'mark').map((l) => l.lesson.id).sort().join();
  const endedBefore = useRef<string | null>(null);
  const loaded = Boolean(todayQuery.data);
  useEffect(() => {
    if (!loaded) return;
    if (endedBefore.current !== null && endedBefore.current !== ended && ended) {
      queryClient.invalidateQueries({ queryKey: ['dashboard', 'review-queue'] });
    }
    endedBefore.current = ended;
  }, [loaded, ended, queryClient]);

  // Rescheduling and booking again need the student's full record.
  const bookedStudentId = booking && booking.kind !== 'new' ? booking.lesson.studentId : undefined;
  const bookedStudent = useQuery({
    queryKey: ['students', 'by-id', bookedStudentId],
    queryFn: () => studentsApi.getById(bookedStudentId!),
    enabled: Boolean(bookedStudentId),
  });

  // Once the page is there it stays: a new week that loads must not take an
  // open form with it.
  const [drawn, setDrawn] = useState(false);
  if (!drawn && today && !todayQuery.isLoading && !instructorsQuery.isLoading) setDrawn(true);
  if (!today || !shown || !drawn) return <HomeSkeleton />;

  // Cancelled and no-show lessons did not take place and are not still to come.
  const counted = todays.filter((l) => l.state !== 'cancelled' && l.state !== 'no_show').length;
  const done = todays.filter((l) => l.state === 'done').length;
  const nextDay = (lessons ?? [])
    .filter((l) => l.status === 'scheduled')
    .map((l) => toDateOnlyString(l.date))
    .filter((date) => date > today)
    .sort()[0];
  const dayPart = !loaded ? '' : counted === 0 ? 'No lessons' : plural(counted);
  const longDate = parseLocalDate(today).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  const subtitle = wide
    ? [dayPart, counted > 0 && `${done} done`, queue && toMark.length > 0 && `${toMark.length} to mark`].filter(Boolean).join(', ')
    : longDate;

  // As it is now, or as it was when it was opened: a new day at midnight does
  // not close what somebody is writing in.
  const openNow = openLesson && ([shownLessons, todayQuery.data?.lessons, nextLessons].flatMap((l) => l ?? []).find((l) => l.id === openLesson.id) ?? openLesson);
  const openItem = openNow ? itemsOn([openNow], toDateOnlyString(openNow.date))[0] : undefined;
  const closeLesson = () => setOpenLesson(null);
  const openDetails = (item: HomeLesson) => setOpenLesson(item.lesson);
  const markFrom = (item: HomeLesson): MarkRequest['lesson'] => ({ ...item.lesson, student: item.student, instructor: item.instructor });

  const book = () => setBooking({ kind: 'new' });
  const endBooking = () => setBooking(null);
  const bookedTime = booking?.kind === 'new' ? booking.time : undefined;

  const actions = canWrite && (
    <>
      <Button variant="secondary" onClick={() => setAddingStudent(true)} className="max-lg:order-2 max-lg:flex-1">
        Add a student
      </Button>
      <Button variant="secondary" onClick={() => setTakingPayment(true)} className="max-lg:order-1 max-lg:flex-1">
        Take a payment
      </Button>
    </>
  );

  /** Of a day that has nothing at all to draw. */
  const emptyDay = (date: string, inCard = false) => (
    <div className={`${inCard ? '' : 'page-card '}flex flex-wrap items-center justify-between gap-4 px-[18px] py-6`}>
      <div>
        <p className="font-semibold text-tx-primary">{date === today ? 'No lessons today' : 'No lessons on this day'}</p>
        {date === today && lessons && (
          <p className="mt-0.5 text-sm text-tx-secondary">
            {nextDay
              ? `Next: ${formatShortDate(nextDay)}, ${plural(lessons.filter((l) => l.status === 'scheduled' && toDateOnlyString(l.date) === nextDay).length)}`
              : 'Nothing is booked after today either'}
          </p>
        )}
      </div>
      {canWrite && (
        <Button variant="secondary" onClick={book}>
          Book a lesson
        </Button>
      )}
    </div>
  );

  const loadingDay = (
    <div role="status" aria-label="Loading lessons" className="space-y-4 p-5">
      {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} width="100%" height={43} />)}
    </div>
  );
  const todayFailed = todayQuery.isError && !todayQuery.data;
  const noOpenTimes = <p className="px-4 pb-3 text-sm text-tx-secondary">Open times couldn&apos;t be loaded</p>;

  const list = todayFailed ? (
    <LoadError what="Today's lessons" onRetry={() => todayQuery.refetch()} />
  ) : !loaded ? (
    <div className="page-card">{loadingDay}</div>
  ) : todays.length === 0 ? (
    emptyDay(today)
  ) : (
    <TodayList
      lessons={todays}
      canMark={canWrite}
      onOpen={openDetails}
      onMark={(l) => setMarking({ lesson: markFrom(l) })}
    />
  );

  /** One day as a grid, with the times that can be booked on it. */
  const grid = (date: string, items: HomeLesson[], open: OpenTime[], size: 'laptop' | 'monitor' | 'tomorrow', hours?: DayHours) => (
    <DayGrid
      key={date}
      home={size}
      lessons={items}
      time={time}
      canMark={canWrite}
      onOpen={openDetails}
      calendar={{
        label: date === today ? "Today's lessons" : `Lessons on ${longDay(date)}`,
        instructors: active,
        isToday: date === today,
        open: open.filter((t) => t.date === date),
        hours,
        onBook: (at) => setBooking({ kind: 'new', time: { ...at, date } }),
      }}
    />
  );

  const shownItems = itemsOn(shownLessons, shown);
  const shownHours = layoutDay(shownItems, { open: openTimes.times.filter((t) => t.date === shown) });
  const calendarFailed = (shownQuery.isError && !shownLessons) || (instructorsQuery.isError && !instructors);
  const hasGrid = shownLessons && !calendarFailed && (active.length > 0 || shownItems.length > 0);
  const calendar = calendarFailed ? (
    <LoadError
      inCard
      what="The lessons"
      onRetry={() => {
        if (shownQuery.isError) shownQuery.refetch();
        if (instructorsQuery.isError) instructorsQuery.refetch();
      }}
    />
  ) : !shownLessons ? (
    loadingDay
  ) : !hasGrid ? (
    emptyDay(shown, true)
  ) : (
    <>
      {grid(shown, shownItems, openTimes.times, monitor ? 'monitor' : 'laptop')}
      {openTimes.failed && noOpenTimes}
    </>
  );

  // By its name when it isn't tomorrow; a week from today the name is today's.
  const [nextWeekday, nextDate] = next ? longDay(next).split(', ') : ['', ''];
  const inAWeek = next === addCalendarDays(today, 7);
  const nextName = next === addCalendarDays(today, 1) ? 'Tomorrow' : inAWeek ? `${nextWeekday}, ${nextDate}` : nextWeekday;
  const nextSection = nextShown ? (
    <HomeSection
      title={`${nextName}, ${plural(countOn(nextLessons ?? [], next))}`}
      aside={<HeadingButton onClick={() => pickAndFollow(next)}>Open {inAWeek ? nextDate : nextWeekday}</HeadingButton>}
    >
      <div className="page-card">
        {grid(next, itemsOn(nextLessons, next), nextOpenTimes.times, 'tomorrow', shownHours)}
        {nextOpenTimes.failed && !openTimes.failed && noOpenTimes}
      </div>
    </HomeSection>
  ) : monitor && nextQuery.isError && !nextQuery.data ? (
    <HomeSection title="Tomorrow">
      <LoadError what="The next lessons" onRetry={() => nextQuery.refetch()} />
    </HomeSection>
  ) : null;

  const markRows = MARK_ROWS[monitor ? 'monitor' : wide ? 'laptop' : 'phone'];
  const seeAll = () => navigate('/review-queue');
  const showToMark = wide || toMark.length > 0 || queueQuery.isError;
  const toMarkSection = showToMark && (
    <HomeSection title="To mark" aside={wide && toMark.length > markRows && <HeadingButton onClick={seeAll}>See all {toMark.length}</HeadingButton>}>
      {queueQuery.isError && !queue ? (
        <LoadError what="This list" onRetry={() => queueQuery.refetch()} />
      ) : toMark.length > 0 ? (
        <ToMark
          lessons={toMark}
          today={today}
          shown={markRows}
          canMark={canWrite}
          onMark={(l, action) => setMarking({ lesson: { ...l, student: l.studentName, instructor: l.instructorName }, action })}
          onSeeAll={wide ? undefined : seeAll}
        />
      ) : (
        <CardMessage>{queue ? 'All lessons are marked' : 'Checking...'}</CardMessage>
      )}
    </HomeSection>
  );

  const needsYouSection = <NeedsYou ref={needsYouRef} data={needsYou} limit={wide && !monitor ? NEEDS_YOU_ROWS : undefined} />;

  const tiles = [
    canApprove && { label: 'To approve', count: needsYou.toApprove, onClick: () => navigate('/approvals') },
    canWrite && { label: 'To mark', count: queue ? toMark.length : null, onClick: () => navigate('/review-queue') },
    {
      label: 'Alerts',
      count: needsYou.loading || needsYou.failed ? null : needsYou.rows.length,
      onClick: () => {
        needsYouRef.current?.scrollIntoView?.({ block: 'start' });
        needsYouRef.current?.focus({ preventScroll: true });
      },
    },
  ].filter((tile) => tile !== false);

  return (
    <>
      <div ref={pageRef} tabIndex={-1} className="space-y-6 focus:outline-none lg:space-y-4">
        <PageHeader
          title={parseLocalDate(today).toLocaleDateString('en-US', { weekday: 'long' })}
          subtitle={subtitle}
          actions={
            wide &&
            canWrite && (
              <>
                <StudentSearch />
                {actions}
                <Button onClick={book}>Book a lesson</Button>
              </>
            )
          }
        />
        <p role="status" className="sr-only !mt-0">{announcement}</p>

        {canWrite && <GettingStartedChecklist />}

        {wide ? (
          <div className="grid grid-cols-1 items-start gap-5 min-[1600px]:grid-cols-[minmax(0,695fr)_minmax(0,305fr)] min-[1600px]:gap-6">
            <div className="min-w-0 space-y-5">
              {/* The card says so itself for a day of today's week. */}
              {todayFailed && weekOf(shown).start !== weekOf(today).start && (
                <LoadError what="Today's lessons" onRetry={() => todayQuery.refetch()} />
              )}
              <DayCard
                shown={shown}
                today={today}
                waiting={waiting}
                countOf={(date) => (shownLessons ? countOn(shownLessons, date) : null)}
                onPick={days.pick}
                onStep={days.step}
                onToday={() => pickAndFollow(null)}
                follow={follow}
                note={hasGrid && countOn(shownLessons, shown) === 0 ? 'No lessons on this day' : undefined}
              >
                {calendar}
              </DayCard>
              {nextSection}
            </div>
            <div className="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start gap-5 min-[1600px]:grid-cols-1">
              {toMarkSection}
              {needsYouSection}
            </div>
          </div>
        ) : (
          <>
            <div className="grid auto-cols-fr grid-flow-col gap-2.5">
              {tiles.map((tile) => (
                <button
                  key={tile.label}
                  type="button"
                  onClick={tile.onClick}
                  className="glass flex min-h-[92px] flex-col justify-between rounded-[22px] px-3.5 py-3 text-left !shadow-[var(--card-shadow)] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="text-[28px] font-semibold leading-none text-tx-primary">{tile.count ?? '-'}</span>{' '}
                  <span className="text-sm font-medium text-tx-primary">{tile.label}</span>
                </button>
              ))}
            </div>
            <HomeSection title="Today" aside={counted > 0 && <span className="text-sm text-tx-secondary">{dayPart}</span>}>
              {list}
            </HomeSection>
            {canWrite && <div className="flex gap-2.5">{actions}</div>}
            {toMarkSection}
            {needsYouSection}
            {(lessons || lessonsQuery.isError) && (
              <HomeSection title="Coming up">
                {lessons ? <NextLessons lessons={lessons} today={today} nameOf={studentName} /> : <LoadError what="The next lessons" onRetry={() => lessonsQuery.refetch()} />}
              </HomeSection>
            )}
          </>
        )}

      </div>

      {/* Outside the spaced column: its margins would push a full-screen backdrop down. */}
      {openItem &&
        (canWrite ? (
          <FocusTrap label="Lesson details" fallbackRef={pageRef}>
            <LessonDetailsPanel
              key={`${openItem.lesson.id}-${openItem.lesson.status}`}
              lesson={openItem.lesson}
              onClose={closeLesson}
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
            />
          </FocusTrap>
        ) : (
          <LessonSummary
            item={openItem}
            day={toDateOnlyString(openItem.lesson.date) === today ? undefined : longDay(toDateOnlyString(openItem.lesson.date))}
            fallbackRef={pageRef}
            onClose={closeLesson}
          />
        ))}

      {marking && (
        <MarkLessonDialog
          {...marking}
          clock={clock}
          fallbackRef={pageRef}
          onClose={() => setMarking(null)}
          onMarked={(lesson, action) => {
            setMarked((before) => new Set(before).add(lesson.id));
            setAnnouncement(`${lesson.student}: lesson ${MARKED[action]}`);
            setMarking(null);
            closeLesson();
          }}
        />
      )}

      {addingStudent && (
        <StudentModal
          student={null}
          onClose={() => setAddingStudent(false)}
          onBookLesson={(student) => setBooking({ kind: 'new', student })}
        />
      )}
      <PaymentModal isOpen={takingPayment} onClose={() => setTakingPayment(false)} student={null} />

      {booking && !(bookedStudentId && bookedStudent.isLoading) && (
        <ModalShell maxWidth="max-w-3xl">
          <FocusTrap label={booking.kind === 'reschedule' ? 'Reschedule a lesson' : 'Book a lesson'} fallbackRef={pageRef}>
            <SmartBookingForm
              preselectedStudent={booking.kind === 'new' ? booking.student : bookedStudent.data?.data}
              {...(bookedTime && {
                preselectedInstructor: instructors?.find((i) => i.id === bookedTime.instructorId),
                preselectedDate: parseLocalDate(bookedTime.date),
                preselectedTime: { start: bookedTime.start, end: bookedTime.end },
                prefilledDuration: toMinutes(bookedTime.end) - toMinutes(bookedTime.start),
              })}
              {...(booking.kind === 'reschedule' && {
                existingLesson: booking.lesson,
                prefilledInstructorId: booking.lesson.instructorId,
                prefilledDuration: Number(booking.lesson.duration),
                prefilledLessonType: booking.lesson.lessonType as never,
                prefilledPickupAddress: booking.lesson.pickupAddress || undefined,
              })}
              onBookingComplete={() => {
                endBooking();
                queryClient.invalidateQueries({ queryKey: ['lessons'] });
                queryClient.invalidateQueries({ queryKey: ['availability'] });
                // A new booking clears the student's no-show alert.
                queryClient.invalidateQueries({ queryKey: ['dashboard'] });
              }}
              onCancel={endBooking}
            />
          </FocusTrap>
        </ModalShell>
      )}
    </>
  );
};
