import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { dashboardApi, instructorsApi, lessonsApi, studentsApi } from '@/api';
import type { Lesson, Student } from '@/types';
import { Button } from '@/components/common/Button';
import { ModalShell } from '@/components/common/ModalShell';
import { PageHeader } from '@/components/common/PageHeader';
import { HomeSkeleton } from '@/components/common/Skeleton';
import { GettingStartedChecklist } from '@/components/dashboard/GettingStartedChecklist';
import { NextLessons, WeekLine } from '@/components/home/ComingUp';
import { DayGrid } from '@/components/home/DayGrid';
import { FocusTrap } from '@/components/home/FocusTrap';
import { LessonSummary } from '@/components/home/LessonSummary';
import { CardMessage, HomeSection, LoadError } from '@/components/home/ListCard';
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
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useNeedsYou } from '@/hooks/useNeedsYou';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { lessonState, toMinutes, type HomeLesson } from '@/utils/homeDay';
import { formatShortDate, parseLocalDate, toDateOnlyString } from '@/utils/timeFormat';

type Booking = { kind: 'new'; student?: Student } | { kind: 'reschedule' | 'again'; lesson: Lesson };

const plural = (n: number) => `${n} ${n === 1 ? 'lesson' : 'lessons'}`;

const MARKED = { complete: 'marked completed', noShow: 'marked as a no-show', cancel: 'cancelled' } as const;

/**
 * Home (docs/ARCHITECTURE.md §104): today, what is left to mark, and what needs
 * someone. No money totals. Below 1024px, where the frame has its bar, the day
 * is a list; from there up it is a grid.
 */
export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { settings } = useTenant();
  const clock = useSchoolClock();
  const { today, time } = clock;
  const wide = useMediaQuery('(min-width: 1024px)');
  // Everyone else here (the viewer) is read-only (§70): no write buttons, and
  // no call the server would refuse.
  const canWrite = isOffice(user?.role);
  const canApprove = user?.role === 'owner' || user?.role === 'admin' || (user?.role === 'staff' && settings?.staffCanIssueCertificates === true);

  const [addingStudent, setAddingStudent] = useState(false);
  const [takingPayment, setTakingPayment] = useState(false);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [openLessonId, setOpenLessonId] = useState<string | null>(null);
  const [marking, setMarking] = useState<MarkRequest | null>(null);
  // Saved, but maybe still in the list until it has been read again.
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState('');
  const pageRef = useRef<HTMLDivElement>(null);
  const needsYouRef = useRef<HTMLElement>(null);

  const lessonsQuery = useQuery({ queryKey: ['lessons'], queryFn: () => lessonsApi.getAll(1, 1000) });
  const instructorsQuery = useQuery({ queryKey: ['instructors'], queryFn: () => instructorsApi.getAll() });
  // Only for a name a lesson came without; useNeedsYou reads the same list.
  const studentsQuery = useQuery({ queryKey: ['students'], queryFn: () => studentsApi.getAll(1, 1000) });
  const queueQuery = useQuery({ queryKey: ['dashboard', 'review-queue'], queryFn: () => dashboardApi.getReviewQueue() });

  const lessons = lessonsQuery.data?.data;
  const instructors = instructorsQuery.data?.data;
  const students = studentsQuery.data?.data;
  const needsYou = useNeedsYou(today, lessons);

  const studentName = useMemo(() => {
    const names = new Map(students?.map((s) => [s.id, s.fullName]));
    return (lesson: Lesson) => lesson.studentName || names.get(lesson.studentId) || 'Unknown Student';
  }, [students]);

  const todays: HomeLesson[] = useMemo(() => {
    const names = new Map(instructors?.map((i) => [i.id, i.fullName]));
    return (lessons ?? [])
      .filter((l) => toDateOnlyString(l.date) === today)
      .map((lesson) => ({
        lesson,
        student: studentName(lesson),
        instructor: names.get(lesson.instructorId) || 'Unknown Instructor',
        state: lessonState(lesson, time),
      }));
  }, [lessons, instructors, studentName, today, time]);

  const queue = queueQuery.data?.data;
  const toMark = useMemo(
    () => (queue?.days ?? []).flatMap((day) => day.lessons).filter((l) => !marked.has(l.id)),
    [queue, marked]
  );

  // A lesson that ends while Home is open belongs in "To mark" at once: the
  // server decides, so ask it again.
  const ended = todays.filter((l) => l.state === 'mark').map((l) => l.lesson.id).sort().join();
  const endedBefore = useRef<string | null>(null);
  const loaded = Boolean(lessons);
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

  if (!today || lessonsQuery.isLoading || instructorsQuery.isLoading) return <HomeSkeleton />;

  // Cancelled and no-show lessons did not take place and are not still to come.
  const counted = todays.filter((l) => l.state !== 'cancelled' && l.state !== 'no_show').length;
  const done = todays.filter((l) => l.state === 'done').length;
  const nextDay = (lessons ?? [])
    .filter((l) => l.status === 'scheduled')
    .map((l) => toDateOnlyString(l.date))
    .filter((date) => date > today)
    .sort()[0];
  const dayPart = !lessons ? '' : counted === 0 ? 'No lessons' : plural(counted);
  const longDate = parseLocalDate(today).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  const subtitle = wide
    ? [dayPart, counted > 0 && `${done} done`, queue && toMark.length > 0 && `${toMark.length} to mark`].filter(Boolean).join(', ')
    : longDate;

  const openItem = todays.find((l) => l.lesson.id === openLessonId);
  const markFrom = (item: HomeLesson): MarkRequest['lesson'] => ({ ...item.lesson, student: item.student, instructor: item.instructor });
  const reschedulable = (lesson: Lesson) => lesson.status === 'scheduled' && toMinutes(lesson.startTime) > toMinutes(time);

  const book = () => setBooking({ kind: 'new' });
  const endBooking = () => setBooking(null);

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

  const day = lessonsQuery.isError && !lessons ? (
    <LoadError what="Today's lessons" onRetry={() => lessonsQuery.refetch()} />
  ) : todays.length === 0 ? (
    <div className="page-card flex flex-wrap items-center justify-between gap-4 px-[18px] py-6">
      <div>
        <p className="font-semibold text-tx-primary">No lessons today</p>
        <p className="mt-0.5 text-sm text-tx-secondary">
          {nextDay
            ? `Next: ${formatShortDate(nextDay)}, ${plural(lessons!.filter((l) => l.status === 'scheduled' && toDateOnlyString(l.date) === nextDay).length)}`
            : 'Nothing is booked after today either'}
        </p>
      </div>
      {canWrite && (
        <Button variant="secondary" onClick={book}>
          Book a lesson
        </Button>
      )}
    </div>
  ) : wide ? (
    <DayGrid lessons={todays} time={time} canMark={canWrite} onOpen={(l) => setOpenLessonId(l.lesson.id)} />
  ) : (
    <TodayList
      lessons={todays}
      canMark={canWrite}
      onOpen={(l) => setOpenLessonId(l.lesson.id)}
      onMark={(l) => setMarking({ lesson: markFrom(l) })}
    />
  );

  const showToMark = wide || toMark.length > 0 || queueQuery.isError;
  const toMarkSection = showToMark && (
    <HomeSection title="To mark">
      {queueQuery.isError && !queue ? (
        <LoadError what="This list" onRetry={() => queueQuery.refetch()} />
      ) : toMark.length > 0 ? (
        <ToMark
          lessons={toMark}
          today={today}
          canMark={canWrite}
          onMark={(l, action) => setMarking({ lesson: { ...l, student: l.studentName, instructor: l.instructorName }, action })}
          onSeeAll={() => navigate('/review-queue')}
        />
      ) : (
        <CardMessage>{queue ? 'All lessons are marked' : 'Checking...'}</CardMessage>
      )}
    </HomeSection>
  );

  const needsYouSection = (
    <HomeSection title="Needs you" ref={needsYouRef}>
      <NeedsYou data={needsYou} />
    </HomeSection>
  );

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
      <div ref={pageRef} tabIndex={-1} className="space-y-6 focus:outline-none">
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
            <HomeSection title="Today" hideTitleOnLaptop>
              {day}
            </HomeSection>
            <div className="min-w-0 space-y-5">
              <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start gap-5 min-[1600px]:grid-cols-1">
                {toMarkSection}
                {needsYouSection}
              </div>
              {lessons && (
                <HomeSection title="Coming up">
                  <WeekLine lessons={lessons} today={today} onOpenDay={(date) => navigate('/lessons', { state: { openDay: date } })} />
                </HomeSection>
              )}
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
              {day}
            </HomeSection>
            {canWrite && <div className="flex gap-2.5">{actions}</div>}
            {toMarkSection}
            {needsYouSection}
            {lessons && (
              <HomeSection title="Coming up">
                <NextLessons lessons={lessons} today={today} nameOf={studentName} />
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
              onClose={() => setOpenLessonId(null)}
              canReschedule={reschedulable(openItem.lesson)}
              onReschedule={(lesson) => {
                setOpenLessonId(null);
                setBooking({ kind: 'reschedule', lesson });
              }}
              onComplete={() => setMarking({ lesson: markFrom(openItem), action: 'complete' })}
              onNoShow={() => setMarking({ lesson: markFrom(openItem), action: 'noShow' })}
              onCancel={() => setMarking({ lesson: markFrom(openItem), action: 'cancel' })}
              onBookAgain={(lesson) => {
                setOpenLessonId(null);
                setBooking({ kind: 'again', lesson });
              }}
              onCorrect={() => setMarking({ lesson: markFrom(openItem), correction: true })}
            />
          </FocusTrap>
        ) : (
          <LessonSummary item={openItem} fallbackRef={pageRef} onClose={() => setOpenLessonId(null)} />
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
            setOpenLessonId(null);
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
          <SmartBookingForm
            preselectedStudent={booking.kind === 'new' ? booking.student : bookedStudent.data?.data}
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
              // A new booking clears the student's no-show alert.
              queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            }}
            onCancel={endBooking}
          />
        </ModalShell>
      )}
    </>
  );
};
