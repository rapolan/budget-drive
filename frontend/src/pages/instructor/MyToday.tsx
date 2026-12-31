import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { lessonsApi, studentsApi } from '@/api';
import { ActionMenu, Button, PageHeader } from '@/components/common';
import { Ask } from '@/components/common/Ask';
import { LoadError } from '@/components/home/ListCard';
import { InstructorLessonDetail } from '@/components/instructors/InstructorLessonDetail';
import { FeeLines } from '@/components/instructors/InstructorStudentFees';
import { DayStrip } from '@/components/instructors/today/DayStrip';
import { LessonNoteWindow } from '@/components/instructors/today/LessonNoteWindow';
import { DaySection, LessonRow, LessonRows } from '@/components/instructors/today/LessonRows';
import { lessonItems } from '@/components/instructors/today/menuItems';
import { NextLesson } from '@/components/instructors/today/NextLesson';
import { CancelLessonDialog } from '@/components/lessons/CancelLessonDialog';
import { CompleteLessonDialog } from '@/components/lessons/CompleteLessonDialog';
import { useBadgeMoment } from '@/contexts/badgeMoment';
import { useAuth } from '@/contexts/AuthContext';
import { useLessonStatusActions } from '@/hooks/useLessonStatusActions';
import { useFeesToCollect } from '@/hooks/useFeesToCollect';
import { useMyFeeFlagsByStudent } from '@/hooks/useMyFeeFlagsByStudent';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { useSendOnce } from '@/hooks/useSendOnce';
import type { Lesson } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { dayOf, hoursOf, instructorDay, lessonsOn, lessonStudent, nextOfEach, stateNow } from '@/utils/instructorDay';
import { longDay, monthDay, weekOf } from '@/utils/lessonsCalendar';
import { addCalendarDays, format12Hour, formatShortDate } from '@/utils/timeFormat';

type Open = { window: 'finish' | 'noShow' | 'cancel' | 'note' | 'details'; id: string; correction?: boolean };

const nameOf = (lesson: Lesson) => lesson.studentName || 'Unknown Student';
const whenOf = (lesson: Lesson) => `${formatShortDate(lesson.date)}, ${hoursOf(lesson)}`;

/**
 * An instructor's landing page (docs/ARCHITECTURE.md §28), read on a phone
 * between two lessons: the next lesson first, then what still has to be marked,
 * what comes later and what is done. Only their own lessons, asked for by their
 * own id and checked by the server.
 */
export const InstructorMyTodayPage: React.FC = () => {
  const { user } = useAuth();
  const { today, time } = useSchoolClock();
  const instructorId = user?.instructorId ?? '';

  const lessonsQuery = useQuery({
    queryKey: ['instructor-lessons', instructorId],
    queryFn: () => lessonsApi.getByInstructor(instructorId),
    enabled: Boolean(instructorId),
  });
  // The same list as My Students. Without it the page works: no ring and no "Last time".
  const { data: roster } = useQuery({
    queryKey: ['instructor-students', instructorId, 'active'],
    queryFn: () => studentsApi.getMyStudentsAsInstructor(instructorId, { includeHistory: false }),
    enabled: Boolean(instructorId),
  });
  // This instructor's own fee flags, by student (§72).
  const feeFlags = useMyFeeFlagsByStudent(instructorId);
  // A colleague's, by lesson. Without it the page works: the lesson has no such line.
  const toCollect = useFeesToCollect(instructorId, today);
  const { celebrate } = useBadgeMoment();
  const { markLesson, cancelLessonWithReason, completeLessonWithNote } = useLessonStatusActions();

  /** null: today, also after midnight. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sendOnce = useSendOnce();

  const lessons = useMemo(() => lessonsQuery.data?.data ?? [], [lessonsQuery.data]);
  const students = roster?.data ?? [];

  if (!lessonsQuery.data && lessonsQuery.isError) {
    return (
      <>
        <PageHeader className="mb-4" title="Today" />
        <LoadError what="Your lessons" onRetry={() => void lessonsQuery.refetch()} />
      </>
    );
  }
  if (!today || lessonsQuery.isLoading) {
    return (
      <div role="status" aria-label="Loading your lessons" className="flex items-center justify-center py-16">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  const clock = { today, time };
  const selected = chosen ?? today;
  const day = instructorDay(lessons, clock);
  const next = nextOfEach(lessons, today);
  const thisWeek = weekOf(today).start;
  const isNextWeek = weekOf(selected).start !== thisWeek;

  const show = (window: Open['window'], lesson: Lesson, correction = false) => {
    setProblem(null);
    setOpen({ window, id: lesson.id, correction });
  };
  const close = () => setOpen(null);
  /** Sends it, and closes the window only once it is saved. */
  const send = async <T,>(save: () => Promise<T>, failed: string, then?: (answer: T) => void) => {
    setSaving(true);
    setProblem(null);
    try {
      const answer = await save();
      setOpen(null);
      then?.(answer);
    } catch (error) {
      setProblem(apiErrorMessage(error, failed));
    } finally {
      setSaving(false);
    }
  };

  // Their own on the student's next lesson only; a colleague's where the server says.
  const fees = (lesson: Lesson) => <FeeLines own={next.has(lesson.id) ? feeFlags.get(lesson.studentId) : undefined} toCollect={toCollect.get(lesson.id)} />;
  const more = (lesson: Lesson, items = lessonItems(lesson, () => show('details', lesson))) => (
    <ActionMenu label={`More for ${nameOf(lesson)}, ${hoursOf(lesson)}`} className="h-11 w-11 !p-0" items={items} />
  );
  const mark = (lesson: Lesson) => (
    <ActionMenu
      label={`Mark the lesson with ${nameOf(lesson)}, ${whenOf(lesson)}`}
      className="!min-h-[44px] !bg-status-warning-border !px-[18px] !text-[0.9375rem] !font-semibold !text-status-warning-text dark:!text-tx-primary"
      items={[
        { key: 'finish', label: 'Finish lesson', onSelect: () => show('finish', lesson) },
        { key: 'no-show', label: "Didn't show up", onSelect: () => show('noShow', lesson) },
        { key: 'cancel', label: 'Cancel lesson', destructive: true, onSelect: () => show('cancel', lesson) },
        ...lessonItems(lesson, () => show('details', lesson)),
      ]}
    >
      Mark
    </ActionMenu>
  );

  const toMarkRow = (lesson: Lesson) => (
    <LessonRow key={lesson.id} lesson={lesson} line={`${dayOf(lesson) === today ? 'Ended' : `${monthDay(dayOf(lesson))}, ended`} ${format12Hour(lesson.endTime)}`} extra={fees(lesson)}>
      {mark(lesson)}
    </LessonRow>
  );
  const laterRow = (lesson: Lesson) => (
    <LessonRow key={lesson.id} lesson={lesson} line={lesson.pickupAddress?.trim() || 'No pickup address'} extra={fees(lesson)}>
      {more(lesson)}
    </LessonRow>
  );
  const doneRow = (lesson: Lesson) => {
    const date = dayOf(lesson) === selected ? '' : `${monthDay(dayOf(lesson))}. `;
    return (
      <LessonRow key={lesson.id} lesson={lesson} line={`${date}${lesson.instructorNote || 'No note yet'}`} extra={fees(lesson)}>
        {lesson.instructorNoteEditable && (
          <Button variant="soft" className="!font-semibold" aria-label={`${lesson.instructorNote ? 'Edit' : 'Add'} note, ${nameOf(lesson)}`} onClick={() => show('note', lesson)}>
            {lesson.instructorNote ? 'Edit note' : 'Add note'}
          </Button>
        )}
        {more(lesson, [
          { key: 'details', label: 'Lesson details', onSelect: () => show('details', lesson) },
          // Marked by mistake: put right on the day itself, as before (§107).
          ...(dayOf(lesson) === today
            ? [
                { key: 'no-show', label: "Correct: didn't show up", onSelect: () => show('noShow', lesson, true) },
                { key: 'cancel', label: 'Correct: cancelled', destructive: true, onSelect: () => show('cancel', lesson, true) },
              ]
            : []),
        ])}
      </LessonRow>
    );
  };

  const nothingLeft = () => {
    const of = lessonsOn(lessons, today);
    const words = of.length === 0 ? 'No lessons today.' : of.some((lesson) => lesson.status === 'scheduled') ? 'No more lessons today.' : 'All done for today.';
    return (
      <div className="page-card px-[18px] py-6">
        <p className="text-lg font-semibold text-tx-primary">{words}</p>
        {day.upcoming && (
          <p className="mt-1 break-words text-[0.9375rem] text-tx-secondary">
            Your next lesson is {longDay(dayOf(day.upcoming))} at {format12Hour(day.upcoming.startTime)}, with {nameOf(day.upcoming)}.
          </p>
        )}
      </div>
    );
  };

  const todayView = () => (
    <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
      <div className="min-w-0 space-y-4">
        {day.main.map(({ lesson, now }) => (
          <NextLesson
            key={lesson.id}
            lesson={lesson}
            now={now}
            student={lessonStudent(lesson, students)}
            fees={fees(lesson)}
            onFinish={() => show('finish', lesson)}
            onNoShow={() => show('noShow', lesson)}
            onCancel={() => show('cancel', lesson)}
            onDetails={() => show('details', lesson)}
          />
        ))}
        {day.main.length === 0 && nothingLeft()}
      </div>
      <div className="min-w-0 space-y-6">
        {day.toMark.length > 0 && (
          <DaySection title="To mark" count={day.toMark.length} amber>
            <LessonRows lessons={day.toMark} amber row={toMarkRow} />
          </DaySection>
        )}
        {day.later.length > 0 && (
          <DaySection title="Later today" count={day.later.length}>
            <LessonRows lessons={day.later} row={laterRow} />
          </DaySection>
        )}
        {day.done.length > 0 && (
          <DaySection title="Done today" count={day.done.length}>
            <LessonRows lessons={day.done} row={doneRow} />
          </DaySection>
        )}
        {day.recent.length > 0 && (
          <DaySection title="Recently completed" hint="You can add or edit an after-lesson note for 7 days.">
            <LessonRows lessons={day.recent} row={doneRow} />
          </DaySection>
        )}
      </div>
    </div>
  );

  const otherDay = () => {
    const of = lessonsOn(lessons, selected);
    if (of.length === 0) return <p className="page-card px-[18px] py-6 text-lg font-semibold text-tx-primary">No lessons on {longDay(selected)}.</p>;
    const marked = (lesson: Lesson) => stateNow(lesson, clock) === 'mark';
    return (
      <DaySection title={longDay(selected)} count={of.length}>
        <LessonRows key={selected} lessons={of} row={(lesson) => (lesson.status === 'completed' ? doneRow(lesson) : marked(lesson) ? toMarkRow(lesson) : laterRow(lesson))} />
      </DaySection>
    );
  };

  const shown = open && lessons.find((lesson) => lesson.id === open.id);
  const shared = shown && { studentName: nameOf(shown), when: whenOf(shown), pending: saving, error: problem, onClose: close };

  return (
    <div className="mx-auto w-full max-w-[1400px]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3">
        <PageHeader title={selected === today ? 'Today' : monthDay(selected)} className="min-w-0 max-sm:-mr-16" />
        <Button variant="ghost" onClick={() => setChosen(isNextWeek ? null : addCalendarDays(thisWeek, 7))} className="whitespace-nowrap !px-2 !text-[0.9375rem] !font-semibold !text-primary max-lg:mr-16">
          {isNextWeek ? 'This week' : 'Next week'}
        </Button>
      </div>
      <DayStrip lessons={lessons} today={today} selected={selected} onSelect={(date) => setChosen(date === today ? null : date)} />
      {selected === today ? todayView() : otherDay()}

      {shown && shared && open.window === 'finish' && (
        <CompleteLessonDialog {...shared} onConfirm={(note) => send(() => completeLessonWithNote(shown.id, note), "Couldn't complete the lesson. Try again.", celebrate)} />
      )}
      {shown && shared && open.window === 'cancel' && (
        <CancelLessonDialog {...shared} onConfirm={(reason) => send(() => cancelLessonWithReason(shown.id, reason, open.correction), "Couldn't cancel the lesson. Try again.")} />
      )}
      {shown && open.window === 'noShow' && (
        <Ask
          question="Didn't show up?"
          no="Go back"
          yes="Mark as no-show"
          mild
          loading={saving}
          problem={problem}
          onNo={close}
          onYes={() => sendOnce(() => send(() => markLesson('noShow', shown.id, open.correction), "Couldn't mark the lesson. Try again."))}
        >
          <p className="text-tx-primary">{nameOf(shown)} · {whenOf(shown)}</p>
          <p className="mt-1">The student did not arrive for their scheduled lesson.</p>
        </Ask>
      )}
      {shown && open.window === 'note' && <LessonNoteWindow lesson={shown} when={whenOf(shown)} onClose={close} />}
      {shown && open.window === 'details' && (
        <InstructorLessonDetail lesson={shown} studentName={nameOf(shown)} feeFlags={feeFlags.get(shown.studentId)} toCollect={toCollect.get(shown.id)} onClose={close} />
      )}
    </div>
  );
};
