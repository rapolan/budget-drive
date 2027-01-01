import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, Loader2, X } from 'lucide-react';
import { enrollmentsApi, instructorsApi, lessonsApi, studentsApi } from '@/api';
import { Button } from '@/components/common';
import { MoreBelow, useMoreBelow } from '@/components/common/MoreBelow';
import { PageGlow } from '@/components/layout/PageGlow';
import { useTenant } from '@/contexts/TenantContext';
import { useFormDialog } from '@/hooks/useFormDialog';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { roomFor, useStillPage, useVisibleArea } from '@/hooks/useVisibleArea';
import type { Instructor, Lesson, LessonPaymentInput, RankedTimeSlot, Student } from '@/types';
import { apiErrorCode, apiErrorMessage, apiErrorMeta } from '@/utils/apiErrorMessage';
import { distanceWords, lengthWords, lessonWords, listed, permitWarning, shortAddress, slotKey, type StartTime } from '@/utils/bookingTimes';
import { refusedTimeMessage, refusedTimesMessage } from '@/utils/conflictMessages';
import { notCounted } from '@/utils/lessonKind';
import { covers, datesOf, dayNumber, dayTitle, monthDay, shortWeekday, weekdayAndDay, weekOf, weekTitle } from '@/utils/lessonsCalendar';
import { toMinutes } from '@/utils/homeDay';
import { formatMoney } from '@/utils/moneyFormat';
import { extraLessonWords, extraWords, lessonsLeft, lessonsWords, toBookWords } from '@/utils/drivingHours';
import { getPaymentMethodLabel } from '@/utils/paymentMethods';
import { refreshPaymentViews } from '@/utils/refreshPaymentViews';
import { dollars, studentName } from '@/utils/studentCards';
import { ignoreSecondTap } from '@/utils/secondTap';
import { startPageOver } from '@/utils/startOfPage';
import { homeAddress, ownPickupAddress, resolvePickupZip, startingPickup, type Pickup } from '@/utils/studentPickupAddress';
import { format12Hour, toDateOnlyString } from '@/utils/timeFormat';
import { BIG, Booked, BookedButtons, InstructorChoice, LessonRows, NotBooked, NoteForInstructor, PermitWarning } from './Check';
import { findSaved, lessonsOf, paymentsOf, type Attempt, type Saved } from './attempts';
import { LessonChange } from './LessonChange';
import { LessonDetails } from './LessonDetails';
import { LessonPayment, LessonPaymentButtons, UnpaidFeeNote } from './LessonPayment';
import { InstructorMenu, LINK, WRAP } from './parts';
import { byDate, idOf, MOST_AT_ONCE, sameOptions, slotOf, usePickedDays, type Picked } from './picks';
import { DayTimes, WeekNav, WeekTimes } from './Times';
import { teacherFor } from './teacher';
import { WhoTeaches } from './WhoTeaches';
import { useBookingTimes, type Search } from './useBookingTimes';
import { useLessonPayment } from './useLessonPayment';
import { WhoStep } from './WhoStep';
import { logProblem } from '@/utils/logProblem';

interface EveryForm {
  /** Without one it asks first. */
  preselectedStudent?: Student;
  onBookingComplete?: (lessonId: string) => void;
  onCancel?: () => void;
  /** Gets the focus when the button that opened the form is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}
/** What a new lesson starts with from the student's last one: how long and where. Not who (§130). */
export type LastLesson = Pick<Lesson, 'id' | 'duration' | 'pickupAddress'>;
/**
 * How the form is opened (§130). Only a time that was clicked in the calendar comes with
 * an instructor: whose row it was in. A lesson that is moved has its own.
 */
export type BookingStart =
  | { lastLesson?: LastLesson | null; clicked?: never; existingLesson?: never }
  /** Straight to "Check and book". */
  | { clicked: { instructor: Instructor; date: string; start: string; end: string }; lastLesson?: never; existingLesson?: never }
  /** Moves this lesson, in place of booking a new one. */
  | { existingLesson: Lesson; lastLesson?: never; clicked?: never };
export type SmartBookingFormProps = EveryForm & BookingStart;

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
const clickedTime = ({ instructor, date, start, end }: NonNullable<BookingStart['clicked']>): Picked => ({
  date,
  start,
  options: [{
    date, startTime: start, endTime: end, startTimeLocal: start, endTimeLocal: end, instructorId: instructor.id, available: true,
    proximityScore: 0, instructorName: instructor.fullName, instructorZip: instructor.zipCode || null, comingFrom: 'home', outsideServiceArea: false,
  }],
  instructorId: instructor.id,
  foundWith: null,
});

/** "home", "Bayview High": the row of one of several has little room, and its "Change" has the whole address. */
const placeWords = ({ place, address }: Pickup) => (!address ? 'no address' : place === 'home' ? 'home' : address.split(',')[0].trim());

/** Why the last press added nothing. */
const FULL = 'Three lessons at once. Book these first, then tap Book another.';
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
 * book" is a step of its own. Up to three times can be picked; two or three are
 * booked together (§128, §129).
 */
export const SmartBookingForm: React.FC<SmartBookingFormProps> = ({
  preselectedStudent, lastLesson, clicked, existingLesson, onBookingComplete, onCancel, fallbackRef,
}) => {
  const moving = Boolean(existingLesson);
  const queryClient = useQueryClient();
  const clock = useSchoolClock();
  const today = clock.today;
  const { settings, error: settingsError, refreshSettings } = useTenant();
  const roomForWeek = useMediaQuery('(min-width: 1280px)');
  // Below that it fills the screen, and the round button of the header closes it.
  const isWindow = useMediaQuery('(min-width: 768px)');
  // Below it the keyboard only opens when somebody taps the field.
  const laptop = useMediaQuery('(min-width: 1024px)');
  const free = useVisibleArea();
  const shell = useRef<HTMLDivElement>(null);
  useStillPage(shell);

  // ---- What the lesson is ----------------------------------------------------

  const [found, setFound] = useState<Student | null>(null);
  const student = preselectedStudent ?? found;
  const [who, setWho] = useState('');

  const [pickup, setPickup] = useState<Pickup | null>(null);
  // Numeric columns arrive as strings ("60.00"), and the server adds with it.
  const from = existingLesson ?? lastLesson;
  const [ownLength] = useState((clicked ? toMinutes(clicked.end) - toMinutes(clicked.start) : Number(from?.duration)) || 120);
  const [duration, setDuration] = useState(ownLength);
  /** Who is in the menu: whoever a person chose there. Only a lesson that is moved starts with somebody, its own (§130). */
  const ownInstructor = existingLesson?.instructorId ?? '';
  const [instructorId, setInstructorId] = useState(ownInstructor);
  const [notes, setNotes] = useState('');
  /** In the order they were pressed. */
  const [picks, setPicks] = useState<Picked[]>(() => (clicked ? [clickedTime(clicked)] : []));
  /** Lesson 1, 2, 3. */
  const ordered = useMemo(() => [...picks].sort(byDate), [picks]);
  const several = picks.length > 1;
  /** The one that is picked, when it is one. */
  const picked = picks.length === 1 ? picks[0] : null;
  const isClicked = picked !== null && picked.foundWith === null;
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
  // The lesson that the length and the address came from; else the newest one that is loaded. One that didn't take place wasn't taught.
  const inTime = (l: Lesson) => toDateOnlyString(l.date) + l.startTime;
  const taughtLast = lastLesson ? lessons?.find((l) => l.id === lastLesson.id) : lessons && [...lessons].sort((a, b) => inTime(b).localeCompare(inTime(a)))[0];
  /** Who has this lesson now, or had the last one. Only said in "Who teaches?" (§130). */
  const teacherBefore = moving ? ownInstructor : taughtLast && counted?.includes(taughtLast) ? taughtLast.instructorId : null;
  // Only drives are planned lessons, so only they are counted (§121).
  const drives = counted?.filter((l) => !notCounted(l));
  const nextNumber = drives ? drives.length + 1 : null;
  const number = typedNumber ? typedNumber.value : nextNumber;

  // What it starts with follows the student when they are loaded again; what somebody chose doesn't.
  const starting = student && startingPickup(student, from?.pickupAddress || undefined);
  /** Of every lesson that has no place of its own. */
  const common = pickup ?? starting;
  // One that is left of several keeps its own.
  const at = picked?.pickup ?? common;
  const latest = counted?.filter((l) => l.pickupAddress?.trim()).sort((a, b) => inTime(b).localeCompare(inTime(a)))[0];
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

  // What is still to book is the server's to say (§122): as it is now, in lessons of this length, and once more after each booking.
  const live = useQuery({
    queryKey: ['students', student?.id, 'to-book', duration],
    queryFn: () => studentsApi.getById(student!.id, duration),
    // For an adult in a program there is nothing to ask. Who finished, or can't be booked, may have changed since the list was loaded (§135).
    enabled: Boolean(student) && !moving && (student?.progress?.track !== 'lessons' || Boolean(student.lessonBooking?.reason || student.lessonBooking?.extra)),
  });
  const upToDate = live.isSuccess && !live.isFetching;
  const latestStudent = live.data?.data ?? student;
  const progress = latestStudent?.progress;
  /** What a lesson booked now would be, by the server's rule (§135). */
  const booking = moving ? undefined : latestStudent?.lessonBooking;
  /** Nothing can be booked for them now, and what to do first. */
  const blocked = booking?.reason ?? null;
  const programId = booking ? booking.enrollmentId ?? undefined : latestStudent?.activeEnrollment?.id;

  const instructorsQuery = useQuery({ queryKey: ['instructors'], queryFn: () => instructorsApi.getAll(), staleTime: 5 * 60_000 });
  const everyone = instructorsQuery.data?.data;
  const active = everyone?.filter((i) => i.status === 'active') ?? [];
  // Somebody who has left can't be booked: the lesson's own instructor stays chosen only while they are here.
  const gone = instructorId && everyone && !active.some((i) => i.id === instructorId) ? (everyone.find((i) => i.id === instructorId)?.fullName ?? 'The instructor') : null;
  const askFor = gone ? '' : instructorId;

  // ---- Where in the form ------------------------------------------------------

  const [step, setStep] = useState<'who' | 'times' | 'check' | 'booked'>(!student ? 'who' : isClicked ? 'check' : 'times');
  const [details, setDetails] = useState<{ before: string; more: boolean } | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** A fourth time was pressed. */
  const [full, setFull] = useState(false);
  /** "Add lesson": on its way to the next open day after this one. */
  const [adding, setAdding] = useState<{ after: string; lookedAhead: boolean } | null>(null);
  /** The one whose "Change" is open. */
  const [changing, setChanging] = useState<string | null>(null);
  /** The time that "Who teaches?" is open for, and whether it was picked already (§130). */
  const [asking, setAsking] = useState<{ date: string; start: string; picked: boolean } | null>(null);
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
  const placeOf = (pick: Picked) => pick.pickup ?? common;
  const zipOf = (pick: Picked) => (pick.pickup && student ? resolvePickupZip(pick.pickup.address, student) : null) ?? commonZip;
  const commonZip = student && common && !(common.place === 'other' && !common.address.trim()) ? resolvePickupZip(common.address, student) : null;
  // The instructor menu only changes what is shown: a pick doesn't depend on it. Moving is one time, for whoever is chosen there.
  const keyWith = (zip: string | null) => JSON.stringify([student?.id, zip, duration]);
  const keyOf = (pick: Picked) => (moving ? searchKey : keyWith(zipOf(pick)));
  /** As the server counts them; null when it has no such number. */
  const left = moving ? null : lessonsLeft(progress);

  const paying = moving ? null : student;
  const paymentPart = useLessonPayment({
    studentId: student?.id ?? '', enrollmentId: paying ? programId : undefined, cost, count: Math.max(1, picks.length), duration, instructorId: askFor,
    // On a laptop it stands beside the times. Not while the details are open: it asks once, when they are done.
    enabled: picks.length > 0 && !details && !booked && !unanswered && (view === 'check' || wide),
  });
  // Booked without a payment, or looked up: the balance is asked for, never worked out here.
  const balanceQuery = useQuery({
    queryKey: ['payment-status', programId, 'booked', booked?.lessonId],
    queryFn: () => enrollmentsApi.getPaymentStatus(programId!, 0),
    enabled: booked !== null && !booked.balance && Boolean(paying && programId),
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

  // Not while the details are open: they are searched for once, when they are done.
  const looksUp = !blocked && (view === 'times' || step === 'check') && !isClicked && !details && !save.isPending && !save.isSuccess && !unanswered;
  const times = useBookingTimes({
    search,
    refused,
    excludeLessonId: existingLesson?.id,
    clock,
    startOn: clicked?.date,
    enabled: looksUp && (!instructorId || !instructorsQuery.isPending),
  });
  const { shown } = times;
  // One pick is held against the times on the screen, unless the menu leaves only one person's: who else is free then is known of its day (§130).
  const onScreen = moving || (picked !== null && !picked.pickup && !askFor);
  const together = !moving && picks.length > 0 && !isClicked;
  const days = usePickedDays({
    picks: together ? picks : [], studentId: student?.id ?? '', zip: commonZip, zipOf, addressOf: (p) => placeOf(p)?.address || null, duration, refused, clock, enabled: looksUp,
  });

  const slot = picked ? slotOf(picked) : undefined;
  const when = (time: { date: string; start: string }) => `${dayTitle(time.date, today ?? time.date)}, ${format12Hour(time.start)}`;
  /** One lesson looks like several: a row, with who and where in its "Change" (§129, §130). Not a clicked time on a laptop. */
  const oneRow = !moving && (wide || !roomForWeek);
  /** Every one was open with exactly these details. */
  const ready = !blocked && picks.length > 0 && picks.every(slotOf) && (isClicked || picks.every((p) => p.foundWith === keyOf(p)));
  const tell = (words: string) => setNotice((before) => (before?.includes(words) ? before : [before, words].filter(Boolean).join(' ')));
  const nameOf = (id: string) => everyone?.find((i) => i.id === id)?.fullName;
  /** Nobody else is put in their place (§130). With somebody in the menu, the time isn't on the screen for the others. */
  const notFree = (pick: Picked) => `${slotOf(pick)?.instructorName} isn't free on ${when(pick)} any more`;
  const whoElse = askFor ? 'Choose "Any instructor" to see who is.' : 'Press the time to choose somebody else.';
  /** Nothing is picked any more: back to the times, with the day of the last one. What was said about the booking goes with it, as the button it stood at is gone. */
  const noneLeft = (of: Picked) => {
    if (step !== 'times') {
      setDay(of.date);
      times.goTo(of.date);
    }
    setStep('times');
    setProblem(null);
  };

  // Every new answer is held against the time that is picked.
  useEffect(() => {
    if (!picked || !onScreen || isClicked || !times.answered || !shown || !covers(shown.range, { start: picked.date, end: picked.date })) return;
    const now = shown.times.find((t) => idOf(t) === idOf(picked));
    // Moving is for whoever is in the menu, once somebody is.
    const chosen = (moving && askFor) || picked.instructorId;
    const teacher = teacherFor(now?.options ?? [], chosen);
    if (now && teacher !== 'ask') {
      if (now.options === picked.options && picked.foundWith === keyOf(picked)) return;
      setPicks([{ ...picked, options: now.options, instructorId: teacher.instructorId, foundWith: keyOf(picked) }]);
      return;
    }
    const why =
      chosen !== picked.instructorId ? `${nameOf(chosen)} isn't free on ${when(picked)}. ${whoElse}`
      : now || (moving && askFor) ? `${notFree(picked)}. ${whoElse}`
      : `${when(picked)} isn't open any more. Pick another time.`;
    setPicks([]);
    tell([problem, why].filter(Boolean).join(' '));
    noneLeft(picked);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new answer, or other details, can change it
  }, [shown, times.answered, searchKey, picked, onScreen]);

  // The same for several, a day at a time: each is judged by the server next to the others. Whoever
  // isn't free any more is taken off with that lesson, and the others stay as they are.
  useEffect(() => {
    if (!together || !looksUp || onScreen) return;
    let next = picks;
    for (const date of new Set(picks.map((p) => p.date))) {
      const gone: { pick: Picked; open: boolean }[] = [];
      for (const pick of picks.filter((p) => p.date === date)) {
        const [shared, own] = [days.ofDay(date), days.from(date, zipOf(pick))];
        if (!shared.answered || !own.answered) continue;
        const same = (t: { date: string; start: string }) => idOf(t) === idOf(pick);
        const [near, all] = [own.times?.find(same)?.options ?? [], shared.times?.find(same)?.options ?? []];
        // Another place changes who is close, not who is free: nobody is lost by it.
        const options = [...near, ...all.filter((o) => !near.some((n) => n.instructorId === o.instructorId))];
        const teacher = teacherFor(options, pick.instructorId);
        if (teacher === 'ask') {
          gone.push({ pick, open: options.length > 0 });
          continue;
        }
        const right = keyOf(pick);
        if (pick.foundWith === right && sameOptions(options, pick.options)) continue;
        next = next.map((p) => (p === pick ? { ...pick, options, instructorId: teacher.instructorId, foundWith: right } : p));
      }
      // Two that are in each other's way are both gone: without the last one, the other may be fine.
      // Until that is known, nothing is booked with it.
      const last = gone[gone.length - 1];
      if (last) {
        next = next.filter((p) => p !== last.pick).map((p) => (gone.some((g) => g.pick === p) ? { ...p, foundWith: '' } : p));
        const more = next.length > 0;
        tell(
          last.open ? `${notFree(last.pick)}${more ? ', so that lesson was taken off' : ''}. ${whoElse}`
          : `${when(last.pick)} isn't open any more${more ? ', so it was taken off.' : '. Pick another time.'}`
        );
        if (!more) noneLeft(last.pick);
      }
    }
    if (next !== picks) setPicks(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new answer, or other details, can change it
  }, [days.version, picks, looksUp, together, onScreen]);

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

  // "Add lesson": the first open day after the last pick, once it is known. Nothing is picked by it.
  const [toDay, setToDay] = useState<string | null>(null);
  useEffect(() => {
    if (!adding || step !== 'times') return;
    // What went wrong is said by the times themselves, and after "Try again" it goes on from here.
    if (missing || !times.answered || !shown || shown.range.end <= adding.after) return;
    if (!shown.week && !adding.lookedAhead) {
      setAdding({ ...adding, lookedAhead: true });
      times.lookAhead();
      return;
    }
    setAdding(null);
    // Nowhere: what is on the screen says so, and how far it looked.
    if (shown.opensOn) {
      setDay(shown.opensOn);
      setToDay(shown.opensOn);
    }
  }, [adding, step, missing, times, shown]);
  const addLesson = () => {
    const { date } = ordered[ordered.length - 1];
    setFull(false);
    setNotice(null);
    setRefusal(null);
    setAdding({ after: date, lookedAhead: false });
    times.nextAfter(date);
  };

  const pickAt = (time: { date: string; start: string }) => picks.find((p) => idOf(p) === idOf(time));
  /** Who a press on a time picks: whoever a person chose in the menu, or the only one who is free (§130). */
  const teacherAt = (time: StartTime) => teacherFor(time.options, askFor || null);
  /** A picked one is asked about only when somebody else is free too. */
  const asks = (time: StartTime) => {
    if (unanswered) return false;
    const there = pickAt(time);
    return there ? there.options.length > 1 : (moving || picks.length < MOST_AT_ONCE) && teacherAt(time) === 'ask';
  };
  /** Something is picked, changed or taken off: what was said before is over. */
  const nowPicked = (next: Picked[], date: string) => {
    setPicks(next);
    if (!moving) setDay(date);
    setFull(false);
    setNotice(null);
    setProblem(null);
    setRefusal(null);
  };
  const pickWith = ({ date, start, options }: StartTime, { instructorId }: RankedTimeSlot) => {
    const time: Picked = { date, start, options, instructorId, foundWith: moving ? searchKey : keyWith(pickupZip) };
    nowPicked(moving ? [time] : [...picks, time], date);
  };
  const takeOff = (time: { date: string; start: string }) => nowPicked(picks.filter((p) => idOf(p) !== idOf(time)), time.date);
  const pick = (time: StartTime, event: React.MouseEvent<HTMLButtonElement>) => {
    if (unanswered) return;
    setAdding(null);
    const { date, start } = time;
    const teacher = teacherAt(time);
    if (asks(time)) {
      ignoreSecondTap(event.nativeEvent);
      // A tap gives a button no focus on an iPhone, and it comes back here when the window closes.
      event.currentTarget.focus({ preventScroll: true });
      setAsking({ date, start, picked: pickAt(time) !== undefined });
    } else if (!moving && pickAt(time)) takeOff(time);
    else if (!moving && picks.length >= MOST_AT_ONCE) setFull(true);
    else if (teacher !== 'ask') pickWith(time, teacher);
  };
  /** Somebody's name was pressed for a lesson that is picked. */
  const withTeacher = (pick: Picked, id: string): Picked => {
    const teacher = teacherFor(pick.options, id);
    return teacher === 'ask' ? pick : { ...pick, instructorId: teacher.instructorId };
  };
  const chooseInstructor = (id: string) => setPicks((now) => now.map((p) => withTeacher(p, id)));
  const changeOne = (id: string, more: Partial<Picked>) => setPicks((now) => now.map((p) => (idOf(p) === id ? { ...p, ...more } : p)));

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
    const slots = ordered.map(slotOf);
    if (!ready || sent.current || !slots.every((s) => s !== undefined)) return;
    sent.current = true;
    setProblem(null);
    setSending({ payment });
    // The server's own dates and wall-clock times, never worked out here (§7, §30).
    const lessons = slots.map((s, i) => ({
      instructorId: s.instructorId,
      date: s.date,
      startTime: `${s.startTimeLocal}:00`,
      endTime: `${s.endTimeLocal}:00`,
      pickupAddress: placeOf(ordered[i])?.address || null,
    }));
    const fields = { ...lessons[0], duration, notes: notes || undefined };
    const attempt: Attempt = {
      studentId: student!.id, payment, paymentsBefore: [], lessonsBefore: [],
      lessons: slots.map((s, i) => {
        const to = placeOf(ordered[i]);
        return {
          date: s.date, start: s.startTimeLocal, instructorId: s.instructorId, when: when(ordered[i]), instructor: s.instructorName,
          pickup: !to?.address ? 'No address' : to.place === 'home' ? 'Home' : shortAddress(to.address), place: to ? placeWords(to) : '',
        };
      }),
    };
    /** What the server answered, held against what was sent. */
    const answered = (id: string | undefined, more: Partial<Saved> = {}): Saved =>
      ({ attempt, lessonId: id || '', booked: attempt.lessons, leftOut: [], payment: null, balance: null, keptAsCredit: 0, ...more });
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
        const idsOf = async (list: Promise<{ id: string }[]>) => (await list).map(({ id }) => id);
        // For several an older lesson could be at one of the times: it must not be taken for one of these.
        [attempt.paymentsBefore, attempt.lessonsBefore] = await Promise.all([
          payment ? idsOf(paymentsOf(attempt.studentId)) : [], several ? idsOf(lessonsOf(attempt.studentId)) : [],
        ]);
        step = 'sent';
        try {
          if (several) {
            const { data } = await lessonsApi.createSeveral({ studentId: attempt.studentId, duration, cost, notes: notes || null, lessons, ...(payment && { payment }) });
            const leftOut = (data?.leftOut ?? []).flatMap(({ date, startTime, conflictType }) => {
              const lesson = attempt.lessons.find((l) => l.date === toDateOnlyString(date) && l.start === startTime.slice(0, 5));
              return lesson ? [{ lesson, conflictType }] : [];
            });
            return answered(data?.lessons[0]?.id, {
              leftOut, booked: attempt.lessons.filter((l) => !leftOut.some((o) => o.lesson === l)),
              payment: data?.payment ?? null, balance: data?.balance ?? null, keptAsCredit: Number(data?.keptAsCredit) || 0,
            });
          }
          const { data } = await lessonsApi.create({
            ...fields, lessonType: 'behind_wheel', cost, studentId: attempt.studentId, vehicleId: null, lessonNumber: booking?.extra ? null : number || null, ...(payment && { payment }),
          });
          return answered(data?.id, { payment: data?.payment ?? null, balance: data?.balance ?? null });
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
      logProblem(moving ? 'Error moving a lesson:' : 'Error booking a lesson:', err);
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
      if (apiErrorCode(err) === 'ALREADY_BOOKED') {
        // Somebody else, or another window, booked one of them for this student: the times are looked up again.
        setProblem(`${nothing} ${said}`);
        refresh();
      } else if (conflict) {
        const [{ date }] = ordered;
        const reasons = apiErrorMeta<{ leftOut?: { conflictType: string }[] }>(err)?.leftOut?.map((l) => l.conflictType) ?? [conflict];
        times.goTo(date);
        setRefused((before) => [...before, ...ordered.map((p) => slotKey(p.date, p.start, p.instructorId))]);
        setRefusal({ words: `${moving ? 'The lesson was not moved.' : nothing} ${several ? refusedTimesMessage(reasons, said) : refusedTimeMessage(conflict, said)}`, date });
        setPicks([]);
        setDay(date);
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
        // Their program may be another one by now (§135).
        if (!moving) queryClient.invalidateQueries({ queryKey: ['students', attempt.studentId, 'to-book'] });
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
      logProblem('Error looking for a booking:', err);
      setProblem("The check didn't work either. It may still have been booked.");
    } finally {
      lookingNow.current = false;
      setLooking(false);
    }
  };

  // ---- Going on, and back -------------------------------------------------------

  const openDetails = (more = false) => setDetails({ before: searchKey, more });
  const closeDetails = () => {
    if (details && details.before !== searchKey && picks.length > 0) {
      times.goTo(several ? (times.target?.start ?? ordered[0].date) : picks[0].date);
      // A clicked time is looked up like any other from here on.
      if (picked && isClicked) setPicks([{ ...picked, foundWith: '' }]);
    }
    if (details && details.before !== searchKey) setNotice(null);
    setDetails(null);
  };
  const chooseMenu = (id: string) => {
    if (unanswered) return;
    setInstructorId(id);
    setNotice(null);
    if (several) times.goTo(times.target?.start ?? ordered[0].date);
    else if (picked) times.goTo(picked.date);
  };
  const goOnWith = (next: Student) => {
    if (next.id !== found?.id) {
      setRefused([]);
      notFound.current = [];
      paymentPart.clear();
      setPickup(null);
      setFull(false);
      if (!isClicked) setPicks([]);
    }
    setFound(next);
    setStep(isClicked ? 'check' : 'times');
  };
  // Another student clears everything: several picks aren't lost without asking.
  const chooseStudent = (next: Student) => (several && next.id !== found?.id ? leaveFor(() => goOnWith(next)) : goOnWith(next));
  const findAnother = () => {
    if (picked) setDay(picked.date);
    setPicks([]);
    setStep('times');
  };
  const finishChange = (one: Picked, id: string, where: Pickup) => {
    setChanging(null);
    const pressed = withTeacher(one, id);
    // They were free when their name was pressed, and "Change" was still open when they weren't any more.
    const stays = pressed.instructorId !== id;
    if (stays) setNotice(`${nameOf(id)} isn't free on ${when(one)} any more. The lesson is still with ${slotOf(one)?.instructorName}.`);
    const blank = where.place === 'other' && !where.address.trim();
    if (!several && !one.pickup) {
      // The only one: its place is the place of all lessons, as in the lesson details, so the next one that is added has it too.
      chooseInstructor(id);
      if (blank || (where.place === at?.place && where.address === address)) return;
      if (where.address !== address) setRefused([]);
      setPickup(where);
      if (student && resolvePickupZip(where.address, student) === pickupZip) return;
      if (!stays) setNotice(null);
      times.goTo(one.date);
      // A clicked time is looked up like any other from here on.
      if (isClicked) changeOne(idOf(one), { foundWith: '' });
      return;
    }
    const own = blank ? one.pickup : where.place === common?.place && where.address === common.address ? undefined : where;
    // The time stays: another place only asks again who is close.
    changeOne(idOf(one), { pickup: own, instructorId: pressed.instructorId });
  };
  /** What gets the focus once a row is gone: the row after it, or the heading. */
  const focusNext = useRef<string | null>(null);
  const removeOne = (one: Picked) => {
    const rest = ordered.filter((p) => p !== one);
    const next = rest[Math.min(ordered.indexOf(one), rest.length - 1)];
    if (!next) setStep('times');
    focusNext.current = next && (rest.length > 1 || oneRow) ? idOf(next) : 'heading';
    setChanging(null);
    setNotice(null);
    setProblem(null);
    setPicks(picks.filter((p) => p !== one));
  };

  // Lands on the times without a ZIP: that is asked for first, and nothing is searched.
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (step !== 'times' || !student || askedFor.current === student.id) return;
    askedFor.current = student.id;
    if (missing && !blocked) setDetails({ before: searchKey, more: false });
  }, [step, student, missing, blocked, searchKey]);

  // What it opened with, or kept for another lesson: only something else is unsaved (§116).
  const now = { studentId: student?.id ?? '', address: common?.address ?? '', duration, instructorId, notes: notes.trim(), cost };
  const [kept, setKept] = useState<typeof now | null>(null);
  const opened = kept ?? {
    studentId: preselectedStudent?.id ?? '', address: starting?.address ?? '', duration: ownLength, instructorId: ownInstructor, notes: '', cost: ownPrice,
  };
  const changed =
    (Object.keys(now) as (keyof typeof now)[]).some((key) => now[key] !== opened[key]) ||
    (!student && who.trim() !== '') ||
    paymentPart.touched ||
    (typedNumber !== null && typedNumber.value !== nextNumber);

  const startOver = () => {
    sent.current = false;
    save.reset();
    setPicks([]);
    setTypedNumber(null);
    setNotice(null);
    setFull(false);
    setDay(null);
    paymentPart.clear();
    setBooked(null);
    setStep('times');
  };
  const another = () => {
    if (!booked) return;
    startOver();
    setNotes('');
    setTypedPrice(null);
    setKept({ ...now, notes: '', cost: ownPrice });
    times.startAfter(booked.booked[booked.booked.length - 1].date);
  };
  /** For the ones that were not free: on their day, with the same length, price and note, and new numbers for the payment. */
  const retry = () => {
    if (!booked) return;
    const out = booked.leftOut.map((o) => o.lesson);
    const places = out.map((l) => picks.find((p) => idOf(p) === idOf(l))?.pickup);
    startOver();
    // Its own place goes with it.
    const own = places.every((p) => p?.address === places[0]?.address) ? places[0] : undefined;
    if (own) setPickup(own);
    setKept({ ...now, address: own?.address ?? now.address });
    setRefused((before) => [...before, ...out.map((l) => slotKey(l.date, l.start, l.instructorId))]);
    setRefusal({ words: out.length === 1 ? `${out[0].when} was not free. Pick another time.` : `${listed(out.map((l) => l.when))} were not free. Pick other times.`, date: out[0].date });
    setDay(out[0].date);
    times.goTo(out[0].date);
  };

  // Not to another student while it isn't known whether this one is booked.
  const chose = !preselectedStudent && !unanswered;
  const before = step === 'booked' || step === 'who' ? 0 : (chose ? 1 : 0) + (view === 'check' && !isClicked ? 1 : 0);
  const goBack = () => {
    setProblem(null);
    setStep(view === 'check' && !isClicked ? 'times' : 'who');
  };
  const name = student ? studentName(student) : '';
  const { close, leaveFor, dialog } = useFormDialog({
    label: `${moving ? 'Move' : 'Book'} a lesson${name && ` for ${name}`}`,
    // Booked: there is nothing left to lose.
    dirty: !booked && (changed || (picks.length > 0 && !isClicked)),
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
    if (view !== 'who' || !laptop) heading.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another step, not a tablet that is turned
  }, [view]);
  // It opens with "Who is the lesson for?": the dialog has taken the focus, and here the field doesn't get it.
  useEffect(() => {
    if (view === 'who' && !laptop) setTimeout(() => heading.current?.focus({ preventScroll: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);
  const problemRef = useRef<HTMLParagraphElement>(null);
  const problemSaid = problem ?? (unanswered && !looking ? 'No answer came back. It may have been booked.' : null);
  useEffect(() => {
    if (problemSaid) problemRef.current?.focus();
  }, [problemSaid]);

  const panelHeading = useRef<HTMLHeadingElement>(null);
  const panelScroller = useRef<HTMLDivElement>(null);
  const moreInPanel = useMoreBelow(panelScroller);
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    // After "Change" has given the focus back to what opened it, which may be gone.
    setTimeout(() => {
      if (id === 'heading') (wide ? panelHeading : heading).current?.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>(`[data-change="${id}"]`)?.focus();
    });
  }, [picks, wide]);

  // The day that "Add lesson" went to, with the first of its times.
  useEffect(() => {
    if (!toDay) return;
    const there = scroller.current?.querySelector<HTMLElement>(`[data-day-heading="${toDay}"]`);
    if (!there) return;
    setToDay(null);
    there.focus({ preventScroll: true });
    scroller.current?.querySelector('[data-time]')?.scrollIntoView({ block: 'nearest' });
    there.scrollIntoView({ block: 'nearest' });
  }, [toDay, shown]);

  // Also when the button that was pressed is far below it.
  const refusalRef = useRef<HTMLParagraphElement>(null);
  const refusalWords = refusal?.words;
  useEffect(() => {
    if (refusalWords) refusalRef.current?.scrollIntoView({ block: 'nearest' });
  }, [refusalWords]);

  // The bar grows with what it says: what is picked, or has the focus, stays above it.
  const scroller = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const newest = picks[picks.length - 1];
  const pickedId = newest && `${idOf(newest)} ${several ? '' : newest.instructorId}`;
  const howMany = useRef(picks.length);
  useLayoutEffect(() => {
    if (!scroller.current) return;
    const height = barRef.current?.offsetHeight ?? 0;
    // Large text on a small phone: with less than 120px left above it, it stands at the end instead (§129).
    const { paddingTop } = getComputedStyle(scroller.current);
    const floats = height === 0 || scroller.current.clientHeight - (parseFloat(paddingTop) || 0) - height >= 120;
    if (barRef.current) barRef.current.style.position = floats ? '' : 'static';
    scroller.current.style.scrollPaddingBottom = `${(floats ? height : 0) + 8}px`;
  });
  // The keyboard came up: what is being typed in stays between it and the bar.
  useEffect(() => {
    const typing = document.activeElement;
    if (free && typing && typing.matches('input, textarea') && scroller.current?.contains(typing)) typing.scrollIntoView({ block: 'nearest' });
  }, [free]);
  useEffect(() => {
    const takenOff = picks.length < howMany.current;
    howMany.current = picks.length;
    if (!scroller.current || !pickedId || takenOff) return;
    scroller.current.querySelector(`[data-picked="${pickedId.slice(0, 16)}"]`)?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new pick, not one less
  }, [pickedId, view, wide]);

  // ---- What is said ------------------------------------------------------------------

  const what = `${lessonWords(duration, existingLesson?.lessonType ?? 'behind_wheel')}, ${address ? `pickup ${PLACE[at!.place]}` : 'no pickup address'}`;
  const atHome = at?.place === 'home';
  const shortWhat = `${lengthWords(duration)}, ${!address ? 'no address' : atHome ? 'home' : at?.place === 'saved' ? 'usual place' : 'another address'}`;
  const warning = today && student
    ? ordered.map((p, i) => permitWarning(student.learnerPermitExpiration, p.date, today, several ? `lesson ${i + 1}` : undefined)).find((w) => w !== null) ?? null
    : null;
  const withWhom = askFor ? ` with ${active.find((i) => i.id === askFor)?.fullName ?? 'this instructor'}` : '';
  const target = times.target;
  const title = target && today ? weekTitle(target.start, target.end, today) : '';
  const inWeek = (t: { date: string }) => Boolean(shown?.week && t.date >= shown.week.start && t.date <= shown.week.end);
  const openInWeek = shown?.times.filter(inWeek) ?? [];
  // On a day with a pick, only what goes together with it (§128); the picks themselves always, whoever the menu shows.
  const nextToPicks = (all: StartTime[]): StartTime[] => {
    if (!together) return all;
    let list = all;
    for (const date of new Set(picks.filter(inWeek).map((p) => p.date))) {
      const checked = days.ofDay(date).times;
      if (!checked) continue;
      const shownOf = (t: StartTime) => ({ ...t, options: t.options.filter((o) => !askFor || o.instructorId === askFor) });
      list = [...list.filter((t) => t.date !== date), ...checked.map(shownOf).filter((t) => t.options.length > 0)];
    }
    for (const p of picks.filter(inWeek)) {
      const there = list.find((t) => idOf(t) === idOf(p));
      if (!there?.options.some((o) => o.instructorId === p.instructorId)) list = [...list.filter((t) => t !== there), { date: p.date, start: p.start, options: p.options }];
    }
    return list.sort(byDate);
  };
  const weekTimes = nextToPicks(openInWeek);
  /** Until the server has said what goes together with a pick, nothing else on its day can be picked. */
  const shut = together && looksUp ? [...new Set(picks.map((p) => p.date))].filter((date) => !days.ofDay(date).answered) : [];
  // Only where something of that day can still be picked: else "Tap another day" says enough (§129).
  const fewer = picks.length >= MOST_AT_ONCE ? [] : [...new Set(openInWeek.filter((t) => !weekTimes.some((w) => idOf(w) === idOf(t))).map((t) => t.date))]
    .filter((date) => weekTimes.some((t) => t.date === date && !picks.some((p) => idOf(p) === idOf(t))));

  // ---- "Who teaches?" (§130) -------------------------------------------------------------

  const askedTime = asking && !asking.picked ? weekTimes.find((t) => idOf(t) === idOf(asking)) : undefined;
  const askedPick = asking?.picked ? pickAt(asking) : undefined;
  const asked = askedTime ?? askedPick;
  const timesShown = view === 'times' && shown !== null && !missing && !times.failedToLoad && !(asking && days.ofDay(asking.date).failed);
  /** It says what is true: the time is gone, or can't be looked up. */
  const askedInVain = asking !== null && (!asked || !timesShown || unanswered !== null);
  const toldRef = useRef<HTMLParagraphElement>(null);
  const showTold = useRef(false);
  useEffect(() => {
    if (!asking || !askedInVain) return;
    setAsking(null);
    if (!timesShown) return;
    showTold.current = true;
    // One that was picked is taken off by the answer itself, which says so.
    if (!asking.picked) setNotice(`${when(asking)} isn't open any more. Pick another time.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only what is open, and whether it still can be
  }, [asking, askedInVain, timesShown]);
  // It stands above the times, which may be scrolled down.
  useEffect(() => {
    if (!showTold.current || !toldRef.current) return;
    showTold.current = false;
    toldRef.current.scrollIntoView({ block: 'nearest' });
  }, [notice, asking]);
  const chooseAsked = (id: string) => {
    setAsking(null);
    if (askedTime) {
      const teacher = teacherFor(askedTime.options, id);
      return teacher === 'ask' ? undefined : pickWith(askedTime, teacher);
    }
    if (!askedPick || askedPick.instructorId === id) return;
    changeOne(idOf(askedPick), withTeacher(askedPick, id));
    setNotice(null);
    setFull(false);
  };
  const whoTeaches = asking && asked && !askedInVain && (
    <WhoTeaches
      title={askedPick && !moving ? `Lesson ${ordered.indexOf(askedPick) + 1}` : 'Who teaches?'}
      when={when(asking)}
      timeId={idOf(asking)}
      wide={wide}
      options={asked.options}
      chosen={askedPick?.instructorId}
      teaches={(id) => (moving ? [] : ordered.flatMap((p, i) => (p.instructorId === id && p !== askedPick ? [i + 1] : [])))}
      known={(id) => (id !== teacherBefore ? null : moving ? 'teaches it now' : 'taught last time')}
      busy={times.busy || (!askedPick && shut.includes(asking.date))}
      fallbackRef={heading}
      onChoose={chooseAsked}
      onRemove={askedPick && !moving ? () => { setAsking(null); takeOff(askedPick); } : undefined}
      onClose={() => setAsking(null)}
    />
  );
  /** For the times on the screen: each picked one says who it is with. */
  const pickedTimes = ordered.map((p) => ({ date: p.date, start: p.start, who: slotOf(p)?.instructorName }));

  const shownTitle = shown && today ? (shown.week ? weekTitle(shown.week.start, shown.week.end, today) : weekTitle(shown.range.start, shown.range.end, today)) : '';
  const shownDay =
    [day, newest?.date, shown?.opensOn].find((d) => d && weekTimes.some((t) => t.date === d)) ?? weekTimes[0]?.date ?? '';

  /** What can be picked next: "lesson 2". */
  const next = !moving && picks.length > 0 && picks.length < MOST_AT_ONCE && !unanswered ? `lesson ${picks.length + 1}` : null;
  const calm = Boolean(booking?.extra);
  const extra =
    moving || blocked ? null
    : calm ? extraLessonWords(picks.length, student?.firstName || name)
    : upToDate ? extraWords(progress, picks.length, student?.firstName || name) : null;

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
  const daysFailed = days.failed && !times.failedToLoad && (
    <div role="alert" className="page-card mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <p className={`text-[15px] text-status-danger-text ${WRAP}`}>Couldn&apos;t check which times go together with what is picked.</p>
      <Button variant="secondary" onClick={days.tryAgain}>Try again</Button>
    </div>
  );
  const toldMissing = missing && !details && (
    <div className="page-card mt-4 px-4 py-3">
      <p className="text-[15px] leading-5 text-tx-primary">{missing}</p>
      <Button variant="secondary" className={`mt-3 ${PILL}`} onClick={() => openDetails()}>Add the pickup address</Button>
    </div>
  );
  const told = (notice || gone) && (
    <p ref={toldRef} className={`mt-3 rounded-[18px] bg-accent-soft px-4 py-3 text-[15px] leading-5 text-primary ${WRAP}`} data-testid="booking-notice">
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

  const extraBox = <PermitWarning warning={extra && { bold: extra.bold, rest: ` ${extra.rest}` }} testId="booking-extra" calm={calm} />;
  /** In place of the times, and of everything that would be looked up or paid. */
  const blockedBox = blocked && (
    <p role="alert" data-testid="booking-blocked" className={`mt-4 rounded-[18px] bg-accent-soft px-4 py-3 text-[15px] leading-5 text-tx-primary ${WRAP}`}>{blocked}</p>
  );
  // Under the times: on a phone those of a day that has a pick.
  const nextLine = next && weekTimes.length > 0 && (wide || picks.some((p) => p.date === shownDay)) && (
    <p className={`mt-3 rounded-[18px] bg-accent-soft px-4 py-3 text-[15px] font-semibold leading-5 text-primary ${WRAP}`}>
      {wide ? 'Pick another time' : 'Tap another day'} for {next}.
    </p>
  );

  const openTimes = !today ? (
    settingsError ? (
      <div role="alert" className="page-card mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="text-[15px] text-status-danger-text">The school&apos;s own date didn&apos;t load.</p>
        <Button variant="secondary" onClick={() => void refreshSettings()}>Try again</Button>
      </div>
    ) : null
  ) : blocked ? blockedBox : missing ? toldMissing : times.failedToLoad ? failedToLoad : !shown ? (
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
      {daysFailed}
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
        <WeekTimes dates={datesOf(shown.week!)} times={weekTimes} picked={pickedTimes} numbered={!moving} shut={shut} onPick={pick} asks={asks} busy={times.busy} today={today} />
      ) : (
        <DayTimes key={shown.week!.start} dates={datesOf(shown.week!)} times={weekTimes} picked={pickedTimes} numbered={!moving} shut={shut} onPick={pick} asks={asks} busy={times.busy} day={shownDay} onDay={setDay} menu={menu} />
      )}
      {nextLine}
      {(wide ? fewer.length > 0 : fewer.includes(shownDay)) && (
        <p className={`mt-3 text-[15px] leading-5 text-tx-secondary ${WRAP}`} data-testid="booking-fewer">
          Some times{wide && ` on ${listed(fewer.map((d) => `${shortWeekday(d)} ${dayNumber(d)}`))}`} are not shown: they don&apos;t go together with what is picked.
        </p>
      )}
    </>
  );
  const weekNav = target && !missing && !blocked && (
    <WeekNav title={title} busy={times.busy} canGoBack={times.canGoBack} spread={!wide} onStep={(by) => { if (unanswered) return; setNotice(null); setFull(false); setAdding(null); times.step(by); }} />
  );

  const noteBox = (folded?: boolean) => <NoteForInstructor value={notes} onChange={setNotes} folded={folded} several={several} />;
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
  ) : picks.length > 0 ? (
    <LessonPaymentButtons payment={paymentPart} ready={ready} sending={sending} onBook={send} />
  ) : (
    <Button className={BIG} disabled>Book the lesson</Button>
  );
  const stillLooking = !blocked && picks.length > 0 && !ready && !missing && !times.failedToLoad && !days.failed && (
    <p className="text-[15px] text-tx-secondary">Checking that {several ? 'these times are' : 'this time is'} still open.</p>
  );
  const checks = unanswered || blocked ? null : (
    <>
      {stillLooking}
      <PermitWarning warning={warning} />
      {picked && !oneRow && <InstructorChoice options={picked.options} chosen={picked.instructorId} onChoose={chooseInstructor} />}
      {paying && <UnpaidFeeNote studentId={paying.id} />}
      {paying && picks.length > 0 && <LessonPayment payment={paymentPart} />}
      {priceChange}
      {noteBox(true)}
    </>
  );

  const rows = (several || (picked && oneRow)) && (
    <LessonRows
      rows={ordered.map((p) => ({ id: idOf(p), when: when(p), text: [slotOf(p)?.instructorName, common && placeWords(placeOf(p) ?? common)].filter(Boolean).join(', ') }))}
      onChange={unanswered || save.isPending ? undefined : setChanging}
    />
  );
  const one = ordered.find((p) => idOf(p) === changing);
  const changePanel = one && student && common && !unanswered && (
    <LessonChange
      title={`Lesson ${ordered.indexOf(one) + 1}`}
      when={when(one)}
      student={student}
      wide={wide}
      options={one.options}
      instructorId={one.instructorId}
      pickup={one.pickup ?? common}
      lastAddress={lastAddress}
      onDone={(id, where) => finishChange(one, id, where)}
      onRemove={() => removeOne(one)}
      onMore={several ? undefined : (id, where) => { finishChange(one, id, where); openDetails(true); }}
    />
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
        if (picked?.pickup) changeOne(idOf(picked), { pickup: next });
        else setPickup(next);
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
      number={moving || several || booking?.extra ? undefined : { value: number, onChange: (value) => setTypedNumber({ value }) }}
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

  const bookedSeveral = booked !== null && booked.attempt.lessons.length > 1;
  const stillToBook = upToDate ? toBookWords(progress, 'left to book', !bookedSeveral) : null;
  const howManyLeft = left !== null ? `${lessonsWords(left)} left` : toBookWords(progress);
  const pickWords =
    unanswered || moving ? (toBookWords(progress) ?? '')
    : picks.length > 0 && !wide ? (
      left === null || picks.length > left ? `${lessonsWords(picks.length)} picked`
      : picks.length === 1 ? `Lesson 1 of ${left} picked`
      : `${picks.length} of ${left} lessons picked`
    )
    : picks.length > 0 && howManyLeft ? howManyLeft
    : blocked ? ''
    : `${howManyLeft ? `${howManyLeft}. ` : ''}Pick one time or more.`;
  const heads: Record<typeof view, [string, string]> = {
    who: ['Book a lesson', 'Who is the lesson for?'],
    times: moving ? ['Move a lesson', name] : [`Book ${name}`, pickWords],
    check: ['Check and book', several ? `${name}, ${lessonsWords(picks.length)}` : name],
    booked: ['', ''],
  };
  const [head, under] = heads[view];
  const headWords = (
    // Beside each other in a low laptop window.
    <div className={`${WRAP} low:flex low:min-h-[44px] low:flex-wrap low:items-center low:gap-x-3`}>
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
      <p role="status" className="sr-only">{[notice, full && FULL, view === 'times' && extra && `${extra.bold} ${extra.rest}`, said].filter(Boolean).join(' ')}</p>
      {/* Of its own: it is read out once, not again with every search. */}
      <p role="status" className="sr-only" data-testid="booking-refusal-said">{refusal?.settled ? refusalSaid : ''}</p>
    </>
  );

  // ---- A laptop: one wide window --------------------------------------------------------

  if (wide) {
    return dialog(
      // Its padding keeps it clear of the TEST bar; the window is as high as what is left (§131).
      <div ref={shell} data-modal className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 pb-6 pt-[calc(24px+var(--env-banner-h,0px))] low:pb-2 low:pt-[calc(8px+var(--env-banner-h,0px))]">
        <div data-booking-window className="flex h-full max-h-[860px] w-full max-w-[1300px] flex-col overflow-hidden rounded-[30px] bg-surface p-4 pl-6 low:py-3 shadow-[0_12px_48px_rgba(11,18,32,0.28)]">
          {status}
          <div className="flex items-start justify-between gap-4">
            {headWords}
            <div className="flex shrink-0 items-center gap-2">
              {chose && <Button variant="ghost" className="!text-primary" onClick={() => setStep('who')}>Another student</Button>}
              {closeButton}
            </div>
          </div>
          {refusalBox && <div className="mt-3">{refusalBox}</div>}
          <div className="mt-3 flex min-h-0 flex-1 gap-6 low:mt-2 low:gap-5">
            <div className="flex min-w-0 flex-1 flex-col">
              {movingFrom && <div className="mb-3 max-w-md rounded-[22px] border border-edge">{movingFrom}</div>}
              <div className="relative flex min-h-[44px] flex-wrap items-center justify-between gap-3 pb-2">
                {weekNav || <span />}
                <div className="flex min-w-0 gap-2">
                  {!blocked && menu}
                  {!unanswered && !blocked && (
                    <Button variant="secondary" className={PILL} aria-haspopup="dialog" aria-label={`Lesson details: ${lengthWords(duration)}, ${what.split(', ')[1]}`} onClick={() => openDetails()}>
                      {shortWhat}
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  )}
                </div>
                {detailsPanel}
              </div>
              {full && <p className={`mb-2 rounded-[18px] bg-accent-soft px-4 py-3 text-[15px] leading-5 text-primary ${WRAP}`} data-testid="booking-full">{FULL}</p>}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 pr-2">
                {told}
                {openTimes}
              </div>
            </div>
            {!blocked && <section aria-label={moving ? 'Check and move' : 'Check and book'} className="relative flex w-[360px] shrink-0 flex-col rounded-[26px] bg-appbg low:w-[384px]">
              <div className="relative flex min-h-0 flex-1 flex-col">
                <div ref={panelScroller} className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-4 low:space-y-2 low:px-3 low:pb-2 low:pt-2">
                  <div className={rows ? 'flex flex-wrap items-baseline justify-between gap-x-3' : WRAP}>
                    <h3 ref={panelHeading} tabIndex={-1} className="text-xl font-semibold leading-7 text-tx-primary focus:outline-none low:leading-6">{rows ? lessonsWords(picks.length) : picked ? when(picked) : 'Pick a time'}</h3>
                    {rows ? (
                      left !== null && left > picks.length && <p className="text-sm leading-[1.1875rem] text-tx-secondary">{left - picks.length} more to book</p>
                    ) : (
                      <>
                        <p className="text-[15px] leading-5 text-tx-secondary">{what}</p>
                        {!atHome && address && <p className="text-sm leading-[1.1875rem] text-tx-secondary">{shortAddress(address)}</p>}
                      </>
                    )}
                  </div>
                  {rows}
                  {extraBox}
                  {checks}
                </div>
                {moreInPanel && <MoreBelow on="appbg" />}
              </div>
              <div className="shrink-0 space-y-3 p-4 pt-2 low:space-y-2 low:px-3 low:pb-3 low:pt-2">
                {problemLine}
                {sendButton}
              </div>
              {changePanel}
            </section>}
          </div>
        </div>
        {whoTeaches}
      </div>
    );
  }

  // ---- A phone or a tablet: one thing at a time --------------------------------------------

  const chosenName = slot?.instructorName;
  const pickedDates = [...new Set(ordered.map((p) => p.date))];
  const oneWeek = pickedDates.every((d) => weekOf(d).start === weekOf(pickedDates[0]).start);
  const pickedDays = pickedDates.map((d) => (oneWeek ? shortWeekday(d) : monthDay(d)));
  const fullLine = full && <p className={`px-1.5 text-[15px] leading-5 text-primary ${WRAP}`} data-testid="booking-full">{FULL}</p>;
  const goOn = (
    <div className="flex flex-wrap gap-2">
      {next && !missing && <Button variant="secondary" className={`${BIG} !w-auto flex-1 !text-tx-primary`} loading={adding !== null && times.busy} onClick={addLesson}>Add {next}</Button>}
      <Button className={`${BIG} !w-auto flex-1`} onClick={() => setStep('check')}>Continue</Button>
    </div>
  );
  const bar =
    view === 'booked' ? <BookedButtons onDone={close} onAnother={another} onRetry={booked && booked.leftOut.length > 0 ? retry : undefined} onReceipt={booked?.payment ? () => window.open(`/payments/${booked.payment!.id}/receipt`, '_blank', 'noopener') : undefined} />
    : view === 'check' ? <>{problemLine}{sendButton}</>
    : blocked ? null
    : view === 'times' && several ? (
      <>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-1.5 text-base leading-[1.375rem]">
          <p className="font-semibold text-tx-primary">{lessonsWords(picks.length)} picked</p>
          <p className={`text-tx-secondary ${WRAP}`}>{listed(pickedDays)}</p>
        </div>
        {fullLine}
        {goOn}
      </>
    )
    : view === 'times' && picked ? (
      <>
        {moving ? (
          <>
            <p className={`px-1.5 text-base leading-[1.375rem] text-tx-secondary ${WRAP}`}>
              <strong className="font-semibold text-tx-primary">{when(picked)}</strong>{picked.options.length === 1 && ` with ${chosenName}`}
            </p>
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
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-1.5 text-base leading-[1.375rem]">
              <p className={`font-semibold text-tx-primary ${WRAP}`}>{when(picked)}</p>
              <p className={`text-tx-secondary ${WRAP}`}>with {chosenName?.split(' ')[0]}</p>
            </div>
            {goOn}
          </>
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

  // Something is picked: the times stay in sight, also on a small phone.
  const smallSummary = (
    <div className="-mb-2.5 -mt-3 flex items-center justify-between gap-3 px-0.5" data-testid="booking-what">
      <p className={`text-[15px] leading-5 text-tx-secondary ${WRAP}`}>{shortWhat}</p>
      <button type="button" className={LINK} aria-label="Change the lesson details" onClick={() => openDetails()}>Change</button>
    </div>
  );
  const backButton = (before > 0 || !isWindow) && (
    <Button variant="secondary" aria-label={before > 0 ? 'Back' : 'Close'} onClick={before > 0 ? goBack : close} className="!w-11 shrink-0 !px-0 !text-tx-primary">
      <ChevronLeft className="h-5 w-5" aria-hidden="true" />
    </Button>
  );

  return dialog(
    // Its background fills the screen, and goes on past its edges: the keyboard lets it show through, and
    // iOS moves it. Only what is in it keeps clear of the keyboard (§129).
    <div
      ref={shell}
      data-modal
      style={roomFor(free)}
      className="fixed inset-0 z-50 flex touch-pinch-zoom items-center justify-center bg-black/40 md:px-4 md:pb-[calc(16px+var(--free-bottom,0px))] md:pt-[calc(16px+var(--env-banner-h,0px)+var(--page-safe-top,0px)+var(--free-top,0px))]"
    >
      <div aria-hidden="true" className="absolute inset-x-0 -bottom-[50vh] -top-[50vh] bg-appbg md:hidden" />
      <div className="relative isolate flex h-full max-h-full w-full flex-col overflow-hidden bg-appbg max-md:pb-[var(--free-bottom,0px)] max-md:pt-[var(--free-top,0px)] md:h-[min(calc(100dvh-48px),860px)] md:max-w-[600px] md:rounded-[30px] md:shadow-[0_12px_48px_rgba(11,18,32,0.28)]">
        <PageGlow />
        {status}
        {view === 'booked' && isWindow && <div className="absolute right-[18px] top-6 z-[1]">{closeButton}</div>}
        <div key={view} ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain scroll-pt-[calc(8px+var(--env-banner-h,0px)+var(--page-safe-top,0px))] [&>*]:shrink-0 md:scroll-pt-2 pl-[max(18px,env(safe-area-inset-left,0px))] pr-[max(18px,env(safe-area-inset-right,0px))] pt-[calc(var(--page-top,24px)+var(--env-banner-h,0px))] md:pt-6 max-md:[@media(max-height:600px)]:pt-[calc(max(12px,10px+var(--page-safe-top,0px))+var(--env-banner-h,0px))]">
          {view === 'booked' && booked ? (
            <Booked
              headingRef={heading}
              who={[name, stillToBook && `${stillToBook[0].toLowerCase()}${stillToBook.slice(1)}`].filter(Boolean).join(', ')}
              title={!bookedSeveral ? 'Lesson booked' : booked.leftOut.length > 0 ? `${booked.booked.length} of ${booked.attempt.lessons.length} lessons booked` : `${booked.booked.length} lessons booked`}
              notBooked={booked.leftOut.length > 0 && <NotBooked leftOut={booked.leftOut} keptAsCredit={booked.keptAsCredit} />}
              lessons={bookedSeveral ? booked.booked.map((l) => ({ id: idOf(l), when: l.when, text: [l.instructor, l.place].filter(Boolean).join(', ') })) : undefined}
              rows={booked.booked.slice(0, 1).flatMap((l) => [{ name: 'When', value: l.when }, { name: 'Instructor', value: l.instructor }, { name: 'Pickup', value: l.pickup }])}
              money={[
                ...(booked.payment ? [{ name: 'Paid today', value: `${dollars(booked.payment.amount)}, ${getPaymentMethodLabel(booked.payment.paymentMethod)}` }] : []),
                ...(balance ? [{ name: 'Balance', value: balance.owed > 0 ? `${dollars(balance.owed)} owed` : balance.credit > 0 ? `${dollars(balance.credit)} credit` : 'Paid' }] : []),
              ]}
            />
          ) : (
            <>
              {view !== 'who' && (
                <div className="mb-4 flex items-center gap-3 max-md:[@media(max-height:600px)]:mb-2">
                  {backButton}
                  {headWords}
                  {isWindow && <div className="ml-auto shrink-0">{closeButton}</div>}
                </div>
              )}
              {refusalBox && <div className="mb-3">{refusalBox}</div>}
              {view === 'who' && (
                <WhoStep
                  text={who} onText={setWho} onChoose={chooseStudent} phone={!laptop} back={backButton} title={headWords} close={isWindow && closeButton}
                  today={today} waiting={!today && !settingsError}
                />
              )}
              {view === 'times' && (
                <>
                  {movingFrom}
                  {blocked ? null : !moving && picks.length > 0 && !unanswered ? smallSummary : <div className={moving ? 'mt-3' : ''}>{summary(what, shortAddress(address) || null)}</div>}
                  {told}
                  <div className="mt-3">{weekNav}</div>
                  {openTimes}
                  {extra && <div className="mt-3">{extraBox}</div>}
                </>
              )}
              {view === 'check' && picks.length > 0 && (
                <div className="space-y-3 [@media(max-height:600px)]:space-y-2">
                  {rows || (picked && summary(when(picked), what))}
                  {isClicked && <button type="button" className={`${LINK} !mt-2`} onClick={findAnother}>Find another time</button>}
                  {told}
                  {blockedBox}
                  {toldMissing}
                  {failedToLoad}
                  {!ready && daysFailed}
                  {calm && extraBox}
                  {checks}
                </div>
              )}
            </>
          )}
          {/* In the flow after everything else, so at the end it covers nothing. */}
          {bar && (
            <div ref={barRef} className="sticky bottom-0 -mx-1 mt-auto pb-[calc(14px+env(safe-area-inset-bottom,0px))] pt-5 [@media(max-height:600px)]:pb-[calc(8px+env(safe-area-inset-bottom,0px))]" data-testid="booking-bar">
              <div className="glass max-h-[75dvh] space-y-3 overflow-y-auto overscroll-contain rounded-[26px] p-3 [@media(max-height:600px)]:p-2.5">{bar}</div>
            </div>
          )}
        </div>
        {detailsPanel}
        {changePanel}
        {whoTeaches}
      </div>
    </div>
  );
};
