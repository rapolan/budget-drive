import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { Skeleton } from '@/components/common/Skeleton';
import { STEP_COLOR } from '@/components/students/overview/stepColor';
import { useFollowUp } from '@/hooks/useFollowUp';
import type { Lesson } from '@/types';
import { allHoursAreDone } from '@/utils/finishWords';
import { digits, guardianName, primaryFirst, relation } from '@/utils/people';
import { balanceWords, callWords, fullDayWords, isMinor, markWords, mayMarkContacted, reasonWords, studentName, unpaidFeeWords, whenWords, type CardView } from '@/utils/studentCards';
import { pickupWords } from '@/utils/studentPickupAddress';
import { toDateOnlyString } from '@/utils/timeFormat';
import { EmailWords, Heading, PartView } from './PartView';
import { lastPaidWords } from './words';
import { lastDone, type StudentParts } from './useStudentParts';

const PILL = '!font-semibold !text-tx-primary shrink-0';
const PAGE = '!px-4 !text-[15px]';
const LINK_PILL =
  'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border border-edge-strong bg-surface font-semibold text-tx-primary hover:bg-surface2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';

/** Beside the list the buttons are a little smaller; to tap they are as high. */
const BESIDE = '!px-3.5 !text-sm';

/** One of the three answers. */
const Answer: React.FC<{ name: string; label?: string; answer: React.ReactNode; aside?: React.ReactNode; under: boolean; children?: React.ReactNode; testId?: string }> = ({ name, label, answer, aside, under, children, testId }) => (
  <section aria-label={name} data-testid={testId} className={`relative flex min-w-0 ${under ? 'flex-col gap-2.5 px-4' : 'flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3.5 lg:px-[22px] lg:py-0'}`}>
    <div className={under ? 'min-w-0' : 'min-w-0 flex-1 basis-40'}>
      <Heading level={2} tabIndex={-1} className="w-fit rounded text-sm leading-[1.1875rem] text-tx-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{label ?? name}</Heading>
      <div data-testid="answer" className="break-words text-[17px] font-semibold leading-[22px] text-tx-primary">{answer}</div>
      <div className="break-words text-sm leading-[1.1875rem] text-tx-secondary [overflow-wrap:anywhere]">{children}</div>
    </div>
    {aside && <div className="flex flex-wrap gap-2">{aside}</div>}
  </section>
);

interface AnswersProps {
  student: OverviewStudent;
  view: CardView;
  parts: StudentParts;
  today: string;
  canWrite: boolean;
  canSeeMoney: boolean;
  /** The buttons under the text, beside the list (§115), and not next to it. */
  under: boolean;
  onOpenLesson: (lesson: Lesson) => void;
  /** Absent: the lesson's row has it, or it can't be moved. */
  onReschedule?: () => void;
  /** Absent: the main button of the page is "Finish program", and it isn't there twice. */
  onFinish?: () => void;
  /** The rule's next step is to finish behind the wheel, for who may (§108): there is no next lesson. */
  hoursDone: boolean;
  onSeeFee: () => void;
  onAddGuardian: () => void;
}

const waiting = <Skeleton width={130} height={14} className="mt-1" />;

/** When is the next lesson, what do they owe, who do I call (docs/ARCHITECTURE.md §111). */
export const Answers: React.FC<AnswersProps> = ({ student, view, parts, today, canWrite, canSeeMoney, under, onOpenLesson, onReschedule, onFinish, hoursDone, onSeeFee, onAddGuardian }) => {
  const { nextLesson } = student;
  const lessons = parts.lessons.data;
  const next = nextLesson && lessons?.find((l) => l.id === nextLesson.id);
  const last = lessons && lastDone(lessons);
  const when = nextLesson && whenWords(nextLesson, today);
  const finish = onFinish && view.steps.some((s) => s.step === 'finish') && (
    <Button variant="soft" aria-label={`Finish ${view.name}`} onClick={onFinish} className={`!px-[18px] !text-[15px] !font-semibold hover:brightness-95 ${STEP_COLOR.done}`}>Finish</Button>
  );

  const unpaid = unpaidFeeWords(student, parts.fees.data?.filter((f) => f.status === 'outstanding'));
  // Under what lessons cost: a fee's payment is no lesson money (§67).
  const paid = lastPaidWords(parts.payments.data?.filter((p) => !p.feeKind), today);
  const partUnknown = student.balance?.unknown && (student.balance.owed > 0 || student.balance.credit > 0);

  return (
    <div className="max-lg:divide-y max-lg:divide-edge lg:grid lg:auto-cols-fr lg:grid-flow-col lg:divide-x lg:divide-edge-strong/50 lg:[&>:first-child]:pl-1">
      <Answer
        under={under}
        name="Next lesson"
        answer={
          hoursDone ? <span className="text-status-success-text">{allHoursAreDone(student.progress?.hoursRequired)}</span>
          : !when ? 'None booked'
          : next ? (
            <button
              type="button"
              aria-label={`Open lesson, ${when}`}
              onClick={() => onOpenLesson(next)}
              className="-my-2.5 flex min-h-[44px] items-center text-left after:absolute after:inset-0 after:rounded-[22px] after:content-[''] hover:text-primary focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary lg:after:-inset-y-2 lg:after:rounded-xl"
            >
              {when}
            </button>
          ) : when
        }
        aside={(finish || onReschedule || (!under && when && next)) && (
          <>
            {finish && <span className="relative z-[1]">{finish}</span>}
            {onReschedule && <Button variant="secondary" className={`${PILL} ${under ? BESIDE : PAGE} relative z-[1]`} aria-label={`Reschedule, ${when}`} onClick={onReschedule}>Reschedule</Button>}
            {!under && when && next && <ChevronRight aria-hidden="true" className="h-5 w-5 self-center text-tx-secondary lg:hidden" />}
          </>
        )}
      >
        {nextLesson
          ? [nextLesson.instructorName, next && pickupWords(next, student)].filter(Boolean).join(', ')
          : last
            ? `Last lesson ${fullDayWords(toDateOnlyString(last.date), today)}`
            : lessons
              ? 'No lessons yet'
              : !parts.lessons.failed && waiting}
      </Answer>

      {canSeeMoney && (
        <Answer under={under} name="Balance" answer={balanceWords(student)} aside={unpaid.length > 0 && canWrite && <Button variant="secondary" className={`${PILL} ${under ? BESIDE : PAGE}`} onClick={onSeeFee}>See fee</Button>}>
          {unpaid.map((words, n) => <p key={n} className="font-semibold text-status-warning-text">{words}</p>)}
          {partUnknown && <p>Part of the balance is unknown: check the enrollment cost.</p>}
          {unpaid.length === 0 && paid && `Last paid ${paid}`}
        </Answer>
      )}

      <WhoToCall {...{ student, parts, today, canWrite, under, onAddGuardian }} />
    </div>
  );
};

const TextAndCall: React.FC<{ name: string; phone: string; under: boolean }> = ({ name, phone, under }) => (
  <>
    <a href={`sms:${digits(phone)}`} aria-label={`Text ${name}`} className={`${LINK_PILL} ${under ? BESIDE : PAGE}`}>Text</a>
    <a href={`tel:${digits(phone)}`} aria-label={`Call ${name}`} className={`${LINK_PILL} ${under ? BESIDE : PAGE}`}>Call</a>
  </>
);
const NO_NUMBER = 'No phone number';

/** For a minor the primary guardian; for an adult, and without a birth date, the student. */
const WhoToCall: React.FC<Pick<AnswersProps, 'student' | 'parts' | 'today' | 'canWrite' | 'under' | 'onAddGuardian'>> = ({ student, parts, today, canWrite, under, onAddGuardian }) => {
  const common = { name: 'Who to call', testId: 'who-to-call', under };
  if (!isMinor(student, today)) {
    const { phone, email } = student;
    return (
      <Answer {...common} label="Phone" answer={phone || NO_NUMBER} aside={phone && <TextAndCall name={studentName(student)} phone={phone} under={under} />}>
        {email && <EmailWords>{email}</EmailWords>}
      </Answer>
    );
  }
  if (!parts.guardians.data)
    return (
      <Answer {...common} label="Guardian" answer={<PartView part={parts.guardians} what="The guardians" lines={1}>{() => null}</PartView>} />
    );
  const [guardian] = primaryFirst(parts.guardians.data);
  if (!guardian)
    return (
      <Answer
        {...common}
        label="Guardian"
        answer={<span className="text-status-warning-text">Guardian missing</span>}
        aside={canWrite && <Button variant="soft" className="!px-[18px] !text-[15px] !font-semibold" onClick={onAddGuardian}>Add</Button>}
      />
    );
  const name = guardianName(guardian);
  return (
    <Answer {...common} label={relation(guardian.relationship)} answer={name} aside={guardian.phone && <TextAndCall name={name} phone={guardian.phone} under={under} />}>
      {guardian.phone || NO_NUMBER}
    </Answer>
  );
};

const ATTENTION = 'rounded-2xl border border-status-warning-border bg-status-warning-bg px-4 py-2 text-status-warning-text';
const ATTENTION_ROW = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-1';
const ATTENTION_WORDS = 'min-w-0 py-1 text-[15px] font-semibold';

/** A lesson is over and nobody marked it (§108). It comes before a call: the answer can change that. Without `onMark` it only says so. */
export const MarkLine: React.FC<{ student: OverviewStudent; today: string; onMark?: () => void }> = ({ student, today, onMark }) => (
  <div data-testid="attention" className={ATTENTION}>
    <div className={ATTENTION_ROW}>
      <p className={ATTENTION_WORDS}>{markWords(student, today)}</p>
      {onMark && <Button variant="secondary" className="!font-semibold !text-tx-primary" onClick={onMark}>{student.lessonsToMark!.length > 1 ? 'Mark lessons' : 'Mark lesson'}</Button>}
    </div>
  </div>
);

/** Why this student needs a call now, and noting it down (§108). Give it a key per reason: another reason is another line. */
export const AttentionLine: React.FC<{ student: OverviewStudent; today: string; canWrite: boolean; onSaved: (said: string) => void }> = ({ student, today, canWrite, onSaved }) => {
  const { contact, failed } = useFollowUp(student, today, onSaved);
  return (
    <div data-testid="attention" className={ATTENTION}>
      <div className={ATTENTION_ROW}>
        <p className={ATTENTION_WORDS}>{canWrite ? callWords(student, today) : student.reason && reasonWords(student.reason, today)}</p>
        {canWrite && mayMarkContacted(student) && (
          <Button variant="secondary" className="!font-semibold !text-tx-primary" onClick={contact.send} loading={contact.isPending}>Mark as contacted</Button>
        )}
      </div>
      {failed && <p role="alert" className="pb-1 text-sm text-status-danger-text">{failed}</p>}
    </div>
  );
};
