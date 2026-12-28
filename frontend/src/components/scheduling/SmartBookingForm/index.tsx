import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, Loader2, X } from 'lucide-react';
import { enrollmentsApi, instructorsApi, lessonsApi, studentsApi } from '@/api';
import { Button } from '@/components/common';
import { PageGlow } from '@/components/layout/PageGlow';
import { useTenant } from '@/contexts/TenantContext';
import { useFormDialog } from '@/hooks/useFormDialog';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { useVisibleArea } from '@/hooks/useVisibleArea';
import type { Instructor, Lesson, LessonPaymentInput, RankedTimeSlot, Student } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { distanceWords, lengthWords, lessonWords, permitWarning, shortAddress, slotKey, type StartTime } from '@/utils/bookingTimes';
import { refusedTimeMessage } from '@/utils/conflictMessages';
import { notCounted } from '@/utils/lessonKind';
import { covers, datesOf, dayTitle, weekdayAndDay, weekTitle } from '@/utils/lessonsCalendar';
import { formatMoney } from '@/utils/moneyFormat';
import { toBookWords } from '@/utils/drivingHours';
import { getPaymentMethodLabel } from '@/utils/paymentMethods';
import { refreshPaymentViews } from '@/utils/refreshPaymentViews';
import { dollars, studentName } from '@/utils/studentCards';
import { startPageOver } from '@/utils/startOfPage';
import { homeAddress, ownPickupAddress, resolvePickupZip, startingPickup, type Pickup } from '@/utils/studentPickupAddress';
import { format12Hour, formatLocalDate, toDateOnlyString } from '@/utils/timeFormat';
import { BIG, Booked, BookedButtons, InstructorChoice, NoteForInstructor, PermitWarning } from './Check';
import { findSaved, paymentsOf, type Attempt, type Saved } from './attempts';
import { LessonDetails } from './LessonDetails';
import { LessonPayment, LessonPaymentButtons, UnpaidFeeNote } from './LessonPayment';
import { InstructorMenu, LINK, WRAP } from './parts';
import { DayTimes, WeekNav, WeekTimes } from './Times';
import { useBookingTimes, type Search } from './useBookingTimes';
import { useLessonPayment } from './useLessonPayment';
import { WhoStep } from './WhoStep';

interface SmartBookingFormProps {
  /** Without one it asks first. */
  preselectedStudent?: Student;
  /** A time clicked on Home or the Lessons calendar, with these three: straight to "Check and book". */
  preselectedInstructor?: Instructor;
  preselectedDate?: Date;
  preselectedTime?: { start: string; end: string };
  /** From another lesson ("Book again", moving) or the clicked time: what the form starts with. */
  prefilledInstructorId?: string;
  prefilledDuration?: number;
  prefilledPickupAddress?: string;
  /** Moves this lesson, in place of booking a new one. */
  existingLesson?: Lesson;
  onBookingComplete?: (lessonId: string) => void;
  onCancel?: () => void;
  /** Gets the focus when the button that opened the form is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

/** The time that is picked, and everyone who is free then. */
interface Picked {
  date: string;
  start: string;
  options: RankedTimeSlot[];
  instructorId: string;
  /** Somebody chose this instructor, rather than the form. */
  byHand: boolean;
  /** The details it was found with; null for a time that was clicked on a calendar. */
  foundWith: string | null;
}

/** The server refused a time. It is said until another one is picked (§118). */
interface Refusal {
  words: string;
  date: string;
  /** The day after it with open times, when its own has none left. */
  nextDay?: string;
  /** Looked further ahead for that day already. */
  lookedAhead?: boolean;
  /** The new times are here, so there is nothing to add: it can be read out, once. */
  settled?: boolean;
}

// A time the calendar named, not one the search found: 0 is no distance.
const clickedTime = (instructor: Instructor, date: string, { start, end }: { start: string; end: string }): Picked => ({
  date,
  start,
  options: [{
    date, startTime: start, endTime: end, startTimeLocal: start, endTimeLocal: end, instructorId: instructor.id, available: true,
    proximityScore: 0, instructorName: instructor.fullName, instructorZip: instructor.zipCode || null, comingFrom: 'home', outsideServiceArea: false,
  }],
  instructorId: instructor.id,
  byHand: true,
  foundWith: null,
});

const PLACE = { home: 'at home', saved: 'at the usual place', last: 'at another address', other: 'at another address' } as const;
/** Said when neither the lesson nor its payment was saved (§127). */
const NEITHER = 'Nothing was booked and no payment was recorded.';
/** No answer, or one from something in between, or the server that couldn't tell itself: it may have been saved. */
const mayBeSaved = (err: unknown) => {
  const status = (err as { response?: { status?: number } }).response?.status;
  return status === undefined || (status >= 502 && status <= 504);
};
const PILL = '!px-4 !text-sm !font-semibold !text-tx-primary';

/**
 * Books a lesson, or moves one, straight from the open times (docs/ARCHITECTURE.md
 * §117). On a laptop everything is in one wide window; with less room "Check and
 * book" is a step of its own.
 */
export const SmartBookingForm: React.FC<SmartBookingFormProps> = ({
  preselectedStudent, preselectedInstructor, preselectedDate, preselectedTime, prefilledInstructorId, prefilledDuration, prefilledPickupAddress,
  existingLesson, onBookingComplete, onCancel, fallbackRef,
}) => {
  const moving = Boolean(existingLesson);
  const queryClient = useQueryClient();
  const clock = useSchoolClock();
  const today = clock.today;
  const { settings, error: settingsError, refreshSettings } = useTenant();
  const roomForWeek = useMediaQuery('(min-width: 1280px)');
  // Below that it fills the screen, and the round button of the header closes it.
  const isWindow = useMediaQuery('(min-width: 768px)');
  const free = useVisibleArea();

  // ---- What the lesson is ----------------------------------------------------

  const [found, setFound] = useState<Student | null>(null);
  const student = preselectedStudent ?? found;
  const [who, setWho] = useState('');

  const [pickup, setPickup] = useState<Pickup | null>(null);
  // Numeric columns arrive as strings ("60.00"), and the server adds with it.
  const [ownLength] = useState(Number(prefilledDuration) || 120);
  const [duration, setDuration] = useState(ownLength);
  const [instructorId, setInstructorId] = useState(prefilledInstructorId ?? preselectedInstructor?.id ?? '');
  const [notes, setNotes] = useState('');
  // Until somebody types one: a moved lesson keeps its own price, a new one follows the school's (§119).
  const ownPrice = existingLesson ? Number(existingLesson.cost) : Number(settings?.defaultLessonCost) || 50;
  const [typedPrice, setTypedPrice] = useState<number | null>(null);
  const cost = typedPrice ?? ownPrice;
  const [typedNumber, setTypedNumber] = useState<{ value: number | null } | null>(null);

  const lessonsQuery = useQuery({
    queryKey: ['lessons', 'by-student', student?.id],
    queryFn: () => lessonsApi.getByStudent(student!.id),
    enabled: Boolean(student),
  });
  const lessons = lessonsQuery.data && (lessonsQuery.data.data ?? []);
  const counted = lessons?.filter((l) => l.status === 'completed' || l.status === 'scheduled');
  // Only drives are planned lessons, so only they are counted (§121).
  const drives = counted?.filter((l) => !notCounted(l));
  const nextNumber = drives ? drives.length + 1 : null;
  const number = typedNumber ? typedNumber.value : nextNumber;

  // What it starts with follows the student when they are loaded again; what somebody chose doesn't.
  const starting = student && startingPickup(student, prefilledPickupAddress);
  const at = pickup ?? starting;
  const latest = counted?.filter((l) => l.pickupAddress?.trim()).sort((a, b) => (toDateOnlyString(b.date) + b.startTime).localeCompare(toDateOnlyString(a.date) + a.startTime))[0];
  const lastAddress =
    [at?.place === 'last' && at.address, starting?.place === 'last' && starting.address, !moving && latest?.pickupAddress].find(
      (address) => address && student && address !== homeAddress(student) && address !== ownPickupAddress(student)
    ) || null;
  const address = at?.address ?? '';
  const untyped = at?.place === 'other' && !address.trim();
  const pickupZip = student && !untyped ? resolvePickupZip(address, student) : null;
  const missing =
    !student || pickupZip ? null
    : untyped ? 'Type the address of the other place, with its ZIP code.'
    : address ? 'The pickup address has no ZIP code. Type it with one, so we can find who is close.'
    : 'There is no pickup address yet. Type one with a ZIP code, so we can find who is close.';

  // What is still to book is the server's to say (§122): as it is now, and once more after each booking.
  const live = useQuery({
    queryKey: ['students', student?.id, 'to-book'],
    queryFn: () => studentsApi.getById(student!.id),
    enabled: student?.progress?.track === 'hours' && !moving,
  });
  const upToDate = live.isSuccess && !live.isFetching;
  const progress = (live.data?.data ?? student)?.progress;

  const instructorsQuery = useQuery({ queryKey: ['instructors'], queryFn: () => instructorsApi.getAll(), staleTime: 5 * 60_000 });
  const everyone = instructorsQuery.data?.data;
  const active = everyone?.filter((i) => i.status === 'active') ?? [];
  // Somebody who has left can't be booked: the lesson's own instructor stays chosen only while they are here.
  const gone = instructorId && everyone && !active.some((i) => i.id === instructorId) ? (everyone.find((i) => i.id === instructorId)?.fullName ?? 'The instructor') : null;
  const askFor = gone ? '' : instructorId;

  // ---- Where in the form ------------------------------------------------------

  const clickedOn = preselectedDate && formatLocalDate(preselectedDate);
  const [picked, setPicked] = useState<Picked | null>(() =>
    preselectedInstructor && clickedOn && preselectedTime ? clickedTime(preselectedInstructor, clickedOn, preselectedTime) : null
  );
  const isClicked = picked !== null && picked.foundWith === null;
  const [step, setStep] = useState<'who' | 'times' | 'check' | 'booked'>(!student ? 'who' : isClicked ? 'check' : 'times');
  const [details, setDetails] = useState<{ before: string; more: boolean } | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  // Not offered again in this form, until the lesson is another one: a different student, pickup or length.
  const [refused, setRefused] = useState<string[]>([]);
  const [booked, setBooked] = useState<Saved | null>(null);
  // Sent, and no answer came back: until it is looked up nothing else can be sent (§127).
  const [unanswered, setUnanswered] = useState<Attempt[] | null>(null);
  const [looking, setLooking] = useState(false);
  // Looked up and not found. One that is slow can still arrive, so it is looked up once more before the next one is sent.
  const notFound = useRef<Attempt[]>([]);

  // Beside the times there is room for "Check and book"; a clicked time needs no times beside it.
  const wide = roomForWeek && (step === 'times' || (step === 'check' && !isClicked));
  const view = wide ? 'times' : step;

  const search: Search = { studentId: student?.id ?? '', pickupZip, duration, instructorId: askFor };
  const searchKey = JSON.stringify(search);

  const paying = moving ? null : student;
  const paymentPart = useLessonPayment({
    studentId: student?.id ?? '', enrollmentId: paying?.activeEnrollment?.id, cost, duration, instructorId: askFor,
    // On a laptop it stands beside the times. Not while the details are open: it asks once, when they are done.
    enabled: picked !== null && !details && !booked && !unanswered && (view === 'check' || wide),
  });
  // Booked without a payment, or looked up: the balance is asked for, never worked out here.
  const balanceQuery = useQuery({
    queryKey: ['payment-status', paying?.activeEnrollment?.id, 'booked', booked?.lessonId],
    queryFn: () => enrollmentsApi.getPaymentStatus(paying!.activeEnrollment!.id, 0),
    enabled: booked !== null && !booked.balance && Boolean(paying?.activeEnrollment),
  });
  const after = balanceQuery.isError ? undefined : balanceQuery.data?.data;
  const balance = booked?.balance ?? (after && { owed: after.owedAfter, credit: after.credit });

  // ---- Saving ---------------------------------------------------------------

  const save = useMutation({
    mutationFn: (work: () => Promise<Saved | void>) => work(),
  });
  const refresh = () => {
    // The week views' lessons, and what a student's progress is counted from.
    queryClient.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === 'lessons' || queryKey[0] === 'instructor-lessons' });
    queryClient.invalidateQueries({ queryKey: ['availability'] });
    // A lesson that is moved keeps its price and its payments.
    if (moving) queryClient.invalidateQueries({ queryKey: ['students'] });
    else refreshPaymentViews(queryClient);
  };

  const times = useBookingTimes({
    search,
    refused,
    excludeLessonId: existingLesson?.id,
    clock,
    startOn: clickedOn,
    // Not while the details are open: they are searched for once, when they are done.
    enabled: (view === 'times' || step === 'check') && !isClicked && !details && !save.isPending && !save.isSuccess && !unanswered && (!instructorId || !instructorsQuery.isPending),
  });
  const { shown } = times;

  const slot = picked?.options.find((o) => o.instructorId === picked.instructorId);
  const when = (time: { date: string; start: string }) => `${dayTitle(time.date, today ?? time.date)}, ${format12Hour(time.start)}`;
  /** It was open with exactly these details. */
  const ready = picked !== null && (isClicked || picked.foundWith === searchKey);

  // Every new answer is held against the time that is picked.
  useEffect(() => {
    if (!picked || isClicked || !times.answered || !shown || !covers(shown.range, { start: picked.date, end: picked.date })) return;
    const now = shown.times.find((t) => t.date === picked.date && t.start === picked.start);
    if (!now) {
      setPicked(null);
      setStep('times');
      // What was said about the booking goes with it: the button it stood at is gone.
      setNotice([problem, `${when(picked)} isn't open any more. Pick another time.`].filter(Boolean).join(' '));
      setProblem(null);
      return;
    }
    if (now.options === picked.options && picked.foundWith === searchKey) return;
    const kept = picked.byHand && now.options.some((o) => o.instructorId === picked.instructorId);
    if (picked.byHand && !kept) setNotice(`${slot?.instructorName} isn't free then any more. ${now.options[0].instructorName} is.`);
    setPicked({ ...picked, options: now.options, instructorId: kept ? picked.instructorId : now.options[0].instructorId, byHand: kept, foundWith: searchKey });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new answer, or other details, can change it
  }, [shown, times.answered, searchKey, picked]);

  // The day of a refused time, or the next one that is open: once the new times are here.
  useEffect(() => {
    if (!refusal || refusal.settled || step !== 'times') return;
    // Nothing is searched without a ZIP, and a search that failed has its own message.
    if (missing || times.failedToLoad) return setRefusal({ ...refusal, settled: true });
    if (!times.answered || !shown) return;
    if (shown.times.some((t) => t.date === refusal.date)) return setRefusal({ ...refusal, settled: true });
    const next = shown.times.find((t) => t.date > refusal.date)?.date;
    if (!next && !refusal.lookedAhead) {
      setRefusal({ ...refusal, lookedAhead: true });
      times.lookAhead();
      return;
    }
    if (next) {
      setDay(next);
      times.goTo(next);
    }
    setRefusal({ ...refusal, nextDay: next, settled: true });
  }, [refusal, step, missing, times, shown]);

  const pick = ({ date, start, options }: StartTime) => {
    if (unanswered) return;
    setPicked({ date, start, options, instructorId: options[0].instructorId, byHand: false, foundWith: searchKey });
    setNotice(null);
    setProblem(null);
    setRefusal(null);
  };
  const chooseInstructor = (id: string) => setPicked((now) => now && { ...now, instructorId: id, byHand: true });

  // A ref, not state: the second click of a fast double click comes before the
  // button is drawn as disabled. After a success it stays taken.
  const sent = useRef(false);
  // Also when "Book another" is then given up. Here, so that it is the same
  // wherever the form was opened, and however it is closed (§120).
  const saved = useRef(false);
  useLayoutEffect(() => () => void (saved.current && startPageOver()), []);
  const [sending, setSending] = useState<{ payment: LessonPaymentInput | null } | null>(null);
  const arrive = (there: Saved) => {
    sent.current = true;
    saved.current = true;
    notFound.current = [];
    setUnanswered(null);
    setProblem(null);
    refresh();
    setBooked(there);
    setStep('booked');
  };
  /** `payment` is what the button said when it was pressed; null books without one. */
  const send = async (payment: LessonPaymentInput | null) => {
    if (!picked || !slot || !ready || sent.current) return;
    sent.current = true;
    setProblem(null);
    setSending({ payment });
    // The server's own date and wall-clock times, never worked out here (§7, §30).
    const fields = {
      instructorId: slot.instructorId,
      date: slot.date,
      startTime: `${slot.startTimeLocal}:00`,
      endTime: `${slot.endTimeLocal}:00`,
      duration,
      pickupAddress: address || null,
      notes: notes || undefined,
    };
    const attempt: Attempt = {
      studentId: student!.id, date: slot.date, start: slot.startTimeLocal, instructorId: slot.instructorId, payment, paymentsBefore: [],
      rows: [
        { name: 'When', value: when(picked) },
        { name: 'Instructor', value: slot.instructorName },
        { name: 'Pickup', value: at?.place === 'home' && address ? 'Home' : address ? shortAddress(address) : 'No address' },
      ],
    };
    let step = 'looking' as 'looking' | 'reading' | 'sent';
    try {
      // Moving sends no student, no number, no kind and no car: the lesson keeps its
      // own, or the server finds another car. For a new one it finds the car too.
      // A price is only sent when somebody changed it (§119).
      const there = await save.mutateAsync(async () => {
        if (existingLesson) return void (await lessonsApi.update(existingLesson.id, { ...fields, ...(cost !== ownPrice && { cost }) }));
        const earlier = notFound.current;
        const already = earlier.length > 0 && (await findSaved(earlier));
        if (already) return already;
        step = 'reading';
        if (payment) attempt.paymentsBefore = (await paymentsOf(attempt.studentId)).map((p) => p.id);
        step = 'sent';
        try {
          const { data } = await lessonsApi.create({
            ...fields, lessonType: 'behind_wheel', cost, studentId: attempt.studentId, vehicleId: null, lessonNumber: number || null, ...(payment && { payment }),
          });
          return { attempt, lessonId: data?.id || '', payment: data?.payment ?? null, balance: data?.balance ?? null };
        } catch (err) {
          // Refused because of the earlier one, which was saved in the meantime.
          const late = !mayBeSaved(err) && earlier.length > 0 && (await findSaved(earlier).catch(() => null));
          if (late) return late;
          throw err;
        }
      });
      if (there) arrive(there);
      else {
        saved.current = true;
        refresh();
        onBookingComplete?.(existingLesson?.id || '');
      }
    } catch (err) {
      console.error(moving ? 'Error moving a lesson:' : 'Error booking a lesson:', err);
      const { response } = err as { response?: { status?: number; data?: { conflictType?: string; message?: string } } };
      if (!moving && (step === 'looking' || (step === 'sent' && mayBeSaved(err)))) {
        // Still taken: only "Check now" gives it free.
        setUnanswered(step === 'looking' ? notFound.current : [...notFound.current, attempt]);
        // Should somebody close the form instead of checking, the pages show what is there.
        refresh();
        return;
      }
      sent.current = false;
      const nothing = payment ? NEITHER : 'Nothing was booked.';
      if (step === 'reading') return setProblem(`${nothing} Try again.`);
      const conflict = response?.data?.conflictType;
      const said = apiErrorMessage(err, response?.data?.message ?? '');
      if (conflict) {
        times.goTo(picked.date);
        setRefused((before) => [...before, slotKey(picked.date, picked.start, slot.instructorId)]);
        setRefusal({ words: `${moving ? 'The lesson was not moved.' : nothing} ${refusedTimeMessage(conflict, said)}`, date: picked.date });
        setPicked(null);
        setDay(picked.date);
        setStep('times');
        setNotice(null);
        queryClient.invalidateQueries({ queryKey: ['availability'] });
      } else {
        const reason = !said || said === 'Internal server error' ? '' : said;
        setProblem(
          !response ? 'No answer came back. Look at the lessons first: it may have been saved.'
          : payment ? `${NEITHER} ${reason || 'Try again.'}`
          : reason || `The lesson was not ${moving ? 'moved' : 'booked'}. Try again.`
        );
      }
    } finally {
      setSending(null);
    }
  };
  const lookingNow = useRef(false);
  const checkNow = async () => {
    if (!unanswered || lookingNow.current) return;
    lookingNow.current = true;
    setLooking(true);
    setProblem(null);
    try {
      const there = await findSaved(unanswered);
      if (there) return arrive(there);
      notFound.current = unanswered;
      sent.current = false;
      setUnanswered(null);
      setProblem(`${unanswered.some((a) => a.payment) ? NEITHER : 'Nothing was booked.'} You can try again.`);
    } catch (err) {
      console.error('Error looking for a booking:', err);
      setProblem("The check didn't work either. It may still have been booked.");
    } finally {
      lookingNow.current = false;
      setLooking(false);
    }
  };

  // ---- Going on, and back -------------------------------------------------------

  const openDetails = (more = false) => setDetails({ before: searchKey, more });
  const closeDetails = () => {
    if (details && details.before !== searchKey && picked) {
      times.goTo(picked.date);
      // A clicked time is looked up like any other from here on.
      if (isClicked) setPicked({ ...picked, foundWith: '' });
    }
    if (details && details.before !== searchKey) setNotice(null);
    setDetails(null);
  };
  const chooseMenu = (id: string) => {
    if (unanswered) return;
    setInstructorId(id);
    setNotice(null);
    if (picked) times.goTo(picked.date);
  };
  const chooseStudent = (next: Student) => {
    if (next.id !== found?.id) {
      setRefused([]);
      notFound.current = [];
      paymentPart.clear();
      setPickup(null);
      if (!isClicked) setPicked(null);
    }
    setFound(next);
    setStep(isClicked ? 'check' : 'times');
  };
  const findAnother = () => {
    if (picked) setDay(picked.date);
    setPicked(null);
    setStep('times');
  };

  // Lands on the times without a ZIP: that is asked for first, and nothing is searched.
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (step !== 'times' || !student || askedFor.current === student.id) return;
    askedFor.current = student.id;
    if (missing) setDetails({ before: searchKey, more: false });
  }, [step, student, missing, searchKey]);

  // What it opened with, or kept for another lesson: only something else is unsaved (§116).
  const now = { studentId: student?.id ?? '', address, duration, instructorId };
  const [kept, setKept] = useState<typeof now | null>(null);
  const opened = kept ?? {
    studentId: preselectedStudent?.id ?? '', address: starting?.address ?? '', duration: ownLength, instructorId: prefilledInstructorId ?? preselectedInstructor?.id ?? '',
  };
  const changed =
    (Object.keys(now) as (keyof typeof now)[]).some((key) => now[key] !== opened[key]) ||
    (!student && who.trim() !== '') ||
    notes.trim() !== '' ||
    paymentPart.touched ||
    cost !== ownPrice ||
    (typedNumber !== null && typedNumber.value !== nextNumber);

  const another = () => {
    if (!booked) return;
    sent.current = false;
    save.reset();
    setPicked(null);
    setNotes('');
    setTypedPrice(null);
    setTypedNumber(null);
    setNotice(null);
    setDay(null);
    setKept(now);
    paymentPart.clear();
    times.startAfter(booked.attempt.date);
    setBooked(null);
    setStep('times');
  };

  // Not to another student while it isn't known whether this one is booked.
  const chose = !preselectedStudent && !unanswered;
  const before = step === 'booked' || step === 'who' ? 0 : (chose ? 1 : 0) + (view === 'check' && !isClicked ? 1 : 0);
  const goBack = () => {
    setProblem(null);
    setStep(view === 'check' && !isClicked ? 'times' : 'who');
  };
  const name = student ? studentName(student) : '';
  const { close, dialog } = useFormDialog({
    label: `${moving ? 'Move' : 'Book'} a lesson${name && ` for ${name}`}`,
    // Booked: there is nothing left to lose.
    dirty: !booked && (changed || (picked !== null && !isClicked)),
    saving: save.isPending || looking,
    onClose: booked ? () => onBookingComplete?.(booked.lessonId) : () => onCancel?.(),
    step: { before, onBack: goBack },
    fallbackRef,
    still: true,
  });

  // ---- Focus ----------------------------------------------------------------------

  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(view);
  useEffect(() => {
    if (seen.current === view) return;
    seen.current = view;
    if (view !== 'who') heading.current?.focus({ preventScroll: true });
  }, [view]);
  const problemRef = useRef<HTMLParagraphElement>(null);
  const problemSaid = problem ?? (unanswered && !looking ? 'No answer came back. It may have been booked.' : null);
  useEffect(() => {
    if (problemSaid) problemRef.current?.focus();
  }, [problemSaid]);

  // Also when the button that was pressed is far below it.
  const refusalRef = useRef<HTMLParagraphElement>(null);
  const refusalWords = refusal?.words;
  useEffect(() => {
    if (refusalWords) refusalRef.current?.scrollIntoView({ block: 'nearest' });
  }, [refusalWords]);

  // The bar grows with what it says: what is picked, or has the focus, stays above it.
  const scroller = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const pickedId = picked && `${picked.date} ${picked.start} ${picked.instructorId}`;
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.style.scrollPaddingBottom = `${(barRef.current?.offsetHeight ?? 0) + 8}px`;
  });
  // The keyboard came up: what is being typed in stays between it and the bar.
  useEffect(() => {
    const typing = document.activeElement;
    if (free && typing && typing.matches('input, textarea') && scroller.current?.contains(typing)) typing.scrollIntoView({ block: 'nearest' });
  }, [free]);
  useEffect(() => {
    if (!scroller.current) return;
    if (pickedId) scroller.current.querySelector('[data-picked]')?.scrollIntoView({ block: 'nearest' });
  }, [pickedId, view, wide]);

  // ---- What is said ------------------------------------------------------------------

  const what = `${lessonWords(duration, existingLesson?.lessonType ?? 'behind_wheel')}, ${address ? `pickup ${PLACE[at!.place]}` : 'no pickup address'}`;
  const atHome = at?.place === 'home';
  const warning = picked && today && student ? permitWarning(student.learnerPermitExpiration, picked.date, today) : null;
  const withWhom = askFor ? ` with ${active.find((i) => i.id === askFor)?.fullName ?? 'this instructor'}` : '';
  const target = times.target;
  const title = target && today ? weekTitle(target.start, target.end, today) : '';
  const weekTimes = shown?.week ? shown.times.filter((t) => t.date >= shown.week!.start && t.date <= shown.week!.end) : [];
  const shownTitle = shown && today ? (shown.week ? weekTitle(shown.week.start, shown.week.end, today) : weekTitle(shown.range.start, shown.range.end, today)) : '';
  const shownDay =
    [day, picked?.date, shown?.opensOn].find((d) => d && weekTimes.some((t) => t.date === d)) ?? weekTimes[0]?.date ?? '';

  const said =
    view !== 'times' && ready ? ''
    : times.busy ? 'Looking for open times'
    : times.answered && view === 'times' ? `${weekTimes.length === 0 ? 'No open times' : weekTimes.length === 1 ? '1 open time' : `${weekTimes.length} open times`}, ${shownTitle}`
    : '';

  // ---- Its parts ---------------------------------------------------------------------

  const failedToLoad = times.failedToLoad && (
    <div role="alert" className="page-card mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <p className="text-[15px] text-status-danger-text">The open times didn&apos;t load.</p>
      <Button variant="secondary" onClick={times.tryAgain}>Try again</Button>
    </div>
  );
  const toldMissing = missing && !details && (
    <div className="page-card mt-4 px-4 py-3">
      <p className="text-[15px] leading-5 text-tx-primary">{missing}</p>
      <Button variant="secondary" className={`mt-3 ${PILL}`} onClick={() => openDetails()}>Add the pickup address</Button>
    </div>
  );
  const told = (notice || gone) && (
    <p className={`mt-3 rounded-[18px] bg-accent-soft px-4 py-3 text-[15px] leading-5 text-primary ${WRAP}`} data-testid="booking-notice">
      {notice ?? `${gone} isn't teaching at the moment. These are everyone's times.`}
    </p>
  );
  const refusalSaid = refusal && [refusal.words, refusal.nextDay && `The next open day is ${weekdayAndDay(refusal.nextDay)}.`].filter(Boolean).join(' ');
  const refusalBox = refusalSaid && (
    <p ref={refusalRef} className={`scroll-mt-28 rounded-[18px] bg-status-warning-bg px-4 py-3 text-[15px] font-medium leading-5 text-status-warning-text ${WRAP}`} data-testid="booking-refusal">
      {refusalSaid}
    </p>
  );
  const menu = (
    <InstructorMenu
      shown={active.find((i) => i.id === askFor)?.fullName ?? (askFor ? 'One instructor' : 'Any instructor')}
      options={[{ id: '', label: 'Any instructor' }, ...active.map((i) => ({ id: i.id, label: i.fullName }))]}
      value={askFor}
      onChoose={chooseMenu}
    />
  );

  const openTimes = !today ? (
    settingsError ? (
      <div role="alert" className="page-card mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="text-[15px] text-status-danger-text">The school&apos;s own date didn&apos;t load.</p>
        <Button variant="secondary" onClick={() => void refreshSettings()}>Try again</Button>
      </div>
    ) : null
  ) : missing ? toldMissing : times.failedToLoad ? failedToLoad : !shown ? (
    <p className="flex items-center gap-2 py-8 text-[15px] text-tx-secondary" aria-hidden="true">
      <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Looking for open times
    </p>
  ) : (
    <>
      {shown.failed > 0 && (
        <p className={`mt-3 text-[15px] leading-5 text-tx-secondary ${WRAP}`}>
          Couldn&apos;t check {shown.failed} {shown.failed === 1 ? 'instructor' : 'instructors'}. These are the times of everyone else.
        </p>
      )}
      {weekTimes.length === 0 ? (
        <div className={`mt-4 ${times.busy ? 'opacity-50' : ''}`} aria-busy={times.busy}>
          {!wide && <div className="mb-4 flex justify-end">{menu}</div>}
          <p className={`text-[15px] leading-5 text-tx-primary ${WRAP}`}>No open times{withWhom}, {shownTitle}.</p>
          <div className="mt-3 flex flex-wrap gap-2.5">
            <Button variant="secondary" className={PILL} onClick={() => !times.busy && times.lookAhead()}>Look further ahead</Button>
            {askFor && <Button variant="secondary" className={PILL} onClick={() => chooseMenu('')}>Show any instructor</Button>}
          </div>
        </div>
      ) : wide ? (
        <WeekTimes dates={datesOf(shown.week!)} times={weekTimes} picked={picked} onPick={pick} busy={times.busy} today={today} />
      ) : (
        <DayTimes key={shown.week!.start} dates={datesOf(shown.week!)} times={weekTimes} picked={picked} onPick={pick} busy={times.busy} day={shownDay} onDay={setDay} menu={menu} />
      )}
    </>
  );
  const weekNav = target && !missing && (
    <WeekNav title={title} busy={times.busy} canGoBack={times.canGoBack} spread={!wide} onStep={(by) => { if (unanswered) return; setNotice(null); times.step(by); }} />
  );

  const noteBox = (folded?: boolean) => <NoteForInstructor value={notes} onChange={setNotes} folded={folded} />;
  const priceChange = moving && cost !== ownPrice && (
    <p className={`text-sm leading-[1.1875rem] text-tx-secondary ${WRAP}`}>
      The price will be {formatMoney(cost)}. It is {formatMoney(ownPrice)} now.{' '}
      <button type="button" className={`${LINK} !text-sm`} onClick={() => openDetails(true)}>Change the price</button>
    </p>
  );
  const problemLine = problemSaid && (
    <p ref={problemRef} tabIndex={-1} role="alert" className={`rounded-[18px] bg-status-danger-bg px-4 py-3 text-[15px] font-medium leading-5 text-status-danger-text focus:outline-none ${WRAP}`}>{problemSaid}</p>
  );
  const sendButton = moving ? (
    <Button className={BIG} loading={save.isPending} disabled={!ready} onClick={() => send(null)}>Move the lesson</Button>
  ) : unanswered ? (
    <Button className={BIG} loading={looking} onClick={checkNow}>Check now</Button>
  ) : picked ? (
    <LessonPaymentButtons payment={paymentPart} ready={ready} sending={sending} onBook={send} />
  ) : (
    <Button className={BIG} disabled>Book the lesson</Button>
  );
  const stillLooking = picked && !ready && !missing && !times.failedToLoad && (
    <p className="text-[15px] text-tx-secondary">Checking that this time is still open.</p>
  );
  const checks = unanswered ? null : (
    <>
      {stillLooking}
      <PermitWarning warning={warning} />
      {picked && <InstructorChoice options={picked.options} chosen={picked.instructorId} onChoose={chooseInstructor} />}
      {paying && <UnpaidFeeNote studentId={paying.id} />}
      {paying && picked && <LessonPayment payment={paymentPart} />}
      {priceChange}
      {noteBox(true)}
    </>
  );

  const detailsPanel = details && student && at && (
    <LessonDetails
      student={student}
      wide={wide}
      moving={moving}
      pickup={at}
      lastAddress={lastAddress}
      onPickup={(next) => {
        if (next.address !== address) setRefused([]);
        setPickup(next);
      }}
      missing={missing}
      duration={duration}
      ownLength={ownLength}
      onDuration={(next) => {
        if (next !== duration) setRefused([]);
        setDuration(next);
      }}
      price={cost}
      emptyPrice={moving ? ownPrice : 0}
      onPrice={setTypedPrice}
      number={moving ? undefined : { value: number, onChange: (value) => setTypedNumber({ value }) }}
      note={moving && !wide ? noteBox() : undefined}
      startWithMore={details.more}
      onClose={closeDetails}
    />
  );
  const movingFrom = existingLesson && (
    <div className={`page-card px-4 py-3 ${WRAP}`}>
      <p className="text-sm leading-[1.1875rem] text-tx-secondary">Now booked</p>
      <p className="text-base font-semibold leading-[1.375rem] text-tx-primary">{when({ date: toDateOnlyString(existingLesson.date), start: existingLesson.startTime })}</p>
      <p className="text-sm leading-[1.1875rem] text-tx-secondary">
        {[existingLesson.instructorName ?? everyone?.find((i) => i.id === existingLesson.instructorId)?.fullName, starting?.place === 'home' ? 'home' : existingLesson.pickupAddress && shortAddress(existingLesson.pickupAddress)].filter(Boolean).join(', ')}
      </p>
    </div>
  );

  const stillToBook = upToDate ? toBookWords(progress, 'left to book') : null;
  const heads: Record<typeof view, [string, string]> = {
    who: ['Book a lesson', 'Who is the lesson for?'],
    times: moving ? ['Move a lesson', name] : [`Book ${name}`, toBookWords(progress) ?? ''],
    check: ['Check and book', name],
    booked: ['', ''],
  };
  const [head, under] = heads[view];
  const headWords = (
    <div className={WRAP}>
      <h2 ref={heading} tabIndex={-1} className="text-[26px] font-semibold leading-8 tracking-tight text-tx-primary focus:outline-none">{head}</h2>
      {(under || progress?.track === 'hours') && <p className="min-h-5 text-[15px] leading-5 text-tx-secondary">{under}</p>}
    </div>
  );
  const closeButton = (
    <Button variant="secondary" aria-label="Close" onClick={close} className="!w-11 !px-0 !text-tx-primary">
      <X className="h-5 w-5" aria-hidden="true" />
    </Button>
  );
  const status = (
    <>
      <p role="status" className="sr-only">{[notice, said].filter(Boolean).join(' ')}</p>
      {/* Of its own: it is read out once, not again with every search. */}
      <p role="status" className="sr-only" data-testid="booking-refusal-said">{refusal?.settled ? refusalSaid : ''}</p>
    </>
  );

  // ---- A laptop: one wide window --------------------------------------------------------

  if (wide) {
    return dialog(
      <div data-modal className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="flex h-[min(calc(100dvh-48px),860px)] w-full max-w-[1300px] flex-col overflow-hidden rounded-[30px] bg-surface p-4 pl-6 shadow-[0_12px_48px_rgba(11,18,32,0.28)]">
          {status}
          <div className="flex items-start justify-between gap-4">
            {headWords}
            <div className="flex shrink-0 items-center gap-2">
              {chose && <Button variant="ghost" className="!text-primary" onClick={() => setStep('who')}>Another student</Button>}
              {closeButton}
            </div>
          </div>
          {refusalBox && <div className="mt-3">{refusalBox}</div>}
          <div className="mt-3 flex min-h-0 flex-1 gap-6">
            <div className="flex min-w-0 flex-1 flex-col">
              {movingFrom && <div className="mb-3 max-w-md rounded-[22px] border border-edge">{movingFrom}</div>}
              <div className="relative flex min-h-[44px] flex-wrap items-center justify-between gap-3 pb-2">
                {weekNav || <span />}
                <div className="flex min-w-0 gap-2">
                  {menu}
                  {!unanswered && (
                    <Button variant="secondary" className={PILL} aria-haspopup="dialog" aria-label={`Lesson details: ${lengthWords(duration)}, ${what.split(', ')[1]}`} onClick={() => openDetails()}>
                      {lengthWords(duration)}, {!address ? 'no address' : atHome ? 'home' : at?.place === 'saved' ? 'usual place' : 'another address'}
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  )}
                </div>
                {detailsPanel}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 pr-1">
                {told}
                {openTimes}
              </div>
            </div>
            <section aria-label={moving ? 'Check and move' : 'Check and book'} className="flex w-[360px] shrink-0 flex-col rounded-[26px] bg-appbg">
              <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-4">
                <div className={WRAP}>
                  <h3 className="text-xl font-semibold leading-7 text-tx-primary">{picked ? when(picked) : 'Pick a time'}</h3>
                  <p className="text-[15px] leading-5 text-tx-secondary">{what}</p>
                  {!atHome && address && <p className="text-sm leading-[1.1875rem] text-tx-secondary">{shortAddress(address)}</p>}
                </div>
                {checks}
              </div>
              <div className="space-y-3 p-4 pt-2">
                {problemLine}
                {sendButton}
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }

  // ---- A phone or a tablet: one thing at a time --------------------------------------------

  const chosenName = slot?.instructorName;
  const bar =
    view === 'booked' ? <BookedButtons onDone={close} onAnother={another} onReceipt={booked?.payment ? () => window.open(`/payments/${booked.payment!.id}/receipt`, '_blank', 'noopener') : undefined} />
    : view === 'check' ? <>{problemLine}{sendButton}</>
    : view === 'times' && picked ? (
      <>
        <p className={`px-1.5 text-base leading-[1.375rem] text-tx-secondary ${WRAP}`}>
          <strong className="font-semibold text-tx-primary">{when(picked)}</strong>{(!moving || picked.options.length === 1) && ` with ${chosenName}`}
        </p>
        {moving ? (
          <>
            {slot && picked.options.length > 1 && (
              <InstructorMenu
                className="w-full"
                shown={`With ${slot.instructorName}`}
                options={picked.options.map((o) => ({ id: o.instructorId, label: `${o.instructorName}, ${distanceWords(o, picked.options).toLowerCase()}` }))}
                value={picked.instructorId}
                onChoose={chooseInstructor}
              />
            )}
            <PermitWarning warning={warning} />
            {priceChange}
            {problemLine}
            {sendButton}
          </>
        ) : (
          <Button className={BIG} onClick={() => setStep('check')}>Continue</Button>
        )}
      </>
    ) : null;

  const summary = (first: string, second: string | null) => (
    <div className="page-card flex items-center justify-between gap-3 py-2.5 pl-4 pr-3">
      <div className={WRAP}>
        <p className="text-base font-semibold leading-[1.375rem] text-tx-primary">{first}</p>
        {second && <p className="text-sm leading-[1.1875rem] text-tx-secondary">{second}</p>}
        {view === 'check' && !atHome && address && <p className="text-sm leading-[1.1875rem] text-tx-secondary">{shortAddress(address)}</p>}
      </div>
      {!unanswered && <button type="button" className={LINK} aria-label="Change the lesson details" onClick={() => openDetails()}>Change</button>}
    </div>
  );

  return dialog(
    <div data-modal className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 md:p-4" style={free && { top: free.top, bottom: free.bottom }}>
      <div className="relative isolate flex h-full max-h-full w-full flex-col overflow-hidden bg-appbg md:h-[min(calc(100dvh-48px),860px)] md:max-w-[600px] md:rounded-[30px] md:shadow-[0_12px_48px_rgba(11,18,32,0.28)]">
        <PageGlow />
        {status}
        {view === 'booked' && isWindow && <div className="absolute right-[18px] top-6 z-[1]">{closeButton}</div>}
        <div key={view} ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [&>*]:shrink-0 pl-[max(18px,env(safe-area-inset-left,0px))] pr-[max(18px,env(safe-area-inset-right,0px))] pt-[calc(24px+env(safe-area-inset-top,0px)+var(--env-banner-h,0px))] md:pt-6">
          {view === 'booked' && booked ? (
            <Booked
              headingRef={heading}
              who={[name, stillToBook && `${stillToBook[0].toLowerCase()}${stillToBook.slice(1)}`].filter(Boolean).join(', ')}
              rows={booked.attempt.rows}
              money={[
                ...(booked.payment ? [{ name: 'Paid today', value: `${dollars(booked.payment.amount)}, ${getPaymentMethodLabel(booked.payment.paymentMethod)}` }] : []),
                ...(balance ? [{ name: 'Balance', value: balance.owed > 0 ? `${dollars(balance.owed)} owed` : balance.credit > 0 ? `${dollars(balance.credit)} credit` : 'Paid' }] : []),
              ]}
            />
          ) : (
            <>
              <div className="mb-5 flex items-center gap-3">
                {(before > 0 || !isWindow) && (
                  <Button variant="secondary" aria-label={before > 0 ? 'Back' : 'Close'} onClick={before > 0 ? goBack : close} className="!w-11 shrink-0 !px-0 !text-tx-primary">
                    <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                  </Button>
                )}
                {headWords}
                {isWindow && <div className="ml-auto shrink-0">{closeButton}</div>}
              </div>
              {refusalBox && <div className="mb-3">{refusalBox}</div>}
              {view === 'who' && <WhoStep text={who} onText={setWho} onChoose={chooseStudent} />}
              {view === 'times' && (
                <>
                  {movingFrom}
                  <div className={moving ? 'mt-3' : ''}>{summary(what, shortAddress(address) || null)}</div>
                  {told}
                  <div className="mt-3">{weekNav}</div>
                  {openTimes}
                </>
              )}
              {view === 'check' && picked && (
                <div className="space-y-4">
                  {summary(when(picked), what)}
                  {isClicked && <button type="button" className={`${LINK} !mt-2`} onClick={findAnother}>Find another time</button>}
                  {told}
                  {toldMissing}
                  {failedToLoad}
                  {checks}
                </div>
              )}
            </>
          )}
          {/* In the flow after everything else, so at the end it covers nothing. */}
          {bar && (
            <div ref={barRef} className="sticky bottom-0 -mx-1 mt-auto pb-[calc(14px+env(safe-area-inset-bottom,0px))] pt-5" data-testid="booking-bar">
              <div className="glass max-h-[75dvh] space-y-3 overflow-y-auto overscroll-contain rounded-[26px] p-3.5">{bar}</div>
            </div>
          )}
        </div>
        {detailsPanel}
      </div>
    </div>
  );
};
