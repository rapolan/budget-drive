import React, { useEffect, useId, useRef, useState } from 'react';
import { Check as CheckMark } from 'lucide-react';
import { Button } from '@/components/common';
import { NOTE_FOR_INSTRUCTOR_HINT } from '@/components/lessons/noteCopy';
import type { RankedTimeSlot } from '@/types';
import { howFar } from '@/utils/bookingTimes';
import { leftOutReason } from '@/utils/conflictMessages';
import { dollars } from '@/utils/studentCards';
import type { LeftOut } from './attempts';
import { Choice, FIELD, LINK, WRAP } from './parts';

/** What is looked at before a lesson is booked or moved, and what is said after (§117). */

/** It only says so. Nothing is stopped by it. `calm`: nothing is the matter either, so it is blue (§135). */
export const PermitWarning: React.FC<{ warning: { bold: string; rest: string } | null; testId?: string; calm?: boolean }> = ({ warning, testId, calm }) =>
  warning && (
    <p data-testid={testId} className={`rounded-[18px] px-4 py-3 text-[15px] leading-5 low:py-2 ${calm ? 'bg-accent-soft text-tx-primary' : 'bg-status-warning-bg text-status-warning-text'} ${WRAP}`}>
      <strong className="font-semibold">{warning.bold}</strong>{warning.rest}
    </p>
  );

/** Everyone who is free at that time, in the server's order; one alone is just a name. */
export const InstructorChoice: React.FC<{ options: RankedTimeSlot[]; chosen: string; onChoose: (id: string) => void }> = ({ options, chosen, onChoose }) => {
  const name = useId();
  const words = (slot: RankedTimeSlot) => howFar(slot, options);
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">Instructor</legend>
      <div className="page-card overflow-hidden">
        {options.length === 1 ? (
          <div className={`px-4 py-3 ${WRAP}`}>
            <p className="text-[15px] font-semibold leading-5 text-tx-primary">{options[0].instructorName}</p>
            {words(options[0]) && <p className="text-sm leading-[1.1875rem] text-tx-secondary">{words(options[0])}</p>}
          </div>
        ) : (
          options.map((slot) => (
            <Choice key={slot.instructorId} name={name} title={slot.instructorName} text={words(slot)} checked={slot.instructorId === chosen} onChoose={() => onChoose(slot.instructorId)} />
          ))
        )}
      </div>
    </fieldset>
  );
};

/** lessons.notes: on the instructor's calendar event (§93). `folded`: a link until somebody wants it. */
export const NoteForInstructor: React.FC<{ value: string; onChange: (value: string) => void; folded?: boolean; several?: boolean }> = ({ value, onChange, folded, several }) => {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(!folded || value !== '');
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (pressed) box.current?.focus();
  }, [pressed]);
  if (!open) {
    return (
      <button type="button" className={LINK} onClick={() => { setOpen(true); setPressed(true); }}>
        Add a note for the instructor
      </button>
    );
  }
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-[15px] font-semibold text-tx-primary">Note for the instructor</label>
      <textarea ref={box} id={id} aria-describedby={`${id}-hint`} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Optional" rows={2} className={`${FIELD} resize-none py-3`} />
      <p id={`${id}-hint`} className="mt-1.5 text-sm text-tx-secondary">{several && 'It goes on every lesson. '}{NOTE_FOR_INSTRUCTOR_HINT}</p>
    </div>
  );
};

const Rows: React.FC<{ rows: { name: string; value: string }[]; className: string }> = ({ rows, className }) => (
  <dl className={`page-card ${className}`}>
    {rows.map(({ name, value }) => (
      <div key={name} className="flex min-h-[49px] flex-wrap items-center justify-between gap-x-4 border-t border-edge px-4 py-2.5 text-base first:border-t-0">
        <dt className="text-tx-secondary">{name}</dt>
        <dd className={`font-semibold text-tx-primary ${WRAP}`}>{value}</dd>
      </div>
    ))}
  </dl>
);

export interface LessonRow {
  /** The date and the time: what makes it this one. */
  id: string;
  when: string;
  /** "Dana Kim, home" */
  text: string;
}
/** One row for each lesson, by date and time (§128, §129). */
export const LessonRows: React.FC<{ rows: LessonRow[]; onChange?: (id: string) => void; className?: string }> = ({ rows, onChange, className = '' }) => (
  <ul aria-label="Lessons" className={`page-card ${className}`}>
    {rows.map(({ id, when, text }, i) => (
      <li key={id} className="flex min-h-[60px] flex-wrap items-center gap-x-3 border-t border-edge py-1.5 pl-3.5 pr-2.5 first:border-t-0 [@media(max-height:600px)]:min-h-[52px] low:!min-h-[44px] low:py-0">
        <span className="flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full bg-accent-soft px-1 text-sm font-semibold text-primary">{i + 1}</span>
        <span className={`flex-[1_1_5rem] ${WRAP}`}>
          <span className="block text-base font-semibold leading-[1.375rem] text-tx-primary">
            {/* "9:00 AM" stays together when the row is narrow. */}
            {when.slice(0, when.lastIndexOf(' ', when.length - 4))} <span className="whitespace-nowrap">{when.slice(when.lastIndexOf(' ', when.length - 4) + 1)}</span>
          </span>
          <span className="block text-sm leading-[1.1875rem] text-tx-secondary">{text}</span>
        </span>
        {onChange && <button type="button" data-change={id} aria-label={`Change lesson ${i + 1}, ${when}`} className={`${LINK} ml-auto shrink-0`} onClick={() => onChange(id)}>Change</button>}
      </li>
    ))}
  </ul>
);

/** Which ones were not booked and why; and what stays as credit because of it, when the server says so. */
export const NotBooked: React.FC<{ leftOut: LeftOut[]; keptAsCredit: number }> = ({ leftOut, keptAsCredit }) => (
  <div className={`mt-5 space-y-2 rounded-[18px] bg-status-warning-bg px-4 py-3 text-[15px] leading-5 text-status-warning-text ${WRAP}`}>
    {leftOut.map(({ lesson, conflictType }, i) => (
      <p key={`${lesson.date} ${lesson.start}`}>
        <strong className="font-semibold">{lesson.when} is not booked.</strong> {leftOutReason(conflictType)}
        {leftOut.length === 1 && keptAsCredit > 0 && i === 0 && ` The ${dollars(keptAsCredit)} for it stays as credit.`}
      </p>
    ))}
    {leftOut.length > 1 && keptAsCredit > 0 && <p>The {dollars(keptAsCredit)} for them stays as credit.</p>}
  </div>
);

/** `money`: what was paid today and the balance, as the server says them (§127). */
export const Booked: React.FC<{ title: string; notBooked?: React.ReactNode; lessons?: LessonRow[]; who: string; rows: { name: string; value: string }[]; money: { name: string; value: string }[]; headingRef: React.RefObject<HTMLHeadingElement> }> = ({ title, notBooked, lessons, who, rows, money, headingRef }) => (
  <div className="pb-1 pt-10">
    <span aria-hidden="true" className="flex h-[60px] w-[60px] items-center justify-center rounded-full bg-status-success-bg text-status-success-text">
      <CheckMark className="h-7 w-7" strokeWidth={2.5} />
    </span>
    <h2 ref={headingRef} tabIndex={-1} className="mt-5 text-[32px] font-semibold leading-9 tracking-tight text-tx-primary focus:outline-none">{title}</h2>
    <p className={`mt-1.5 text-base text-tx-secondary ${WRAP}`}>{who}</p>
    {notBooked}
    {lessons ? <LessonRows rows={lessons} className="mt-5" /> : <Rows rows={rows} className="mt-5" />}
    {money.length > 0 && <Rows rows={money} className="mt-5" />}
  </div>
);

export const BIG = 'w-full !min-h-[52px] [@media(max-height:600px)]:!min-h-[46px] low:!min-h-[44px] !text-base !font-semibold';
/** `onRetry`: one or more of several were not booked, and that comes first. */
export const BookedButtons: React.FC<{ onDone: () => void; onAnother: () => void; onRetry?: () => void; onReceipt?: () => void }> = ({ onDone, onAnother, onRetry, onReceipt }) => (
  <div className="space-y-2.5">
    <Button className={BIG} onClick={onRetry ?? onDone}>{onRetry ? 'Pick another time' : 'Done'}</Button>
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" className={`${BIG} !w-auto flex-1 !text-tx-primary`} onClick={onRetry ? onDone : onAnother}>{onRetry ? 'Done' : 'Book another'}</Button>
      {onReceipt && <Button variant="secondary" className={`${BIG} !w-auto flex-1 !text-tx-primary`} onClick={onReceipt}>Receipt</Button>}
    </div>
  </div>
);
