import React, { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/common';
import { FocusTrap } from '@/components/home/FocusTrap';
import { useFormPart } from '@/hooks/useFormDialog';
import type { RankedTimeSlot, Student } from '@/types';
import type { Pickup } from '@/utils/studentPickupAddress';
import { BIG, InstructorChoice } from './Check';
import { LABEL, LINK, PhoneSheet, SHEET, WRAP } from './parts';
import { PickupChoice } from './PickupChoice';

interface Props {
  /** "Lesson 2" */
  title: string;
  when: string;
  student: Student;
  /** Over "Check and book" on a laptop; else from the bottom of the screen. */
  wide: boolean;
  options: RankedTimeSlot[];
  instructorId: string;
  pickup: Pickup;
  lastAddress: string | null;
  /** Shut: what was chosen goes to the form, all at once, so that it is looked up once. */
  onDone: (instructorId: string, pickup: Pickup) => void;
  onRemove: () => void;
  /** With only one: to what is the same for all lessons, once this one's choices are in the form. */
  onMore?: (instructorId: string, pickup: Pickup) => void;
}

/** "Change" of a lesson that is picked: who, where, or not at all (docs/ARCHITECTURE.md §128, §129). */
export const LessonChange: React.FC<Props> = ({ title, when, student, wide, options, instructorId, pickup, lastAddress, onDone, onRemove, onMore }) => {
  const [who, setWho] = useState(instructorId);
  const [where, setWhere] = useState(pickup);
  const done = () => onDone(who, where);
  // The phone's Back closes this first, and keeps what was chosen, as the lesson details do.
  useFormPart({ dirty: false, onClose: done });
  const nowhere = useRef<HTMLElement>(null);

  const content = (
    <FocusTrap
      label={`${title}, ${when}`}
      onEscape={done}
      fallbackRef={nowhere}
      className={
        wide
          ? 'absolute inset-x-2 top-2 z-20 max-h-[calc(100%-16px)] scroll-pb-40 overflow-y-auto overscroll-contain rounded-[22px] border border-edge bg-surface p-4 shadow-[0_12px_48px_rgba(11,18,32,0.28)]'
          : SHEET
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div className={WRAP}>
          <h2 className="text-xl font-semibold leading-7 text-tx-primary">{title}</h2>
          <p className="text-[15px] leading-5 text-tx-secondary">{when}</p>
        </div>
        <Button variant="secondary" aria-label={`Close ${title.toLowerCase()}`} onClick={done} className="!w-11 shrink-0 !px-0 !text-tx-primary">
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>
      <p aria-hidden="true" className={`mt-4 ${LABEL}`}>Instructor</p>
      <div className="rounded-[20px] border border-edge-strong [&_.page-card]:shadow-none">
        <InstructorChoice options={options} chosen={who} onChoose={setWho} />
      </div>
      <PickupChoice student={student} pickup={where} lastAddress={lastAddress} lastWords="Same as last time" onPickup={setWhere} />
      {onMore && <button type="button" className={`${LINK} mt-3 text-left`} onClick={() => onMore(who, where)}>Length, price and lesson number</button>}
      <div className={`mt-5 space-y-2.5 ${wide ? 'sticky -bottom-4 -mx-4 -mb-4 bg-surface px-4 pb-4 pt-3' : ''}`}>
        <Button onClick={done} className={BIG}>Done</Button>
        <Button variant="secondary" onClick={onRemove} className={`${BIG} !text-status-danger-text`}>Remove this lesson</Button>
      </div>
    </FocusTrap>
  );

  return wide ? (
    <>
      <div className="absolute inset-0 z-10 rounded-[26px] bg-black/40" data-testid="change-backdrop" onMouseDown={(e) => e.preventDefault()} onClick={done} />
      {content}
    </>
  ) : (
    <PhoneSheet backdrop="change-backdrop" onOutside={done}>{content}</PhoneSheet>
  );
};
