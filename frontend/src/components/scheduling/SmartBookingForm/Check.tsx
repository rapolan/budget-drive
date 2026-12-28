import React, { useEffect, useId, useRef, useState } from 'react';
import { Check as CheckMark } from 'lucide-react';
import { Button } from '@/components/common';
import { NOTE_FOR_INSTRUCTOR_HINT } from '@/components/lessons/noteCopy';
import type { RankedTimeSlot } from '@/types';
import { distanceWords } from '@/utils/bookingTimes';
import { Choice, FIELD, LINK, WRAP } from './parts';

/** What is looked at before a lesson is booked or moved, and what is said after (§117). */

/** It only says so. Nothing is stopped by it. */
export const PermitWarning: React.FC<{ warning: { bold: string; rest: string } | null }> = ({ warning }) =>
  warning && (
    <p className={`rounded-[18px] bg-status-warning-bg px-4 py-3 text-[15px] leading-5 text-status-warning-text ${WRAP}`}>
      <strong className="font-semibold">{warning.bold}</strong>{warning.rest}
    </p>
  );

/** Everyone who is free at that time, in the server's order; one alone is just a name. */
export const InstructorChoice: React.FC<{ options: RankedTimeSlot[]; chosen: string; onChoose: (id: string) => void }> = ({ options, chosen, onChoose }) => {
  const name = useId();
  // A time clicked on the calendar: nobody has worked out how far that is.
  const words = (slot: RankedTimeSlot) => (slot.proximityScore > 0 ? distanceWords(slot, options) : undefined);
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
export const NoteForInstructor: React.FC<{ value: string; onChange: (value: string) => void; folded?: boolean }> = ({ value, onChange, folded }) => {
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
      <p id={`${id}-hint`} className="mt-1.5 text-sm text-tx-secondary">{NOTE_FOR_INSTRUCTOR_HINT}</p>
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

/** `money`: what was paid today and the balance, as the server says them (§127). */
export const Booked: React.FC<{ who: string; rows: { name: string; value: string }[]; money: { name: string; value: string }[]; headingRef: React.RefObject<HTMLHeadingElement> }> = ({ who, rows, money, headingRef }) => (
  <div className="pb-1 pt-10">
    <span aria-hidden="true" className="flex h-[60px] w-[60px] items-center justify-center rounded-full bg-status-success-bg text-status-success-text">
      <CheckMark className="h-7 w-7" strokeWidth={2.5} />
    </span>
    <h2 ref={headingRef} tabIndex={-1} className="mt-5 text-[32px] font-semibold leading-9 tracking-tight text-tx-primary focus:outline-none">Lesson booked</h2>
    <p className={`mt-1.5 text-base text-tx-secondary ${WRAP}`}>{who}</p>
    <Rows rows={rows} className="mt-5" />
    {money.length > 0 && <Rows rows={money} className="mt-5" />}
  </div>
);

export const BIG = 'w-full !min-h-[52px] !text-base !font-semibold';
export const BookedButtons: React.FC<{ onDone: () => void; onAnother: () => void; onReceipt?: () => void }> = ({ onDone, onAnother, onReceipt }) => (
  <div className="space-y-2.5">
    <Button className={BIG} onClick={onDone}>Done</Button>
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" className={`${BIG} !w-auto flex-1 !text-tx-primary`} onClick={onAnother}>Book another</Button>
      {onReceipt && <Button variant="secondary" className={`${BIG} !w-auto flex-1 !text-tx-primary`} onClick={onReceipt}>Receipt</Button>}
    </div>
  </div>
);
