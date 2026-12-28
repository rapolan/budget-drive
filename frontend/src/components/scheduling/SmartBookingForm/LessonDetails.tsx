import React, { useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { Button } from '@/components/common';
import { NumberInput } from '@/components/common/NumberInput';
import { FocusTrap } from '@/components/home/FocusTrap';
import { useFormPart } from '@/hooks/useFormDialog';
import { useVisibleArea } from '@/hooks/useVisibleArea';
import type { Student } from '@/types';
import { LENGTHS, lengthWords } from '@/utils/bookingTimes';
import type { Pickup } from '@/utils/studentPickupAddress';
import { FIELD, LABEL } from './parts';
import { PickupChoice } from './PickupChoice';

interface LessonDetailsProps {
  student: Student;
  /** Under its button on a laptop; else from the bottom of the screen. */
  wide: boolean;
  moving: boolean;
  pickup: Pickup;
  /** Another lesson's address, when it isn't one of the student's own. */
  lastAddress: string | null;
  onPickup: (pickup: Pickup) => void;
  /** Why nothing can be searched for yet. */
  missing: string | null;
  duration: number;
  /** A length that came in with the lesson or the clicked time. */
  ownLength: number;
  onDuration: (minutes: number) => void;
  price: number;
  /** What an emptied box means. */
  emptyPrice: number;
  onPrice: (price: number) => void;
  /** Absent when moving, as a lesson keeps its number, and with several, which get theirs from the server (§128). */
  number?: { value: number | null; onChange: (value: number | null) => void };
  /** Where the note isn't beside the button that sends it: moving a lesson on a phone. */
  note?: React.ReactNode;
  startWithMore: boolean;
  /** Shut: what was chosen is already in the form. */
  onClose: () => void;
}

const pill = (chosen: boolean) =>
  `min-h-[44px] flex-1 basis-[88px] cursor-pointer rounded-full border px-3 py-2 text-center text-[15px] font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface ${
    chosen ? 'border-primary bg-accent-soft text-primary' : 'border-edge-strong bg-surface text-tx-primary hover:bg-surface2'
  }`;

/** A few choices side by side. They are radio buttons, drawn as round buttons. */
const Pills = <T extends string | number>({ name, legend, options, value, onChange }: {
  name: string; legend: string; options: { value: T; label: string }[]; value: T; onChange: (value: T) => void;
}) => (
  <fieldset>
    <legend className={LABEL}>{legend}</legend>
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <label key={o.value} className={pill(o.value === value)}>
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} className="sr-only" />
          {o.label}
        </label>
      ))}
    </div>
  </fieldset>
);

/**
 * "Lesson details": where, how long, and what is rarely changed. Every change is
 * in the form at once; the times are searched again when this is shut (§117).
 */
export const LessonDetails: React.FC<LessonDetailsProps> = ({
  student, wide, moving, pickup, lastAddress, onPickup, missing, duration, ownLength, onDuration, price, emptyPrice, onPrice, number, note, startWithMore, onClose,
}) => {
  // The phone's Back closes this first. What was typed is in the form already.
  useFormPart({ dirty: false, onClose });
  const nowhere = useRef<HTMLElement>(null);
  const free = useVisibleArea();
  const [more, setMore] = useState(startWithMore);
  const lengths = [...new Set([...LENGTHS, ownLength])].sort((a, b) => a - b);

  const content = (
    <FocusTrap
      label="Lesson details"
      onEscape={onClose}
      fallbackRef={nowhere}
      className={
        wide
          ? 'absolute right-0 top-[calc(100%+8px)] z-20 max-h-[min(calc(100dvh-210px),640px)] w-[400px] overflow-y-auto overscroll-contain rounded-[26px] border border-edge bg-surface p-5 shadow-[0_12px_48px_rgba(11,18,32,0.28)]'
          : 'frame-sheet relative max-h-[92%] w-full max-w-[600px] overflow-y-auto overscroll-contain rounded-t-[26px] bg-surface px-[18px] pt-[18px]'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 break-words text-xl font-semibold leading-7 text-tx-primary">Lesson details</h2>
        <Button variant="secondary" aria-label="Close lesson details" onClick={onClose} className="!w-11 shrink-0 !px-0 !text-tx-primary">
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>

      {missing && <p data-missing className="mt-3 break-words rounded-2xl bg-status-warning-bg px-4 py-3 text-[15px] leading-5 text-status-warning-text">{missing}</p>}

      <PickupChoice student={student} pickup={pickup} lastAddress={lastAddress} lastWords={moving ? 'Where it is now' : 'Same as last time'} onPickup={onPickup} />

      <div className="mt-5">
        <Pills name="booking-length" legend="Length" options={lengths.map((value) => ({ value, label: lengthWords(value) }))} value={duration} onChange={onDuration} />
      </div>

      <div className="mt-5 rounded-[20px] border border-edge-strong">
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore(!more)}
          className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-[20px] px-3.5 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="min-w-0 break-words">
            <span className="block text-[15px] font-semibold leading-5 text-tx-primary">More</span>
            <span className="block text-sm leading-[1.1875rem] text-tx-secondary">{['Price', number && 'lesson number', note && 'note'].filter(Boolean).join(', ')}</span>
          </span>
          <ChevronDown aria-hidden="true" className={`h-5 w-5 shrink-0 ${more ? 'rotate-180' : ''}`} />
        </button>
        {more && (
          <div className="space-y-5 px-3.5 pb-4 pt-2">
            <div>
              <label htmlFor="booking-price" className={LABEL}>Price ($)</label>
              <NumberInput
                id="booking-price"
                inputMode="decimal"
                min="0"
                step="0.01"
                autoComplete="off"
                aria-describedby={moving ? undefined : 'booking-price-hint'}
                value={price}
                onValueChange={onPrice}
                parse={(text) => { const typed = parseFloat(text); return Number.isNaN(typed) ? emptyPrice : typed; }}
                className={`${FIELD} h-12`}
              />
              {!moving && (
                <p id="booking-price-hint" className="mt-1.5 text-sm text-tx-secondary">
                  If the student has a driver education discount, it is taken off when the lesson is saved.
                </p>
              )}
            </div>
            {number && (
              <div>
                <label htmlFor="booking-number" className={LABEL}>Lesson number</label>
                <select
                  id="booking-number"
                  value={number.value ?? ''}
                  onChange={(e) => number.onChange(e.target.value ? Number(e.target.value) : null)}
                  className={`${FIELD} h-12`}
                >
                  <option value="">Not set</option>
                  {Array.from({ length: Math.max(20, number.value ?? 0) }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>Lesson {n}</option>
                  ))}
                </select>
              </div>
            )}
            {note}
          </div>
        )}
      </div>

      <Button onClick={onClose} className="mt-5 w-full !min-h-[52px] !text-base !font-semibold">Show times</Button>
    </FocusTrap>
  );

  return wide ? (
    <>
      <div className="fixed inset-0 z-10" data-testid="details-backdrop" onMouseDown={(e) => e.preventDefault()} onClick={onClose} />
      {content}
    </>
  ) : (
    <div className="fixed inset-0 z-20 flex items-end justify-center" style={free && { top: free.top, bottom: free.bottom }}>
      <div className="absolute inset-0 bg-black/40" data-testid="details-backdrop" onMouseDown={(e) => e.preventDefault()} onClick={onClose} />
      {content}
    </div>
  );
};
